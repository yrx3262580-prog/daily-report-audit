import {test} from 'node:test';
import assert from 'node:assert/strict';
import {csv,audit} from './audit.mjs';
const h='site_id,report_date,business_date\n';
const o={from:'2024-02-29',to:'2024-03-01',sites:['A','B'],lag:1};
test('BOM, CRLF, quoted comma/newline and escaped quote',()=>assert.deepEqual(csv('\uFEFFa,b\r\n"A,\n""B""",c'),[['a','b'],['A,\n"B"','c']]));
test('malformed quoting rejected',()=>assert.throws(()=>csv('a,"b"c')));
test('next-day date crosses month and leap day',()=>assert.equal(audit(h+'A,2024-03-01,2024-02-29',o).covered,1));
test('duplicate does not improve coverage',()=>{const r=audit(h+'A,2024-03-01,\nA,2024-03-01,',o);assert.equal(r.covered,1);assert.equal(r.counts.duplicate,1);assert.equal(r.counts.missing,3);});
test('wrong declared business date does not count as covered',()=>{const r=audit(h+'A,2024-03-01,2024-03-01',o);assert.equal(r.counts.date_mismatch,1);assert.equal(r.covered,0);});
test('invalid calendar date, unknown site and outside-range separately flagged',()=>{const r=audit(h+'A,2024-02-30,\nC,2024-03-01,\nB,2024-03-03,',o);assert.equal(r.counts.invalid,1);assert.equal(r.counts.unexpected_site,1);assert.equal(r.counts.outside_range,1);});
test('header-only report exposes all missing observations',()=>assert.equal(audit(h,o).counts.missing,4));
test('missing columns or impossible dates are usage errors',()=>{assert.throws(()=>audit('anything',o));assert.throws(()=>audit(h,{...o,from:'2025-02-29'}));});
test('clean report returns no issues',()=>assert.equal(audit(h+'A,2024-03-01,\nA,2024-03-02,\nB,2024-03-01,\nB,2024-03-02,',o).issues.length,0));

import { issuesCsv, VERSION } from './audit.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const full = h + [
  'A,2024-03-01,2024-02-29',
  'A,2024-03-02,2024-03-01',
  'B,2024-03-01,2024-02-29',
  'B,2024-03-02,2024-03-01'
].join('\n') + '\n';
const schedule = 'site_id,business_date,lag\nA,2024-02-29,1\nA,2024-03-01,1\nB,2024-03-01,0\n';
const scheduled = {from:o.from,to:o.to,schedule,lag:1};
const cliPath = fileURLToPath(new URL('./audit.mjs',import.meta.url));
const run = (args, options={}) => spawnSync(process.execPath, [cliPath, ...args], {encoding:'utf8', ...options});

test('regression: delimiter-only record is invalid, not dropped or zero-filled',()=>{
  const result=audit(full+',,\n',o);
  assert.equal(result.inputRecords,5);
  assert.equal(result.covered,4);
  assert.equal(result.counts.invalid,1);
  assert.equal(result.issues[0].line,6);
});
test('genuinely blank lines ignored, quoted-empty CSV record preserved',()=>{
  assert.deepEqual(csv('a,b\n\n"",\n\r\n'),[['a','b'],['','']]);
  const r=audit(full+'\n""\n',o);
  assert.equal(r.inputRecords,5);
  assert.equal(r.issues[0].line,7);
});
test('logical record and physical line remain distinct with embedded CRLF',()=>{
  const r=audit('site_id,report_date,business_date,note\r\n\r\nA,2024-03-01,2024-02-29,"x\r\ny"\r\nA,2024-03-02,2024-03-01,here\r\n,,,\r\n',o);
  assert.equal(r.inputRecords,3);
  const bad=r.issues.find(x=>x.type==='invalid');
  assert.deepEqual([bad.record,bad.line],[4,6]);
});
test('empty and repeated header names after trimming are rejected',()=>{
  assert.throws(()=>audit('site_id,report_date, \n',o));
  assert.throws(()=>audit('site_id,report_date, report_date\n',o));
});
test('explicit field mapping handles Chinese export and trimmed headers',()=>{
  const columns={site_id:'站点',report_date:'生成日',business_date:'经营日'};
  const r=audit('\uFEFF站点, 生成日 ,经营日\nA,2024-03-01,2024-02-29\n',{...o,columns});
  assert.equal(r.covered,1);
  assert.equal(r.counts.missing,3);
});
test('optional business date ignored only on explicit null mapping',()=>{
  const r=audit(h+'A,2024-03-01,incorrect',{...o,columns:{business_date:null}});
  assert.equal(r.covered,1);
  assert.equal(r.counts.date_mismatch,0);
});
test('explicitly mapped missing, duplicate or unknown columns rejected',()=>{
  assert.throws(()=>audit(full,{...o,columns:{business_date:'does_not_exist'}}));
  assert.throws(()=>audit(full,{...o,columns:{site_id:'report_date'}}));
  assert.throws(()=>audit(full,{...o,columns:{typo:'note'}}));
});
test('site/date schedule with different per-site lag and documented holiday',()=>{
  const r=audit(h+'A,2024-03-01,2024-02-29\nA,2024-03-02,2024-03-01\nB,2024-03-01,2024-03-01\n',scheduled);
  assert.equal(r.expectedCount,3);
  assert.equal(r.covered,3);
  assert.equal(r.mode,'schedule');
  assert.equal(r.issues.length,0);
});
test('report on an unscheduled business date is visible, not coverage',()=>{
  const r=audit(h+'B,2024-02-29,2024-02-29\n',scheduled);
  assert.equal(r.covered,0);
  assert.equal(r.counts.unexpected_date,1);
  assert.equal(r.counts.missing,3);
});
test('schedule distinguishes missing, invalid, unknown-site and outside-range',()=>{
  const r=audit(h+'C,2024-03-02,2024-03-01\nA,2024-03-04,2024-03-03\nB,broken,\n',scheduled);
  assert.equal(r.counts.missing,3);
  assert.equal(r.counts.invalid,1);
  assert.equal(r.counts.unexpected_site,1);
  assert.equal(r.counts.outside_range,1);
});
test('invalid schedule and ambiguous site-lag are rejected',()=>{
  assert.throws(()=>audit(full,{...scheduled,schedule:schedule+'A,2024-02-29,1\n'}),/Duplicate/);
  assert.throws(()=>audit(full,{...scheduled,schedule:'site_id,business_date,lag\nA,2024-02-29,0\nA,2024-03-01,1\n'}),/Conflicting/);
  assert.throws(()=>audit(full,{...scheduled,schedule:'site_id,business_date\nA,2024-03-02\n'}));
  assert.throws(()=>audit(full,{...scheduled,schedule:'site_id,business_date\n'}));
  assert.throws(()=>audit(full,{...scheduled,sites:['A']}));
});
test('explicit zero-order report covers the date; absent report still missing',()=>{
  const r=audit('site_id,report_date,orders\nA,2024-03-01,0\n',o);
  assert.equal(r.covered,1);
  assert.equal(r.counts.missing,3);
});
test('year boundary with next-day reporting',()=>{
  const r=audit(h+'A,2027-01-01,2026-12-31\nA,2027-01-02,2027-01-01\n',{from:'2026-12-31',to:'2027-01-01',sites:['A'],lag:1});
  assert.equal(r.issues.length,0);
  assert.equal(r.covered,2);
});
test('valid date arithmetic cannot cross outside supported years',()=>{
  const q={from:'0001-01-01',to:'0001-01-02',sites:['A'],lag:1};
  assert.equal(audit(h+'A,0001-01-01,\n',q).counts.invalid,1);
  assert.throws(()=>audit(h,{from:'9999-12-31',to:'9999-12-31',sites:['A'],lag:1}));
});
test('duplicate mismatch is never used to complete coverage',()=>{
  const r=audit(h+'A,2024-03-01,2024-03-01\nA,2024-03-01,2024-03-01\n',o);
  assert.equal(r.covered,0);
  assert.equal(r.counts.duplicate,1);
  assert.equal(r.counts.date_mismatch,2);
  assert.equal(r.counts.missing,4);
});
test('CSV issues report quotes delimiters, neutralizes formulas and retains UTF-8',()=>{
  const r={issues:[{type:'invalid',record:2,line:3,site:'=1+1',reportDate:'a,"b"',declared:' 中文 '}]};
  const rows=csv(issuesCsv(r));
  assert.equal(rows.length,2);
  assert.equal(rows[1][3],"'=1+1");
  assert.equal(rows[1][4],'a,"b"');
  assert.equal(rows[1][6],' 中文 ');
  assert.equal(csv(issuesCsv({issues:[]})).length,1);
});
test('small expected grids reconcile across deterministic missing and duplicate cases',()=>{
  const sites=['A','B','C'], from='2024-03-01',to='2024-03-03';
  const combinations=sites.flatMap(s=>[1,2,3].map(d=>s+',2024-03-0'+d+','));
  for(let mask=0;mask<512;mask++){
    const kept=combinations.filter((_,i)=>mask&(1<<i));
    const duplicate=kept.length?[...kept,kept[0]]:kept;
    const r=audit(h+duplicate.join('\n'),{from,to,sites});
    assert.equal(r.covered,kept.length);
    assert.equal(r.counts.missing,9-kept.length);
    assert.equal(r.counts.duplicate,kept.length?1:0);
  }
});
test('CLI: existing example retains expected exit code and counts',()=>{
  const example=fileURLToPath(new URL('./example.csv',import.meta.url));
  const before=fs.readFileSync(example);
  const r=run([example,'--from',o.from,'--to',o.to,'--sites','A,B','--lag','1']);
  assert.equal(r.status,1,r.stderr);
  const j=JSON.parse(r.stdout);
  assert.equal(j.covered,2);
  assert.equal(j.counts.missing,2);
  assert.equal(j.counts.duplicate,1);
  assert.equal(j.counts.date_mismatch,1);
  assert.equal(j.inputRecords,4);
  assert.deepEqual(fs.readFileSync(example),before);
});
test('CLI: clean, invalid UTF-8, malformed input, output format and usage', t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daily-report-audit-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const f=path.join(dir,'完整.csv'),bad=path.join(dir,'bad.csv');
  fs.writeFileSync(f,full);
  const args=[f,'--from',o.from,'--to',o.to,'--sites','A,B','--lag','1'];
  const clean=run(args);
  assert.equal(clean.status,0,clean.stderr);
  assert.equal(JSON.parse(clean.stdout).issues.length,0);
  fs.writeFileSync(bad,Buffer.from([0xC3,0x28]));
  const invalid=run([bad,...args.slice(1)]);
  assert.equal(invalid.status,2);
  assert.match(invalid.stderr,/UTF-8/);
  assert.equal(invalid.stdout,'');
  const csvOut=run([...args,'--format','csv']);
  assert.equal(csvOut.status,0,csvOut.stderr);
  assert.equal(csv(csvOut.stdout).length,1);
  assert.equal(run([...args,'--lag','0']).status,2);
  assert.equal(run([...args.slice(0,-1),'']).status,2);
  assert.equal(run([...args.slice(0,-1),'2.5']).status,2);
  assert.equal(run([...args,'--format','html']).status,2);
  assert.equal(run(['--help']).status,0);
  assert.equal(run(['--version']).stdout.trim(),VERSION);
  assert.equal(run([]).status,2);
  assert.equal(fs.readFileSync(f,'utf8'),full);
});
test('CLI: mapping and schedule example produce one missed and one bad date',()=>{
  const e=name=>fileURLToPath(new URL('./examples/'+name,import.meta.url));
  const args=[e('custom-reports.csv'),'--from','2026-01-05','--to','2026-01-07','--schedule',e('schedule.csv'),'--columns',e('columns.json')];
  const r=run(args);
  assert.equal(r.status,1,r.stderr);
  const j=JSON.parse(r.stdout);
  assert.equal(j.expectedCount,4);
  assert.equal(j.covered,3);
  assert.equal(j.counts.missing,1);
  assert.equal(j.counts.date_mismatch,1);
  assert.equal(j.counts.unexpected_date,1);
  const c=run([...args,'--format','csv']);
  assert.equal(c.status,1);
  assert.equal(csv(c.stdout).length,4);
});
test('CLI: POSIX executable symlink as used by npm bin', {skip:process.platform==='win32'}, t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daily-report-audit-bin-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const link=path.join(dir,'daily-report-audit');
  fs.symlinkSync(cliPath,link);
  const r=spawnSync(process.execPath,[link,'--version'],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stdout.trim(),VERSION);
});
