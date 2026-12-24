# Change log

## 0.2.0 — 2026-12-24

- Fix silently discarded delimiter-only and quoted-empty records. Genuinely blank lines are still ignored.
- Track source physical line numbers and report invalid UTF-8 and malformed CSV distinctly.
- Accept explicit expected site/date schedules, including different reporting lags by site, and distinguish unexpected operating dates.
- Accept explicit JSON field-name mappings for different CSV exporters.
- Export optional spreadsheet-safe UTF-8 CSV issue details, while retaining JSON as the default.
- Preserve the original command, six original issue categories in simple-calendar mode, and exit-code convention.
- Add a local CLI package, runnable examples, expanded regression/CLI tests, a cross-platform CI configuration and bilingual documentation.

## Initial public implementation — 2026-12-18

- Offline CSV validation for expected daily reports, duplicates and date mismatches, with MIT licensing, one synthetic sample and nine tests.
