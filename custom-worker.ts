// @ts-nocheck
import { default as handler } from "./.open-next/worker.js";
import { WorkerEntrypoint } from "cloudflare:workers";
import { refreshPublicMetrics, readPublicMetrics, backfillHistoricalMetrics } from "./lib/public-ad-metrics";
import { researchClassificationPage } from "./lib/research-classification";
import { dashboardGate } from "./lib/dashboard-gate";
import { websiteMetricsPage, websiteSnapshot } from "./lib/website-metrics";

type Env = {
  CRON_SECRET: string;
  [key: string]: unknown;
};


function hydrateProcessEnv(env: Env) {
  for (const [key, value] of Object.entries(env || {})) {
    if (typeof value === "string") process.env[key] = value;
  }
}

function kyivClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Kyiv",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { hour: Number(value.hour), minute: Number(value.minute), weekday: String(value.weekday || "") };
}

async function callInternal(path: string, env: Env, ctx: ExecutionContext) {
  const request = new Request(`https://pts-ads-monitor.internal${path}`, {
    method: "GET",
    headers: { authorization: `Bearer ${env.CRON_SECRET}` },
  });
  const response = await handler.fetch(request, env, ctx);
  const body = await response.text();
  if (!response.ok) throw new Error(`${path} failed (${response.status}): ${body}`);
  console.log(`Scheduled ${path} completed`, body);
}

// Named RPC entrypoint: not reachable by public HTTP.
export class PublicMetrics extends WorkerEntrypoint {
  async snapshot() {
    hydrateProcessEnv(this.env);
    const existing = await readPublicMetrics(this.env);
    if (!existing || Date.now() - existing.updatedAt > 3600000) {
      // Bounded by a database-backed refresh lease, including concurrent requests.
      this.ctx.waitUntil(refreshPublicMetrics(this.env).catch(() => console.warn("Public metrics refresh failed")));
    }
    return existing ? await websiteSnapshot(this.env,existing) : null;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    hydrateProcessEnv(env);
    const protectedResponse=await dashboardGate(request,env);
    if(protectedResponse)return protectedResponse;
    if(new URL(request.url).pathname==="/research-classification")return researchClassificationPage(request,env);
    if(new URL(request.url).pathname==="/website-metrics")return websiteMetricsPage(request,env);
    const response=await handler.fetch(request,env,ctx);
    if(new URL(request.url).pathname.startsWith("/_next/static/"))return response;
    const outgoing=new Response(response.body,response);
    outgoing.headers.set("Cache-Control","private, no-store");
    return outgoing;
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    hydrateProcessEnv(env);
    const tasks: Promise<unknown>[] = [
      callInternal("/api/monitor", env, ctx),
      // Cron still runs monitoring every ten minutes; personal reminders run only on weekdays.
    ];
    const { hour, minute, weekday } = kyivClock();
    const weekend = weekday === "Sat" || weekday === "Sun";
    if (minute >= 10 && minute < 20) tasks.push(refreshPublicMetrics(env).catch(() => console.warn("Public metrics refresh failed")));
    // One bounded closed-month backfill per day, offset from live metrics refresh.
    if(hour===3 && minute>=50)tasks.push(backfillHistoricalMetrics(env).catch(()=>console.warn("Historical backfill failed")));
    if (!weekend) tasks.push(callInternal("/api/tasks-bot/reminders", env, ctx));

    // Performance Control runs every 20 minutes (HH:00 / HH:20 / HH:40).
    // We intentionally run the full ruleset for now so fast checks cannot miss
    // a critical signal that lives deeper in the performance analysis.
    // Alert dedupe/cooldown is handled in DB, so repeated checks do not spam Telegram.
    if (minute < 10 || (minute >= 20 && minute < 30) || (minute >= 40 && minute < 50)) {
      tasks.push(callInternal("/api/performance/check", env, ctx));
    }

    // Management escalation: once per hour, offset from the performance check
    // so both heavier jobs are not started on the same cron tick.
    // Weekend filtering is handled by the endpoint.
    if (!weekend && minute >= 30 && minute < 40) {
      tasks.push(callInternal("/api/performance/management?kind=escalations", env, ctx));
    }

    // At 09:00 Europe/Kyiv use one reporting path:
    // create the current weekly/monthly sheet if needed, then sync only yesterday.
    if (hour === 9 && minute < 10) {
      tasks.push(callInternal("/api/reporting/morning", env, ctx));
    }

    // Weekdays: 08:10 Kyiv. Weekends: just one gentle digest at 10:00 Kyiv.
    if ((!weekend && hour === 8 && minute >= 10 && minute < 20) ||
        (weekend && hour === 10 && minute < 10)) {
      tasks.push(callInternal("/api/performance/tasks", env, ctx));
    }

    // Weekday afternoon reminder: only unfinished actionable tasks.
    if (hour === 15 && minute < 10 && weekday !== "Sat" && weekday !== "Sun") {
      tasks.push(callInternal("/api/performance/tasks?kind=reminder", env, ctx));
    }

    // Internal team briefs: morning priorities + end-of-day accountability.
    if (!weekend && hour === 10 && minute < 10) {
      tasks.push(callInternal("/api/performance/brief?kind=morning", env, ctx));
    }
    if (!weekend && hour === 19 && minute < 10) {
      tasks.push(callInternal("/api/performance/brief?kind=evening", env, ctx));
    }

    // Monday management scorecard + recurring-problem detector.
    if (weekday === "Mon" && hour === 10 && minute >= 10 && minute < 20) {
      tasks.push(callInternal("/api/performance/management?kind=weekly", env, ctx));
    }

    ctx.waitUntil(Promise.allSettled(tasks).then((results) => {
      for (const result of results) {
        if (result.status === "rejected") console.error("Scheduled task failed", result.reason);
      }
    }));
  },
};
