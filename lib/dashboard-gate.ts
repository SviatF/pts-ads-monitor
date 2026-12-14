import {matchesPassword,clientKey,issueSession,clearSession,hasSession,isCron,isPublic,sameOrigin,safeNext} from "./dashboard-auth";
const headers={"Cache-Control":"no-store, private","X-Robots-Tag":"noindex, nofollow","Referrer-Policy":"same-origin","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"};
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
function login(next="/",message="",status=200){
 return new Response(`<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Вхід · PTS Ads Monitor</title><style>
 *{box-sizing:border-box}html{color-scheme:dark}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 100%,#2b1012 0%,#0c0d10 56%);font-family:system-ui,-apple-system,sans-serif;color:#f5f5f5}.modal{width:min(100%,420px);background:#15161a;border:1px solid #34343b;border-radius:20px;padding:34px;box-shadow:0 24px 90px #0009}.brand{display:flex;align-items:center;gap:11px;font-size:15px;font-weight:750;letter-spacing:.02em}.mark{display:flex;gap:4px;transform:skew(-32deg);margin-left:5px}.mark i{width:12px;height:24px;background:#ed3535;display:block}.mark i+ i{height:17px;align-self:end}.tag{font-size:10px;letter-spacing:.12em;color:#999ba5;text-transform:uppercase;margin-top:23px}h1{font-size:27px;letter-spacing:-.04em;margin:9px 0}p{font-size:14px;color:#a9abb3;line-height:1.5;margin:0 0 24px}label{display:block;font-size:13px;margin-bottom:8px;font-weight:600}input{width:100%;font:inherit;background:#0d0e11;color:#fff;border:1px solid #3d3e46;padding:13px 15px;border-radius:9px;outline:none}input:focus{border-color:#ef4444;box-shadow:0 0 0 3px #ed353522}button{width:100%;border:0;border-radius:9px;padding:14px;margin-top:15px;background:#d92129;color:#fff;font:600 14px system-ui;cursor:pointer}button:hover{background:#ed353d}.foot{font-size:11px;color:#999ba5;text-align:center;margin-top:23px}.err{font-size:13px;color:#ff9b9f;margin:12px 0 0}.err:empty{display:none}@media(max-width:420px){.modal{padding:25px}} </style></head><body><main class="modal" aria-labelledby="title"><div class="brand"><span class="mark" aria-hidden="true"><i></i><i></i></span>PTS Ads Monitor</div><div class="tag">Internal workspace</div><h1 id="title">Вхід до монітора</h1><p>Введіть спільний пароль команди PTS Cooperation.</p><form action="/auth/login" method="post"><input type="hidden" name="next" value="${esc(safeNext(next))}"><label for="password">Пароль команди</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="512" required autofocus placeholder="Введіть пароль"><p class="err" role="alert">${esc(message)}</p><button type="submit">Увійти в систему</button></form><div class="foot">Захищений доступ · PTS Cooperation</div></main></body></html>`,{status,headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
const redirect=(next:string,cookie?:string)=>new Response(null,{status:303,headers:{...headers,Location:safeNext(next),...(cookie?{"Set-Cookie":cookie}:{})}});
const denied=(status=401)=>new Response(JSON.stringify({error:"Unauthorized"}),{status,headers:{...headers,"Content-Type":"application/json"}});
export async function dashboardGate(request:Request,env:any):Promise<Response|null>{
 const u=new URL(request.url),p=u.pathname;
 if(isPublic(request)||isCron(request,env))return null;
 if(!env.DASHBOARD_PASSWORD||!env.CRON_SECRET)return new Response("Protected workspace unavailable",{status:503,headers});
 if(p==="/auth/logout"){if(request.method!=="POST"||!sameOrigin(request))return denied(403);return redirect("/",clearSession())}
 if(p==="/auth/login"){
  if(request.method==="GET")return (await hasSession(request,env))?redirect(safeNext(u.searchParams.get("next")||"/")):login(u.searchParams.get("next")||"/");
  if(request.method!=="POST")return denied(405);
  if(!sameOrigin(request))return login("/","Не вдалося підтвердити походження запиту. Оновіть сторінку та спробуйте ще раз.",403);
  if(!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))return login("/","Некоректний формат запиту. Спробуйте ще раз.",400);
  const declared=Number(request.headers.get("content-length")||0);if(declared>4096)return denied(413);
  const reader=request.body?.getReader();if(!reader)return denied(400);
  const decoder=new TextDecoder();let body="",bytes=0;for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>4096){await reader.cancel();return denied(413)}body+=decoder.decode(part.value,{stream:true})}body+=decoder.decode();
  const form=new URLSearchParams(body),next=safeNext(form.get("next")||"/"),password=form.get("password")||"";
  if(!password||password.length>512)return login(next,"Невірний пароль.",401);
  const db=env.PUBLIC_METRICS_DB;if(!db)return login(next,"Сервіс входу тимчасово недоступний.",503);
  const now=Date.now(),windowStart=Math.floor(now/900000)*900000,client=await clientKey(env,request.headers.get("CF-Connecting-IP")||"unknown");
  try{
   const attempt=await db.prepare("INSERT INTO dashboard_login_limits(client_key,window_start,attempts) VALUES(?,?,1) ON CONFLICT(client_key) DO UPDATE SET window_start=excluded.window_start,attempts=CASE WHEN dashboard_login_limits.window_start=excluded.window_start THEN dashboard_login_limits.attempts+1 ELSE 1 END RETURNING attempts").bind(client,windowStart).first();
   await db.prepare("DELETE FROM dashboard_login_limits WHERE window_start<?").bind(windowStart-86400000).run();
   if(!attempt||attempt.attempts>8)return login(next,"Забагато спроб. Повторіть через 15 хвилин.",429);
   if(!await matchesPassword(env,password))return login(next,"Невірний пароль.",401);
   await db.prepare("DELETE FROM dashboard_login_limits WHERE client_key=?").bind(client).run();
   return redirect(next,await issueSession(env));
  }catch{return login(next,"Сервіс входу тимчасово недоступний. Спробуйте ще раз.",503)}
 }
 if(await hasSession(request,env))return null;
 if(request.method==="GET"&&!p.startsWith("/api/"))return login(p+u.search);
 return denied();
}
