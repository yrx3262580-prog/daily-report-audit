import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function csv(text) {
  const rows=[]; let row=[], value='', state=0;
  const field=()=>{row.push(value);value='';state=0;};
  const line=()=>{field();if(row.some(Boolean)) rows.push(row);row=[];};
  text=text.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(state===1){
      if(c==='"'&&text[i+1]==='"'){value+='"';i++;}
      else if(c==='"') state=2;
      else value+=c;
    } else if(c===',') field();
    else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;line();}
    else if(state===2) throw Error('引号字段结束后只能是逗号或换行');
    else if(c==='"'){if(value) throw Error('字段中的引号未转义');state=1;}
    else value+=c;
  }
  if(state===1) throw Error('CSV 引号未闭合');
  if(row.length||value||state) line();
  return rows;
}
const stamp = 86400000;
const dateOf = n => new Date(n*stamp).toISOString().slice(0,10);
const day = s => {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const n=Date.parse(s)/stamp;
  return Number.isInteger(n)&&dateOf(n)===s ? n : NaN;
};
export function audit(source,{from,to,sites,lag=0}){
  const lo=day(from),hi=day(to);
  if(!Number.isInteger(lo)||!Number.isInteger(hi)||lo>hi||hi-lo>365)
    throw Error('请指定有效的起止日期（最多 366 日）');
  if(!Number.isInteger(lag)||lag<0||lag>30) throw Error('出报滞后须为 0–30 天的整数');
  if(!Array.isArray(sites)||sites.length===0||sites.some(s=>typeof s!=='string'||!s.trim()))
    throw Error('至少需要一个预期站点');
  const expected=new Set(sites.map(s=>s.trim()));
  if(expected.size*(hi-lo+1)>100000) throw Error('预期站点与日期组合超过 100,000 条');
  const [h,...rows]=csv(source);
  if(!h||new Set(h).size!==h.length||!['site_id','report_date'].every(k=>h.includes(k)))
    throw Error('CSV 必须含唯一的 site_id、report_date 列；business_date 可选');
  const ix=k=>h.indexOf(k);
  const issues=[], seen=new Set(), covered=new Set();
  for(let i=0;i<rows.length;i++){
    const r=rows[i], record=i+2;
    const site=r[ix('site_id')]?.trim()??'', date=r[ix('report_date')]?.trim()??'';
    if(r.length!==h.length||!site||!Number.isInteger(day(date))){
      issues.push({type:'invalid',record,site,reportDate:date});continue;
    }
    const b=day(date)-lag, businessDate=dateOf(b);
    const key=JSON.stringify([site,b]);
    const declared=r[ix('business_date')]?.trim();
    const dup=seen.has(key); seen.add(key);
    if(dup) issues.push({type:'duplicate',record,site,businessDate});
    if(!expected.has(site)) issues.push({type:'unexpected_site',record,site,businessDate});
    if(b<lo||b>hi) issues.push({type:'outside_range',record,site,businessDate});
    if(declared&&declared!==businessDate)
      issues.push({type:'date_mismatch',record,site,reportDate:date,businessDate,declared});
    else if(expected.has(site)&&b>=lo&&b<=hi) covered.add(key);
  }
  for(const site of expected) for(let b=lo;b<=hi;b++)
    if(!covered.has(JSON.stringify([site,b]))) issues.push({type:'missing',site,businessDate:dateOf(b)});
  const expectedCount=expected.size*(hi-lo+1);
  return {from,to,lag,inputRecords:rows.length,expectedCount,covered:covered.size,
    counts:Object.fromEntries(['invalid','duplicate','unexpected_site','outside_range','date_mismatch','missing'].map(t=>[t,issues.filter(i=>i.type===t).length])),
    issues};
}
function main(args){
  if(args.includes('--help')) {console.log('node audit.mjs FILE --from YYYY-MM-DD --to YYYY-MM-DD --sites A,B [--lag 0]');return;}
  const [file,...rest]=args;
  if(!file||rest.length%2) throw Error('命令格式不正确；用 --help 查看');
  const o={};
  for(let i=0;i<rest.length;i+=2){
    const k=rest[i];if(!['--from','--to','--sites','--lag'].includes(k)||Object.hasOwn(o,k))throw Error('无效或重复参数：'+k);
    o[k]=rest[i+1];
  }
  const result=audit(fs.readFileSync(file,'utf8'),{from:o['--from'],to:o['--to'],sites:o['--sites']?.split(','),lag:Number(o['--lag']??0)});
  console.log(JSON.stringify(result,null,2));
  process.exitCode=result.issues.length?1:0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=2;}
}
