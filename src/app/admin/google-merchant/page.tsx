"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  ShoppingBag,
  Download,
  ShieldCheck,
  Plus,
  Trash2,
} from "lucide-react";
import AdminGuard from "@/components/admin/AdminGuard";
import AdminShell from "@/components/admin/AdminShell";
import { LoadingState, formatDate } from "@/components/admin/AdminUi";
import { ErrorState, adminFetchJson, adminMutateJson } from "@/components/admin/AdminQueryState";
import { useToastStore } from "@/store/toastStore";
import type { GoogleMerchantDiagnostics } from "@/lib/google-merchant/diagnostics";

function GoogleMerchantContent({ canWrite }: { canWrite: boolean }) {
  const queryClient = useQueryClient();
  const showToast = useToastStore((s) => s.show);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["admin-google-merchant"],
    queryFn: () => adminFetchJson<GoogleMerchantDiagnostics>("/api/admin/google-merchant"),
    staleTime: 30_000,
  });

  const syncMutation = useMutation({
    mutationFn: (action: "generate" | "validate") =>
      adminMutateJson<{ ok: boolean }>("/api/admin/google-merchant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      }),
    onSuccess: (_data, action) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-google-merchant"] });
      showToast(
        action === "validate"
          ? "XML feed syntax & catalog validation completed."
          : "Google Merchant XML feed regenerated.",
        "success",
      );
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "Failed to sync feed", "error");
    },
  });

  const [newSourceCat, setNewSourceCat] = useState("");
  const [newGoogleCat, setNewGoogleCat] = useState("");

  const saveMappingsMutation = useMutation({
    mutationFn: (categoryMappings: Record<string, string>) =>
      adminMutateJson<{ ok: boolean }>("/api/admin/google-merchant", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryMappings }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-google-merchant"] });
      showToast("Google category mappings saved and feed cache refreshed.", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "Failed to save mappings", "error");
    },
  });

  const [channelTitle, setChannelTitle] = useState<string | null>(null);
  const [channelDescription, setChannelDescription] = useState<string | null>(null);
  const [quickPrices, setQuickPrices] = useState<Record<string, string>>({});

  const saveFeedSettingsMutation = useMutation({
    mutationFn: (payload: { channelTitle: string; channelDescription: string }) =>
      adminMutateJson<{ ok: boolean }>("/api/admin/google-merchant", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedSettings: payload }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-google-merchant"] });
      setChannelTitle(null);
      setChannelDescription(null);
      showToast("XML channel settings saved and feed regenerated.", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "Failed to save XML settings", "error");
    },
  });

  const quickFixProductMutation = useMutation({
    mutationFn: (payload: { productId: string; price?: number; status?: "active" | "draft" }) =>
      adminMutateJson<{ ok: boolean }>("/api/admin/google-merchant", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-google-merchant"] });
      showToast("Product updated and XML feed refreshed.", "success");
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : "Failed to update product", "error");
    },
  });

  if (isLoading) return <LoadingState />;
  if (isError || !data) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : "Unable to load Merchant diagnostics."}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
      />
    );
  }

  const { auth, dataSource, feed, history, categoryMappings, feedSettings } = data;
  const isXmlValid = feed.xmlValid ?? (feed.xmlErrors?.length ?? 0) === 0;

  function downloadErrorCsv() {
    const header = ["Product ID", "SKU", "Attribute", "Severity", "Reason", "Recommended Action"];
    const rows = feed.issues.map((i) => [
      i.productId,
      i.sku,
      i.attribute,
      i.severity,
      i.reason,
      i.recommendedAction,
    ]);
    const csv = [header, ...rows]
      .map((cols) => cols.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `google-merchant-issues-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="admin-page">
      <div
        className="admin-card"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "1rem",
          marginBottom: "1.5rem",
        }}
      >
        <div>
          <h2
            style={{
              fontSize: "1.125rem",
              fontWeight: 700,
              margin: 0,
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <ShoppingBag size={20} color="var(--admin-accent)" />
            Google Merchant Center &amp; Feed Diagnostics
          </h2>
          <p style={{ color: "var(--admin-muted)", fontSize: "0.8125rem", marginTop: "0.25rem" }}>
            Automated PostgreSQL → XML RSS 2.0 product feed &amp; Google Customer Reviews opt-in.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          <a
            href={dataSource.primaryFeedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="admin-btn admin-btn--secondary"
          >
            <ExternalLink size={15} /> Open XML Feed
          </a>
          {canWrite && (
            <>
              <button
                type="button"
                className="admin-btn admin-btn--secondary"
                disabled={syncMutation.isPending}
                onClick={() => syncMutation.mutate("validate")}
              >
                <ShieldCheck size={15} /> Validate XML
              </button>
              <button
                type="button"
                className="admin-btn admin-btn--primary"
                disabled={syncMutation.isPending}
                onClick={() => syncMutation.mutate("generate")}
              >
                <RefreshCw size={15} /> {syncMutation.isPending ? "Running…" : "Generate XML Feed"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Connected Accounts & Feed Summary */}
      <div className="admin-grid admin-grid--3" style={{ marginBottom: "1.5rem" }}>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Merchant Center ID
          </p>
          <p style={{ fontSize: "1.25rem", fontWeight: 700, margin: "0.25rem 0" }}>
            {dataSource.merchantId}
          </p>
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            {dataSource.targetCountry} · {dataSource.currency} · {dataSource.contentLanguage}
          </p>
        </div>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Google Ads Account
          </p>
          <p style={{ fontSize: "1.25rem", fontWeight: 700, margin: "0.25rem 0" }}>
            {dataSource.googleAdsAccountId}
          </p>
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            GA4 Property: {dataSource.googleAnalyticsPropertyId}
          </p>
        </div>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Merchant API Module
          </p>
          <p style={{ fontSize: "1.25rem", fontWeight: 700, margin: "0.25rem 0" }}>
            {auth.configured ? `Ready (${auth.mode})` : "XML Primary Active"}
          </p>
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Customer Reviews Opt-In: Enabled on Checkout Success
          </p>
        </div>
      </div>

      {/* Feed Metrics */}
      <div className="admin-grid admin-grid--4" style={{ marginBottom: "1.5rem" }}>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Total Eligible
          </p>
          <p style={{ fontSize: "1.5rem", fontWeight: 700, margin: "0.25rem 0 0" }}>
            {feed.totalEligible}
          </p>
        </div>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Exported to XML
          </p>
          <p
            style={{
              fontSize: "1.5rem",
              fontWeight: 700,
              margin: "0.25rem 0 0",
              color: "#22c55e",
              display: "flex",
              alignItems: "center",
              gap: "0.35rem",
            }}
          >
            <CheckCircle2 size={18} /> {feed.exportedCount}
          </p>
        </div>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Excluded Products
          </p>
          <p style={{ fontSize: "1.5rem", fontWeight: 700, margin: "0.25rem 0 0" }}>
            {feed.excludedCount}
          </p>
        </div>
        <div className="admin-card">
          <p style={{ fontSize: "0.75rem", color: "var(--admin-muted)", margin: 0 }}>
            Last Generated &amp; XML Check
          </p>
          <p style={{ fontSize: "0.875rem", fontWeight: 600, margin: "0.35rem 0 0" }}>
            {formatDate(feed.lastGeneratedAt)}
          </p>
          <p
            style={{
              fontSize: "0.75rem",
              margin: "0.25rem 0 0",
              color: isXmlValid ? "#22c55e" : "#ef4444",
              fontWeight: 600,
            }}
          >
            XML RSS 2.0: {isXmlValid ? "PASS (Valid UTF-8)" : `FAIL (${feed.xmlErrors.length})`}
          </p>
        </div>
      </div>

      {/* Validation Issues */}
      <div className="admin-card" style={{ padding: 0, overflow: "hidden" }}>
        <div
          style={{
            padding: "1rem 1.25rem",
            borderBottom: "1px solid var(--admin-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <AlertTriangle size={16} />
            <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 700 }}>
              Feed Validation Issues ({feed.issues.length})
            </h3>
          </div>
          {feed.issues.length > 0 && (
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              style={{ padding: "0.35rem 0.7rem", fontSize: "0.8125rem" }}
              onClick={downloadErrorCsv}
            >
              <Download size={14} /> Download Error Report (CSV)
            </button>
          )}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th>Product ID</th>
                <th>SKU</th>
                <th>Attribute</th>
                <th>Severity</th>
                <th>Exclusion Reason</th>
                <th>Recommended Action</th>
              </tr>
            </thead>
            <tbody>
              {feed.issues.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: "1.5rem" }}>
                    All eligible active products passed validation.
                  </td>
                </tr>
              ) : (
                feed.issues.map((issue, idx) => (
                  <tr key={`${issue.productId}-${idx}`}>
                    <td>
                      <code>{issue.productId}</code>
                    </td>
                    <td>{issue.sku || "—"}</td>
                    <td>
                      <code>{issue.attribute}</code>
                    </td>
                    <td>
                      <span
                        className={`admin-badge ${
                          issue.severity === "critical"
                            ? "admin-badge--danger"
                            : "admin-badge--warning"
                        }`}
                      >
                        {issue.severity}
                      </span>
                    </td>
                    <td>{issue.reason}</td>
                    <td style={{ color: "var(--admin-muted)", fontSize: "0.8125rem" }}>
                      {issue.recommendedAction}{" "}
                      <a
                        href={`/admin/products?search=${encodeURIComponent(issue.sku || issue.productId)}`}
                        style={{ color: "var(--admin-accent)", textDecoration: "underline" }}
                      >
                        Fix in Products →
                      </a>
                      {canWrite && issue.attribute === "price" && (
                        <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.4rem" }}>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            className="admin-input"
                            style={{ width: "90px", padding: "0.2rem 0.4rem", fontSize: "0.75rem" }}
                            placeholder="₹ Price"
                            value={quickPrices[issue.productId] ?? ""}
                            onChange={(e) =>
                              setQuickPrices((prev) => ({
                                ...prev,
                                [issue.productId]: e.target.value,
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="admin-btn admin-btn--primary"
                            style={{ padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
                            disabled={
                              quickFixProductMutation.isPending ||
                              !(Number(quickPrices[issue.productId]) > 0)
                            }
                            onClick={() =>
                              quickFixProductMutation.mutate({
                                productId: issue.productId,
                                price: Number(quickPrices[issue.productId]),
                              })
                            }
                          >
                            Save ₹
                          </button>
                          <button
                            type="button"
                            className="admin-btn admin-btn--secondary"
                            style={{ padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
                            disabled={quickFixProductMutation.isPending}
                            onClick={() =>
                              quickFixProductMutation.mutate({
                                productId: issue.productId,
                                status: "draft",
                              })
                            }
                          >
                            Set Draft
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Feed Generation & Sync History */}
      <div className="admin-card" style={{ padding: 0, overflow: "hidden", marginTop: "1.5rem" }}>
        <div
          style={{
            padding: "1rem 1.25rem",
            borderBottom: "1px solid var(--admin-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 700 }}>
            Feed Generation History ({history.length})
          </h3>
          {history.length > 0 && (
            <button
              type="button"
              className="btn-admin btn-admin--danger btn-admin--sm"
              onClick={async () => {
                const res = await fetch("/api/admin/google-merchant?all=true", {
                  method: "DELETE",
                });
                if (res.ok) {
                  void queryClient.invalidateQueries({ queryKey: ["admin-google-merchant"] });
                  showToast("All feed history entries deleted.", "success");
                }
              }}
            >
              Delete All
            </button>
          )}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Triggered By</th>
                <th>Eligible</th>
                <th>Exported</th>
                <th>Excluded</th>
                <th>XML Check</th>
                <th>Size</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: "1.25rem" }}>
                    Click &ldquo;Sync &amp; Validate Feed&rdquo; to record the first feed run.
                  </td>
                </tr>
              ) : (
                history.map((run, idx) => (
                  <tr key={run.id}>
                    <td>{formatDate(run.createdAt)}</td>
                    <td>
                      <code>{run.triggeredBy}</code>
                    </td>
                    <td>{run.totalEligible}</td>
                    <td>{run.exportedCount}</td>
                    <td>{run.excludedCount}</td>
                    <td>
                      <span
                        className={`admin-badge ${
                          run.xmlValid ? "admin-badge--success" : "admin-badge--danger"
                        }`}
                      >
                        {run.xmlValid ? "PASS" : "FAIL"}
                      </span>
                    </td>
                    <td>{(run.xmlBytes / 1024).toFixed(1)} KB</td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn-admin btn-admin--danger btn-admin--sm"
                        onClick={async () => {
                          const res = await fetch(`/api/admin/google-merchant?index=${idx}`, {
                            method: "DELETE",
                          });
                          if (res.ok) {
                            void queryClient.invalidateQueries({
                              queryKey: ["admin-google-merchant"],
                            });
                            showToast("Feed history entry deleted.", "success");
                          }
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {/* Editable XML Feed Channel Settings */}
      <div className="admin-card" style={{ marginTop: "1.5rem" }}>
        <h3 style={{ margin: "0 0 0.35rem", fontSize: "0.9375rem", fontWeight: 700 }}>
          XML Feed Channel Settings
        </h3>
        <p style={{ fontSize: "0.8125rem", color: "var(--admin-muted)", margin: "0 0 1rem" }}>
          Customize the RSS 2.0 &lt;channel&gt; metadata published at{" "}
          <code>/api/google-merchant/feed.xml</code>.
        </p>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <input
            type="text"
            className="admin-input"
            style={{ flex: "1 1 220px", fontSize: "0.8125rem" }}
            placeholder="Channel Title"
            value={channelTitle ?? feedSettings?.channelTitle ?? "Vibe Music Product Feed"}
            disabled={!canWrite}
            onChange={(e) => setChannelTitle(e.target.value)}
          />
          <input
            type="text"
            className="admin-input"
            style={{ flex: "2 1 320px", fontSize: "0.8125rem" }}
            placeholder="Channel Description"
            value={
              channelDescription ??
              feedSettings?.channelDescription ??
              "Vibe Music India Product Catalogue"
            }
            disabled={!canWrite}
            onChange={(e) => setChannelDescription(e.target.value)}
          />
          {canWrite && (
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              disabled={saveFeedSettingsMutation.isPending}
              onClick={() =>
                saveFeedSettingsMutation.mutate({
                  channelTitle:
                    channelTitle ?? feedSettings?.channelTitle ?? "Vibe Music Product Feed",
                  channelDescription:
                    channelDescription ??
                    feedSettings?.channelDescription ??
                    "Vibe Music India Product Catalogue",
                })
              }
            >
              {saveFeedSettingsMutation.isPending ? "Saving…" : "Save XML Settings"}
            </button>
          )}
        </div>
      </div>

      {/* Editable Google Category Mapping Overrides */}
      <div className="admin-card" style={{ marginTop: "1.5rem" }}>
        <h3 style={{ margin: "0 0 0.35rem", fontSize: "0.9375rem", fontWeight: 700 }}>
          Google Product Category Overrides ({Object.keys(categoryMappings ?? {}).length})
        </h3>
        <p style={{ fontSize: "0.8125rem", color: "var(--admin-muted)", margin: "0 0 1rem" }}>
          Map any Vibe Music category or subcategory to an exact Google product taxonomy path.
        </p>

        {canWrite && (
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1rem" }}>
            <input
              type="text"
              className="admin-input"
              style={{ flex: "1 1 200px", fontSize: "0.8125rem" }}
              placeholder="Website category (e.g. GUITAR AMPLIFIER)"
              value={newSourceCat}
              onChange={(e) => setNewSourceCat(e.target.value)}
            />
            <input
              type="text"
              className="admin-input"
              style={{ flex: "2 1 320px", fontSize: "0.8125rem" }}
              placeholder="Google taxonomy (e.g. Electronics > Audio > Audio Amplifiers)"
              value={newGoogleCat}
              onChange={(e) => setNewGoogleCat(e.target.value)}
            />
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              disabled={
                saveMappingsMutation.isPending || !newSourceCat.trim() || !newGoogleCat.trim()
              }
              onClick={() => {
                const updated = {
                  ...(categoryMappings ?? {}),
                  [newSourceCat.trim()]: newGoogleCat.trim(),
                };
                saveMappingsMutation.mutate(updated, {
                  onSuccess: () => {
                    setNewSourceCat("");
                    setNewGoogleCat("");
                  },
                });
              }}
            >
              <Plus size={14} /> Add Mapping
            </button>
          </div>
        )}

        {Object.keys(categoryMappings ?? {}).length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {Object.entries(categoryMappings ?? {}).map(([src, target]) => (
              <div
                key={src}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  padding: "0.5rem 0.75rem",
                  background: "var(--admin-surface-2)",
                  borderRadius: "6px",
                }}
              >
                <div style={{ fontSize: "0.8125rem" }}>
                  <strong>{src}</strong> → <code>{target}</code>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    className="admin-btn admin-btn--danger"
                    style={{ padding: "0.25rem 0.45rem" }}
                    onClick={() => {
                      const next = { ...(categoryMappings ?? {}) };
                      delete next[src];
                      saveMappingsMutation.mutate(next);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p style={{ fontSize: "0.8125rem", color: "var(--admin-muted)", margin: 0 }}>
            Using built-in category taxonomy rules. Add an override above if needed.
          </p>
        )}
      </div>
    </div>
  );
}

export default function AdminGoogleMerchantPage() {
  return (
    <AdminGuard>
      {(session) => (
        <AdminShell admin={session} title="Google Merchant Center">
          <GoogleMerchantContent
            canWrite={
              session.role === "super_admin" ||
              (session.permissions ?? []).includes("products:write")
            }
          />
        </AdminShell>
      )}
    </AdminGuard>
  );
}
