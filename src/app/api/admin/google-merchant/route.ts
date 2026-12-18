import { NextResponse } from "next/server";
import { requireAdmin, adminErrorResponse } from "@/lib/auth/require-admin";
import { getGoogleMerchantDiagnostics } from "@/lib/google-merchant/diagnostics";
import { saveCategoryMappings } from "@/lib/google-merchant/feedGenerator";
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
    const body = (await request.json().catch(() => ({}))) as { action?: string };
    const label = body.action === "validate" ? `${admin.email} (validate)` : admin.email;
    const report = await runGoogleMerchantFeedSync(label);
    return NextResponse.json({ ok: true, report });
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}

export async function PUT(request: Request) {
  try {
    await requireAdmin("products:write", request);
    const body = (await request.json()) as { categoryMappings?: Record<string, string> };
    const saved = await saveCategoryMappings(body.categoryMappings ?? {});
    return NextResponse.json({ ok: true, categoryMappings: saved });
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}
