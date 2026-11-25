/**
 * Worker de desarrollo: llama a /api/jobs/tick cada 2 s (en local pg_cron no llega al host).
 *   npm run jobs:dev        (con `npm run dev` corriendo)
 */
import { requireVar } from "./_env";

const url = `${(process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "")}/api/jobs/tick`;
const secret = requireVar("JOBS_TICK_SECRET");

async function tick() {
  try {
    const res = await fetch(url, { method: "POST", headers: { "x-tick-secret": secret } });
    const body = await res.text();
    if (!res.ok) console.error(`[tick] ${res.status} ${body.slice(0, 200)}`);
    else {
      const r = JSON.parse(body) as { buffers: { claimed: number }; jobs: { claimed: number } };
      if (r.buffers.claimed || r.jobs.claimed) console.log(`[tick] ${body}`);
    }
  } catch (e) {
    console.error("[tick]", (e as Error).message);
  }
}

console.log(`Worker dev → ${url} cada 2 s (Ctrl+C para salir)`);
void tick();
setInterval(tick, 2000);
