import { NextRequest, NextResponse } from "next/server";
import {hasSession,isCron,isPublic} from "./lib/dashboard-auth";
export async function middleware(request: NextRequest) {
  const pathname=request.nextUrl.pathname;
  const env={DASHBOARD_PASSWORD:process.env.DASHBOARD_PASSWORD,CRON_SECRET:process.env.CRON_SECRET};
  if(pathname==="/api/telegram"&&request.method==="POST"){
    try{
      const update=await request.clone().json();
      const text=typeof update?.message?.text==="string"?update.message.text.trim():"";
      if(/^\/(?:audit_account|performance_account)(?:@\w+)?(?:\s|$)/i.test(text)){
        const url=request.nextUrl.clone();url.pathname="/api/telegram/audit";return NextResponse.rewrite(url);
      }
    }catch{}
  }
  if(isPublic(request)||isCron(request,env)||await hasSession(request,env))return NextResponse.next();
  return new NextResponse("Authentication required",{status:401,headers:{"Cache-Control":"no-store"}});
}
export const config={matcher:["/((?!_next/static|_next/image|favicon.ico).*)"]};
