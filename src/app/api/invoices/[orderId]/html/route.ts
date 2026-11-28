import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/route-utils";
import { RATE_LIMITS } from "@/lib/security/rate-limit";
import { getInvoiceSellerMeta } from "@/features/invoice/server/sellerMeta";
import { generateInvoiceHtml } from "@/features/invoice/server/generateInvoiceHtml";
import { buildInvoiceUrls } from "@/features/invoice/server/invoiceUrls";
import {
  invoiceOrderErrorStatus,
  resolveInvoiceOrder,
} from "@/features/invoice/server/resolveInvoiceOrder";
import { calculateGST, SELLER_STATE } from "@/lib/gstCalculator";
import type { Order } from "@/types/order";

/** For pending/unissued orders, generate a preview invoice on the fly. */
function withPreviewInvoice(order: Order): Order {
  if (order.invoice) return order;
  const preview = calculateGST({
    items: order.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.price,
      gstRate: item.gstRate,
    })),
    couponDiscount: order.couponDiscount ?? 0,
    shippingCharge: order.shippingCharge ?? 0,
    platformFee: order.platformFee,
    sellerState: SELLER_STATE,
    buyerState: order.shippingAddress?.state ?? SELLER_STATE,
  });
  return { ...order, invoice: { ...preview, invoiceNumber: `PREVIEW-${order.id}` } };
}

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const rateLimited = await enforceRateLimit(request, "invoice-html", RATE_LIMITS.sensitiveAccess);
  if (rateLimited) return rateLimited;

  try {
    const { orderId } = await context.params;
    const { searchParams } = new URL(request.url);
    const email = searchParams.get("email")?.trim().toLowerCase() ?? undefined;
    const token = searchParams.get("token")?.trim() ?? undefined;
    const autoPrint = searchParams.get("print") === "1";
    const returnTo = searchParams.get("returnTo")?.trim() ?? undefined;
    const pdfFallbackParam = searchParams.get("pdfFallback");
    const pdfFallbackNotice =
      pdfFallbackParam === "unavailable"
        ? "PDF download is temporarily unavailable. Use Print Invoice (Save as PDF) instead."
        : pdfFallbackParam === "disabled"
          ? "PDF download is not enabled on this server. Use Print Invoice (Save as PDF) instead."
          : undefined;

    if (!orderId) {
      return NextResponse.json({ error: "orderId is required" }, { status: 400 });
    }

    const resolved = await resolveInvoiceOrder(orderId, email, token);
    if (!resolved.ok) {
      return NextResponse.json(
        { error: resolved.message },
        { status: invoiceOrderErrorStatus(resolved.code) },
      );
    }

    const order = withPreviewInvoice(resolved.order);
    const seller = await getInvoiceSellerMeta();
    const invoiceUrls = buildInvoiceUrls(order);
    const html = generateInvoiceHtml(order, seller, {
      autoPrint,
      showActions: true,
      downloadUrl: invoiceUrls?.pdf,
      returnTo,
      pdfFallbackNotice,
    });

    return new NextResponse(html, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (err: unknown) {
    console.error("[invoice-html] failed", err);
    return NextResponse.json({ error: "Unable to generate invoice" }, { status: 500 });
  }
}
