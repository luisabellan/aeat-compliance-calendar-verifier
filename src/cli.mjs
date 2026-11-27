#!/usr/bin/env node
/**
 * Checks every dated row of a Markdown compliance calendar against AEAT's
 * official "Calendario del contribuyente".
 *
 * Usage:
 *   aeat-compliance-calendar-verifier --calendar path/to/calendar.md [--year 2026]
 *
 * With no --year, checks the current year AND next year.
 * Exits 1 on any mismatch, or on a network/parse error for a year whose AEAT
 * calendar is already published. If a year's calendar isn't published yet
 * (index 404s, or no month yields any links), prints a notice and treats
 * that year as a pass.
 */

import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { loadComplianceCalendar, expandToDateRange } from './compliance-calendar.mjs';
import { buildAeatModeloMap, compareCalendarToAeat } from './aeat-calendar.mjs';

export function parseArgs(argv) {
  const args = { years: null, calendarPath: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--year') {
      const value = Number(argv[i + 1]);
      if (!Number.isInteger(value)) {
        throw new Error(`--year requires an integer, got: ${argv[i + 1]}`);
      }
      args.years = [value];
      i += 1;
    } else if (argv[i] === '--calendar') {
      args.calendarPath = argv[i + 1];
      i += 1;
    }
  }
  if (!args.calendarPath) {
    throw new Error('--calendar <path> is required');
  }
  if (!args.years) {
    const currentYear = new Date().getUTCFullYear();
    args.years = [currentYear, currentYear + 1];
  }
  return args;
}

function printTable(rows) {
  if (rows.length === 0) {
    console.log('(no dated, modelo-bearing rows to check)');
    return;
  }
  const header = ['Date', 'Modelo', 'Obligation', 'Status', 'AEAT dates'];
  console.log(header.join(' | '));
  for (const row of rows) {
    const status = row.ok ? 'ok' : 'MISMATCH';
    const aeatDates = row.actualDates.length > 0 ? row.actualDates.join(', ') : '(not found anywhere)';
    console.log([row.date, row.modelo, row.obligation, status, aeatDates].join(' | '));
  }
}

export async function verifyYear(year, calendarPath) {
  const { published, dateToModelos } = await buildAeatModeloMap(year);
  if (!published) {
    console.log(`AEAT ${year} calendar not published yet`);
    return { ok: true };
  }

  const rules = loadComplianceCalendar(calendarPath);
  const deadlines = expandToDateRange(rules, `${year}-01-01`, `${year}-12-31`);
  const { rows, mismatchCount } = compareCalendarToAeat(deadlines, dateToModelos);

  console.log(`\n=== ${year} ===`);
  printTable(rows);

  if (mismatchCount > 0) {
    console.log(`\n${year}: ${mismatchCount} mismatch(es) found.`);
    return { ok: false };
  }
  console.log(`\n${year}: all ${rows.length} checked (date, modelo) pairs match AEAT.`);
  return { ok: true };
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  const { years, calendarPath } = parsed;
  let allOk = true;
  for (const year of years) {
    try {
      const { ok } = await verifyYear(year, calendarPath);
      if (!ok) allOk = false;
    } catch (err) {
      console.error(`Error verifying ${year}: ${err.stack || err.message}`);
      allOk = false;
    }
  }
  process.exit(allOk ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
