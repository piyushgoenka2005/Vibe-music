import { NextResponse } from "next/server";
import { requireAdmin, adminErrorResponse } from "@/lib/auth/require-admin";
import { getOrderById } from "@/lib/server/orderService";
import {
  updateOrderAdmin,
  deleteOrderAdmin,
  getOrderTimeline,
} from "@/lib/server/adminOrderService";
import { initiateOrderRefund } from "@/lib/server/razorpayRefundService";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  try {
    await requireAdmin("orders:read");
    const { id } = await context.params;
    const order = await getOrderById(id);
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const timeline = await getOrderTimeline(id);
    return NextResponse.json({ order, timeline });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PUT(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const body = await request.json();

    const permission = body.status === "refunded" ? "orders:refund" : "orders:write";
    const admin = await requireAdmin(permission, request);

    // If status is refunded on a paid Razorpay order, trigger gateway refund
    if (body.status === "refunded") {
      const existing = await getOrderById(id);
      if (existing?.paymentStatus === "paid" && existing.razorpayPaymentId) {
        await initiateOrderRefund({
          orderId: id,
          actorEmail: admin.email,
          note: body.note,
          request,
        });
        const order = await getOrderById(id);
        return NextResponse.json({ order, refundedViaRazorpay: true });
      }
    }

    const order = await updateOrderAdmin(
      id,
      {
        status: body.status || undefined,
        paymentStatus: body.paymentStatus || undefined,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        shippingAddress: body.shippingAddress,
        note: body.note,
      },
      { email: admin.email, role: admin.role },
    );

    return NextResponse.json({ order });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const admin = await requireAdmin("orders:write", request);
    const { id } = await context.params;
    const result = await deleteOrderAdmin(id, { email: admin.email, role: admin.role });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
