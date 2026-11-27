import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseComplianceCalendar, expandToDateRange } from '../src/compliance-calendar.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const markdown = readFileSync(path.join(__dirname, 'fixtures', 'sample-calendar.md'), 'utf8');

test('parses the sample calendar without throwing', () => {
  const rules = parseComplianceCalendar(markdown);
  assert.equal(rules.length, 12);
});

test('October 20 carries Modelo 303 Q3, 111 and 115', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-10-01', '2026-10-31');
  const obligations = deadlines.filter((d) => d.date === '2026-10-20').map((d) => d.obligation);
  assert.ok(obligations.some((o) => /Modelo 303/i.test(o) && /Q3/i.test(o)), obligations.join(', '));
  assert.ok(obligations.some((o) => /Modelo 111/i.test(o)), obligations.join(', '));
  assert.ok(obligations.some((o) => /Modelo 115/i.test(o)), obligations.join(', '));
});

test('markdown bold is stripped from obligation text', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-10-01', '2026-10-31');
  for (const d of deadlines) {
    assert.ok(!d.obligation.includes('**'), d.obligation);
  }
});

test('May–June range heading resolves rows by their own date cell month', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-06-01', '2026-06-30');
  assert.ok(deadlines.some((d) => d.date === '2026-06-30' && /general meeting/i.test(d.obligation)));
});

test('August section (no table) does not throw and contributes no rows', () => {
  const rules = parseComplianceCalendar(markdown);
  assert.deepEqual(expandToDateRange(rules, '2026-08-01', '2026-08-31'), []);
});

test('business-day shift: 2027-01-30 (Saturday) moves 303/390/349 to 2027-02-01', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2027-02-01', '2027-02-01');
  assert.equal(deadlines.length, 3);
  for (const d of deadlines) {
    assert.equal(d.nominalDate, '2027-01-30');
  }
});

test('business-day shift: 2026-12-20 (Sunday) moves to 2026-12-21', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-12-21', '2026-12-21');
  assert.ok(deadlines.some((d) => /Modelo 202/i.test(d.obligation) && d.nominalDate === '2026-12-20'));
});

test('business-day shift: 2027-07-25 (Sunday) moves to 2027-07-26', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2027-07-26', '2027-07-26');
  assert.ok(deadlines.some((d) => /Modelo 200/i.test(d.obligation) && d.nominalDate === '2027-07-25'));
});

test('business-day shift: 2026-10-20 (Tuesday) is unchanged (no nominalDate)', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-10-20', '2026-10-20');
  assert.equal(deadlines.length, 3);
  for (const d of deadlines) {
    assert.equal(d.nominalDate, undefined);
  }
});

test('opt-out marker ("no weekend shift" in Notes) is never shifted, even on a weekend', () => {
  const rules = parseComplianceCalendar(markdown);
  // 2026-10-31 is a Saturday.
  const deadlines = expandToDateRange(rules, '2026-10-01', '2026-11-05');
  const oss = deadlines.find((d) => /369/.test(d.obligation));
  assert.ok(oss, JSON.stringify(deadlines));
  assert.equal(oss.date, '2026-10-31');
  assert.equal(oss.nominalDate, undefined);
});

test('expandToDateRange respects the boundary dates inclusively', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-10-20', '2026-10-20');
  assert.ok(deadlines.length > 0);
  assert.ok(deadlines.every((d) => d.date === '2026-10-20'));
});

test('"Monthly (last day)" expands to the last day of every month in range', () => {
  const md = `## Year at a glance

### January

| Date | Obligation | Notes |
|---|---|---|
| Monthly (last day) | Social security contributions | Monthly |
`;
  const deadlines = expandToDateRange(parseComplianceCalendar(md), '2026-03-01', '2026-04-30');
  assert.deepEqual(deadlines.map((d) => d.date), ['2026-03-31', '2026-04-30']);
});

test('the Informational row (Apr 8) is parsed and keeps its notes', () => {
  const rules = parseComplianceCalendar(markdown);
  const deadlines = expandToDateRange(rules, '2026-04-08', '2026-04-08');
  assert.equal(deadlines.length, 1);
  assert.match(deadlines[0].notes, /Informational/);
});
