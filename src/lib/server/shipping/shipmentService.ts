import "server-only";

import { updateOrderStatus } from "@/lib/server/adminOrderService";
import {
  createTrackingEventRecord,
  getShipmentByOrderId,
  getTrackingEventsByOrderId,
  upsertShipmentRecord,
  updateShipmentStatus,
} from "@/lib/server/shipmentRepository";
import type { Order } from "@/types/order";
import type { LifecycleEvent } from "@/lib/server/notifications/types";
import type {
  PublicShipmentTracking,
  Shipment,
  ShipmentCarrier,
  ShipmentStatus,
  TrackingEvent,
} from "@/types/shipment";
import { carrierLabel, shipmentStatusLabel, SHIPMENT_STATUS_LABELS } from "@/types/shipment";
import type { OrderTracking } from "@/types/orderTracking";
import { toOrderTracking } from "@/types/orderTracking";

const SHIPMENT_LEAD_DAYS: Record<string, number> = {
  overnight: 1,
  express: 2,
  standard: 5,
};

export function computeTentativeDeliveryIso(
  shippingMethod?: string | null,
  fromIso?: string,
): string {
  const days = SHIPMENT_LEAD_DAYS[shippingMethod ?? "standard"] ?? 5;
  const base = fromIso ? new Date(fromIso) : new Date();
  const eta = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  eta.setHours(18, 0, 0, 0);
  return eta.toISOString();
}

export async function ensureOrderShipmentInitialized(
  order: Order,
  actor = "system",
): Promise<{ shipment: Shipment; events: TrackingEvent[] }> {
  const existing = await getShipmentByOrderId(order.id);
  if (existing) {
    const events = await getTrackingEventsByOrderId(order.id).catch(() => [] as TrackingEvent[]);
    return { shipment: existing, events };
  }

  const now = new Date().toISOString();
  const estimatedDelivery = computeTentativeDeliveryIso(
    order.shippingMethod,
    order.createdAt || now,
  );
  const shipment = await upsertShipmentRecord(order.id, {
    trackingNumber: `VM-${order.id}`,
    carrier: "delhivery",
    carrierName: "Vibe Music Dispatch",
    status: "pending",
    estimatedDelivery,
    shippedAt: null,
    deliveredAt: null,
  });

  const initialEvent = await createTrackingEventRecord({
    shipmentId: shipment.id,
    orderId: order.id,
    status: "pending",
    title: "Order placed & confirmed",
    description:
      order.paymentMethod === "cod"
        ? "COD order confirmed and queued for packing and dispatch."
        : "Payment received — order queued for packing and dispatch.",
    occurredAt: now,
    actor,
  });

  return { shipment, events: [initialEvent] };
}

export async function syncShipmentForOrderStatus(
  order: Order,
  orderStatus: Order["status"],
  actor: string,
): Promise<void> {
  const statusMap: Partial<
    Record<Order["status"], { status: ShipmentStatus; title: string; description: string }>
  > = {
    processing: {
      status: "label_created",
      title: "Packed & ready for dispatch",
      description: "Your order has been packed and shipment label is prepared.",
    },
    shipped: {
      status: "in_transit",
      title: "Dispatched & in transit",
      description: "Your shipment has been handed over to the courier and is on the way.",
    },
    delivered: {
      status: "delivered",
      title: "Delivered",
      description: "Your order has been delivered.",
    },
    cancelled: {
      status: "returned",
      title: "Order cancelled",
      description: "Shipment cancelled following order cancellation.",
    },
  };

  const mapped = statusMap[orderStatus];
  if (!mapped) return;

  const { shipment } = await ensureOrderShipmentInitialized(order, actor);
  if (shipment.status === mapped.status) return;

  const now = new Date().toISOString();
  await createTrackingEventRecord({
    shipmentId: shipment.id,
    orderId: order.id,
    status: mapped.status,
    title: mapped.title,
    description: mapped.description,
    occurredAt: now,
    actor,
  });

  await updateShipmentStatus(order.id, mapped.status, {
    shippedAt:
      shipment.shippedAt ??
      (mapped.status === "in_transit" || mapped.status === "delivered" ? now : undefined),
    deliveredAt: mapped.status === "delivered" ? now : undefined,
  });
}

function defaultEventTitle(status: ShipmentStatus): string {
  return SHIPMENT_STATUS_LABELS[status] ?? status;
}

function mapOrderStatusForShipment(status: ShipmentStatus): Order["status"] | null {
  switch (status) {
    case "label_created":
    case "picked_up":
    case "in_transit":
    case "out_for_delivery":
      return "shipped";
    case "delivered":
      return "delivered";
    default:
      return null;
  }
}

export function toPublicShipmentTracking(
  shipment: Shipment | null,
  events: TrackingEvent[],
): PublicShipmentTracking | null {
  if (!shipment) return null;

  return {
    trackingNumber: shipment.trackingNumber,
    carrier: shipment.carrierName,
    carrierCode: shipment.carrier,
    status: shipment.status,
    statusLabel: shipmentStatusLabel(shipment.status),
    estimatedDelivery: shipment.estimatedDelivery,
    shippedAt: shipment.shippedAt,
    deliveredAt: shipment.deliveredAt,
    events: events.map((event) => ({
      id: event.id,
      status: event.status,
      title: event.title,
      description: event.description,
      location: event.location,
      occurredAt: event.occurredAt,
    })),
  };
}

export async function getOrderShipmentDetails(orderId: string): Promise<{
  shipment: Shipment | null;
  events: TrackingEvent[];
}> {
  const [shipment, events] = await Promise.all([
    getShipmentByOrderId(orderId),
    getTrackingEventsByOrderId(orderId).catch((error) => {
      console.error("[shipment] Failed to load tracking events", orderId, error);
      return [] as TrackingEvent[];
    }),
  ]);
  return { shipment, events };
}

export async function buildPublicOrderTracking(order: Order): Promise<{
  order: OrderTracking;
  shipment: PublicShipmentTracking | null;
}> {
  const { shipment, events } = await getOrderShipmentDetails(order.id);
  const orderTracking = toOrderTracking(order);

  if (shipment) {
    orderTracking.trackingNumber = shipment.trackingNumber;
    orderTracking.carrier = shipment.carrierName;
    orderTracking.estimatedDelivery = shipment.estimatedDelivery ?? null;
  }

  return {
    order: orderTracking,
    shipment: toPublicShipmentTracking(shipment, events),
  };
}

export async function upsertOrderShipment(
  orderId: string,
  input: {
    trackingNumber: string;
    carrier: ShipmentCarrier;
    carrierName?: string;
    status?: ShipmentStatus;
    estimatedDelivery?: string | null;
  },
  actor: string,
): Promise<{ shipment: Shipment; events: TrackingEvent[] }> {
  const existing = await getShipmentByOrderId(orderId);
  const status = input.status ?? existing?.status ?? "label_created";
  const carrierName = input.carrierName?.trim() || carrierLabel(input.carrier);
  const now = new Date().toISOString();

  const shipment = await upsertShipmentRecord(orderId, {
    trackingNumber: input.trackingNumber.trim(),
    carrier: input.carrier,
    carrierName,
    status,
    estimatedDelivery: input.estimatedDelivery ?? existing?.estimatedDelivery ?? null,
    shippedAt: existing?.shippedAt ?? (status !== "pending" ? now : null),
    deliveredAt: status === "delivered" ? now : (existing?.deliveredAt ?? null),
  });

  let events = await getTrackingEventsByOrderId(orderId);

  if (!existing) {
    const created = await createTrackingEventRecord({
      shipmentId: shipment.id,
      orderId,
      status: shipment.status,
      title: "Shipment created",
      description: `Tracking number ${shipment.trackingNumber} assigned via ${carrierName}.`,
      occurredAt: now,
      actor,
    });
    events = [created, ...events];
  }

  const orderStatus = mapOrderStatusForShipment(shipment.status);
  if (orderStatus) {
    await updateOrderStatus(
      orderId,
      orderStatus,
      actor,
      `Shipment ${shipmentStatusLabel(shipment.status)}`,
    );
  }

  // Realtime customer comms — fire-and-forget, never blocks admin workflow.
  const statusChanged = existing?.status !== shipment.status;
  if (statusChanged) {
    void notifyShipmentTransition(orderId, shipment.status, shipment.trackingNumber, carrierName);
  }

  return { shipment, events };
}

const SHIPMENT_EVENT_MAP: Partial<Record<ShipmentStatus, LifecycleEvent>> = {
  picked_up: "packed",
  in_transit: "shipped",
  out_for_delivery: "out_for_delivery",
  delivered: "delivered",
};

async function notifyShipmentTransition(
  orderId: string,
  status: ShipmentStatus,
  trackingNumber: string,
  carrierName: string,
): Promise<void> {
  try {
    const event = SHIPMENT_EVENT_MAP[status];
    if (!event) return;

    const { fetchOrderById } = await import("@/lib/server/prisma/orderRepository");
    const order = await fetchOrderById(orderId);
    if (!order) return;

    const { dispatchLifecycleNotification } = await import("@/lib/server/notifications");
    await dispatchLifecycleNotification({
      event,
      recipient: {
        email: order.email,
        phone: order.shippingAddress?.phone ?? null,
        userId: order.userId ?? null,
        customerName: order.customerName ?? null,
      },
      context: {
        orderId: order.id,
        trackingNumber,
        courier: carrierName,
        trackingToken: order.trackingToken ?? null,
        total: order.total,
        orderUrl: order.trackingToken
          ? `${process.env.NEXT_PUBLIC_SITE_URL ?? "https://vibemusic.in"}/track-order?orderId=${encodeURIComponent(order.id)}&trackingToken=${encodeURIComponent(order.trackingToken)}`
          : undefined,
      },
    });
  } catch {
    /* notifications must never break fulfillment */
  }
}

export async function addOrderTrackingEvent(
  orderId: string,
  input: {
    status: ShipmentStatus;
    title?: string;
    description?: string;
    location?: string;
    occurredAt?: string;
  },
  actor: string,
): Promise<{ shipment: Shipment; event: TrackingEvent; events: TrackingEvent[] }> {
  const shipment = await getShipmentByOrderId(orderId);
  if (!shipment) {
    throw new Error("Shipment not found for this order. Add tracking details first.");
  }

  const event = await createTrackingEventRecord({
    shipmentId: shipment.id,
    orderId,
    status: input.status,
    title: input.title?.trim() || defaultEventTitle(input.status),
    description: input.description?.trim(),
    location: input.location?.trim(),
    occurredAt: input.occurredAt,
    actor,
  });

  const now = new Date().toISOString();
  await updateShipmentStatus(orderId, input.status, {
    shippedAt: shipment.shippedAt ?? now,
    deliveredAt: input.status === "delivered" ? now : undefined,
  });

  const orderStatus = mapOrderStatusForShipment(input.status);
  if (orderStatus) {
    await updateOrderStatus(orderId, orderStatus, actor, event.title);
  }

  const events = await getTrackingEventsByOrderId(orderId);
  const updatedShipment = (await getShipmentByOrderId(orderId))!;

  return { shipment: updatedShipment, event, events };
}
