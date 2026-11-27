# aeat-compliance-calendar-verifier

Checks a Markdown compliance calendar of Spanish tax deadlines against AEAT's official [Calendario del contribuyente](https://sede.agenciatributaria.gob.es/Sede/ayuda/calendario-contribuyente.html). No dependencies, Node 20+, ES modules.

## What it checks

For each dated row that names a modelo (a 3-digit tax form number such as `303` or `349`), the tool expands the row to concrete dates for the year, applies business-day shifting, and confirms AEAT lists that modelo on that exact date. A mismatch prints the date(s) where AEAT does list the modelo. Rows marked "Informational" in Notes, and rows with no modelo number, are skipped.

If a year's AEAT calendar is not published yet, the tool says so and counts that year as a pass.

Limits:

- The holiday list is Spain-national only (nine fixed holidays). Movable, regional and local holidays are not modelled.
- It reads AEAT's public website, so a change in the site's layout can break parsing. Not tax advice; always confirm with AEAT or your advisor.

## Run

```sh
node src/cli.mjs --calendar path/to/calendar.md [--year 2026]
```

`--calendar` is required. Without `--year` it checks the current year and the next. Exit code: 0 all match, 1 mismatch or error, 2 bad arguments.

```sh
npm test
```

Tests use `node:test` and make no network calls.

## Calendar file format

See `test/fixtures/sample-calendar.md`. A `## Year at a glance` section with one `### <Month>` heading per block (ranges like `### May–June` are fine), each with an optional table:

```md
| Date | Obligation | Notes |
|---|---|---|
| **Oct 20** | **Modelo 303 (Q3 VAT)** | Quarterly |
| Oct 31 | Modelo 369 (OSS) | Quarterly, no weekend shift |
```

- Date: `Oct 20`, `**Oct 20**`, or `Monthly (last day)`.
- Notes containing `no weekend shift` opt the row out of business-day shifting.
- Notes containing `Informational` exclude the row from the AEAT check.

## Licence

MIT, Luis Abellán.

---

## Resumen en español

Comprueba un calendario de obligaciones fiscales en Markdown contra el Calendario del contribuyente de la AEAT. Para cada fila con fecha y número de modelo, aplica el desplazamiento a día hábil y verifica que la AEAT publique ese modelo en esa fecha; si no coincide, muestra la fecha que sí figura.

Uso: `node src/cli.mjs --calendar ruta/calendario.md [--year 2026]` (`--calendar` es obligatorio). Formato: ver `test/fixtures/sample-calendar.md`. Los festivos modelados son solo los nacionales fijos; no son asesoramiento fiscal.
