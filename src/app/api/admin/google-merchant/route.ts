import { NextResponse } from "next/server";
import { requireAdmin, adminErrorResponse } from "@/lib/auth/require-admin";
import { prisma } from "@/lib/db/prisma";
import { getGoogleMerchantDiagnostics } from "@/lib/google-merchant/diagnostics";
import {
  deleteFeedHistory,
  invalidateGoogleMerchantFeedCache,
  saveCategoryMappings,
  saveFeedSettings,
} from "@/lib/google-merchant/feedGenerator";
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
    const body = (await request.json()) as {
      categoryMappings?: Record<string, string>;
      feedSettings?: { channelTitle?: string; channelDescription?: string };
    };
    const [savedMappings, savedSettings] = await Promise.all([
      body.categoryMappings
        ? saveCategoryMappings(body.categoryMappings)
        : Promise.resolve(undefined),
      body.feedSettings ? saveFeedSettings(body.feedSettings) : Promise.resolve(undefined),
    ]);
    return NextResponse.json({
      ok: true,
      ...(savedMappings ? { categoryMappings: savedMappings } : {}),
      ...(savedSettings ? { feedSettings: savedSettings } : {}),
    });
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireAdmin("products:write", request);
    const body = (await request.json()) as {
      productId: string;
      price?: number;
      status?: "active" | "draft";
    };
    if (!body.productId) {
      return NextResponse.json({ error: "productId is required" }, { status: 400 });
    }
    const patch: { price?: number; status?: string; updatedAt: string } = {
      updatedAt: new Date().toISOString(),
    };
    if (typeof body.price === "number" && Number.isFinite(body.price) && body.price >= 0) {
      patch.price = body.price;
    }
    if (body.status === "active" || body.status === "draft") {
      patch.status = body.status;
    }
    await prisma.product.update({
      where: { id: body.productId },
      data: patch,
    });
    await invalidateGoogleMerchantFeedCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}

export async function DELETE(request: Request) {
  try {
    await requireAdmin("products:write", request);
    const url = new URL(request.url);
    const all = url.searchParams.get("all") === "true";
    const indexParam = url.searchParams.get("index");
    const index = indexParam !== null ? Number(indexParam) : undefined;
    const history = await deleteFeedHistory({
      all,
      index: typeof index === "number" && Number.isInteger(index) ? index : undefined,
    });
    return NextResponse.json({ ok: true, history });
  } catch (error) {
    return adminErrorResponse(error, request);
  }
}
