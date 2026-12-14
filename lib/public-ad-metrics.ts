import { getBusinessAccounts } from "./meta";
import { listReportingConfigs } from "./reporting-store";

type Statement={bind(...args:(string|number)[]):Statement;first<T>():Promise<T|null>;run():Promise<{meta:{changes?:number}}>};
type Env={PUBLIC_METRICS_DB?:{prepare(sql:string):Statement};META_ACCESS_TOKEN?:string;META_GRAPH_VERSION?:string};
type Action={action_type?:string;value?:string};
type Row={date_start:string;spend?:string;account_currency?:string;actions?:Action[]};
type FxRow={exchangedate:string;cc:string;rate_per_unit:number};
type Snapshot={period:string;leads:number;spendCents:number;updatedAt:number};
const dateIn=(zone:string,date=new Date())=>{
 const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date).map(x=>[x.type,x.value]));
 return p.year+"-"+p.month+"-"+p.day;
};
const periodNow=()=>dateIn("Europe/Kyiv").slice(0,7);
const validNumber=(v:unknown)=>{if(typeof v!=="number"&&typeof v!=="string")throw Error("Invalid numeric value");if(typeof v==="string"&&!v.trim())throw Error("Invalid numeric value");const n=Number(v);if(!Number.isFinite(n)||n<0)throw Error("Invalid numeric value");return n};
async function json(url:URL,headers:Record<string,string>={}){
 const r=await fetch(url,{headers,cache:"no-store",signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error("Upstream request failed");
 return await r.json();
}
async function insights(env:Env,id:string,since:string,until:string):Promise<Row[]>{
 if(!env.META_ACCESS_TOKEN)throw Error("Meta token unavailable");
 const version=env.META_GRAPH_VERSION||"v26.0";
 if(!/^v\d+\.\d+$/.test(version)||!/^act_\d+$/.test(id))throw Error("Invalid Meta configuration");
 let url:URL|null=new URL("https://graph.facebook.com/"+version+"/"+id+"/insights");
 const q={level:"account",fields:"date_start,spend,account_currency,actions",time_increment:"1",time_range:JSON.stringify({since,until}),action_report_time:"conversion",limit:"100"};
 for(const [k,v] of Object.entries(q))url.searchParams.set(k,v);
 const rows:Row[]=[];
 for(let page=0;url&&page<10;page++){
  if(url.origin!=="https://graph.facebook.com")throw Error("Unexpected Meta paging host");
  url.searchParams.delete("access_token");
  const body=await json(url,{Authorization:"Bearer "+env.META_ACCESS_TOKEN}) as {data?:Row[];paging?:{next?:string};error?:unknown};
  if(body.error||!Array.isArray(body.data))throw Error("Invalid Meta response");
  rows.push(...body.data);
  url=body.paging?.next?new URL(body.paging.next):null;
 }
 if(url)throw Error("Meta pagination limit");
 return rows;
}
async function rates(since:string,until:string){
 const url=new URL("https://bank.gov.ua/NBU_Exchange/exchange_site");
 url.searchParams.set("start",since.replaceAll("-",""));url.searchParams.set("end",until.replaceAll("-",""));url.searchParams.set("json","");
 const body=await json(url);
 if(!Array.isArray(body))throw Error("Invalid NBU response");
 const map=new Map<string,number>();
 for(const r of body as FxRow[]){
  const [d,m,y]=String(r.exchangedate).split(".");
  const n=Number(r.rate_per_unit);
  if(y&&m&&d&&/^[A-Z]{3}$/.test(r.cc)&&Number.isFinite(n)&&n>0)map.set(y+"-"+m+"-"+d+"|"+r.cc,n);
 }
 return map;
}
function convert(amount:number,currency:string,day:string,fx:Map<string,number>){
 if(!amount||currency==="USD")return amount;
 const usd=fx.get(day+"|USD"),local=currency==="UAH"?1:fx.get(day+"|"+currency);
 if(!usd||!local)throw Error("Missing daily FX rate");
 return amount*local/usd;
}
export async function readPublicMetrics(env:Env):Promise<Snapshot|null>{
 const db=env.PUBLIC_METRICS_DB;if(!db)return null;
 const row=await db.prepare("SELECT period,leads,spend_usd_cents AS spendCents,updated_at AS updatedAt FROM monthly_public_metrics WHERE period=?").bind(periodNow()).first<Snapshot>();
 return row&&Date.now()-row.updatedAt<=86400000?row:null;
}
export async function refreshPublicMetrics(env:Env){
 const db=env.PUBLIC_METRICS_DB;if(!db)throw Error("Metrics database unavailable");
 const started=Date.now(),date=new Date(started),today=dateIn("Europe/Kyiv",date),period=today.slice(0,7),since=period+"-01";
 // Atomic lease prevents public traffic or concurrent cron invocations from amplifying API calls.
 const lock=await db.prepare("INSERT INTO refresh_guard(id,attempted_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at WHERE refresh_guard.attempted_at<?").bind(started,started-1800000).run();
 if(!lock.meta.changes)return;
 const [accounts,configs]=await Promise.all([getBusinessAccounts(),listReportingConfigs()]);
 const normalize=(id:string)=>id.startsWith("act_")?id:"act_"+id;
 const byId=new Map(accounts.map(a=>[normalize(a.id),a]));
 const ids=[...new Set(configs.filter(c=>c.status==="configured").map(c=>normalize(c.meta_account_id)))];
 if(!ids.length)throw Error("No configured reporting accounts");
 const selected=ids.map(id=>{const a=byId.get(id);if(!a||!a.currency||!a.timezone_name)throw Error("Reporting account metadata unavailable");return {...a,id}});
 const fx=selected.some(a=>a.currency!=="USD")?await rates(since,today):new Map<string,number>();
 let leads=0,spend=0;
 // Limit concurrency, use account-level rows to avoid campaign or overlapping action sums.
 for(let i=0;i<selected.length;i+=4){
  const batch=await Promise.all(selected.slice(i,i+4).map(async a=>{
   const localDate=dateIn(a.timezone_name!,date),until=localDate<today?localDate:today;
   if(until<since)return {leads:0,spend:0};
   const rows=await insights(env,a.id,since,until),seen=new Set<string>();
   let l=0,s=0;
   for(const row of rows){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row.date_start)||row.date_start<since||row.date_start>until||seen.has(row.date_start))throw Error("Invalid or duplicate daily row");
    seen.add(row.date_start);
    if(row.account_currency&&row.account_currency!==a.currency)throw Error("Unexpected account currency");
    s+=convert(validNumber(row.spend??"0"),a.currency!,row.date_start,fx);
    const actions=(row.actions||[]).filter(x=>x.action_type==="lead");
    if(actions.length>1)throw Error("Duplicate lead action");
    if(actions.length)l+=validNumber(actions[0].value);
   }
   return {leads:l,spend:s};
  }));
  for(const x of batch){leads+=x.leads;spend+=x.spend}
 }
 const leadCount=Math.round(leads),cents=Math.round(spend*100);
 if(!Number.isSafeInteger(leadCount)||!Number.isSafeInteger(cents))throw Error("Invalid aggregate");
 if(period!==periodNow())return; // Never publish a previous-month snapshot as current.
 await db.prepare("INSERT INTO monthly_public_metrics(period,leads,spend_usd_cents,updated_at) VALUES(?,?,?,?) ON CONFLICT(period) DO UPDATE SET leads=excluded.leads,spend_usd_cents=excluded.spend_usd_cents,updated_at=excluded.updated_at WHERE monthly_public_metrics.updated_at<=excluded.updated_at").bind(period,leadCount,cents,started).run();
}
