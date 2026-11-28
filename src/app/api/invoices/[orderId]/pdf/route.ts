import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/route-utils";
import { RATE_LIMITS } from "@/lib/security/rate-limit";
import { getInvoiceSellerMeta } from "@/features/invoice/server/sellerMeta";
import { generateInvoiceHtml } from "@/features/invoice/server/generateInvoiceHtml";
import { generateInvoicePdfResult } from "@/features/invoice/server/generateInvoicePdf";
import { buildInvoiceDownloadFilename } from "@/features/invoice/server/invoiceUrls";
import {
  invoiceOrderErrorStatus,
  isInvoicePdfEnabled,
  resolveInvoiceOrder,
} from "@/features/invoice/server/resolveInvoiceOrder";
import { calculateGST, SELLER_STATE } from "@/lib/gstCalculator";
import type { Order } from "@/types/order";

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

function buildHtmlFallbackUrl(requestUrl: string, reason: "disabled" | "unavailable"): string {
  const printUrl = new URL(requestUrl);
  printUrl.pathname = printUrl.pathname.replace(/\/pdf\/?$/, "/html");
  printUrl.searchParams.set("print", "1");
  printUrl.searchParams.set("pdfFallback", reason);
  return printUrl.toString();
}

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  const rateLimited = await enforceRateLimit(request, "invoice-pdf", RATE_LIMITS.sensitiveAccess);
  if (rateLimited) return rateLimited;

  try {
    if (!isInvoicePdfEnabled()) {
      return NextResponse.redirect(buildHtmlFallbackUrl(request.url, "disabled"));
    }

    const { orderId } = await context.params;
    const { searchParams } = new URL(request.url);
    const email = searchParams.get("email")?.trim().toLowerCase() ?? undefined;
    const token = searchParams.get("token")?.trim() ?? undefined;

    const resolved = await resolveInvoiceOrder(orderId, email, token);
    if (!resolved.ok) {
      return NextResponse.json(
        { error: resolved.message },
        { status: invoiceOrderErrorStatus(resolved.code) },
      );
    }

    const order = withPreviewInvoice(resolved.order);
    const seller = await getInvoiceSellerMeta();
    const html = generateInvoiceHtml(order, seller, {
      showActions: false,
    });

    const pdfResult = await generateInvoicePdfResult(html);
    if (!pdfResult.ok) {
      console.error(`[invoice-pdf] ${pdfResult.reason}`);
      return NextResponse.redirect(buildHtmlFallbackUrl(request.url, "unavailable"));
    }

    const filename = buildInvoiceDownloadFilename(order);
    const pdfBytes = new Uint8Array(pdfResult.buffer);
    return new NextResponse(pdfBytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Invoice-Pdf-Engine": pdfResult.engine,
      },
    });
  } catch (err: unknown) {
    console.error("[invoice-pdf] failed", err);
    return NextResponse.json({ error: "Unable to generate PDF" }, { status: 500 });
  }
}
