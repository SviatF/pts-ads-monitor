const COOKIE="__Host-pts_monitor_session";
const TTL=30*86400;
const encoder=new TextEncoder();
type AuthEnv={DASHBOARD_PASSWORD?:string;CRON_SECRET?:string};
const keyText=(env:AuthEnv)=>env.DASHBOARD_PASSWORD&&env.CRON_SECRET?JSON.stringify(["pts-dashboard-v1",env.DASHBOARD_PASSWORD,env.CRON_SECRET]):null;
const hex=(a:ArrayBuffer|Uint8Array)=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,"0")).join("");
async function mac(key:string,value:string){
 const k=await crypto.subtle.importKey("raw",encoder.encode(key),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(await crypto.subtle.sign("HMAC",k,encoder.encode(value)));
}
function equal(a:string,b:string){
 if(a.length!==b.length)return false;
 let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
export async function matchesPassword(env:AuthEnv,supplied:string){
 const key=keyText(env);if(!key||!env.DASHBOARD_PASSWORD)return false;
 return equal(await mac(key,supplied),await mac(key,env.DASHBOARD_PASSWORD));
}
export async function clientKey(env:AuthEnv,ip:string){const key=keyText(env);if(!key)throw Error("Auth unavailable");return mac(key,"rate:"+ip)}
export async function issueSession(env:AuthEnv){
 const key=keyText(env);if(!key)throw Error("Auth unavailable");
 const payload=Math.floor(Date.now()/1000+TTL)+"."+hex(crypto.getRandomValues(new Uint8Array(16)));
 return COOKIE+"="+payload+"."+await mac(key,payload)+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+TTL;
}
export const clearSession=()=>COOKIE+"=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
export async function hasSession(request:Request,env:AuthEnv){
 const key=keyText(env);if(!key)return false;
 const value=(request.headers.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="))?.slice(COOKIE.length+1)||"";
 const match=/^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(value);if(!match)return false;
 const expiry=Number(match[1]),now=Math.floor(Date.now()/1000);if(expiry<=now||expiry>now+TTL)return false;
 return equal(match[3],await mac(key,match[1]+"."+match[2]));
}
const cronPaths=new Set(["/api/monitor","/api/reporting/morning","/api/reporting/lifecycle","/api/reporting/repair","/api/performance/check","/api/performance/brief","/api/performance/management","/api/performance/tasks","/api/tasks-bot/reminders"]);
const webhookPaths=new Set(["/api/telegram","/api/telegram/audit","/api/telegram/webhook","/api/tasks-bot"]);
export function isCron(request:Request,env:AuthEnv){
 return request.method==="GET"&&cronPaths.has(new URL(request.url).pathname)&&Boolean(env.CRON_SECRET&&request.headers.get("authorization")==="Bearer "+env.CRON_SECRET);
}
export function isPublic(request:Request){
 const p=new URL(request.url).pathname;
 if(request.method==="POST"&&webhookPaths.has(p))return true; // individual handlers verify Telegram secret
 return (request.method==="GET"||request.method==="HEAD")&&(["/about","/privacy","/terms","/favicon.ico","/icon.svg"].includes(p)||p.startsWith("/_next/static/")||p==="/_next/image");
}
export const sameOrigin=(r:Request)=>r.headers.get("origin")===new URL(r.url).origin;
export function safeNext(value:string){
 if(!value.startsWith("/")||value.startsWith("//")||/[\\\r\n]/.test(value))return "/";
 try{const u=new URL(value,"https://local.invalid");if(u.origin!=="https://local.invalid"||u.pathname.startsWith("/auth/")||u.pathname.startsWith("/api/"))return "/";return u.pathname+u.search}catch{return "/"}
}
