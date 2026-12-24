#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { TextDecoder } from 'node:util';

export const VERSION = '0.2.0';
const DAY_MS = 86400000;
const MAX_COMBINATIONS = 100000;
const ORIGINAL_TYPES = ['invalid', 'duplicate', 'unexpected_site', 'outside_range', 'date_mismatch', 'missing'];
const DEFAULT_COLUMNS = { site_id: 'site_id', report_date: 'report_date', business_date: 'business_date' };

// Track physical lines as well as logical CSV records. Skip genuinely blank
// lines, but preserve delimiter-only and quoted-empty records for validation.
function parseRecords(text) {
  if (typeof text !== 'string') throw Error('CSV must be text / CSV 必须为文本');
  text = text.replace(/^\uFEFF/, '');
  const records = [];
  let row = [], value = '', state = 0, started = false, physicalLine = 1, firstLine = 1;
  function endField() { row.push(value); value = ''; state = 0; }
  function endRecord() {
    if (started || row.length || value || state) {
      endField();
      records.push({ fields: row, record: records.length + 1, line: firstLine });
    }
    row = []; value = ''; state = 0; started = false;
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 1) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') state = 2;
      else {
        value += c;
        if (c === '\r') {
          if (text[i + 1] === '\n') { value += '\n'; i++; }
          physicalLine++;
        } else if (c === '\n') physicalLine++;
      }
    } else if (c === ',') {
      started = true; endField();
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRecord(); physicalLine++; firstLine = physicalLine;
    } else if (state === 2) {
      throw Error('Invalid character after quoted field at line ' + physicalLine + ' / 引号字段结束后只能是逗号或换行');
    } else if (c === '"') {
      if (value) throw Error('Unescaped quote at line ' + physicalLine + ' / 字段中的引号未转义');
      started = true; state = 1;
    } else {
      started = true; value += c;
    }
  }
  if (state === 1) throw Error('Unclosed CSV quote at line ' + firstLine + ' / CSV 引号未闭合');
  endRecord();
  return records;
}
export function csv(text) { return parseRecords(text).map(x => x.fields); }

const isoDay = n => {
  const d = new Date(n * DAY_MS);
  if (Number.isNaN(d.getTime())) return null;
  const iso = d.toISOString();
  return /^\d{4}-\d{2}-\d{2}T/.test(iso) && !iso.startsWith('0000-') ? iso.slice(0, 10) : null;
};
const day = s => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const n = Date.parse(s) / DAY_MS;
  return Number.isInteger(n) && isoDay(n) === s ? n : NaN;
};
const pair = (site, n) => JSON.stringify([site, n]);
function validateLag(lag) {
  if (!Number.isInteger(lag) || lag < 0 || lag > 30)
    throw Error('Report lag must be an integer from 0 to 30 / 出报滞后须为 0–30 天的整数');
  return lag;
}
function parseLag(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim()))
    throw Error('Report lag must be an integer from 0 to 30 / 出报滞后须为 0–30 天的整数');
  return validateLag(Number(value));
}
function readTable(source, label) {
  const [header, ...rows] = parseRecords(source);
  const h = header?.fields.map(x => x.trim());
  if (!h || h.some(x => !x) || new Set(h).size !== h.length)
    throw Error(label + ': header names must be nonempty and unique / 表头必须非空且唯一');
  return { h, rows };
}

function columnIndexes(h, mapping) {
  if (mapping !== undefined &&
      (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)))
    throw Error('Column mapping must be a JSON object / 字段映射必须为 JSON 对象');
  const cols = { ...DEFAULT_COLUMNS };
  for (const [key, v] of Object.entries(mapping ?? {})) {
    if (!Object.hasOwn(DEFAULT_COLUMNS, key) || (v === null && key !== 'business_date') ||
        (v !== null && (typeof v !== 'string' || !v.trim())))
      throw Error('Invalid column mapping: ' + key + ' / 无效字段映射');
    cols[key] = v === null ? null : v.trim();
  }
  const names = Object.values(cols).filter(v => v !== null);
  if (new Set(names).size !== names.length) throw Error('Column mapping uses the same column twice / 字段映射重复');
  const site = h.indexOf(cols.site_id), report = h.indexOf(cols.report_date);
  const business = cols.business_date === null ? -1 : h.indexOf(cols.business_date);
  if (site < 0 || report < 0 || (Object.hasOwn(mapping ?? {}, 'business_date') && cols.business_date !== null && business < 0))
    throw Error('Missing mapped CSV column(s): ' + names.filter(n => !h.includes(n)).join(', ') + ' / CSV 缺少必要列');
  return { site, report, business };
}

// Schedule mode receives explicit expected combinations; the optional lag
// column can override the default, but must be consistent within each site.
function expectedPairs({ sites, schedule, lo, hi, lag }) {
  const wanted = new Set(), siteLags = new Map(), expectedRows = [];
  const add = (site, businessDay) => {
    const k = pair(site, businessDay);
    if (wanted.has(k)) throw Error('Duplicate expected schedule entry: ' + site + ' ' + isoDay(businessDay));
    if (wanted.size === MAX_COMBINATIONS) throw Error('Expected pairs exceed ' + MAX_COMBINATIONS + ' / 预期站点与日期组合超限');
    wanted.add(k); expectedRows.push({ site, businessDay });
  };
  if (schedule !== undefined) {
    if (sites !== undefined) throw Error('Use either --sites or --schedule, not both / 请选择一种应报范围');
    const { h, rows } = readTable(schedule, 'Schedule');
    const si = h.indexOf('site_id'), di = h.indexOf('business_date'), li = h.indexOf('lag');
    if (si < 0 || di < 0) throw Error('Schedule requires site_id and business_date / 应报表缺少必要列');
    if (rows.length === 0) throw Error('Schedule must specify at least one expected report / 应报表至少需要一条记录');
    for (const { fields: r, line } of rows) {
      const site = r[si]?.trim(), b = day(r[di]?.trim());
      if (r.length !== h.length || !site || !Number.isInteger(b) || b < lo || b > hi)
        throw Error('Invalid expected schedule at line ' + line + ' (check site and date range) / 无效应报记录');
      const l = li >= 0 && r[li].trim() !== '' ? parseLag(r[li]) : lag;
      if (!isoDay(b + l)) throw Error('Expected report date outside supported calendar at line ' + line);
      if (siteLags.has(site) && siteLags.get(site) !== l)
        throw Error('Conflicting report lags for site ' + site + ' at line ' + line + ' / 同一站点滞后天数不一致');
      siteLags.set(site, l); add(site, b);
    }
  } else {
    if (!Array.isArray(sites) || sites.length === 0 || sites.some(s => typeof s !== 'string' || !s.trim()))
      throw Error('At least one expected site is required / 至少需要一个预期站点');
    const unique = new Set(sites.map(s => s.trim()));
    if (unique.size * (hi - lo + 1) > MAX_COMBINATIONS)
      throw Error('Expected pairs exceed ' + MAX_COMBINATIONS + ' / 预期站点与日期组合超限');
    if (!isoDay(hi + lag)) throw Error('Expected report date outside supported calendar');
    for (const site of unique) {
      siteLags.set(site, lag);
      for (let b = lo; b <= hi; b++) add(site, b);
    }
  }
  return { wanted, siteLags, expectedRows };
}

export function audit(source, { from, to, sites, lag = 0, schedule, columns } = {}) {
  const lo = day(from), hi = day(to);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi || hi - lo > 365)
    throw Error('Specify valid inclusive dates (at most 366 days) / 请指定有效的起止日期（最多 366 日）');
  validateLag(lag);
  const { wanted, siteLags, expectedRows } = expectedPairs({ sites, schedule, lo, hi, lag });
  const { h, rows } = readTable(source, 'CSV');
  const ix = columnIndexes(h, columns);
  const issues = [], seen = new Set(), covered = new Set();
  const counts = Object.fromEntries(ORIGINAL_TYPES.map(t => [t, 0]));
  if (schedule !== undefined) counts.unexpected_date = 0;
  function recordIssue(issue) { issues.push(issue); counts[issue.type]++; }
  for (const { fields: r, record, line } of rows) {
    const site = r[ix.site]?.trim() ?? '', date = r[ix.report]?.trim() ?? '';
    const reportDay = day(date);
    const b = reportDay - (siteLags.get(site) ?? lag);
    const businessDate = isoDay(b);
    if (r.length !== h.length || !site || !Number.isInteger(reportDay) || !businessDate) {
      recordIssue({ type: 'invalid', record, line, site, reportDate: date }); continue;
    }
    const key = pair(site, b), declared = r[ix.business]?.trim();
    const knownSite = siteLags.has(site), inRange = b >= lo && b <= hi;
    if (seen.has(key)) recordIssue({ type: 'duplicate', record, line, site, businessDate });
    seen.add(key);
    if (!knownSite) recordIssue({ type: 'unexpected_site', record, line, site, businessDate });
    if (!inRange) recordIssue({ type: 'outside_range', record, line, site, businessDate });
    if (schedule !== undefined && knownSite && inRange && !wanted.has(key))
      recordIssue({ type: 'unexpected_date', record, line, site, businessDate });
    if (declared && declared !== businessDate)
      recordIssue({ type: 'date_mismatch', record, line, site, reportDate: date, businessDate, declared });
    else if (wanted.has(key)) covered.add(key);
  }
  for (const { site, businessDay } of expectedRows) {
    if (!covered.has(pair(site, businessDay)))
      recordIssue({ type: 'missing', site, businessDate: isoDay(businessDay) });
  }
  const result = { from, to, lag, inputRecords: rows.length, expectedCount: wanted.size, covered: covered.size, counts, issues };
  if (schedule !== undefined) result.mode = 'schedule';
  return result;
}

const ISSUE_COLUMNS = ['type', 'record', 'line', 'site', 'reportDate', 'businessDate', 'declared'];
function csvCell(v) {
  if (v === undefined || v === null) return '';
  let s = String(v);
  // Protect exported untrusted text from spreadsheet formula evaluation.
  // The JSON report retains the exact original values for machine use.
  if (typeof v === 'string' && (/^[\s]*[=+\-@]/u.test(s) || /^[\t\r\n]/.test(s))) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
export function issuesCsv(result) {
  return '\uFEFF' + [ISSUE_COLUMNS.join(','), ...result.issues.map(x =>
    ISSUE_COLUMNS.map(k => csvCell(x[k])).join(','))].join('\r\n') + '\r\n';
}
const HELP = [
  'Daily Report Audit v' + VERSION + ' — offline CSV report validation',
  'node audit.mjs FILE --from YYYY-MM-DD --to YYYY-MM-DD --sites A,B [--lag 0]',
  'node audit.mjs FILE --from YYYY-MM-DD --to YYYY-MM-DD --schedule EXPECTED.csv [--lag 0]',
  'Optional: --columns MAPPING.json --format json|csv',
  'Exit: 0 clean, 1 audit issues, 2 input/usage error. Source files are not changed.',
  'Use --help or --version. See README.md or README.zh-CN.md for examples.'
].join('\n');

function readUtf8(file) {
  const buf = fs.readFileSync(file);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { throw Error('File is not valid UTF-8: ' + file + ' / 文件不是有效的 UTF-8'); }
}
export function main(args) {
  if (args.length === 1 && args[0] === '--help') { console.log(HELP); return 0; }
  if (args.length === 1 && args[0] === '--version') { console.log(VERSION); return 0; }
  const [file, ...rest] = args;
  if (!file || file.startsWith('--') || rest.length % 2)
    throw Error('Invalid command format; see --help / 命令格式不正确');
  const o = Object.create(null);
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i];
    if (!['--from','--to','--sites','--lag','--schedule','--columns','--format'].includes(k) ||
        Object.hasOwn(o,k) || !rest[i+1] || rest[i+1].startsWith('--'))
      throw Error('Invalid, missing or duplicate argument: ' + k + ' / 无效或重复参数');
    o[k] = rest[i+1];
  }
  const format = o['--format'] ?? 'json';
  if (!['json', 'csv'].includes(format)) throw Error('Use --format json or csv / 无效输出格式');
  const result = audit(readUtf8(file), {
    from: o['--from'], to: o['--to'], lag: o['--lag'] === undefined ? 0 : parseLag(o['--lag']),
    sites: o['--sites']?.split(','),
    schedule: o['--schedule'] === undefined ? undefined : readUtf8(o['--schedule']),
    columns: o['--columns'] === undefined ? undefined : JSON.parse(readUtf8(o['--columns']))
  });
  process.stdout.write(format === 'csv' ? issuesCsv(result) : JSON.stringify(result, null, 2) + '\n');
  return result.issues.length ? 1 : 0;
}
if (process.argv[1]) {
  // npm-created POSIX symlinks and Windows shims both invoke the same file.
  let invoked;
  try { invoked = pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch {}
  if (import.meta.url === invoked) {
    try { process.exitCode = main(process.argv.slice(2)); }
    catch (e) { console.error(e.message); process.exitCode = 2; }
  }
}
