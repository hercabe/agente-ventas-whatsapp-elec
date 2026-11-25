import { timingSafeEqual } from "node:crypto";
import { type NextRequest } from "next/server";
import { requireEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { runDueJobs } from "@/lib/jobs/worker";
import { runDueBuffers } from "@/lib/buffer/runner";
import "@/lib/agent/register";

// Lo invoca pg_cron (vía pg_net) cada 5 s, solo cuando hay trabajo vencido.
// En desarrollo: `npm run jobs:dev`.
export const maxDuration = 60;

function authorized(request: NextRequest): boolean {
  const got = Buffer.from(request.headers.get("x-tick-secret") ?? "");
  const expected = Buffer.from(requireEnv("JOBS_TICK_SECRET"));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return new Response("unauthorized", { status: 401 });
  const admin = createAdminClient();
  const deadline = Date.now() + 45_000;
  const buffers = await runDueBuffers(admin, { deadline });
  const jobs = await runDueJobs(admin, { deadline });
  return Response.json({ buffers, jobs });
}
