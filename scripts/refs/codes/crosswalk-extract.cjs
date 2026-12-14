// Builds scripts/refs/codes/sic-naics-crosswalk.json from the five Census NAICS concordance files (owner, 2026-10-22, on #205:
// a SIC code and its NAICS equivalent land in the same sub-sector). One-off; the .xls files need SheetJS, which is not a
// dependency of this repo: install it outside the repo and point NODE_PATH at it, e.g.
//   npm i --prefix /tmp/xw xlsx@0.18.5 && NODE_PATH=/tmp/xw/node_modules node scripts/refs/codes/crosswalk-extract.cjs <dir with the five files> <out.json>
// Each 1987 SIC code -> every 2022 NAICS code any piece of it reaches through 2002, 2007, 2012 and 2017 (pieces not weighted).
const X=require('xlsx');const fs=require('fs');const crypto=require('crypto');
const dir=process.argv[2], out=process.argv[3];
const rows=(f)=>{const wb=X.readFile(dir+'/'+f);return X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1});};
const sha=(f)=>crypto.createHash('sha256').update(fs.readFileSync(dir+'/'+f)).digest('hex');
const sic={};
for(const r of rows('1987_SIC_to_2002_NAICS.xls').slice(1)){const s=String(r[0]??'').trim(),n=String(r[2]??'').trim();if(!/^\d{3,4}$/.test(s)||!/^\d{6}$/.test(n))continue;const k=s.padStart(4,'0');(sic[k]??=new Set()).add(n);}
const step=(f)=>{const m={};for(const r of rows(f)){const a=String(r[0]??'').trim(),b=String(r[2]??'').trim();if(/^\d{6}$/.test(a)&&/^\d{6}$/.test(b))(m[a]??=new Set()).add(b);}return m;};
const steps=['2002_to_2007_NAICS.xls','2007_to_2012_NAICS.xls','2012_to_2017_NAICS.xlsx','2017_to_2022_NAICS.xlsx'].map(step);
const chain={};let lost=[];
for(const [s,set] of Object.entries(sic)){let cur=set;for(const m of steps){const nx=new Set();for(const c of cur){if(m[c])for(const d of m[c])nx.add(d);else lost.push([s,c]);}cur=nx;}chain[s]=[...cur].sort();}
const files=['1987_SIC_to_2002_NAICS.xls','2002_to_2007_NAICS.xls','2007_to_2012_NAICS.xls','2012_to_2017_NAICS.xlsx','2017_to_2022_NAICS.xlsx'].map(f=>({file:f,url:'https://www.census.gov/naics/concordances/'+f,sha256:sha(f)}));
fs.writeFileSync(out,JSON.stringify({source:'U.S. Census Bureau NAICS concordances: 1987 SIC to 2002 NAICS, chained through the 2002-2007, 2007-2012, 2012-2017 and 2017-2022 NAICS concordances',retrieved:'2026-10-22',files,note:'each 1987 SIC code -> every 2022 NAICS code any piece of it reaches (pieces are not weighted); built by chaining the five files',sic:Object.fromEntries(Object.keys(chain).sort().map(k=>[k,chain[k]]))},null,0).replace(/\],"/g,'],\n"')+'\n');
console.log(Object.keys(chain).length,'SIC codes; lost',lost.length,JSON.stringify(lost.slice(0,10)));
