import { listAuditLogsForResource, logAuditEvent } from "@/lib/server/auditLog";
import { releaseOrderInventory } from "@/lib/server/inventoryService";
import {
  notifyOrderRefunded,
  notifyOrderStatusChanged,
} from "@/lib/server/orderNotificationService";
import { syncShipmentForOrderStatus } from "@/lib/server/shipmentService";
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@prisma/client";

const asJsonValue = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;
import { prismaToOrder } from "../prisma/mappers";
import * as pgOrder from "../prisma/orderRepository";
import * as pgUsers from "../prisma/usersRepository";
import type {
  Order,
  OrderStatus,
  PaymentStatus,
  ShippingAddress,
  OrderTimelineEvent,
} from "@/types/order";

export type { OrderTimelineEvent };

export interface PaginatedOrdersResult {
  orders: Order[];
  total?: number;
  hasMore: boolean;
  nextCursor?: string;
}

export interface PaginatedCustomersResult {
  customers: Array<{
    uid: string;
    email: string;
    displayName: string;
    isActive: boolean;
    isAdmin?: boolean;
    adminRole?: string | null;
    orderCount: number;
    totalSpent: number;
    createdAt: string;
  }>;
  total?: number;
  hasMore: boolean;
  nextCursor?: string;
}

export async function listAllOrders(
  options: {
    status?: OrderStatus;
    paymentStatus?: string;
    search?: string;
    from?: string;
    to?: string;
    isTest?: boolean;
    limit?: number;
    offset?: number;
    cursor?: string;
  } = {},
): Promise<PaginatedOrdersResult> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  // Filtering, ordering, and pagination are all pushed into Postgres so admin
  // order search never loads the full table (or skips rows while paging).
  const page = await pgOrder.listOrdersPaginated({
    status: options.status,
    paymentStatus: options.paymentStatus,
    search: options.search,
    from: options.from,
    to: options.to,
    isTest: options.isTest,
    limit,
    cursor: options.cursor,
    offset: options.offset,
  });

  return {
    orders: page.orders,
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
  };
}

export function isTestOrder(order: {
  email?: string | null;
  customerName?: string | null;
  id?: string;
}): boolean {
  const email = (order.email ?? "").toLowerCase().trim();
  const name = (order.customerName ?? "").toLowerCase().trim();
  const id = (order.id ?? "").toLowerCase().trim();

  return (
    email.endsWith("@vibemusic.test") ||
    email.endsWith(".test") ||
    email.endsWith("@example.com") ||
    email.startsWith("monitor-") ||
    email.startsWith("e2e-") ||
    email.includes("test") ||
    name.includes("test") ||
    name.includes("e2e") ||
    id.startsWith("test-") ||
    id.startsWith("e2e-")
  );
}

export function isDeletableOrder(order: {
  status: string;
  paymentStatus: string;
  email?: string | null;
  customerName?: string | null;
  id?: string;
}): boolean {
  if (isTestOrder(order)) return true;
  if (order.status === "pending" || order.status === "cancelled") return true;
  if (order.paymentStatus === "pending" || order.paymentStatus === "failed") return true;
  return false;
}

export async function updateOrderAdmin(
  orderId: string,
  patch: {
    status?: OrderStatus;
    paymentStatus?: string;
    customerName?: string;
    customerPhone?: string | null;
    shippingAddress?: ShippingAddress;
    note?: string;
  },
  actor: { email: string; role?: string },
): Promise<Order> {
  const existingOrder = await pgOrder.fetchOrderById(orderId);
  if (!existingOrder) throw new Error("Order not found");

  const now = new Date().toISOString();
  const orderPatch: Partial<Order> = {
    updatedAt: now,
  };

  if (patch.status && patch.status !== existingOrder.status) {
    if (patch.status === "cancelled" && existingOrder.status !== "cancelled") {
      await releaseOrderInventory(existingOrder);
    }
    if (patch.status === "refunded" && existingOrder.status !== "refunded") {
      if (existingOrder.paymentStatus === "paid" && Boolean(existingOrder.razorpayPaymentId)) {
        throw new Error(
          "This order is still paid on Razorpay. Use “Refund via Razorpay” before marking it refunded.",
        );
      }
      await releaseOrderInventory(existingOrder);
      orderPatch.paymentStatus = "refunded";
      orderPatch.refundedAt = now;
      orderPatch.inventoryStatus = "released";
    }
    orderPatch.status = patch.status;
  }

  if (patch.paymentStatus && patch.paymentStatus !== existingOrder.paymentStatus) {
    orderPatch.paymentStatus = patch.paymentStatus as PaymentStatus;
    if (patch.paymentStatus === "paid" && !existingOrder.paymentCompletedAt) {
      orderPatch.paymentCompletedAt = now;
    }
  }

  if (patch.customerName !== undefined) {
    orderPatch.customerName = patch.customerName;
  }
  if (patch.customerPhone !== undefined) {
    orderPatch.customerPhone = patch.customerPhone ?? undefined;
  }
  if (patch.shippingAddress !== undefined) {
    orderPatch.shippingAddress = patch.shippingAddress;
  }

  const updatedOrder = await pgOrder.patchOrderFields(orderId, orderPatch);

  if (patch.note?.trim()) {
    void logAuditEvent({
      action: "order.note",
      actorEmail: actor.email,
      resourceType: "order",
      resourceId: orderId,
      metadata: {
        note: patch.note.trim(),
        status: updatedOrder.status,
        previousStatus: existingOrder.status,
      },
    });
  }

  if (patch.status && patch.status !== existingOrder.status) {
    await syncShipmentForOrderStatus(updatedOrder, patch.status, actor.email).catch(
      () => undefined,
    );
    if (patch.status === "refunded") {
      void notifyOrderRefunded(updatedOrder);
    } else {
      void notifyOrderStatusChanged(updatedOrder, existingOrder.status);
    }
  }

  return updatedOrder;
}

export async function deleteOrderAdmin(
  orderId: string,
  actor: { email: string; role?: string },
): Promise<{ deletedId: string; wasTest: boolean }> {
  const order = await pgOrder.fetchOrderById(orderId);
  if (!order) throw new Error("Order not found");

  const isTest = isTestOrder(order);
  const isDeletable = isDeletableOrder(order);

  if (!isDeletable && actor.role !== "super_admin") {
    throw new Error(
      "Only test orders or pending/cancelled orders can be deleted. Cancel or refund paid production orders before deletion.",
    );
  }

  if (order.inventoryStatus && order.inventoryStatus !== "released") {
    try {
      await releaseOrderInventory(order);
    } catch (err) {
      console.warn(`[admin] Inventory release failed for ${orderId}:`, err);
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.trackingEvent.deleteMany({ where: { orderId } });
    await tx.shipment.deleteMany({ where: { orderId } });
    await tx.returnRequest.deleteMany({ where: { orderId } });
    await tx.review.updateMany({
      where: { orderId },
      data: { orderId: null },
    });
    await tx.order.delete({ where: { id: orderId } });
  });

  await logAuditEvent({
    action: "order.deleted",
    actorEmail: actor.email,
    resourceType: "order",
    resourceId: orderId,
    metadata: {
      isTest,
      total: order.total,
      status: order.status,
      paymentStatus: order.paymentStatus,
      customerEmail: order.email,
    },
  });

  return { deletedId: orderId, wasTest: isTest };
}

export async function bulkDeleteTestOrders(actor: {
  email: string;
  role?: string;
}): Promise<{ count: number }> {
  const testOrders = await prisma.order.findMany({
    where: {
      OR: [
        { email: { contains: "@vibemusic.test", mode: "insensitive" } },
        { email: { contains: ".test", mode: "insensitive" } },
        { email: { startsWith: "monitor-", mode: "insensitive" } },
        { email: { startsWith: "e2e-", mode: "insensitive" } },
      ],
    },
  });

  if (testOrders.length === 0) {
    return { count: 0 };
  }

  const ids = testOrders.map((o) => o.id);

  for (const o of testOrders) {
    const domainOrder = prismaToOrder(o);
    if (domainOrder.inventoryStatus && domainOrder.inventoryStatus !== "released") {
      try {
        await releaseOrderInventory(domainOrder);
      } catch {
        // ignore
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.trackingEvent.deleteMany({ where: { orderId: { in: ids } } });
    await tx.shipment.deleteMany({ where: { orderId: { in: ids } } });
    await tx.returnRequest.deleteMany({ where: { orderId: { in: ids } } });
    await tx.review.updateMany({
      where: { orderId: { in: ids } },
      data: { orderId: null },
    });
    await tx.order.deleteMany({ where: { id: { in: ids } } });
  });

  await logAuditEvent({
    action: "order.bulk_deleted_test",
    actorEmail: actor.email,
    resourceType: "order",
    metadata: { count: ids.length, ids },
  });

  return { count: ids.length };
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  actor: string,
  note?: string,
): Promise<Order> {
  const existingOrder = await pgOrder.fetchOrderById(orderId);
  if (!existingOrder) throw new Error("Order not found");

  if (status === "cancelled" && existingOrder.status !== "cancelled") {
    await releaseOrderInventory(existingOrder);
  }

  if (status === "refunded" && existingOrder.status !== "refunded") {
    // Paid Razorpay orders must be refunded through the payment gateway — never
    // silently flip status/payment to refunded and skip the money movement.
    if (existingOrder.paymentStatus === "paid" && Boolean(existingOrder.razorpayPaymentId)) {
      throw new Error(
        "This order is still paid on Razorpay. Use “Refund via Razorpay” before marking it refunded.",
      );
    }
    await releaseOrderInventory(existingOrder);
  }

  const now = new Date().toISOString();
  const patch: Partial<Order> = {
    status,
    updatedAt: now,
  };

  if (status === "refunded" && existingOrder.paymentStatus !== "refunded") {
    patch.paymentStatus = "refunded";
    patch.refundedAt = now;
    patch.inventoryStatus = "released";
  }

  const order = await pgOrder.patchOrderFields(orderId, patch);

  if (note?.trim()) {
    void logAuditEvent({
      action: "order.note",
      actorEmail: actor,
      resourceType: "order",
      resourceId: orderId,
      metadata: {
        note: note.trim(),
        status,
        previousStatus: existingOrder.status,
      },
    });
  }

  if (status !== existingOrder.status) {
    if (status === "refunded") {
      void notifyOrderRefunded(order);
    } else {
      void notifyOrderStatusChanged(order, existingOrder.status);
    }
  }

  return order;
}

export async function getOrderTimeline(orderId: string): Promise<OrderTimelineEvent[]> {
  const logs = await listAuditLogsForResource("order", orderId, 50);
  return logs.map((log) => {
    const metadata = log.metadata ?? {};
    const note =
      typeof metadata.note === "string" && metadata.note.trim() ? metadata.note.trim() : undefined;
    const status =
      typeof metadata.status === "string"
        ? (metadata.status as OrderStatus)
        : log.action === "order.refund_initiated"
          ? "refunded"
          : "pending";
    return {
      id: log.id,
      status,
      note,
      actor: log.actorEmail ?? log.actorId ?? "system",
      createdAt: log.createdAt,
      action: log.action,
    };
  });
}

export async function addOrderNote(orderId: string, note: string, actor: string): Promise<void> {
  const existingOrder = await pgOrder.fetchOrderById(orderId);
  if (!existingOrder) throw new Error("Order not found");

  await logAuditEvent({
    action: "order.note",
    actorEmail: actor,
    resourceType: "order",
    resourceId: orderId,
    metadata: {
      note: note.trim(),
      status: existingOrder.status,
    },
  });
}

async function fetchOrderStatsForUsers(
  userIds: string[],
): Promise<Map<string, { count: number; spent: number }>> {
  const stats = new Map<string, { count: number; spent: number }>();
  if (userIds.length === 0) return stats;

  const orders = await pgOrder.listOrdersForUsers(userIds);
  orders.forEach((order) => {
    const uid = order.userId ?? "";
    if (!uid) return;
    const existing = stats.get(uid) ?? { count: 0, spent: 0 };
    existing.count += 1;
    if (order.paymentStatus === "paid" || order.paymentStatus === "cod_pending") {
      existing.spent += order.total;
    }
    stats.set(uid, existing);
  });

  return stats;
}

export async function listCustomers(
  options: {
    search?: string;
    limit?: number;
    offset?: number;
    cursor?: string;
  } = {},
): Promise<PaginatedCustomersResult> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  // DB-side search + pagination (previously capped at the 500 most recent
  // users, which silently hid older customers from search and CSV export).
  const page = await pgUsers.listUsersPaginated({
    search: options.search,
    limit,
    cursor: options.cursor,
    offset: options.offset,
  });

  const userIds = page.users.map((user) => user.id);
  const [orderStats, adminRows] = await Promise.all([
    fetchOrderStatsForUsers(userIds),
    userIds.length > 0
      ? prisma.admin.findMany({
          where: { uid: { in: userIds } },
          select: { uid: true, role: true },
        })
      : Promise.resolve([]),
  ]);
  const adminMap = new Map(adminRows.map((a) => [a.uid, a.role]));

  const customers = page.users.map((user) => {
    const stats = orderStats.get(user.id) ?? { count: 0, spent: 0 };
    return {
      uid: user.id,
      email: user.email,
      displayName: user.name ?? "",
      isActive: user.isActive,
      isAdmin: adminMap.has(user.id),
      adminRole: adminMap.get(user.id) ?? null,
      orderCount: stats.count,
      totalSpent: stats.spent,
      createdAt: user.createdAt,
    };
  });

  return {
    customers,
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
    total: undefined,
  };
}

export async function getCustomerDetail(uid: string) {
  const user = await pgUsers.getUserProfile(uid);
  if (!user) return null;

  const [orders, adminRow] = await Promise.all([
    pgOrder.listOrdersByUserId(uid),
    prisma.admin.findUnique({ where: { uid } }),
  ]);

  return {
    uid,
    email: user.email,
    displayName: user.name ?? "",
    photoURL: user.image ?? null,
    isActive: user.isActive,
    isAdmin: Boolean(adminRow),
    adminRole: adminRow?.role ?? null,
    createdAt: user.createdAt,
    orders,
    orderCount: orders.length,
    totalSpent: orders.reduce((sum, order) => {
      if (order.paymentStatus === "paid" || order.paymentStatus === "cod_pending") {
        return sum + order.total;
      }
      return sum;
    }, 0),
  };
}

export async function updateCustomerStatus(
  uid: string,
  isActive: boolean,
  actor?: { uid?: string; role?: string },
): Promise<void> {
  if (actor?.uid && actor.uid === uid && !isActive) {
    throw new Error("You cannot deactivate your own account");
  }

  const adminRow = await prisma.admin.findUnique({ where: { uid } });
  if (adminRow && !isActive && adminRow.role === "super_admin") {
    if (actor?.role && actor.role !== "super_admin") {
      throw new Error("Only a Super Admin can deactivate another Super Admin account");
    }
    const superCount = await prisma.admin.count({
      where: { role: "super_admin", isActive: true },
    });
    if (superCount <= 1) {
      throw new Error("Cannot deactivate the last active Super Admin");
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: uid },
      data: { isActive },
    });
    if (adminRow) {
      await tx.admin.update({
        where: { uid },
        data: { isActive },
      });
    }
  });
}

export async function eraseCustomer(
  uid: string,
  actor?: { uid?: string; role?: string },
): Promise<void> {
  const user = await pgUsers.getUserProfile(uid);
  if (!user) throw new Error("Customer not found");

  if (actor?.uid && actor.uid === uid) {
    throw new Error("You cannot erase your own account");
  }

  const adminRow = await prisma.admin.findUnique({ where: { uid } });
  if (adminRow) {
    if (adminRow.role === "super_admin") {
      if (actor?.role && actor.role !== "super_admin") {
        throw new Error("Only a Super Admin can erase a Super Admin account");
      }
      if (adminRow.isActive) {
        const superCount = await prisma.admin.count({
          where: { role: "super_admin", isActive: true },
        });
        if (superCount <= 1) {
          throw new Error("Cannot erase the last active Super Admin account");
        }
      }
    }
  }

  const email = user.email;
  await prisma.$transaction(async (tx) => {
    if (adminRow) {
      if (email) {
        await tx.adminNotification.deleteMany({
          where: {
            OR: [
              { title: { contains: email, mode: "insensitive" } },
              { body: { contains: email, mode: "insensitive" } },
            ],
          },
        });
      }
      await tx.admin.deleteMany({ where: { uid } });
    }

    await tx.userNotification.deleteMany({ where: { userId: uid } });
    await tx.session.deleteMany({ where: { userId: uid } });
    await tx.account.deleteMany({ where: { userId: uid } });
    await tx.address.deleteMany({ where: { userId: uid } });
    await tx.wishlist.deleteMany({ where: { userId: uid } });
    await tx.productCompareList.deleteMany({ where: { userId: uid } });

    await tx.order.updateMany({
      where: { userId: uid },
      data: {
        email: `erased+${uid.slice(0, 8)}@deleted.local`,
        customerName: "Erased customer",
        customerPhone: null,
        userId: null,
        shippingAddress: asJsonValue({
          name: "Erased",
          line1: "Redacted",
          city: "Redacted",
          state: "NA",
          postalCode: "000000",
          country: "IN",
        }),
      },
    });
    if (email) {
      await tx.newsletterSubscriber.deleteMany({
        where: { email: email.toLowerCase() },
      });
    }
    await tx.user.delete({ where: { id: uid } });
  });
}
