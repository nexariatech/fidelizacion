import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { runBillingCron } from "@/server/services/commercial/billing";

export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// Proceso diario (Vercel Cron): suspende a los comercios en mora cuyo plazo venció.
export async function GET(request: NextRequest) {
  if (!authorized(request)) return new NextResponse("No autorizado", { status: 401 });
  const result = await runBillingCron(getDb());
  return NextResponse.json({ ok: true, checked: result.checked, suspended: result.suspended.length });
}
