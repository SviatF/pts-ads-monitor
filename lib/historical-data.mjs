export const METHODOLOGY='meta-account-lead-conversion-time-nbu-v1';
export function datesBetween(since,until){
 const result=[];
 for(let d=Date.parse(since+'T00:00:00Z'),end=Date.parse(until+'T00:00:00Z');d<=end;d+=86400000){
  if(result.length>=31)throw Error('History interval exceeds month');
  result.push(new Date(d).toISOString().slice(0,10));
 }
 return result;
}
export function aggregateDays(since,today,accounts,asOf=today){
 if(!accounts.length)throw Error('Empty cohort');
 const days=datesBetween(since,today).map(date=>({date,leads:0,spend:0,observed:0,closed:0}));
 for(const a of accounts){
  const byDay=new Map(a.days.map(r=>[r.date,r]));
  if(byDay.size!==a.days.length)throw Error('Duplicate history day');
  for(const day of days){
   if(day.date>a.until)continue;
   const row=byDay.get(day.date);
   day.observed++;
   if(day.date<asOf&&day.date<a.localDate)day.closed++;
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

export function closedMonths(asOf,count=3){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||!Number.isInteger(count)||count<1||count>12)throw Error('Invalid backfill interval');
 const [year,month]=asOf.split('-').map(Number);
 return Array.from({length:count},(_,i)=>{
  const start=new Date(Date.UTC(year,month-2-i,1)),end=new Date(Date.UTC(year,month-1-i,0));
  return {period:start.toISOString().slice(0,7),since:start.toISOString().slice(0,10),until:end.toISOString().slice(0,10)};
 });
}
export async function accountKey(id){
 if(!/^act_\d+$/.test(id))throw Error('Invalid account ID');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('pts-research-account-v1:'+id));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
