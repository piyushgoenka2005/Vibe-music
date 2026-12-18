import type {
  FeedValidationIssue,
  GoogleAvailability,
  GoogleCondition,
  GoogleMerchantFeedItem,
} from "./types";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://vibemusic.in").replace(/\/+$/, "");

export interface RawFeedProductRow {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  price: number;
  originalPrice: number;
  stock: number;
  stockQuantity: number | null;
  reservedStock: number | null;
  sku: string;
  status: string;
  description: string;
  image: string;
  availability: string;
  condition: string;
  images: unknown;
  specifications: unknown;
  detail: unknown;
  updatedAt: string;
}

export function resolveAbsoluteAssetUrl(rawUrl: string | undefined | null): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${SITE_URL}${path}`;
}

export function mapGoogleCondition(condition: string | undefined): GoogleCondition {
  const normalized = (condition ?? "new").trim().toLowerCase();
  if (normalized === "used") return "used";
  if (normalized === "open-box" || normalized === "refurbished") return "refurbished";
  return "new";
}

export function computeGoogleAvailability(row: {
  stock: number;
  stockQuantity: number | null;
  reservedStock: number | null;
  availability: string;
}): GoogleAvailability {
  const totalStock = Math.max(0, row.stockQuantity ?? row.stock ?? 0);
  const reserved = Math.max(0, row.reservedStock ?? 0);
  const availableStock = Math.max(0, totalStock - reserved);

  if (row.availability === "out-of-stock" || availableStock <= 0) {
    return "out_of_stock";
  }
  return "in_stock";
}

export function mapGoogleProductCategory(category: string, subcategory?: string): string {
  const text = `${category} ${subcategory ?? ""}`.toLowerCase();
  if (/guitar|ukulele|bass/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > String Instruments > Guitars";
  }
  if (/piano|keyboard|synth/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > Keyboards";
  }
  if (/drum|percussion|cymbal|stick/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > Percussion";
  }
  if (/violin|cello|viola|string/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > String Instruments";
  }
  if (/mic|microphone/.test(text)) {
    return "Electronics > Audio > Audio Components > Microphones";
  }
  if (/studio|interface|monitor|mixer|audio|amp|speaker|headphone/.test(text)) {
    return "Electronics > Audio > Studio & Recording Equipment";
  }
  return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments";
}

function extractAdditionalImages(images: unknown, primaryUrl: string): string[] {
  if (!Array.isArray(images)) return [];
  const urls: string[] = [];
  for (const entry of images) {
    const raw =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object" && "src" in entry
          ? String((entry as { src?: unknown }).src ?? "")
          : "";
    const resolved = resolveAbsoluteAssetUrl(raw);
    if (resolved && resolved !== primaryUrl && !urls.includes(resolved)) {
      urls.push(resolved);
    }
    if (urls.length >= 10) break;
  }
  return urls;
}

function extractOptionalIdentifiers(
  specifications: unknown,
  detail: unknown,
): { gtin?: string; mpn?: string } {
  const sources: Array<Record<string, unknown>> = [];
  if (specifications && typeof specifications === "object" && !Array.isArray(specifications)) {
    sources.push(specifications as Record<string, unknown>);
  }
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    sources.push(detail as Record<string, unknown>);
  }

  let gtin: string | undefined;
  let mpn: string | undefined;

  for (const src of sources) {
    const rawGtin = src.gtin ?? src.GTIN ?? src.ean ?? src.upc ?? src.barcode;
    if (!gtin && typeof rawGtin === "string" && /^\d{8,14}$/.test(rawGtin.trim())) {
      gtin = rawGtin.trim();
    }
    const rawMpn = src.mpn ?? src.MPN ?? src.modelNumber ?? src.partNumber;
    if (!mpn && typeof rawMpn === "string" && rawMpn.trim().length > 0) {
      mpn = rawMpn.trim().slice(0, 70);
    }
  }

  return { gtin, mpn };
}

export function validateAndMapFeedProducts(rows: RawFeedProductRow[]): {
  items: GoogleMerchantFeedItem[];
  issues: FeedValidationIssue[];
  latestUpdatedAt: string;
} {
  const items: GoogleMerchantFeedItem[] = [];
  const issues: FeedValidationIssue[] = [];
  const seenIds = new Set<string>();
  const seenLinks = new Set<string>();
  let latestUpdatedAt = "";

  for (const row of rows) {
    if (row.updatedAt && row.updatedAt > latestUpdatedAt) {
      latestUpdatedAt = row.updatedAt;
    }

    if (row.status !== "active") {
      issues.push({ productId: row.id, sku: row.sku, reason: `Inactive status (${row.status})` });
      continue;
    }

    const feedId = (row.sku || row.id).trim();
    const title = row.name?.trim();
    if (!feedId || !title) {
      issues.push({ productId: row.id, sku: row.sku, reason: "Missing SKU/ID or product title" });
      continue;
    }

    if (!row.slug?.trim()) {
      issues.push({ productId: row.id, sku: feedId, reason: "Missing product slug" });
      continue;
    }

    const link = `${SITE_URL}/product/${encodeURIComponent(row.slug.trim())}`;
    if (seenIds.has(feedId)) {
      issues.push({ productId: row.id, sku: feedId, reason: `Duplicate SKU/ID (${feedId})` });
      continue;
    }
    if (seenLinks.has(link)) {
      issues.push({ productId: row.id, sku: feedId, reason: `Duplicate product URL (${link})` });
      continue;
    }

    if (!Number.isFinite(row.price) || row.price <= 0) {
      issues.push({ productId: row.id, sku: feedId, reason: "Invalid or non-positive price" });
      continue;
    }

    const imageLink = resolveAbsoluteAssetUrl(row.image);
    if (!imageLink) {
      issues.push({ productId: row.id, sku: feedId, reason: "Missing product image URL" });
      continue;
    }

    const brand = row.brand?.trim() || "Vibe Music";
    const description =
      row.description?.trim() ||
      `${title} by ${brand} — available at Vibe Music India (${row.category}).`;

    const hasPromo = Number.isFinite(row.originalPrice) && row.originalPrice > row.price;
    const price = `${(hasPromo ? row.originalPrice : row.price).toFixed(2)} INR`;
    const salePrice = hasPromo ? `${row.price.toFixed(2)} INR` : undefined;

    const { gtin, mpn } = extractOptionalIdentifiers(row.specifications, row.detail);
    const productType = row.subcategory?.trim()
      ? `Musical Instruments > ${row.category.trim()} > ${row.subcategory.trim()}`
      : `Musical Instruments > ${row.category.trim()}`;

    seenIds.add(feedId);
    seenLinks.add(link);

    items.push({
      id: feedId,
      title: title.slice(0, 150),
      description: description.slice(0, 5000),
      link,
      imageLink,
      additionalImageLinks: extractAdditionalImages(row.images, imageLink),
      availability: computeGoogleAvailability(row),
      price,
      salePrice,
      condition: mapGoogleCondition(row.condition),
      brand: brand.slice(0, 70),
      gtin,
      mpn,
      identifierExists: !gtin && !mpn ? false : undefined,
      googleProductCategory: mapGoogleProductCategory(row.category, row.subcategory),
      productType,
    });
  }

  return {
    items,
    issues,
    latestUpdatedAt: latestUpdatedAt || new Date().toISOString(),
  };
}
