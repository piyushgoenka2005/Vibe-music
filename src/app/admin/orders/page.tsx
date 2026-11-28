"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import AdminGuard from "@/components/admin/AdminGuard";
import AdminShell from "@/components/admin/AdminShell";
import AdminOrderShipment from "@/components/admin/AdminOrderShipment";
import AdminNotice from "@/components/admin/AdminNotice";
import {
  StatusBadge,
  LoadingState,
  EmptyState,
  formatCurrency,
  formatDate,
} from "@/components/admin/AdminUi";
import {
  ErrorState,
  MutationError,
  adminFetchJson,
  adminMutateJson,
} from "@/components/admin/AdminQueryState";
import { useAdminCursorPagination } from "@/hooks/useAdminCursorPagination";
import { useAdminSearchTerm } from "@/hooks/useAdminSearchTerm";
import type { AdminCapabilities } from "@/lib/auth/adminCapabilities";
import type { Order, OrderStatus } from "@/types/order";
import type { OrderTimelineEvent } from "@/types/order";

async function fetchOrders(
  params: {
    search: string;
    status: string;
    paymentStatus?: string;
    from?: string;
    to?: string;
    isTest?: boolean;
    cursor?: string;
  },
  signal?: AbortSignal,
) {
  const sp = new URLSearchParams({ limit: "20" });
  if (params.search) sp.set("search", params.search);
  if (params.status) sp.set("status", params.status);
  if (params.paymentStatus) sp.set("paymentStatus", params.paymentStatus);
  if (params.from) sp.set("from", params.from);
  if (params.to) sp.set("to", params.to);
  if (params.isTest) sp.set("isTest", "true");
  if (params.cursor) sp.set("cursor", params.cursor);
  return adminFetchJson<{
    orders: Order[];
    hasMore: boolean;
    nextCursor?: string;
  }>(`/api/admin/orders?${sp}`, { signal });
}

function checkIsTestOrder(o: {
  email?: string | null;
  customerName?: string | null;
  id?: string;
}): boolean {
  const email = (o.email ?? "").toLowerCase().trim();
  const name = (o.customerName ?? "").toLowerCase().trim();
  const id = (o.id ?? "").toLowerCase().trim();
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

function checkIsDeletable(
  o: {
    status: string;
    paymentStatus: string;
    email?: string | null;
    customerName?: string | null;
    id?: string;
  },
  role?: string,
): boolean {
  if (role === "super_admin") return true;
  if (checkIsTestOrder(o)) return true;
  if (o.status === "pending" || o.status === "cancelled") return true;
  if (o.paymentStatus === "pending" || o.paymentStatus === "failed") return true;
  return false;
}

async function fetchOrderDetail(
  orderId: string,
): Promise<{ order: Order; timeline: OrderTimelineEvent[] }> {
  return adminFetchJson<{ order: Order; timeline: OrderTimelineEvent[] }>(
    `/api/admin/orders/${orderId}`,
  );
}

function OrdersContent({
  ordersWrite,
  ordersRefund,
  role,
}: Pick<AdminCapabilities, "ordersWrite" | "ordersRefund"> & { role?: string }) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const deepLinkOrderId = searchParams.get("orderId");
  const deepLinkStatus = searchParams.get("status");
  const {
    input: searchInput,
    setInput: setSearchInput,
    query: search,
    isDebouncing: searchPending,
  } = useAdminSearchTerm();
  const [status, setStatus] = useState(() => deepLinkStatus ?? "");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { cursor, pageIndex, canGoPrev, reset, goNext, goPrev } = useAdminCursorPagination();
  const [selectedId, setSelectedId] = useState<string | null>(deepLinkOrderId);
  const [isTestOnly, setIsTestOnly] = useState(false);
  const [newStatus, setNewStatus] = useState<OrderStatus>("processing");
  const [newPaymentStatus, setNewPaymentStatus] = useState<string>("pending");
  const [editCustomerMode, setEditCustomerMode] = useState(false);
  const [customerNameEdit, setCustomerNameEdit] = useState("");
  const [customerPhoneEdit, setCustomerPhoneEdit] = useState("");
  const [shippingAddressEdit, setShippingAddressEdit] = useState({
    name: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    postalCode: "",
    country: "IN",
  });
  const [note, setNote] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (deepLinkOrderId) setSelectedId(deepLinkOrderId);
  }, [deepLinkOrderId]);

  useEffect(() => {
    if (deepLinkStatus) {
      setStatus(deepLinkStatus);
      reset();
    }
  }, [deepLinkStatus, reset]);

  const { data, isLoading, isError, refetch, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["admin-orders", search, status, paymentStatus, from, to, isTestOnly, cursor],
    queryFn: ({ signal }) =>
      fetchOrders(
        { search, status, paymentStatus, from, to, isTest: isTestOnly || undefined, cursor },
        signal,
      ),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const isSearching = searchPending || (isFetching && isPlaceholderData);

  const { data: orderDetail, isLoading: detailLoading } = useQuery({
    queryKey: ["admin-order-detail", selectedId],
    queryFn: () => fetchOrderDetail(selectedId!),
    enabled: Boolean(selectedId),
  });
  const selected = orderDetail?.order ?? null;
  const timeline = orderDetail?.timeline ?? [];

  useEffect(() => {
    if (selected) {
      setNewStatus(selected.status);
      setNewPaymentStatus(selected.paymentStatus);
      setCustomerNameEdit(selected.customerName ?? "");
      setCustomerPhoneEdit(selected.customerPhone ?? "");
      setShippingAddressEdit({
        name: selected.shippingAddress?.name ?? "",
        line1: selected.shippingAddress?.line1 ?? "",
        line2: selected.shippingAddress?.line2 ?? "",
        city: selected.shippingAddress?.city ?? "",
        state: selected.shippingAddress?.state ?? "",
        postalCode: selected.shippingAddress?.postalCode ?? "",
        country: selected.shippingAddress?.country ?? "IN",
      });
      setEditCustomerMode(false);
      setActionNotice(null);
      setActionError(null);
    }
  }, [selected]);

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!selected) return;
      setActionError(null);
      setActionNotice(null);
      const payload: Record<string, unknown> = {
        status: newStatus,
        paymentStatus: newPaymentStatus,
        note: note || undefined,
      };
      if (editCustomerMode) {
        payload.customerName = customerNameEdit;
        payload.customerPhone = customerPhoneEdit || null;
        payload.shippingAddress = shippingAddressEdit;
      }
      await adminMutateJson(`/api/admin/orders/${selected.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setNote("");
      setEditCustomerMode(false);
      setActionNotice("Order updated successfully.");
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin-order-detail", selectedId] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : "Failed to update order");
    },
  });

  const deleteOrderMutation = useMutation({
    mutationFn: async (orderId: string) => {
      setActionError(null);
      setActionNotice(null);
      await adminMutateJson(`/api/admin/orders/${orderId}`, {
        method: "DELETE",
      });
    },
    onSuccess: () => {
      setSelectedId(null);
      setActionNotice("Order deleted successfully.");
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : "Failed to delete order");
    },
  });

  const bulkDeleteTestMutation = useMutation({
    mutationFn: async () => {
      setActionError(null);
      setActionNotice(null);
      return adminMutateJson<{ ok: boolean; count: number }>("/api/admin/orders?scope=test", {
        method: "DELETE",
      });
    },
    onSuccess: (res) => {
      setSelectedId(null);
      setActionNotice(`Cleaned up ${res?.count ?? 0} test orders.`);
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : "Failed to delete test orders");
    },
  });

  const noteOnlyMutation = useMutation({
    mutationFn: async () => {
      if (!selected || !note.trim()) return;
      await adminMutateJson(`/api/admin/orders/${selected.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
    },
    onSuccess: () => {
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["admin-order-detail", selectedId] });
    },
  });

  const refundMutation = useMutation({
    mutationFn: async () => {
      if (!selected) return;
      const amount = refundAmount.trim() ? Number(refundAmount) : undefined;
      if (amount != null && (!Number.isFinite(amount) || amount <= 0)) {
        throw new Error("Enter a valid refund amount in INR");
      }
      if (amount != null && amount > selected.total) {
        throw new Error(`Refund cannot exceed order total (${selected.total})`);
      }
      await adminMutateJson(`/api/admin/orders/${selected.id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note: note || undefined,
          ...(amount != null ? { amount } : {}),
        }),
      });
    },
    onSuccess: () => {
      setNote("");
      setRefundAmount("");
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin-order-detail", selectedId] });
    },
  });

  async function exportCsv() {
    const payload: {
      export: "csv";
      status?: string;
      paymentStatus?: string;
      search?: string;
      from?: string;
      to?: string;
    } = { export: "csv" };
    if (status) payload.status = status;
    if (paymentStatus) payload.paymentStatus = paymentStatus;
    if (search) payload.search = search;
    if (from) payload.from = from;
    if (to) payload.to = to;

    const res = await fetch("/api/admin/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? "Export failed");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const filterSuffix = [
      status,
      paymentStatus ? `pay-${paymentStatus}` : "",
      search ? `query` : "",
      from ? `from-${from}` : "",
      to ? `to-${to}` : "",
    ]
      .filter(Boolean)
      .join("-");
    a.download = filterSuffix ? `orders-${filterSuffix}.csv` : "orders.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  if (isLoading) return <LoadingState />;
  if (isError) {
    return (
      <ErrorState
        message="Unable to load orders."
        onRetry={() => void refetch()}
        isRetrying={isFetching}
      />
    );
  }

  const orders = data?.orders ?? [];
  const hasMore = data?.hasMore ?? false;

  return (
    <>
      <div className="admin-toolbar" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
        <input
          className="admin-input"
          type="search"
          placeholder="Search orders (ID, email, customer, phone)…"
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
            reset();
          }}
          aria-label="Search orders"
          aria-busy={isSearching}
        />
        <select
          className="admin-select"
          style={{ width: "auto" }}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            reset();
          }}
          aria-label="Filter by order status"
        >
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="confirmed">Confirmed</option>
          <option value="processing">Processing</option>
          <option value="shipped">Shipped</option>
          <option value="delivered">Delivered</option>
          <option value="cancelled">Cancelled</option>
          <option value="refunded">Refunded</option>
        </select>
        <select
          className="admin-select"
          style={{ width: "auto" }}
          value={paymentStatus}
          onChange={(e) => {
            setPaymentStatus(e.target.value);
            reset();
          }}
          aria-label="Filter by payment status"
        >
          <option value="">All payment statuses</option>
          <option value="pending">Payment: Pending</option>
          <option value="paid">Payment: Paid</option>
          <option value="failed">Payment: Failed</option>
          <option value="refunded">Payment: Refunded</option>
        </select>
        <input
          type="date"
          className="admin-input"
          style={{ width: "auto" }}
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            reset();
          }}
          aria-label="Filter from date"
          title="From Date"
        />
        <input
          type="date"
          className="admin-input"
          style={{ width: "auto" }}
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            reset();
          }}
          aria-label="Filter to date"
          title="To Date"
        />
        <button
          type="button"
          className={isTestOnly ? "admin-btn admin-btn--primary" : "admin-btn admin-btn--secondary"}
          onClick={() => {
            setIsTestOnly(!isTestOnly);
            reset();
          }}
          title="Toggle test orders (@vibemusic.test, monitor-*, etc.)"
        >
          {isTestOnly ? "✓ Test Orders" : "Test Orders"}
        </button>
        {status || paymentStatus || from || to || searchInput || isTestOnly ? (
          <button
            type="button"
            className="admin-btn admin-btn--ghost"
            onClick={() => {
              setSearchInput("");
              setStatus("");
              setPaymentStatus("");
              setFrom("");
              setTo("");
              setIsTestOnly(false);
              reset();
            }}
          >
            Clear filters
          </button>
        ) : null}
        <button
          type="button"
          className="admin-btn admin-btn--secondary"
          onClick={() => {
            setExportError(null);
            exportCsv().catch((err) => {
              setExportError(err instanceof Error ? err.message : "Export failed");
            });
          }}
        >
          Export CSV
        </button>
        {ordersWrite ? (
          <button
            type="button"
            className="admin-btn admin-btn--danger"
            disabled={bulkDeleteTestMutation.isPending}
            onClick={() => {
              if (
                window.confirm(
                  "Delete all test orders? This will permanently delete orders with test emails (@vibemusic.test, monitor-*, etc.) and release any reserved inventory.",
                )
              ) {
                bulkDeleteTestMutation.mutate();
              }
            }}
          >
            {bulkDeleteTestMutation.isPending ? "Cleaning…" : "Delete Test Orders"}
          </button>
        ) : null}
        {isSearching ? (
          <span className="admin-toolbar__status" role="status">
            Searching…
          </span>
        ) : null}
        {exportError ? (
          <p className="admin-error__message" role="alert" style={{ width: "100%" }}>
            {exportError}
          </p>
        ) : null}
        {actionNotice ? (
          <p
            role="status"
            style={{
              color: "var(--admin-success, #22c55e)",
              fontSize: "0.8125rem",
              width: "100%",
              margin: "0.25rem 0",
            }}
          >
            {actionNotice}
          </p>
        ) : null}
        {actionError ? (
          <p
            role="alert"
            style={{
              color: "var(--admin-danger)",
              fontSize: "0.8125rem",
              width: "100%",
              margin: "0.25rem 0",
            }}
          >
            {actionError}
          </p>
        ) : null}
      </div>

      <div className="admin-grid-2">
        <div className="admin-panel">
          {orders.length === 0 ? (
            <EmptyState message="No orders found." />
          ) : (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Customer</th>
                      <th>Total</th>
                      <th>Status</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((order) => {
                      const isTest = checkIsTestOrder(order);
                      return (
                        <tr
                          key={order.id}
                          onClick={() => {
                            setSelectedId(order.id);
                            setNewStatus(order.status);
                            setNewPaymentStatus(order.paymentStatus);
                            if (
                              typeof window !== "undefined" &&
                              window.matchMedia("(max-width: 1024px)").matches
                            ) {
                              document
                                .getElementById("admin-order-details")
                                ?.scrollIntoView({ behavior: "smooth" });
                            }
                          }}
                          style={{
                            cursor: "pointer",
                            background:
                              selectedId === order.id ? "var(--admin-surface-2)" : undefined,
                          }}
                        >
                          <td>
                            <span>{order.id.slice(0, 10)}…</span>
                            {isTest ? (
                              <span
                                className="admin-badge admin-badge--neutral"
                                style={{
                                  marginLeft: "0.35rem",
                                  fontSize: "0.68rem",
                                  padding: "0.1rem 0.35rem",
                                }}
                              >
                                TEST
                              </span>
                            ) : null}
                          </td>
                          <td>{order.email}</td>
                          <td>{formatCurrency(order.total)}</td>
                          <td>
                            <StatusBadge status={order.status} />
                          </td>
                          <td>{formatDate(order.createdAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="admin-pagination">
                <span>Page {pageIndex + 1}</span>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary"
                    disabled={!canGoPrev}
                    onClick={goPrev}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary"
                    disabled={!hasMore}
                    onClick={() => goNext(data?.nextCursor)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="admin-panel" id="admin-order-details">
          <div className="admin-panel__header">
            <h2 className="admin-panel__title">Order Details</h2>
          </div>
          <div className="admin-panel__body">
            {!selectedId ? (
              <EmptyState message="Select an order to view details." />
            ) : detailLoading ? (
              <LoadingState message="Loading order…" />
            ) : !selected ? (
              <EmptyState message="Order not found." />
            ) : (
              <>
                <p>
                  <strong>ID:</strong> {selected.id}
                  {checkIsTestOrder(selected) ? (
                    <span
                      className="admin-badge admin-badge--neutral"
                      style={{ marginLeft: "0.5rem", fontSize: "0.75rem" }}
                    >
                      Test Order
                    </span>
                  ) : null}
                </p>
                <p>
                  <strong>Email:</strong> {selected.email}
                </p>
                {selected.customerName ? (
                  <p>
                    <strong>Customer:</strong> {selected.customerName}
                  </p>
                ) : null}
                {selected.customerPhone ? (
                  <p>
                    <strong>Phone:</strong> {selected.customerPhone}
                  </p>
                ) : null}
                <p>
                  <strong>Order status:</strong> <StatusBadge status={selected.status} />
                </p>
                <p>
                  <strong>Payment:</strong> <StatusBadge status={selected.paymentStatus} /> (
                  {selected.paymentMethod})
                </p>
                {selected.inventoryStatus ? (
                  <p>
                    <strong>Inventory:</strong> {selected.inventoryStatus}
                  </p>
                ) : null}
                {selected.razorpayOrderId ? (
                  <p>
                    <strong>Razorpay order:</strong>{" "}
                    <code style={{ fontSize: "0.8rem" }}>{selected.razorpayOrderId}</code>
                  </p>
                ) : null}
                {selected.razorpayPaymentId ? (
                  <p>
                    <strong>Razorpay payment:</strong>{" "}
                    <code style={{ fontSize: "0.8rem" }}>{selected.razorpayPaymentId}</code>
                  </p>
                ) : null}
                <p>
                  <strong>Placed:</strong> {formatDate(selected.createdAt)}
                </p>

                <div className="admin-order-money">
                  <span>Subtotal</span>
                  <span>{formatCurrency(selected.subtotal)}</span>
                  {selected.couponDiscount > 0 ? (
                    <>
                      <span>Coupon{selected.couponCode ? ` (${selected.couponCode})` : ""}</span>
                      <span>−{formatCurrency(selected.couponDiscount)}</span>
                    </>
                  ) : null}
                  <span>Shipping</span>
                  <span>{formatCurrency(selected.shippingCharge)}</span>
                  {selected.platformFee > 0 ? (
                    <>
                      <span>Platform fee</span>
                      <span>{formatCurrency(selected.platformFee)}</span>
                    </>
                  ) : null}
                  <span>GST</span>
                  <span>{formatCurrency(selected.totalGst)}</span>
                  <span className="admin-order-money__total">Total</span>
                  <span className="admin-order-money__total">{formatCurrency(selected.total)}</span>
                </div>

                <p>
                  <strong>Shipping:</strong>
                </p>
                <address
                  style={{
                    fontSize: "0.875rem",
                    color: "var(--admin-muted)",
                    fontStyle: "normal",
                    marginBottom: "0.75rem",
                  }}
                >
                  {selected.shippingAddress.name}
                  <br />
                  {selected.shippingAddress.line1}
                  <br />
                  {selected.shippingAddress.line2 ? (
                    <>
                      {selected.shippingAddress.line2}
                      <br />
                    </>
                  ) : null}
                  {selected.shippingAddress.city}, {selected.shippingAddress.state}{" "}
                  {selected.shippingAddress.postalCode}
                  <br />
                  {selected.shippingAddress.country}
                </address>
                <p>
                  <strong>Line items</strong>
                </p>
                <div className="admin-table-wrap" style={{ marginBottom: "0.75rem" }}>
                  <table className="admin-table" style={{ fontSize: "0.8125rem" }}>
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Qty</th>
                        <th>Unit</th>
                        <th>Line</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.items.map((item) => (
                        <tr key={`${item.productId}-${item.variantId ?? "default"}`}>
                          <td>
                            <div>{item.name}</div>
                            {item.variantLabel ? (
                              <div style={{ color: "var(--admin-muted)", fontSize: "0.75rem" }}>
                                {item.variantLabel}
                              </div>
                            ) : null}
                          </td>
                          <td>{item.quantity}</td>
                          <td>{formatCurrency(item.price)}</td>
                          <td>{formatCurrency(item.price * item.quantity)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div
                  style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1rem" }}
                >
                  <a
                    className="admin-btn admin-btn--secondary"
                    href={`/api/invoices/${encodeURIComponent(selected.id)}/html`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View invoice
                  </a>
                  <a
                    className="admin-btn admin-btn--ghost"
                    href={`/api/invoices/${encodeURIComponent(selected.id)}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    PDF
                  </a>
                </div>

                {timeline.length > 0 ? (
                  <div style={{ marginBottom: "1rem" }}>
                    <p>
                      <strong>Activity</strong>
                    </p>
                    <ul
                      style={{
                        listStyle: "none",
                        padding: 0,
                        margin: "0.5rem 0 0",
                        fontSize: "0.8125rem",
                        color: "var(--admin-muted)",
                      }}
                    >
                      {timeline.map((event) => (
                        <li
                          key={event.id}
                          style={{
                            padding: "0.5rem 0",
                            borderBottom: "1px solid var(--admin-border)",
                          }}
                        >
                          <div style={{ color: "var(--admin-text)" }}>
                            {event.action === "order.note"
                              ? "Note added"
                              : event.action === "order.refund_initiated"
                                ? "Refund initiated"
                                : event.action}
                            {event.note ? ` — ${event.note}` : ""}
                          </div>
                          <div>
                            {event.actor} · {formatDate(event.createdAt)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {selected.paymentStatus === "paid" && selected.razorpayPaymentId ? (
                  <AdminNotice tone="info" title="Refunded status triggers Razorpay">
                    Setting status to <strong>Refunded</strong> automatically initiates a full
                    Razorpay refund for paid orders. Use <strong>Refund via Razorpay</strong> below
                    for partial refunds without changing status.
                  </AdminNotice>
                ) : null}

                {ordersWrite ? (
                  <>
                    <div
                      style={{
                        marginTop: "1rem",
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "0.75rem",
                      }}
                    >
                      <div className="admin-form-group">
                        <label>Order Status</label>
                        <select
                          className="admin-select"
                          value={newStatus}
                          onChange={(e) => setNewStatus(e.target.value as OrderStatus)}
                        >
                          <option value="pending">Pending</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="processing">Processing</option>
                          <option value="shipped">Shipped</option>
                          <option value="delivered">Delivered</option>
                          <option value="cancelled">Cancelled</option>
                          <option value="refunded">Refunded</option>
                        </select>
                      </div>
                      <div className="admin-form-group">
                        <label>Payment Status</label>
                        <select
                          className="admin-select"
                          value={newPaymentStatus}
                          onChange={(e) => setNewPaymentStatus(e.target.value)}
                        >
                          <option value="pending">Pending</option>
                          <option value="paid">Paid</option>
                          <option value="failed">Failed</option>
                          <option value="refunded">Refunded</option>
                          <option value="cod_pending">COD Pending</option>
                        </select>
                      </div>
                    </div>

                    <div style={{ marginBottom: "0.75rem" }}>
                      <button
                        type="button"
                        className="admin-btn admin-btn--ghost"
                        style={{ fontSize: "0.8125rem", padding: "0.25rem 0.5rem" }}
                        onClick={() => setEditCustomerMode(!editCustomerMode)}
                      >
                        {editCustomerMode
                          ? "▲ Hide Customer / Address Form"
                          : "✏️ Edit Customer & Shipping Details"}
                      </button>
                    </div>

                    {editCustomerMode ? (
                      <div
                        style={{
                          background: "var(--admin-surface-2, rgba(255,255,255,0.03))",
                          padding: "0.75rem",
                          borderRadius: "6px",
                          marginBottom: "0.75rem",
                          border: "1px solid var(--admin-border)",
                        }}
                      >
                        <div className="admin-form-group" style={{ marginBottom: "0.5rem" }}>
                          <label style={{ fontSize: "0.75rem" }}>Customer Name</label>
                          <input
                            className="admin-input"
                            style={{ width: "100%", fontSize: "0.8125rem" }}
                            value={customerNameEdit}
                            onChange={(e) => setCustomerNameEdit(e.target.value)}
                          />
                        </div>
                        <div className="admin-form-group" style={{ marginBottom: "0.5rem" }}>
                          <label style={{ fontSize: "0.75rem" }}>Customer Phone</label>
                          <input
                            className="admin-input"
                            style={{ width: "100%", fontSize: "0.8125rem" }}
                            value={customerPhoneEdit}
                            onChange={(e) => setCustomerPhoneEdit(e.target.value)}
                          />
                        </div>
                        <div className="admin-form-group" style={{ marginBottom: "0.5rem" }}>
                          <label style={{ fontSize: "0.75rem" }}>Shipping Recipient Name</label>
                          <input
                            className="admin-input"
                            style={{ width: "100%", fontSize: "0.8125rem" }}
                            value={shippingAddressEdit.name}
                            onChange={(e) =>
                              setShippingAddressEdit((prev) => ({ ...prev, name: e.target.value }))
                            }
                          />
                        </div>
                        <div className="admin-form-group" style={{ marginBottom: "0.5rem" }}>
                          <label style={{ fontSize: "0.75rem" }}>Address Line 1</label>
                          <input
                            className="admin-input"
                            style={{ width: "100%", fontSize: "0.8125rem" }}
                            value={shippingAddressEdit.line1}
                            onChange={(e) =>
                              setShippingAddressEdit((prev) => ({ ...prev, line1: e.target.value }))
                            }
                          />
                        </div>
                        <div className="admin-form-group" style={{ marginBottom: "0.5rem" }}>
                          <label style={{ fontSize: "0.75rem" }}>Address Line 2 (optional)</label>
                          <input
                            className="admin-input"
                            style={{ width: "100%", fontSize: "0.8125rem" }}
                            value={shippingAddressEdit.line2}
                            onChange={(e) =>
                              setShippingAddressEdit((prev) => ({ ...prev, line2: e.target.value }))
                            }
                          />
                        </div>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr 1fr",
                            gap: "0.5rem",
                          }}
                        >
                          <div className="admin-form-group">
                            <label style={{ fontSize: "0.75rem" }}>City</label>
                            <input
                              className="admin-input"
                              style={{ width: "100%", fontSize: "0.8125rem" }}
                              value={shippingAddressEdit.city}
                              onChange={(e) =>
                                setShippingAddressEdit((prev) => ({
                                  ...prev,
                                  city: e.target.value,
                                }))
                              }
                            />
                          </div>
                          <div className="admin-form-group">
                            <label style={{ fontSize: "0.75rem" }}>State</label>
                            <input
                              className="admin-input"
                              style={{ width: "100%", fontSize: "0.8125rem" }}
                              value={shippingAddressEdit.state}
                              onChange={(e) =>
                                setShippingAddressEdit((prev) => ({
                                  ...prev,
                                  state: e.target.value,
                                }))
                              }
                            />
                          </div>
                          <div className="admin-form-group">
                            <label style={{ fontSize: "0.75rem" }}>PIN</label>
                            <input
                              className="admin-input"
                              style={{ width: "100%", fontSize: "0.8125rem" }}
                              value={shippingAddressEdit.postalCode}
                              onChange={(e) =>
                                setShippingAddressEdit((prev) => ({
                                  ...prev,
                                  postalCode: e.target.value,
                                }))
                              }
                            />
                          </div>
                        </div>
                      </div>
                    ) : null}

                    <div className="admin-form-group">
                      <label>Note (optional)</label>
                      <input
                        className="admin-input"
                        style={{ width: "100%" }}
                        placeholder="Add a timeline note…"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                      <button
                        type="button"
                        className="admin-btn admin-btn--primary"
                        disabled={updateMutation.isPending}
                        onClick={() => updateMutation.mutate()}
                      >
                        {updateMutation.isPending ? "Updating…" : "Update Order"}
                      </button>
                      <button
                        type="button"
                        className="admin-btn admin-btn--secondary"
                        disabled={noteOnlyMutation.isPending || !note.trim()}
                        onClick={() => noteOnlyMutation.mutate()}
                      >
                        {noteOnlyMutation.isPending ? "Saving…" : "Add note only"}
                      </button>
                      <button
                        type="button"
                        className="admin-btn admin-btn--danger"
                        disabled={
                          deleteOrderMutation.isPending || !checkIsDeletable(selected, role)
                        }
                        title={
                          checkIsDeletable(selected, role)
                            ? "Permanently delete order and release any inventory"
                            : "Only test, pending, or cancelled orders can be deleted directly"
                        }
                        onClick={() => {
                          const isTest = checkIsTestOrder(selected);
                          const promptMsg = isTest
                            ? `Permanently delete test order ${selected.id}? This will remove it from the system and release any reserved inventory.`
                            : `Permanently delete pending order ${selected.id}? This cannot be undone.`;
                          if (window.confirm(promptMsg)) {
                            deleteOrderMutation.mutate(selected.id);
                          }
                        }}
                      >
                        {deleteOrderMutation.isPending ? "Deleting…" : "Delete Order"}
                      </button>
                    </div>
                    <MutationError
                      error={
                        updateMutation.isError
                          ? updateMutation.error
                          : noteOnlyMutation.isError
                            ? noteOnlyMutation.error
                            : deleteOrderMutation.isError
                              ? deleteOrderMutation.error
                              : null
                      }
                    />
                  </>
                ) : null}
                {ordersRefund && selected.paymentStatus === "paid" && selected.razorpayPaymentId ? (
                  <div
                    style={{
                      marginTop: "1rem",
                      paddingTop: "1rem",
                      borderTop: "1px solid var(--admin-border)",
                    }}
                  >
                    <div className="admin-form-group">
                      <label htmlFor="refund-amount">Refund amount (INR)</label>
                      <input
                        id="refund-amount"
                        className="admin-input"
                        style={{ width: "100%" }}
                        type="number"
                        min={0.01}
                        step="0.01"
                        max={selected.total}
                        placeholder={`Full refund = ${selected.total} (leave blank)`}
                        value={refundAmount}
                        onChange={(e) => setRefundAmount(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="admin-btn admin-btn--danger"
                      disabled={refundMutation.isPending}
                      onClick={() => {
                        const label = refundAmount.trim()
                          ? `partial refund of ₹${refundAmount}`
                          : "full Razorpay refund";
                        if (
                          window.confirm(
                            `Initiate a ${label} for this order? This cannot be undone.`,
                          )
                        ) {
                          refundMutation.mutate();
                        }
                      }}
                    >
                      {refundMutation.isPending ? "Refunding…" : "Refund via Razorpay"}
                    </button>
                  </div>
                ) : null}
                {refundMutation.isError ? (
                  <p style={{ color: "var(--admin-danger)", marginTop: "0.5rem" }}>
                    {refundMutation.error instanceof Error
                      ? refundMutation.error.message
                      : "Refund failed"}
                  </p>
                ) : null}
                {ordersWrite ? <AdminOrderShipment orderId={selected.id} /> : null}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

import { getAdminCapabilities } from "@/lib/auth/adminCapabilities";

export default function AdminOrdersPage() {
  return (
    <AdminGuard>
      {(admin) => {
        const caps = getAdminCapabilities(admin.permissions, admin.role);
        return (
          <AdminShell admin={admin} title="Orders">
            <Suspense fallback={<LoadingState />}>
              <OrdersContent
                ordersWrite={caps.ordersWrite}
                ordersRefund={caps.ordersRefund}
                role={admin.role}
              />
            </Suspense>
          </AdminShell>
        );
      }}
    </AdminGuard>
  );
}
