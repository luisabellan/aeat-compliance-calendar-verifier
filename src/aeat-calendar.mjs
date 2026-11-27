/**
 * Helpers for verifying a compliance calendar against AEAT's official
 * "Calendario del contribuyente".
 *
 * Split into pure functions (importable, no network) and network-calling
 * functions, so node:test can exercise the parsing and comparison logic
 * without hitting AEAT.
 */

import { readFileSync } from 'node:fs';

const { version: VERSION } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const MONTH_SLUGS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const MONTH_NAME_TO_NUM = MONTH_SLUGS.reduce((acc, name, i) => {
  acc[name] = i + 1;
  return acc;
}, {});

const BASE_URL = 'https://sede.agenciatributaria.gob.es';
const USER_AGENT = `aeat-compliance-calendar-verifier/${VERSION}`;

export { MONTH_SLUGS, MONTH_NAME_TO_NUM };

/**
 * Parse a slug like "hasta-20-octubre" into a list of ISO dates for {year}.
 *
 * AEAT builds slugs by concatenating (day, month) pairs with hyphens,
 * interspersed with connector words ("hasta", "desde", "al") and, for
 * combined pages, a trailing lone month name with no preceding digit
 * (already covered by that month's own dedicated page, so it is safe to
 * ignore here). Examples seen on the live site:
 *   hasta-20-octubre                    -> [Oct 20]
 *   hasta-30-abril-30-abril-junio       -> [Apr 30]           (trailing "junio" has no digit partner)
 *   8-abril-hasta-30-junio              -> [Apr 8, Jun 30]
 *   hasta-1-junio-1-junio-junio         -> [Jun 1]            (dup pair + trailing "junio")
 *
 * Walk the hyphen-split tokens; whenever a numeric token is immediately
 * followed by a valid month-name token, emit that (day, month) pair and
 * skip both tokens. Any other token (connector word, orphan month name) is
 * skipped on its own. Duplicate pairs are de-duplicated.
 */
export function parseSlugDates(slug, year) {
  const tokens = slug.toLowerCase().split('-').filter(Boolean);
  const seen = new Set();
  const dates = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (/^\d{1,2}$/.test(token) && next && MONTH_NAME_TO_NUM[next]) {
      const day = Number(token);
      const month = MONTH_NAME_TO_NUM[next];
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (!seen.has(iso)) {
        seen.add(iso);
        dates.push(iso);
      }
      i += 1; // consume the month token too
    }
    // else: connector word or orphan month name — skip.
  }
  return dates;
}

/** Strip HTML tags/scripts/styles and unescape entities into plain text. */
export function stripHtml(html) {
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  text = htmlUnescape(text);
  return text.replace(/\s+/g, ' ').trim();
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

function htmlUnescape(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === '#') {
      const codePoint = entity[1] === 'x' || entity[1] === 'X'
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);
      if (Number.isNaN(codePoint)) return match;
      return String.fromCodePoint(codePoint);
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, entity)
      ? NAMED_ENTITIES[entity]
      : match;
  });
}

/**
 * Extract 3-digit "modelo" numbers from plain text. Must catch "111, 115"
 * (comma-separated lists) while rejecting amounts ("1.500 €"), percentages
 * ("21%") and the surrounding digits of longer numbers (years, etc, which
 * \b already excludes since \b doesn't fire inside a run of digits).
 */
export function extractModelos(text) {
  const regex = /(?<![\d.€])\b(\d{3})\b(?![\d%€]|\.\d)/g;
  const modelos = new Set();
  let match;
  while ((match = regex.exec(text)) !== null) {
    modelos.add(match[1]);
  }
  return modelos;
}

/** Extract modelo numbers embedded in a compliance-calendar obligation string (e.g. "Modelo 349 (Q4)"). */
export function extractModelosFromObligation(obligation) {
  return extractModelos(obligation);
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  return { ok: res.ok, status: res.status, text: res.ok ? await res.text() : null };
}

/**
 * Fetch the month index page and return the list of absolute deadline-page
 * URLs (with their raw slugs) it links to. Returns `{ notPublished: true }`
 * if the index itself 404s.
 */
export async function fetchMonthLinks(year, monthSlug) {
  const indexUrl = `${BASE_URL}/Sede/ayuda/calendario-contribuyente/calendario-contribuyente-${year}/calendario-anual/${monthSlug}.html`;
  const { ok, status, text } = await fetchText(indexUrl);
  if (!ok) {
    if (status === 404) return { notPublished: true, links: [] };
    throw new Error(`Failed to fetch ${indexUrl}: HTTP ${status}`);
  }
  const linkPrefix = `/Sede/ayuda/calendario-contribuyente/calendario-contribuyente-${year}/calendario-anual/${monthSlug}/`;
  const hrefRegex = /href="([^"]+)"/g;
  const found = new Set();
  let match;
  while ((match = hrefRegex.exec(text)) !== null) {
    const href = match[1];
    if (href.startsWith(linkPrefix) && href.endsWith('.html')) {
      found.add(href);
    }
  }
  const links = [...found].map((href) => {
    const slug = href.slice(linkPrefix.length, -'.html'.length);
    return { slug, url: `${BASE_URL}${href}` };
  });
  return { notPublished: false, links };
}

/** Fetch a single deadline page and return its plain-text content. */
export async function fetchPageText(url) {
  const { ok, status, text } = await fetchText(url);
  if (!ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${status}`);
  }
  return stripHtml(text);
}

/**
 * Build a Map from ISO date -> Set of modelo numbers found on AEAT's
 * calendar for {year}, by walking all 12 months' index pages and their
 * linked deadline pages.
 *
 * Returns `{ published: false }` if the whole year's calendar isn't up yet
 * (every month's index 404s, or no month yields any links at all).
 */
export async function buildAeatModeloMap(year, { fetchMonthLinksFn = fetchMonthLinks, fetchPageTextFn = fetchPageText } = {}) {
  const dateToModelos = new Map();
  let anyLinks = false;
  let anyPublishedIndex = false;

  for (const monthSlug of MONTH_SLUGS) {
    const { notPublished, links } = await fetchMonthLinksFn(year, monthSlug);
    if (notPublished) continue;
    anyPublishedIndex = true;
    if (links.length === 0) continue;
    anyLinks = true;

    for (const { slug, url } of links) {
      const dates = parseSlugDates(slug, year);
      if (dates.length === 0) continue;
      const text = await fetchPageTextFn(url);
      const modelos = extractModelos(text);
      if (modelos.size === 0) continue;
      for (const date of dates) {
        if (!dateToModelos.has(date)) dateToModelos.set(date, new Set());
        const set = dateToModelos.get(date);
        for (const m of modelos) set.add(m);
      }
    }
  }

  if (!anyPublishedIndex || !anyLinks) {
    return { published: false, dateToModelos: new Map() };
  }
  return { published: true, dateToModelos };
}

/**
 * Compare expanded compliance-calendar deadlines against AEAT's modelo map.
 *
 * @param {Array} deadlines - output of expandToDateRange (each has
 *   { date, obligation, notes, nominalDate? }).
 * @param {Map<string, Set<string>>} dateToModelos - AEAT's date -> modelos map.
 * @returns {{ rows: Array, mismatchCount: number }} rows for the printed
 *   table, one per (deadline, modelo) pair checked; skips rows with no
 *   modelo number and rows whose notes mark them "Informational".
 */
export function compareCalendarToAeat(deadlines, dateToModelos) {
  const rows = [];
  let mismatchCount = 0;

  for (const deadline of deadlines) {
    if (/informational/i.test(deadline.notes || '')) continue;
    const modelos = extractModelosFromObligation(deadline.obligation);
    if (modelos.size === 0) continue;

    for (const modelo of modelos) {
      const aeatModelos = dateToModelos.get(deadline.date);
      const ok = Boolean(aeatModelos && aeatModelos.has(modelo));
      const actualDates = ok
        ? [deadline.date]
        : [...dateToModelos.entries()]
            .filter(([, modelosOnDate]) => modelosOnDate.has(modelo))
            .map(([date]) => date)
            .sort();
      if (!ok) mismatchCount += 1;
      rows.push({
        date: deadline.date,
        modelo,
        obligation: deadline.obligation,
        ok,
        actualDates,
      });
    }
  }

  return { rows, mismatchCount };
}
