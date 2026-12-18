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

  // Specific accessories & pro audio must match before broad instrument keywords (e.g. "Guitar Amplifier")
  if (/amplifier|\bamp\b/.test(text)) {
    return "Electronics > Audio > Audio Components > Audio Amplifiers";
  }
  if (/stand|rack|mount/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instrument & Orchestra Accessories";
  }
  if (/\bcables?\b|\bcords?\b|\bconnectors?\b|\badapters?\b/.test(text)) {
    return "Electronics > Electronics Accessories > Cables";
  }
  if (/case|gig bag|\bbag\b/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instrument & Orchestra Accessories > Instrument Cases & Gig Bags";
  }
  if (/headphone|earphone|in-ear/.test(text)) {
    return "Electronics > Audio > Audio Components > Headphones & Headsets > Headphones";
  }
  if (/mixer|console/.test(text)) {
    return "Electronics > Audio > Studio & Recording Equipment > Audio Mixers";
  }
  if (/mic|microphone/.test(text)) {
    return "Electronics > Audio > Audio Components > Microphones";
  }
  if (/speaker|pa system|monitor|interface|recorder|recording|studio/.test(text)) {
    return "Electronics > Audio > Studio & Recording Equipment";
  }
  if (/pedal|effect|tuner|capo|pick|strap|string/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instrument & Orchestra Accessories";
  }
  if (/cymbal|drumstick|drum|percussion|clap/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > Percussion";
  }
  if (/midi|controller|piano|keyboard|synth/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > Keyboards";
  }
  if (/guitar|ukulele|bass/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > String Instruments > Guitars";
  }
  if (/violin|cello|viola/.test(text)) {
    return "Arts & Entertainment > Hobbies & Creative Arts > Musical Instruments > String Instruments";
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
    const rawMpn =
      src.mpn ?? src.MPN ?? src.modelNumber ?? src.partNumber ?? src.Model ?? src.model;
    if (!mpn && typeof rawMpn === "string") {
      const cleaned = rawMpn.trim();
      // Do not treat internal VM-* SKUs as manufacturer part numbers
      if (cleaned.length > 0 && !/^VM-/i.test(cleaned)) {
        mpn = cleaned.slice(0, 70);
      }
    }
  }

  return { gtin, mpn };
}

function extractOptionalAttributes(
  specifications: unknown,
  detail: unknown,
): {
  productHighlights: string[];
  color?: string;
  material?: string;
  shippingWeight?: string;
} {
  const highlights: string[] = [];
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const d = detail as Record<string, unknown>;
    const rawList = Array.isArray(d.highlights)
      ? d.highlights
      : Array.isArray(d.inTheBox)
        ? d.inTheBox
        : [];
    for (const entry of rawList) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        highlights.push(entry.trim().slice(0, 150));
        if (highlights.length >= 6) break;
      }
    }
  }

  let color: string | undefined;
  let material: string | undefined;
  let shippingWeight: string | undefined;

  if (specifications && typeof specifications === "object" && !Array.isArray(specifications)) {
    const s = specifications as Record<string, unknown>;
    const rawColor = s.Color ?? s.color ?? s.Finish ?? s.finish;
    if (typeof rawColor === "string" && rawColor.trim().length > 0) {
      color = rawColor.trim().slice(0, 100);
    }
    const rawMaterial = s.Material ?? s.material ?? s["Body Material"];
    if (typeof rawMaterial === "string" && rawMaterial.trim().length > 0) {
      material = rawMaterial.trim().slice(0, 100);
    }
    const rawWeight = s.Weight ?? s.weight ?? s["Shipping Weight"];
    if (typeof rawWeight === "string" && /^\d+(\.\d+)?\s*(kg|g|lb|oz)$/i.test(rawWeight.trim())) {
      shippingWeight = rawWeight.trim().toLowerCase();
    }
  }

  return { productHighlights: highlights, color, material, shippingWeight };
}

export function validateAndMapFeedProducts(
  rows: RawFeedProductRow[],
  categoryOverrides: Record<string, string> = {},
): {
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
      issues.push({
        productId: row.id,
        sku: row.sku,
        attribute: "status",
        severity: "warning",
        reason: `Inactive status (${row.status})`,
        recommendedAction: "Publish product in Admin → Products if ready for sale.",
      });
      continue;
    }

    const feedId = (row.sku || row.id).trim();
    const title = row.name?.trim();
    if (!feedId || !title) {
      issues.push({
        productId: row.id,
        sku: row.sku,
        attribute: !feedId ? "sku" : "title",
        severity: "critical",
        reason: "Missing SKU/ID or product title",
        recommendedAction: "Set a valid SKU and product title in Admin → Products.",
      });
      continue;
    }

    if (!row.slug?.trim()) {
      issues.push({
        productId: row.id,
        sku: feedId,
        attribute: "link",
        severity: "critical",
        reason: "Missing product slug",
        recommendedAction: "Add a canonical URL slug in Admin → Products.",
      });
      continue;
    }

    const link = `${SITE_URL}/product/${encodeURIComponent(row.slug.trim())}`;
    if (seenIds.has(feedId)) {
      issues.push({
        productId: row.id,
        sku: feedId,
        attribute: "id",
        severity: "critical",
        reason: `Duplicate SKU/ID (${feedId})`,
        recommendedAction: "Assign a unique SKU to each product.",
      });
      continue;
    }
    if (seenLinks.has(link)) {
      issues.push({
        productId: row.id,
        sku: feedId,
        attribute: "link",
        severity: "critical",
        reason: `Duplicate product URL (${link})`,
        recommendedAction: "Ensure each product has a unique URL slug.",
      });
      continue;
    }

    if (!Number.isFinite(row.price) || row.price <= 0) {
      issues.push({
        productId: row.id,
        sku: feedId,
        attribute: "price",
        severity: "critical",
        reason: "Invalid or non-positive price (Coming Soon / ₹0)",
        recommendedAction: "Set a positive INR selling price or keep draft until priced.",
      });
      continue;
    }

    const imageLink = resolveAbsoluteAssetUrl(row.image);
    if (!imageLink) {
      issues.push({
        productId: row.id,
        sku: feedId,
        attribute: "image_link",
        severity: "critical",
        reason: "Missing product image URL",
        recommendedAction: "Upload a primary product image in Admin → Products.",
      });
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
    const { productHighlights, color, material, shippingWeight } = extractOptionalAttributes(
      row.specifications,
      row.detail,
    );
    const hasIdentifier = Boolean(gtin || (brand && mpn));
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
      identifierExists: hasIdentifier,
      googleProductCategory:
        categoryOverrides[row.category.trim()] ||
        categoryOverrides[row.subcategory?.trim() ?? ""] ||
        mapGoogleProductCategory(row.category, row.subcategory),
      productType,
      productHighlights,
      ...(color ? { color } : {}),
      ...(material ? { material } : {}),
      ...(shippingWeight ? { shippingWeight } : {}),
    });
  }

  return {
    items,
    issues,
    latestUpdatedAt: latestUpdatedAt || new Date().toISOString(),
  };
}
