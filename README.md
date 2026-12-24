# Daily Report Audit · 运营日报校验工具

[简体中文使用说明](README.zh-CN.md) · [Change log](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

A small, dependency-free offline tool for validating exported daily-report CSVs before aggregation. It checks whether every expected site and business date has a usable report and identifies duplicates, date mismatches and malformed records. A missing report is **not** a zero-valued business outcome.

No network requests, telemetry, source-file changes or account credentials are required. All repository fixtures are fictional.

## Quick start

1. Download or clone this repository.
2. Install Node.js 20 or later (a supported LTS version is recommended).
3. In the extracted repository directory:

```sh
node audit.mjs example.csv --from 2024-02-29 --to 2024-03-01 --sites A,B --lag 1
```

The synthetic example intentionally returns exit code **1**. It expects 4 site/date combinations and covers 2, with 1 duplicate, 1 business-date mismatch and 2 missing combinations. The mismatch row cannot count as valid coverage. The source CSV is unchanged.

Run `node audit.mjs --help` or `node audit.mjs --version`. No npm install is needed.
For a local command, optionally run `npm install -g .` from the repository directory and replace `node audit.mjs` with `daily-report-audit`. This package is not published to the npm registry.
If your environment restricts global installation, use Node directly.

## 1. Simple calendar: every site reports every date

The input must be well-formed UTF-8 CSV, with a header and these columns:

| Column | Meaning | Required |
| --- | --- | --- |
| `site_id` | Stable site identifier (text; leading zeroes preserved) | yes |
| `report_date` | Date the report was produced, YYYY-MM-DD | yes |
| `business_date` | Business date asserted by the source, when available | no |

Other fields are not audited; an explicit report with a quantity of 0 is present, not missing. Change column names with an explicit mapping as described below. UTF-8 BOM, LF, CRLF, quoted commas, embedded newlines and escaped quotes are supported.

- `--from`, `--to` specify **inclusive business dates**, not publication dates.
- `--sites A,B` lists all expected sites, including sites missing completely.
- `--lag 1` means the next calendar day's report covers the previous business day; use `--lag 0` (default) when reports are produced on the business date.

For example, March 1 may represent February 29. Share neither your real source CSV nor its audit output publicly if it contains internal data.

## 2. Explicit schedule: different operating dates and report lags

Use `--schedule` instead of `--sites` when sites do not report on every date. Provide a UTF-8 CSV of **expected site/business-date pairs**, with optional `lag`:

```csv
site_id,business_date,lag
A01,2026-01-05,1
A01,2026-01-06,1
B02,2026-01-05,0
B02,2026-01-07,0
```

Only the listed pairs are required; for example, B02 is not expected on January 6. This is useful for paused operations, non-reporting days or differing site schedules. The schedule must come from an independent expectation, not from the rows you are auditing. Otherwise wholly missing reports cannot be found. An omitted/blank schedule lag uses the global default; a site's lag must be consistent across its rows. If a site changes lag during the selected interval, run separate ranges with the corresponding rules.

For a non-standard input header use a JSON mapping; it names source columns rather than guessing them:

```json
{"site_id":"站点","report_date":"生成日期","business_date":"经营日期"}
```

Set `business_date` to null only when you intend to ignore that optional source assertion. Unmapped columns retain their default names; explicitly mapped names must exist.

Run the bundled synthetic calendar and mapping:

```sh
node audit.mjs examples/custom-reports.csv --from 2026-01-05 --to 2026-01-07 --schedule examples/schedule.csv --columns examples/columns.json
```

Expected: 5 input records, 4 expected pairs, 3 covered; 1 missing, 1 date mismatch, and 1 unexpected date. No real organization's data or schema is present.

## 3. Use the results

The default output is JSON, with `inputRecords`, `expectedCount`, `covered`, `counts` and the individual `issues`:

| Issue type | Meaning |
| --- | --- |
| `invalid` | Malformed record, wrong field count, blank site or invalid date |
| `duplicate` | Additional record for the same site and computed business date |
| `unexpected_site` | Site not present in the expected scope |
| `outside_range` | Computed business date outside the requested interval |
| `date_mismatch` | Declared business date disagrees with the computed one |
| `missing` | Expected site/date pair has no admissible matching report |
| `unexpected_date` | For schedule mode only, known-site report on an unlisted business date |

One record can trigger multiple issue types; do not add these counts to infer the number of distinct bad records. `record` is the logical CSV record number (the header is 1; purely empty lines are ignored), and `line` is the first physical file line of that record. Missing records have no source row. A duplicate never increases coverage, and a date mismatch never supplies coverage. For unknown sites, the global lag is used only to describe the unexpected row.

For a machine-readable audit result:

```sh
node audit.mjs example.csv --from 2024-02-29 --to 2024-03-01 --sites A,B --lag 1 > result.json
```

To produce a UTF-8 CSV of issue details suitable for reviewing in spreadsheets, add `--format csv`. The CSV is written with a BOM and CRLF. It contains issue rows, not the aggregate JSON summary. Potential spreadsheet formula text is prefixed with an apostrophe; use JSON if exact raw field values are needed. For exact UTF-8 output under traditional Windows PowerShell, use Command Prompt for redirection or set an explicitly UTF-8 output encoding.

Exit codes: **0** clean report; **1** audit issues found; **2** invalid command, unreadable or malformed input, or configuration error. A parser/configuration error writes a message to stderr, not a successful empty result.

## Tests and boundaries

```sh
npm test
# or
node --test audit.test.mjs
```

CI configuration runs tests and checks package contents across Linux, Windows and macOS. See the [Actions tab](https://github.com/yrx3262580-prog/daily-report-audit/actions) for actual run status, not just configured checks.

Dates use calendar-day arithmetic, not the host's local time zone. Maximum supported range is 366 inclusive days and 100,000 expected site/date combinations; lag is an integer from 0 to 30. Input is processed in memory; use local resources appropriate to file size. The tool does not silently assume holiday schedules, stopped sites, amounts or business validity. It cannot verify approval status, financial totals, reporting timeliness within a day, or whether a zero-value report is truthful.

## Privacy and contributions

CSV is read locally and never modified. Output may contain identifiers from your input; do not share confidential data. Please report reproducible issues with synthetic/minimal input and expected vs actual output. See [CONTRIBUTING.md](CONTRIBUTING.md).

License: [MIT](LICENSE).
