import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSlugDates,
  extractModelos,
  compareCalendarToAeat,
} from '../src/aeat-calendar.mjs';

test('parseSlugDates: single date', () => {
  assert.deepEqual(parseSlugDates('hasta-20-octubre', 2026), ['2026-10-20']);
});

test('parseSlugDates: "hasta-30-abril-30-abril-junio" resolves to Apr 30 (trailing orphan month ignored)', () => {
  assert.deepEqual(parseSlugDates('hasta-30-abril-30-abril-junio', 2026), ['2026-04-30']);
});

test('parseSlugDates: "8-abril-hasta-30-junio" resolves to two dates', () => {
  assert.deepEqual(parseSlugDates('8-abril-hasta-30-junio', 2026), ['2026-04-08', '2026-06-30']);
});

test('parseSlugDates: "hasta-1-junio-1-junio-junio" resolves to Jun 1 only', () => {
  assert.deepEqual(parseSlugDates('hasta-1-junio-1-junio-junio', 2026), ['2026-06-01']);
});

test('parseSlugDates: multi-date slug with three distinct pairs', () => {
  assert.deepEqual(
    parseSlugDates('desde-1-marzo-hasta-15-marzo-y-1-abril', 2026),
    ['2026-03-01', '2026-03-15', '2026-04-01'],
  );
});

test('extractModelos: comma-separated list "111, 115" catches both', () => {
  const modelos = extractModelos('Retenciones e ingresos a cuenta: 111, 115');
  assert.deepEqual([...modelos].sort(), ['111', '115']);
});

test('extractModelos: does not match an amount like "1.500 €"', () => {
  const modelos = extractModelos('Importe a ingresar: 1.500 €');
  assert.equal(modelos.size, 0);
});

test('extractModelos: does not match a 3-digit percentage like "100%"', () => {
  const modelos = extractModelos('Tipo del 100%');
  assert.equal(modelos.size, 0);
});

test('extractModelos: does not match a 4-digit year', () => {
  const modelos = extractModelos('Cuarto trimestre 2025: 349');
  assert.deepEqual([...modelos], ['349']);
});

test('extractModelos: does not match digits inside a longer decimal like "12.349"', () => {
  const modelos = extractModelos('Importe: 12.349');
  assert.equal(modelos.size, 0);
});

test('compareCalendarToAeat: ok row when modelo matches on the exact date', () => {
  const deadlines = [{ date: '2026-01-30', obligation: 'Modelo 349 (Q4)', notes: '' }];
  const aeatMap = new Map([['2026-01-30', new Set(['349'])]]);
  const { rows, mismatchCount } = compareCalendarToAeat(deadlines, aeatMap);
  assert.equal(mismatchCount, 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ok, true);
  assert.deepEqual(rows[0].actualDates, ['2026-01-30']);
});

test('compareCalendarToAeat: mismatch reports where AEAT actually lists the modelo', () => {
  const deadlines = [{ date: '2026-01-20', obligation: 'Modelo 349 (Q4)', notes: '' }];
  const aeatMap = new Map([
    ['2026-01-20', new Set(['111', '115'])],
    ['2026-01-30', new Set(['349'])],
  ]);
  const { rows, mismatchCount } = compareCalendarToAeat(deadlines, aeatMap);
  assert.equal(mismatchCount, 1);
  assert.equal(rows[0].ok, false);
  assert.deepEqual(rows[0].actualDates, ['2026-01-30']);
});

test('compareCalendarToAeat: skips rows whose notes mark them Informational', () => {
  const deadlines = [
    { date: '2026-04-08', obligation: 'Modelo 100 (Renta campaign opens)', notes: 'Informational only, not a deadline' },
  ];
  const aeatMap = new Map();
  const { rows, mismatchCount } = compareCalendarToAeat(deadlines, aeatMap);
  assert.equal(rows.length, 0);
  assert.equal(mismatchCount, 0);
});

test('compareCalendarToAeat: skips rows with no modelo number', () => {
  const deadlines = [
    { date: '2026-08-31', obligation: 'Annual internal review window', notes: 'Company policy' },
  ];
  const aeatMap = new Map();
  const { rows, mismatchCount } = compareCalendarToAeat(deadlines, aeatMap);
  assert.equal(rows.length, 0);
  assert.equal(mismatchCount, 0);
});
