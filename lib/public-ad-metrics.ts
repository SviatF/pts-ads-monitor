import { getBusinessAccounts } from "./meta";
import {aggregateDays,cohortHash,METHODOLOGY,closedMonths,accountKey,type AccountDays} from "./historical-data.mjs";

type Statement={bind(...args:(string|number)[]):Statement;first<T>():Promise<T|null>;run():Promise<{meta:{changes?:number}}>};
type Env={PUBLIC_METRICS_DB?:{prepare(sql:string):Statement;batch(statements:Statement[]):Promise<unknown>};META_ACCESS_TOKEN?:string;META_GRAPH_VERSION?:string};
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
 if(!r.ok)throw Error("Upstream HTTP "+r.status);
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
type SelectedAccount={id:string;currency?:string|null;timezone_name?:string|null};
type HistoryAccount=AccountDays&{accountId:string;leads:number;spend:number};
async function fetchAccountHistory(env:Env,a:SelectedAccount,since:string,through:string,date:Date,fx:Map<string,number>):Promise<HistoryAccount>{
   if(!a.currency||!a.timezone_name)throw Error("Account metadata unavailable");
   const localDate=dateIn(a.timezone_name!,date),until=localDate<through?localDate:through;
   if(until<since)return {accountId:a.id,leads:0,spend:0,localDate,until,days:[] as AccountDays['days']};
   const rows=await insights(env,a.id,since,until),seen=new Set<string>();
   let l=0,s=0;
   const days:AccountDays['days']=[];
   for(const row of rows){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row.date_start)||row.date_start<since||row.date_start>until||seen.has(row.date_start))throw Error("Invalid or duplicate daily row");
    seen.add(row.date_start);
    if(row.account_currency&&row.account_currency!==a.currency)throw Error("Unexpected account currency");
    const dailySpend=convert(validNumber(row.spend??"0"),a.currency!,row.date_start,fx);
    s+=dailySpend;
    const actions=(row.actions||[]).filter(x=>x.action_type==="lead");
    if(actions.length>1)throw Error("Duplicate lead action");
    const dailyLeads=actions.length?validNumber(actions[0].value):0;
    l+=dailyLeads;
    days.push({date:row.date_start,leads:dailyLeads,spend:dailySpend});
   }
   return {accountId:a.id,leads:l,spend:s,localDate,until,days};

}
async function archiveHistory(env:Env,selected:SelectedAccount[],history:HistoryAccount[],period:string,since:string,through:string,asOf:string,capturedAt:number){
 const db=env.PUBLIC_METRICS_DB!;
 if(history.length!==selected.length||new Set(history.map(x=>x.accountId)).size!==selected.length||!selected.every(a=>history.some(x=>x.accountId===a.id)))throw Error("Incomplete cohort");
 const hash=await cohortHash(selected),days=aggregateDays(since,through,history,asOf);
 const accounts=await Promise.all(history.map(async a=>({accountKey:await accountKey(a.accountId),days:aggregateDays(since,through,[a],asOf).filter(d=>d.observed===1).map(d=>({date:d.date,leads:d.leads,spendMicros:d.spendMicros,closed:d.closed}))})));
 const payload=JSON.stringify(accounts);
 if(payload.length>800000)throw Error("Private history exceeds bounded payload");
 await db.batch([
 db.prepare("INSERT INTO research_month_snapshots(period,cohort_hash,methodology,captured_at,account_count,through_date,days_json) VALUES(?,?,?,?,?,?,?) ON CONFLICT(period,cohort_hash,methodology) DO UPDATE SET captured_at=excluded.captured_at,account_count=excluded.account_count,through_date=excluded.through_date,days_json=excluded.days_json WHERE research_month_snapshots.captured_at<excluded.captured_at").bind(period,hash,METHODOLOGY,capturedAt,selected.length,through,JSON.stringify(days)),
 db.prepare("INSERT INTO research_cohort_account_days(period,cohort_hash,methodology,captured_at,accounts_json) VALUES(?,?,?,?,?) ON CONFLICT(period,cohort_hash,methodology) DO UPDATE SET captured_at=excluded.captured_at,accounts_json=excluded.accounts_json WHERE research_cohort_account_days.captured_at<excluded.captured_at").bind(period,hash,METHODOLOGY,capturedAt,payload)
 ]);
}

export async function readPublicMetrics(env:Env):Promise<Snapshot|null>{
 const db=env.PUBLIC_METRICS_DB;if(!db)return null;
 const row=await db.prepare("SELECT m.period,m.leads,m.spend_usd_cents AS spendCents,m.updated_at AS updatedAt FROM monthly_public_metrics m JOIN public_metrics_coverage c ON c.period=m.period AND c.snapshot_at=m.updated_at WHERE m.period=?").bind(periodNow()).first<Snapshot>();
 return row&&Date.now()-row.updatedAt<=86400000?row:null;
}
export async function refreshPublicMetrics(env:Env){
 const db=env.PUBLIC_METRICS_DB;if(!db)throw Error("Metrics database unavailable");
 const started=Date.now(),date=new Date(started),today=dateIn("Europe/Kyiv",date),period=today.slice(0,7),since=period+"-01";
 // Atomic lease prevents public traffic or concurrent cron invocations from amplifying API calls.
 const lock=await db.prepare("INSERT INTO refresh_guard(id,attempted_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at WHERE refresh_guard.attempted_at<?").bind(started,started-1800000).run();
 if(!lock.meta.changes)return;
 // Same live account discovery as Ads Monitor; reporting configs are irrelevant.
 const accounts=await getBusinessAccounts();
 const normalize=(id:string)=>id.startsWith("act_")?id:"act_"+id;
 const selected=[...new Map(accounts.map(a=>[normalize(a.id),{...a,id:normalize(a.id)}])).values()];
 if(!selected.length)throw Error("No discovered accounts");
 let successful=0,failed=0;
 const errors=new Map<string,number>();
 const record=(key:string)=>errors.set(key,(errors.get(key)||0)+1);
 const coverage=async(snapshotAt:number|null)=>{
  await db.prepare("INSERT INTO public_metrics_coverage(period,attempted_at,discovered,successful,failed,snapshot_at,error_summary) VALUES(?,?,?,?,?,?,?) ON CONFLICT(period) DO UPDATE SET attempted_at=excluded.attempted_at,discovered=excluded.discovered,successful=excluded.successful,failed=excluded.failed,snapshot_at=CASE WHEN excluded.snapshot_at>0 THEN excluded.snapshot_at ELSE public_metrics_coverage.snapshot_at END,error_summary=excluded.error_summary WHERE public_metrics_coverage.attempted_at<=excluded.attempted_at").bind(period,started,selected.length,successful,failed,snapshotAt??0,JSON.stringify(Object.fromEntries(errors))).run();
 };
 let fx:Map<string,number>;try{fx=selected.some(a=>a.currency!=="USD")?await rates(since,today):new Map<string,number>()}catch{failed=selected.length;record("FX unavailable");await coverage(null);throw Error("FX unavailable")}
 let leads=0,spend=0;
 const history:HistoryAccount[]=[];
 // Limit concurrency, use account-level rows to avoid campaign or overlapping action sums.
 for(let i=0;i<selected.length;i+=6){
  const batch=await Promise.allSettled(selected.slice(i,i+6).map(a=>fetchAccountHistory(env,a,since,today,date,fx)));
  for(const x of batch){if(x.status==="fulfilled"){successful++;leads+=x.value.leads;spend+=x.value.spend;history.push(x.value)}else{failed++;const message=x.reason instanceof Error?x.reason.message:"Unknown error";record(/^(Upstream HTTP \d+|Account metadata unavailable|Missing daily FX rate|Meta pagination limit|Invalid Meta response|Invalid or duplicate daily row|Unexpected account currency|Duplicate lead action|Invalid numeric value)$/.test(message)?message:"Other account error")}}
 }
 if(failed){await coverage(null);throw Error("Incomplete account coverage: "+successful+"/"+selected.length)}
 const leadCount=Math.round(leads),cents=Math.round(spend*100);
 if(!Number.isSafeInteger(leadCount)||!Number.isSafeInteger(cents))throw Error("Invalid aggregate");
 if(period!==periodNow())return; // Never publish a previous-month snapshot as current.
 await db.prepare("INSERT INTO monthly_public_metrics(period,leads,spend_usd_cents,updated_at) VALUES(?,?,?,?) ON CONFLICT(period) DO UPDATE SET leads=excluded.leads,spend_usd_cents=excluded.spend_usd_cents,updated_at=excluded.updated_at WHERE monthly_public_metrics.updated_at<=excluded.updated_at").bind(period,leadCount,cents,started).run();
 await coverage(started);
 // Archive the same successfully retrieved rows. No new Meta or FX calls.
 // A historical failure must not interrupt the existing live metrics service.
 try{
  await archiveHistory(env,selected,history,period,since,today,today,started);
 }catch{console.warn("Historical metrics archive failed");}

}

/** One closed month per day, for the currently accessible cohort. Never affects live/public metrics. */
export async function backfillHistoricalMetrics(env:Env){
 const db=env.PUBLIC_METRICS_DB;if(!db)return;
 const started=Date.now(),date=new Date(started),today=dateIn("Europe/Kyiv",date);
 const lock=await db.prepare("INSERT INTO research_backfill_guard(id,attempted_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at WHERE research_backfill_guard.attempted_at<?").bind(started,started-20*3600000).run();
 if(!lock.meta.changes)return;
 const accounts=await getBusinessAccounts();
 const selected=[...new Map(accounts.map(a=>{const id=a.id.startsWith("act_")?a.id:"act_"+a.id;return [id,{...a,id}] as const})).values()];
 if(!selected.length||selected.length>100)throw Error("Backfill cohort outside bounded range");
 const hash=await cohortHash(selected);
 const candidates=await Promise.all(closedMonths(today).map(async p=>({p,attempt:await db.prepare("SELECT status,attempted_at FROM research_backfill_attempts WHERE period=? AND cohort_hash=? AND methodology=?").bind(p.period,hash,METHODOLOGY).first<{status:string;attempted_at:number}>()})));
 // Retry failed months after other unattempted months. Success is scoped to exact cohort.
 const next=candidates.filter(x=>x.attempt?.status!=="success").sort((a,b)=>(a.attempt?.attempted_at??0)-(b.attempt?.attempted_at??0))[0];
 if(!next)return;
 const {period,since,until}=next.p;
 const mark=async(status:string,successful:number)=>db.prepare("INSERT INTO research_backfill_attempts(period,cohort_hash,methodology,attempted_at,status,successful,discovered) VALUES(?,?,?,?,?,?,?) ON CONFLICT(period,cohort_hash,methodology) DO UPDATE SET attempted_at=excluded.attempted_at,status=excluded.status,successful=excluded.successful,discovered=excluded.discovered WHERE research_backfill_attempts.attempted_at<=excluded.attempted_at").bind(period,hash,METHODOLOGY,started,status,successful,selected.length).run();
 await mark("running",0);
 const history:HistoryAccount[]=[];
 try{
  const fx=selected.some(a=>a.currency!=="USD")?await rates(since,until):new Map<string,number>();
  for(let i=0;i<selected.length;i+=6){
   const batch=await Promise.allSettled(selected.slice(i,i+6).map(a=>fetchAccountHistory(env,a,since,until,date,fx)));
   for(const x of batch)if(x.status==="fulfilled")history.push(x.value);
  }
  if(history.length!==selected.length)throw Error("Incomplete backfill coverage");
  await archiveHistory(env,selected,history,period,since,until,today,started);
  await mark("success",history.length);
 }catch{
  await mark("failed",history.length);
  console.warn("Historical backfill incomplete");
 }
}
