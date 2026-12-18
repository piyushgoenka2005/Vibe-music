import { NextResponse } from "next/server";
import { requireAdmin, adminErrorResponse } from "@/lib/auth/require-admin";
import { getGoogleMerchantDiagnostics } from "@/lib/google-merchant/diagnostics";
import { runGoogleMerchantFeedSync } from "@/lib/google-merchant/sync";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin("products:read", request);
    const diagnostics = await getGoogleMerchantDiagnostics();
    return NextResponse.json(diagnostics);
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin("products:write", request);
    const report = await runGoogleMerchantFeedSync(admin.email);
    return NextResponse.json({ ok: true, report });
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}
