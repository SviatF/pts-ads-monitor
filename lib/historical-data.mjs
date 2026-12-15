export const METHODOLOGY='meta-account-lead-conversion-time-nbu-v1';
export function datesBetween(since,until){
 const result=[];
 for(let d=Date.parse(since+'T00:00:00Z'),end=Date.parse(until+'T00:00:00Z');d<=end;d+=86400000){
  if(result.length>=31)throw Error('History interval exceeds month');
  result.push(new Date(d).toISOString().slice(0,10));
 }
 return result;
}
export function aggregateDays(since,today,accounts){
 if(!accounts.length)throw Error('Empty cohort');
 const days=datesBetween(since,today).map(date=>({date,leads:0,spend:0,observed:0,closed:0}));
 for(const a of accounts){
  const byDay=new Map(a.days.map(r=>[r.date,r]));
  if(byDay.size!==a.days.length)throw Error('Duplicate history day');
  for(const day of days){
   if(day.date>a.until)continue;
   const row=byDay.get(day.date);
   day.observed++;
   if(day.date<today&&day.date<a.localDate)day.closed++;
   if(row){day.leads+=row.leads;day.spend+=row.spend;}
  }
 }
 return days.map(({spend,...d})=>{
  const spendMicros=Math.round(spend*1000000);
  if(!Number.isSafeInteger(spendMicros)||spendMicros<0||!Number.isFinite(d.leads)||d.leads<0)throw Error('Invalid daily aggregate');
  return {...d,spendMicros};
 });
}
export async function cohortHash(accounts){
 const manifest=accounts.map(a=>[a.id,a.currency,a.timezone_name]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const bytes=new TextEncoder().encode(JSON.stringify([METHODOLOGY,manifest]));
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
