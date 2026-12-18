import { NextResponse } from "next/server";
import { runGoogleMerchantFeedSync } from "@/lib/google-merchant/sync";
import { logError } from "@/lib/server/logger";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!expectedSecret || token !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const report = await runGoogleMerchantFeedSync("cron:google-merchant");
    return NextResponse.json({ ok: true, report });
  } catch (error) {
    logError("Scheduled Google Merchant feed sync failed", error, "api/cron/google-merchant");
    return NextResponse.json({ error: "Feed sync failed" }, { status: 500 });
  }
}
