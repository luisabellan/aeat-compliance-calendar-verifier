/**
 * Parser for a Markdown compliance calendar of Spanish tax deadlines.
 *
 * File shape (see README):
 *   - A `## Year at a glance` section holds one `### <Month>` heading per
 *     block; a heading may be a range (`### May–June`, en-dash).
 *   - Each block may contain a `| Date | Obligation | Notes |` table. A block
 *     with no table is tolerated.
 *   - Date cells: `**Jan 20**` (bold), `Apr 20` (bare), `Monthly (last day)`.
 *   - Markdown (bold, italics, backticks) is stripped from all cells.
 *
 * Month resolution: for rows with an explicit date, the month comes from the
 * date cell itself, never from the section heading.
 *
 * `Monthly (last day)` is a global recurring rule: it expands to the last
 * calendar day of every month in the requested range. Bare `Monthly` rows are
 * treated as restatements of that rule and skipped.
 *
 * No applicability filtering: every row the table states is emitted.
 *
 * Business-day shifting: a deadline that falls on a Saturday, Sunday or a
 * Spain-national fixed holiday moves to the next business day.
 * `expandToDateRange` returns the effective date (`date`) plus, when it
 * differs from the nominal date, a `nominalDate` field.
 *
 * Known gap: only the nine Spain-national fixed holidays are modelled (Jan 1,
 * Jan 6, May 1, Aug 15, Oct 12, Nov 1, Dec 6, Dec 8, Dec 25). Movable holidays
 * (e.g. Good Friday), regional and local holidays are NOT modelled.
 *
 * Opt-out: a row whose Notes cell contains `no weekend shift`
 * (case-insensitive) is never shifted (for example Modelo 369, which AEAT does
 * not move off a weekend or holiday).
 *
 * Known edge case: an invalid day-of-month (e.g. "Feb 30") is not rejected;
 * the emitted ISO string would use the raw parsed month and day.
 */

import { readFileSync } from 'node:fs';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTH_ABBR_TO_NUM = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const MONTH_NAME_TO_NUM = MONTH_NAMES.reduce((acc, name, i) => {
  acc[name.toLowerCase()] = i + 1;
  return acc;
}, {});

/** Strip **bold**, *italic* and stray backticks from a markdown table cell. */
function stripMarkdown(text) {
  return text
    .replace(/\*\*/g, '')
    .replace(/\*/g, '')
    .replace(/`/g, '')
    .trim();
}

/** Split a `### Heading` range like "May–June" (en-dash) or "May-June" (hyphen) into month numbers. */
function monthsFromHeading(heading) {
  const parts = heading.split(/[–-]/).map((p) => p.trim()).filter(Boolean);
  const nums = [];
  for (const part of parts) {
    const num = MONTH_NAME_TO_NUM[part.toLowerCase()];
    if (num) nums.push(num);
  }
  return nums;
}

/** Parse a date cell like "**Jan 20**" or "Apr 30" into a day-of-month number, or null for Monthly rows. */
function parseDateCell(rawCell) {
  const cell = stripMarkdown(rawCell);
  const monthlyLastDay = /^Monthly\s*\(last day\)$/i.test(cell);
  const bareMonthly = /^Monthly$/i.test(cell);
  if (monthlyLastDay) return { kind: 'monthly-last-day' };
  if (bareMonthly) return { kind: 'monthly-bare' };

  const match = cell.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2})$/);
  if (!match) return null;
  const monthAbbr = match[1].slice(0, 3).toLowerCase();
  const monthNum = MONTH_ABBR_TO_NUM[monthAbbr];
  if (!monthNum) return null;
  return { kind: 'explicit', month: monthNum, day: Number(match[2]) };
}

/** National fixed holidays (month, day), 1-based month. Movable/regional/local holidays NOT modelled; see module header. */
const NATIONAL_FIXED_HOLIDAYS = [
  [1, 1], [1, 6], [5, 1], [8, 15], [10, 12], [11, 1], [12, 6], [12, 8], [12, 25],
];

function isWeekend(date) {
  const dow = date.getUTCDay();
  return dow === 0 || dow === 6;
}

function isNationalHoliday(date) {
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return NATIONAL_FIXED_HOLIDAYS.some(([m, d]) => m === month && d === day);
}

/** Advance a UTC date one day at a time until it lands on a business day. */
function nextBusinessDay(date) {
  let d = new Date(date.getTime());
  while (isWeekend(d) || isNationalHoliday(d)) {
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000);
  }
  return d;
}

const NO_WEEKEND_SHIFT_MARKER = /no weekend shift/i;

function splitTableRow(line) {
  // Drop leading/trailing pipe, split on unescaped pipes.
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparatorRow(cells) {
  return cells.every((c) => /^:?-+:?$/.test(c));
}

/**
 * Parse the compliance calendar markdown into a flat list of deadline rules.
 *
 * Returns an array of:
 *   { month, day, obligation, notes, recurring }
 * where:
 *   - `month`/`day` are set for explicit-date rows (1-based month).
 *   - `recurring: 'last-day-of-month'` rows have no month/day — they are
 *     expanded by `expandToDateRange` to a concrete date every month.
 *
 * Bare `Monthly` rows (no day) are intentionally omitted from the output
 * (see module header).
 */
export function parseComplianceCalendar(markdown) {
  const lines = markdown.split(/\r?\n/);
  const rules = [];

  let currentHeading = null;
  let inYearAtAGlance = false;
  let inTable = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (/^##\s+.*Year at a glance/i.test(line)) {
      inYearAtAGlance = true;
      continue;
    }
    if (inYearAtAGlance && /^##\s+(?!#)/.test(line) && !/Year at a glance/i.test(line)) {
      // A new `##` section (not `###`) ends the year-at-a-glance block.
      inYearAtAGlance = false;
      inTable = false;
      continue;
    }
    if (!inYearAtAGlance) continue;

    const headingMatch = line.match(/^###\s+(.+)$/);
    if (headingMatch) {
      currentHeading = headingMatch[1].trim();
      inTable = false;
      continue;
    }

    if (!line.trim().startsWith('|')) {
      inTable = false;
      continue;
    }

    const cells = splitTableRow(line);
    if (cells.length < 3) continue;
    if (isTableSeparatorRow(cells)) {
      inTable = true;
      continue;
    }
    if (/^Date$/i.test(cells[0])) {
      // Header row.
      continue;
    }
    if (!inTable) continue;

    const [dateCell, obligationCell, notesCell] = cells;
    const parsedDate = parseDateCell(dateCell);
    if (!parsedDate) continue;

    const obligation = stripMarkdown(obligationCell);
    const notes = stripMarkdown(notesCell || '');
    const noWeekendShift = NO_WEEKEND_SHIFT_MARKER.test(notes);

    if (parsedDate.kind === 'monthly-bare') {
      // Skipped by design: a restatement of the global "Monthly (last day)"
      // rule for a month that didn't spell out the day.
      continue;
    }
    if (parsedDate.kind === 'monthly-last-day') {
      rules.push({ recurring: 'last-day-of-month', obligation, notes, heading: currentHeading, noWeekendShift });
      continue;
    }
    // explicit
    rules.push({ month: parsedDate.month, day: parsedDate.day, obligation, notes, heading: currentHeading, noWeekendShift });
  }

  return rules;
}

export function loadComplianceCalendar(filePath) {
  return parseComplianceCalendar(readFileSync(filePath, 'utf8'));
}

function lastDayOfMonth(year, month /* 1-based */) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toISODate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Expand parsed rules into concrete dated deadlines within [startISO, endISO]
 * inclusive. Recurring `last-day-of-month` rules are deduplicated to one
 * instance per calendar month.
 *
 * Returns an array of { date: 'YYYY-MM-DD', obligation, notes } sorted by date.
 */
export function expandToDateRange(rules, startISO, endISO) {
  const start = new Date(`${startISO}T00:00:00Z`);
  const end = new Date(`${endISO}T00:00:00Z`);
  const results = [];

  const explicitRules = rules.filter((r) => !r.recurring);
  const recurringRules = rules.filter((r) => r.recurring === 'last-day-of-month');

  // Explicit-date rules: emit once per year whose EFFECTIVE (business-day
  // shifted) date falls in range. The year loop is widened by one year on
  // each side because a shift can push a late-December nominal date into
  // January of the following year (cheap to guard against).
  const startYear = start.getUTCFullYear();
  const endYear = end.getUTCFullYear();
  for (const rule of explicitRules) {
    for (let year = startYear - 1; year <= endYear + 1; year += 1) {
      const nominal = new Date(Date.UTC(year, rule.month - 1, rule.day));
      const effective = rule.noWeekendShift ? nominal : nextBusinessDay(nominal);
      if (effective >= start && effective <= end) {
        const entry = {
          date: `${effective.getUTCFullYear()}-${String(effective.getUTCMonth() + 1).padStart(2, '0')}-${String(effective.getUTCDate()).padStart(2, '0')}`,
          obligation: rule.obligation,
          notes: rule.notes,
        };
        if (entry.date !== toISODate(year, rule.month, rule.day)) {
          entry.nominalDate = toISODate(year, rule.month, rule.day);
        }
        results.push(entry);
      }
    }
  }

  // Recurring last-day-of-month rules: walk month by month across the range,
  // one instance per (obligation, year, month) — dedup guards against the
  // same rule appearing more than once in the source doc.
  const seen = new Set();
  let cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  const cursorEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  while (cursor <= cursorEnd) {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth() + 1;
    const day = lastDayOfMonth(year, month);
    const nominal = new Date(Date.UTC(year, month - 1, day));
    for (const rule of recurringRules) {
      const effective = rule.noWeekendShift ? nominal : nextBusinessDay(nominal);
      if (effective < start || effective > end) continue;
      const key = `${rule.obligation}|${year}-${month}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = {
        date: `${effective.getUTCFullYear()}-${String(effective.getUTCMonth() + 1).padStart(2, '0')}-${String(effective.getUTCDate()).padStart(2, '0')}`,
        obligation: rule.obligation,
        notes: rule.notes,
      };
      if (entry.date !== toISODate(year, month, day)) {
        entry.nominalDate = toISODate(year, month, day);
      }
      results.push(entry);
    }
    cursor = new Date(Date.UTC(year, month, 1));
  }

  results.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return results;
}
