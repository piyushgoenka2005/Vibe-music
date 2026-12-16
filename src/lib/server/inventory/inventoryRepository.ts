import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { asJsonValue, productToPrisma } from "@/lib/server/prisma/mappers";
import { loadProducts } from "@/lib/server/catalogRepository";
import { clampPageLimit, pageFromRows } from "@/lib/server/prisma/pagination";
import { invalidateCatalogCache } from "@/lib/server/storeCatalogRepository";
import {
  getAvailableStock,
  stockToAvailability,
  validateAvailability,
} from "@/lib/inventory/stockMath";
import type {
  InventoryLog,
  InventoryLogAction,
  OrderInventoryLine,
  ProductStockSnapshot,
} from "@/types/inventory";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "@/types/inventory";
import type { OrderInventoryStatus } from "@/types/inventory";

export { getAvailableStock };

type ProductRow = {
  id: string;
  name: string;
  sku: string;
  stock: number;
  stockQuantity: number | null;
  reservedStock: number | null;
  lowStockThreshold: number | null;
  status: string;
  availability: string;
  detail: unknown;
};

type Tx = Prisma.TransactionClient;

function readSnapshot(productId: string, row: ProductRow): ProductStockSnapshot {
  const stock = Number(row.stock ?? row.stockQuantity ?? 0);
  const reservedStock = Number(row.reservedStock ?? 0);
  return {
    productId,
    sku: row.sku,
    name: row.name,
    stock,
    reservedStock,
    lowStockThreshold: Number(row.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD),
    status: row.status,
  };
}

function createLogId(): string {
  return `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function readVariantStock(row: ProductRow, variantId: string): number | null {
  const detail = row.detail as { variants?: Array<{ id: string; stock?: number }> } | null;
  const variants = detail?.variants;
  if (!Array.isArray(variants)) return null;
  const variant = variants.find((entry) => entry.id === variantId);
  if (!variant) return null;

  if (variant.stock !== undefined && variant.stock !== null) {
    return Number(variant.stock);
  }

  const parentStock = Number(row.stock ?? row.stockQuantity ?? 0);
  const reservedStock = Number(row.reservedStock ?? 0);
  return getAvailableStock(parentStock, reservedStock);
}

function buildVariantStockPatch(
  row: ProductRow,
  variantId: string,
  delta: number,
): Record<string, unknown> {
  const detail = (row.detail as Record<string, unknown> | null) ?? {};
  const variants = Array.isArray((detail as { variants?: unknown }).variants)
    ? [...(detail as { variants: Array<Record<string, unknown>> }).variants]
    : [];
  const index = variants.findIndex((entry) => entry.id === variantId);
  if (index < 0) {
    throw new Error(`Variant not found: ${variantId}`);
  }

  const currentStock =
    variants[index]!.stock !== undefined && variants[index]!.stock !== null
      ? Number(variants[index]!.stock)
      : (readVariantStock(row, variantId) ?? 0);
  const newStock = currentStock + delta;
  if (newStock < 0) {
    throw new Error(`Invalid variant stock for ${variantId}`);
  }

  variants[index] = {
    ...variants[index],
    stock: newStock,
    availability: newStock <= 0 ? "out-of-stock" : newStock <= 5 ? "limited" : "in-stock",
  };

  const parentStock = variants.reduce((sum, entry) => sum + Number(entry.stock ?? 0), 0);
  const reservedStock = Number(row.reservedStock ?? 0);
  const now = new Date().toISOString();

  return {
    detail: { ...detail, variants },
    stock: parentStock,
    stockQuantity: parentStock,
    availability: stockToAvailability(parentStock, reservedStock),
    updatedAt: now,
  };
}

async function writeInventoryLog(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  log: Omit<InventoryLog, "id"> & { id?: string },
): Promise<void> {
  const id = log.id ?? createLogId();
  await tx.inventoryLog.create({
    data: {
      id,
      productId: log.productId,
      sku: log.sku,
      orderId: log.orderId ?? null,
      previousStock: log.previousStock,
      newStock: log.newStock,
      quantityChanged: log.quantityChanged,
      action: log.action,
      adminId: log.adminId ?? null,
      timestamp: log.timestamp,
      previousReserved: log.previousReserved ?? null,
      newReserved: log.newReserved ?? null,
      note: log.note ?? null,
    },
  });
}

async function loadProductRows(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  productIds: string[],
): Promise<Map<string, ProductRow>> {
  const uniqueIds = [...new Set(productIds)];
  const rows = await tx.product.findMany({ where: { id: { in: uniqueIds } } });
  const map = new Map<string, ProductRow>();
  for (const row of rows) {
    map.set(row.id, row);
  }
  for (const productId of uniqueIds) {
    if (!map.has(productId)) {
      const localProducts = loadProducts();
      const local = localProducts.find((p) => p.id === productId);
      if (local) {
        const created = await tx.product.upsert({
          where: { id: local.id },
          create: productToPrisma(local),
          update: productToPrisma(local),
        });
        map.set(created.id, created as unknown as ProductRow);
      } else {
        throw new Error(`Product not found: ${productId}`);
      }
    }
  }
  return map;
}

/**
 * Serialize every order-driven inventory transition.  The payment verifier and
 * Razorpay webhook can legitimately arrive at the same time; locking the order
 * row before inspecting its state makes the inventory transition idempotent.
 * Product locks then prevent a concurrent reservation from calculating from a
 * stale stock snapshot.
 */
async function lockOrderAndProducts(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  orderId: string,
  productIds: string[],
): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE
  `;

  const uniqueProductIds = [...new Set(productIds.filter(Boolean))].sort();
  if (uniqueProductIds.length > 0) {
    await tx.$queryRaw`
      SELECT id FROM products WHERE id IN (${Prisma.join(uniqueProductIds)}) FOR UPDATE
    `;
  }
}

async function applyVariantStockChanges(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  orderId: string,
  items: OrderInventoryLine[],
  productRows: Map<string, ProductRow>,
  deltaForItem: (item: OrderInventoryLine) => number,
  action: InventoryLogAction,
  now: string,
  adminId?: string | null,
): Promise<void> {
  const byProduct = new Map<string, OrderInventoryLine[]>();
  for (const item of items) {
    if (!item.variantId) continue;
    const list = byProduct.get(item.productId) ?? [];
    list.push(item);
    byProduct.set(item.productId, list);
  }

  for (const [productId, productItems] of byProduct) {
    let row = { ...productRows.get(productId)! };
    for (const item of productItems) {
      if (!item.variantId) continue;
      const previousStock = readVariantStock(row, item.variantId) ?? 0;
      const delta = deltaForItem(item);
      const patch = buildVariantStockPatch(row, item.variantId, delta);
      row = { ...row, ...patch, detail: patch.detail } as ProductRow;
      productRows.set(productId, row);
      await tx.product.update({
        where: { id: productId },
        data: {
          detail: asJsonValue(patch.detail),
          stock: Number(patch.stock),
          stockQuantity: Number(patch.stockQuantity),
          availability: String(patch.availability),
          updatedAt: String(patch.updatedAt),
        },
      });
      await writeInventoryLog(tx, {
        productId,
        sku: item.variantId,
        orderId,
        previousStock,
        newStock: previousStock + delta,
        quantityChanged: delta,
        action,
        adminId: adminId ?? null,
        timestamp: now,
      });
    }
  }
}

/** Lean stock listing for admin inventory — no full catalog JSON blobs. */
export async function listAllProductStockSnapshots(): Promise<
  Array<ProductStockSnapshot & { updatedAt: string }>
> {
  const rows = await prisma.product.findMany({
    select: {
      id: true,
      name: true,
      sku: true,
      stock: true,
      stockQuantity: true,
      reservedStock: true,
      lowStockThreshold: true,
      status: true,
      availability: true,
      updatedAt: true,
    },
    orderBy: { stock: "asc" },
  });
  return rows.map((row) => ({
    ...readSnapshot(row.id, row as unknown as ProductRow),
    updatedAt: String(row.updatedAt),
  }));
}

export async function getDirectOutOfStockProducts(limit = 10) {
  const rows = await prisma.product.findMany({
    where: {
      OR: [{ stock: { lte: 0 } }, { availability: "out-of-stock" }],
    },
    select: {
      id: true,
      name: true,
      sku: true,
      stock: true,
      reservedStock: true,
      lowStockThreshold: true,
    },
    orderBy: { stock: "asc" },
    take: limit,
  });
  return rows.map((product) => {
    const reserved = product.reservedStock ?? 0;
    const available = Math.max(0, product.stock - reserved);
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      stockQuantity: product.stock,
      reservedQuantity: reserved,
      availableQuantity: available,
      lowStockThreshold: product.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD,
      availability: "out-of-stock" as const,
    };
  });
}

export async function getDirectLowStockProducts(limit = 10) {
  const rows = await prisma.product.findMany({
    where: {
      stock: { gt: 0, lte: 10 },
      availability: { not: "out-of-stock" },
    },
    select: {
      id: true,
      name: true,
      sku: true,
      stock: true,
      reservedStock: true,
      lowStockThreshold: true,
    },
    orderBy: { stock: "asc" },
    take: limit,
  });
  return rows.map((product) => {
    const reserved = product.reservedStock ?? 0;
    const available = Math.max(0, product.stock - reserved);
    const threshold = product.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      stockQuantity: product.stock,
      reservedQuantity: reserved,
      availableQuantity: available,
      lowStockThreshold: threshold,
      availability: (available <= 0
        ? "out-of-stock"
        : available <= threshold
          ? "limited"
          : "in-stock") as "limited" | "in-stock" | "out-of-stock",
    };
  });
}

export async function getDirectInventoryStats() {
  const [totalSkus, totalUnitsAgg, outOfStockCount, lowStockCount] = await Promise.all([
    prisma.product.count(),
    prisma.product.aggregate({ _sum: { stock: true } }),
    prisma.product.count({
      where: {
        OR: [{ stock: { lte: 0 } }, { availability: "out-of-stock" }],
      },
    }),
    prisma.product.count({
      where: {
        stock: { gt: 0, lte: 10 },
        availability: { not: "out-of-stock" },
      },
    }),
  ]);
  const totalUnits = Number(totalUnitsAgg._sum.stock ?? 0);
  return {
    totalSkus,
    lowStock: lowStockCount,
    outOfStock: outOfStockCount,
    totalUnits,
    totalAvailableUnits: totalUnits,
  };
}

export async function fetchProductStockSnapshots(
  productIds: string[],
): Promise<Map<string, ProductStockSnapshot>> {
  const uniqueIds = [...new Set(productIds.filter(Boolean))];
  const map = new Map<string, ProductStockSnapshot>();
  if (uniqueIds.length === 0) return map;

  const rows = await prisma.product.findMany({
    where: { id: { in: uniqueIds } },
    select: {
      id: true,
      sku: true,
      name: true,
      stock: true,
      stockQuantity: true,
      reservedStock: true,
      lowStockThreshold: true,
      status: true,
      availability: true,
      detail: true,
    },
  });
  rows.forEach((row) => {
    map.set(row.id, readSnapshot(row.id, row as unknown as ProductRow));
  });
  return map;
}

export async function validateStockAvailability(items: OrderInventoryLine[]): Promise<void> {
  const allProductIds = [...new Set(items.map((item) => item.productId).filter(Boolean))];
  if (allProductIds.length === 0) return;

  const parentItems: OrderInventoryLine[] = [];
  const variantItems: OrderInventoryLine[] = [];

  for (const item of items) {
    if (!item.variantId) {
      parentItems.push(item);
      continue;
    }
    variantItems.push(item);
  }

  // Single unified batched query for both parent and variant lines
  const rows = await prisma.product.findMany({
    where: { id: { in: allProductIds } },
    select: {
      id: true,
      sku: true,
      name: true,
      stock: true,
      stockQuantity: true,
      reservedStock: true,
      lowStockThreshold: true,
      status: true,
      availability: true,
      detail: true,
    },
  });
  const rowMap = new Map(rows.map((row) => [row.id, row as unknown as ProductRow]));

  const variantErrors: string[] = [];
  if (variantItems.length > 0) {
    for (const item of variantItems) {
      const row = rowMap.get(item.productId);
      if (!row) {
        variantErrors.push(`${item.name ?? item.productId}: product not found`);
        continue;
      }

      const available = readVariantStock(row, item.variantId!);
      if (available === null) {
        variantErrors.push(`${item.name ?? item.productId}: variant not found`);
        continue;
      }

      if (item.quantity > available) {
        variantErrors.push(
          `${item.name ?? item.productId}: requested ${item.quantity}, available ${available}`,
        );
      }
    }
  }

  if (variantErrors.length > 0) {
    throw new Error(`Insufficient stock: ${variantErrors.join("; ")}`);
  }

  if (parentItems.length === 0) return;

  const snapshots = new Map<string, ProductStockSnapshot>();
  parentItems.forEach((item) => {
    const row = rowMap.get(item.productId);
    if (row) {
      snapshots.set(item.productId, readSnapshot(item.productId, row));
    }
  });

  const errors = validateAvailability(
    parentItems.map((item) => ({
      productId: item.productId,
      name: item.name ?? item.productId,
      quantity: item.quantity,
    })),
    new Map(
      [...snapshots.entries()].map(([id, snap]) => [
        id,
        {
          name: snap.name,
          stock: snap.stock,
          reservedStock: snap.reservedStock,
          status: snap.status,
        },
      ]),
    ),
  );

  if (errors.length > 0) {
    const detail = errors
      .map((e) => `${e.name}: requested ${e.quantity}, available ${e.available}`)
      .join("; ");
    throw new Error(`Insufficient stock: ${detail}`);
  }
}

export async function reserveStockForOrder(
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  const parentItems = items.filter((item) => !item.variantId);
  const variantItems = items.filter((item) => item.variantId);

  await prisma.$transaction(
    async (tx) => {
      const lockedOrders = await tx.$queryRaw<
        Array<{ id: string; inventoryStatus: string | null }>
      >`
        SELECT id, inventory_status AS "inventoryStatus" FROM orders WHERE id = ${orderId} FOR UPDATE
      `;
      const lockedOrder = lockedOrders[0];
      if (!lockedOrder) throw new Error("Order not found");

      const currentStatus = (lockedOrder.inventoryStatus ?? "none") as OrderInventoryStatus;
      if (currentStatus === "reserved" || currentStatus === "fulfilled") {
        return;
      }

      const uniqueProductIds = [
        ...new Set(items.map((item) => item.productId).filter(Boolean)),
      ].sort();
      if (uniqueProductIds.length > 0) {
        await tx.$queryRaw`
          SELECT id FROM products WHERE id IN (${Prisma.join(uniqueProductIds)}) FOR UPDATE
        `;
      }

      const productRows = await loadProductRows(tx, uniqueProductIds);

      if (parentItems.length > 0) {
        const snapshots = new Map<string, ProductStockSnapshot>();
        for (const item of parentItems) {
          snapshots.set(
            item.productId,
            readSnapshot(item.productId, productRows.get(item.productId)!),
          );
        }

        const errors = validateAvailability(
          parentItems.map((item) => ({
            productId: item.productId,
            name: snapshots.get(item.productId)?.name ?? item.productId,
            quantity: item.quantity,
          })),
          new Map(
            [...snapshots.entries()].map(([id, snap]) => [
              id,
              {
                name: snap.name,
                stock: snap.stock,
                reservedStock: snap.reservedStock,
                status: snap.status,
              },
            ]),
          ),
        );

        if (errors.length > 0) {
          const detail = errors
            .map((e) => `${e.name}: requested ${e.quantity}, available ${e.available}`)
            .join("; ");
          throw new Error(`Insufficient stock: ${detail}`);
        }
      }

      for (const item of variantItems) {
        const row = productRows.get(item.productId)!;
        const available = readVariantStock(row, item.variantId!) ?? 0;
        if (item.quantity > available) {
          throw new Error(
            `Insufficient variant stock for ${item.name ?? item.variantId}: requested ${item.quantity}, available ${available}`,
          );
        }
      }

      const now = new Date().toISOString();

      for (const item of parentItems) {
        const snapshot = readSnapshot(item.productId, productRows.get(item.productId)!);
        const previousReserved = snapshot.reservedStock;
        const newReserved = previousReserved + item.quantity;

        await tx.product.update({
          where: { id: item.productId },
          data: { reservedStock: newReserved, updatedAt: now },
        });

        await writeInventoryLog(tx, {
          productId: item.productId,
          sku: snapshot.sku,
          orderId,
          previousStock: snapshot.stock,
          newStock: snapshot.stock,
          quantityChanged: item.quantity,
          action: "order_created",
          adminId: null,
          timestamp: now,
          previousReserved,
          newReserved,
        });
      }

      await applyVariantStockChanges(
        tx,
        orderId,
        variantItems,
        productRows,
        (item) => -item.quantity,
        "order_created",
        now,
      );

      await tx.order.update({
        where: { id: orderId },
        data: { inventoryStatus: "reserved", updatedAt: now },
      });
    },
    { maxWait: 10_000, timeout: 20_000 },
  );

  invalidateCatalogCache();
}

export async function fulfillReservedStockForOrderInTx(
  tx: Tx,
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  const parentItems = items.filter((item) => !item.variantId);
  const variantItems = items.filter((item) => item.variantId);

  await lockOrderAndProducts(
    tx,
    orderId,
    items.map((item) => item.productId),
  );
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("Order not found");

  const currentStatus = (order.inventoryStatus ?? "none") as OrderInventoryStatus;
  if (currentStatus === "fulfilled") return;
  if (currentStatus !== "reserved") {
    throw new Error(`Cannot fulfill inventory for order in status: ${currentStatus}`);
  }

  const productRows = await loadProductRows(
    tx,
    items.map((item) => item.productId),
  );
  const now = new Date().toISOString();
  const variantInventoryHeld = variantItems.length > 0;

  for (const item of parentItems) {
    const snap = readSnapshot(item.productId, productRows.get(item.productId)!);
    const previousStock = snap.stock;
    const previousReserved = snap.reservedStock;
    const newStock = previousStock - item.quantity;
    const newReserved = previousReserved - item.quantity;

    if (newStock < 0 || newReserved < 0) {
      throw new Error(`Invalid stock state for product ${item.productId}`);
    }

    await tx.product.update({
      where: { id: item.productId },
      data: {
        stock: newStock,
        stockQuantity: newStock,
        reservedStock: newReserved,
        availability: stockToAvailability(newStock, newReserved),
        updatedAt: now,
      },
    });

    await writeInventoryLog(tx, {
      productId: item.productId,
      sku: snap.sku,
      orderId,
      previousStock,
      newStock,
      quantityChanged: -item.quantity,
      action: "order_paid",
      adminId: null,
      timestamp: now,
      previousReserved,
      newReserved,
    });
  }

  if (!variantInventoryHeld) {
    await applyVariantStockChanges(
      tx,
      orderId,
      variantItems,
      productRows,
      (item) => -item.quantity,
      "order_paid",
      now,
    );
  }

  await tx.order.update({
    where: { id: orderId },
    data: { inventoryStatus: "fulfilled", updatedAt: now },
  });
}

export async function fulfillReservedStockForOrder(
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  await prisma.$transaction((tx) => fulfillReservedStockForOrderInTx(tx, orderId, items));

  invalidateCatalogCache();
}

export async function reserveAndFulfillStockForOrderInTx(
  tx: Tx,
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  await lockOrderAndProducts(
    tx,
    orderId,
    items.map((item) => item.productId),
  );
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("Order not found");

  const currentStatus = (order.inventoryStatus ?? "none") as OrderInventoryStatus;
  if (currentStatus === "fulfilled") return;

  const productRows = await loadProductRows(
    tx,
    items.map((item) => item.productId),
  );
  const snapshots = new Map<string, ProductStockSnapshot>();
  for (const [productId, row] of productRows) {
    snapshots.set(productId, readSnapshot(productId, row));
  }

  const parentItems = items.filter((item) => !item.variantId);
  const variantItems = items.filter((item) => item.variantId);

  const errors = validateAvailability(
    items.map((item) => ({
      productId: item.productId,
      name: snapshots.get(item.productId)?.name ?? item.productId,
      quantity: item.quantity,
    })),
    new Map(
      [...snapshots.entries()].map(([id, snap]) => [
        id,
        {
          name: snap.name,
          stock: snap.stock,
          reservedStock: snap.reservedStock,
          status: snap.status,
        },
      ]),
    ),
  );

  if (errors.length > 0) {
    const detail = errors
      .map((e) => `${e.name}: requested ${e.quantity}, available ${e.available}`)
      .join("; ");
    throw new Error(`Insufficient stock: ${detail}`);
  }

  for (const item of variantItems) {
    const row = productRows.get(item.productId)!;
    const available = readVariantStock(row, item.variantId!) ?? 0;
    if (item.quantity > available) {
      throw new Error(
        `Insufficient variant stock for ${item.name ?? item.variantId}: requested ${item.quantity}, available ${available}`,
      );
    }
  }

  const now = new Date().toISOString();

  for (const item of parentItems) {
    const snap = snapshots.get(item.productId)!;
    const previousStock = snap.stock;
    const newStock = previousStock - item.quantity;

    await tx.product.update({
      where: { id: item.productId },
      data: {
        stock: newStock,
        stockQuantity: newStock,
        availability: stockToAvailability(newStock, snap.reservedStock),
        updatedAt: now,
      },
    });

    await writeInventoryLog(tx, {
      productId: item.productId,
      sku: snap.sku,
      orderId,
      previousStock,
      newStock,
      quantityChanged: -item.quantity,
      action: "order_paid",
      adminId: null,
      timestamp: now,
      previousReserved: snap.reservedStock,
      newReserved: snap.reservedStock,
    });
  }

  await applyVariantStockChanges(
    tx,
    orderId,
    variantItems,
    productRows,
    (item) => -item.quantity,
    "order_paid",
    now,
  );

  await tx.order.update({
    where: { id: orderId },
    data: { inventoryStatus: "fulfilled", updatedAt: now },
  });
}

export async function reserveAndFulfillStockForOrder(
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  await prisma.$transaction((tx) => reserveAndFulfillStockForOrderInTx(tx, orderId, items));

  invalidateCatalogCache();
}

export async function releaseReservedStockForOrderInTx(
  tx: Tx,
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  const parentItems = items.filter((item) => !item.variantId);
  const variantItems = items.filter((item) => item.variantId);

  await lockOrderAndProducts(
    tx,
    orderId,
    items.map((item) => item.productId),
  );
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("Order not found");

  const currentStatus = (order.inventoryStatus ?? "none") as OrderInventoryStatus;
  if (currentStatus === "released" || currentStatus === "fulfilled") return;
  if (currentStatus !== "reserved") return;

  const productRows = await loadProductRows(
    tx,
    items.map((item) => item.productId),
  );
  const now = new Date().toISOString();
  const variantInventoryHeld = variantItems.length > 0;

  for (const item of parentItems) {
    const snap = readSnapshot(item.productId, productRows.get(item.productId)!);
    const previousReserved = snap.reservedStock;
    const newReserved = Math.max(0, previousReserved - item.quantity);

    await tx.product.update({
      where: { id: item.productId },
      data: {
        reservedStock: newReserved,
        availability: stockToAvailability(snap.stock, newReserved),
        updatedAt: now,
      },
    });

    await writeInventoryLog(tx, {
      productId: item.productId,
      sku: snap.sku,
      orderId,
      previousStock: snap.stock,
      newStock: snap.stock,
      quantityChanged: -item.quantity,
      action: "order_cancelled",
      adminId: null,
      timestamp: now,
      previousReserved,
      newReserved,
    });
  }

  if (variantInventoryHeld) {
    await applyVariantStockChanges(
      tx,
      orderId,
      variantItems,
      productRows,
      (item) => item.quantity,
      "order_cancelled",
      now,
    );
  }

  await tx.order.update({
    where: { id: orderId },
    data: { inventoryStatus: "released", updatedAt: now },
  });
}

export async function releaseReservedStockForOrder(
  orderId: string,
  items: OrderInventoryLine[],
): Promise<void> {
  await prisma.$transaction((tx) => releaseReservedStockForOrderInTx(tx, orderId, items));

  invalidateCatalogCache();
}

export async function restoreStockForCancelledOrderInTx(
  tx: Tx,
  orderId: string,
  items: OrderInventoryLine[],
  adminId?: string,
): Promise<void> {
  const parentItems = items.filter((item) => !item.variantId);
  const variantItems = items.filter((item) => item.variantId);

  await lockOrderAndProducts(
    tx,
    orderId,
    items.map((item) => item.productId),
  );
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("Order not found");

  const currentStatus = (order.inventoryStatus ?? "none") as OrderInventoryStatus;
  if (currentStatus !== "fulfilled") return;

  const productRows = await loadProductRows(
    tx,
    items.map((item) => item.productId),
  );
  const now = new Date().toISOString();

  for (const item of parentItems) {
    const snap = readSnapshot(item.productId, productRows.get(item.productId)!);
    const previousStock = snap.stock;
    const newStock = previousStock + item.quantity;

    await tx.product.update({
      where: { id: item.productId },
      data: {
        stock: newStock,
        stockQuantity: newStock,
        availability: stockToAvailability(newStock, snap.reservedStock),
        updatedAt: now,
      },
    });

    await writeInventoryLog(tx, {
      productId: item.productId,
      sku: snap.sku,
      orderId,
      previousStock,
      newStock,
      quantityChanged: item.quantity,
      action: "order_cancelled",
      adminId: adminId ?? null,
      timestamp: now,
      previousReserved: snap.reservedStock,
      newReserved: snap.reservedStock,
    });
  }

  await applyVariantStockChanges(
    tx,
    orderId,
    variantItems,
    productRows,
    (item) => item.quantity,
    "order_cancelled",
    now,
    adminId,
  );

  await tx.order.update({
    where: { id: orderId },
    data: { inventoryStatus: "released", updatedAt: now },
  });
}

export async function restoreStockForCancelledOrder(
  orderId: string,
  items: OrderInventoryLine[],
  adminId?: string,
): Promise<void> {
  await prisma.$transaction((tx) => restoreStockForCancelledOrderInTx(tx, orderId, items, adminId));

  invalidateCatalogCache();
}

export async function setProductStock(
  productId: string,
  newStock: number,
  options: {
    action: InventoryLogAction;
    orderId?: string;
    adminId?: string;
    note?: string;
  },
): Promise<InventoryLog> {
  let log!: InventoryLog;

  await prisma.$transaction(async (tx) => {
    const row = await tx.product.findUnique({ where: { id: productId } });
    if (!row) throw new Error("Product not found");

    const snap = readSnapshot(productId, row);
    const now = new Date().toISOString();
    const quantityChanged = newStock - snap.stock;

    await tx.product.update({
      where: { id: productId },
      data: {
        stock: newStock,
        stockQuantity: newStock,
        availability: stockToAvailability(newStock, snap.reservedStock),
        updatedAt: now,
      },
    });

    log = {
      id: createLogId(),
      productId,
      sku: snap.sku,
      orderId: options.orderId ?? null,
      previousStock: snap.stock,
      newStock,
      quantityChanged,
      action: options.action,
      adminId: options.adminId ?? null,
      timestamp: now,
      note: options.note,
      previousReserved: snap.reservedStock,
      newReserved: snap.reservedStock,
    };

    await writeInventoryLog(tx, log);
  });

  invalidateCatalogCache();
  return log;
}

export async function listInventoryLogs(limit = 50): Promise<InventoryLog[]> {
  const page = await listInventoryLogsPage({ limit });
  return page.adjustments;
}

export async function listInventoryLogsPage(
  options: {
    limit?: number;
    afterTimestamp?: string;
  } = {},
): Promise<{
  adjustments: InventoryLog[];
  hasMore: boolean;
  nextCursor?: string;
  total: number;
}> {
  const limit = clampPageLimit(options.limit);
  const where = options.afterTimestamp ? { timestamp: { lt: options.afterTimestamp } } : undefined;

  const [rows, total] = await Promise.all([
    prisma.inventoryLog.findMany({
      where,
      orderBy: { timestamp: "desc" },
      take: limit + 1,
    }),
    prisma.inventoryLog.count(),
  ]);

  const page = pageFromRows(rows, limit, (row) => row.timestamp);
  return {
    adjustments: page.items.map((row) => ({
      id: row.id,
      productId: row.productId,
      sku: row.sku,
      orderId: row.orderId,
      previousStock: row.previousStock,
      newStock: row.newStock,
      quantityChanged: row.quantityChanged,
      action: row.action as InventoryLogAction,
      adminId: row.adminId,
      timestamp: row.timestamp,
      previousReserved: row.previousReserved ?? undefined,
      newReserved: row.newReserved ?? undefined,
      note: row.note ?? undefined,
    })),
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
    total,
  };
}

export async function recordInventoryLogEntry(
  entry: Omit<InventoryLog, "id">,
): Promise<InventoryLog> {
  const log: InventoryLog = { ...entry, id: createLogId() };
  await prisma.inventoryLog.create({
    data: {
      id: log.id,
      productId: log.productId,
      sku: log.sku,
      orderId: log.orderId ?? null,
      previousStock: log.previousStock,
      newStock: log.newStock,
      quantityChanged: log.quantityChanged,
      action: log.action,
      adminId: log.adminId ?? null,
      timestamp: log.timestamp,
      previousReserved: log.previousReserved ?? null,
      newReserved: log.newReserved ?? null,
      note: log.note ?? null,
    },
  });
  return log;
}

export async function recordInventoryLogEntries(
  entries: Array<Omit<InventoryLog, "id">>,
): Promise<void> {
  if (entries.length === 0) return;
  await prisma.inventoryLog.createMany({
    data: entries.map((entry) => ({
      id: createLogId(),
      productId: entry.productId,
      sku: entry.sku,
      orderId: entry.orderId ?? null,
      previousStock: entry.previousStock,
      newStock: entry.newStock,
      quantityChanged: entry.quantityChanged,
      action: entry.action,
      adminId: entry.adminId ?? null,
      timestamp: entry.timestamp,
      previousReserved: entry.previousReserved ?? null,
      newReserved: entry.newReserved ?? null,
      note: entry.note ?? null,
    })),
  });
}
