import "server-only";

import { prisma, isPostgresConfigured } from "@/lib/db/prisma";
import { getCached, invalidateCache } from "@/lib/server/redisCache";
import { validateAndMapFeedProducts, type RawFeedProductRow } from "./feedValidator";
import type { FeedGenerationReport, FeedRunHistoryEntry, GoogleMerchantFeedItem } from "./types";

export const GOOGLE_MERCHANT_FEED_CACHE_KEY = "google-merchant-feed-xml";
const GOOGLE_MERCHANT_LAST_VALID_CACHE_KEY = "google-merchant-feed-xml-last-valid";
const FEED_HISTORY_MENU_HANDLE = "google_merchant_feed_history";
const CATEGORY_MAP_MENU_HANDLE = "google_merchant_category_map";
const FEED_SETTINGS_MENU_HANDLE = "google_merchant_feed_settings";
const FEED_CACHE_TTL_SECONDS = 3600;

export interface GoogleMerchantFeedSettings {
  channelTitle: string;
  channelDescription: string;
}

const DEFAULT_FEED_SETTINGS: GoogleMerchantFeedSettings = {
  channelTitle: "Vibe Music Product Feed",
  channelDescription: "Vibe Music India Product Catalogue",
};

export async function getFeedSettings(): Promise<GoogleMerchantFeedSettings> {
  if (!isPostgresConfigured()) return DEFAULT_FEED_SETTINGS;
  try {
    const existing = await prisma.navigationMenu.findUnique({
      where: { handle: FEED_SETTINGS_MENU_HANDLE },
      select: { description: true },
    });
    if (!existing?.description) return DEFAULT_FEED_SETTINGS;
    const parsed = JSON.parse(existing.description) as Partial<GoogleMerchantFeedSettings>;
    return {
      channelTitle: parsed.channelTitle?.trim() || DEFAULT_FEED_SETTINGS.channelTitle,
      channelDescription:
        parsed.channelDescription?.trim() || DEFAULT_FEED_SETTINGS.channelDescription,
    };
  } catch {
    return DEFAULT_FEED_SETTINGS;
  }
}

export async function saveFeedSettings(
  settings: Partial<GoogleMerchantFeedSettings>,
): Promise<GoogleMerchantFeedSettings> {
  const current = await getFeedSettings();
  const next: GoogleMerchantFeedSettings = {
    channelTitle: settings.channelTitle?.trim() || current.channelTitle,
    channelDescription: settings.channelDescription?.trim() || current.channelDescription,
  };
  if (isPostgresConfigured()) {
    const now = new Date().toISOString();
    await prisma.navigationMenu.upsert({
      where: { handle: FEED_SETTINGS_MENU_HANDLE },
      create: {
        handle: FEED_SETTINGS_MENU_HANDLE,
        name: "Google Merchant Feed Settings",
        description: JSON.stringify(next),
        isActive: false,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        description: JSON.stringify(next),
        updatedAt: now,
      },
    });
  }
  await invalidateGoogleMerchantFeedCache();
  return next;
}
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://vibemusic.in").replace(/\/+$/, "");
const MERCHANT_ID = process.env.GOOGLE_MERCHANT_ID?.trim() || "5935629558";

export function escapeXml(value: string | null | undefined): string {
  if (value == null) return "";
  // Strip invalid XML 1.0 control characters before escaping entities
  const cleaned = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildRssFeedXml(
  items: GoogleMerchantFeedItem[],
  settings: GoogleMerchantFeedSettings = DEFAULT_FEED_SETTINGS,
): string {
  const itemBlocks = items.map((item) => {
    const lines = [
      `      <g:id>${escapeXml(item.id)}</g:id>`,
      `      <g:title>${escapeXml(item.title)}</g:title>`,
      `      <g:description>${escapeXml(item.description)}</g:description>`,
      `      <g:link>${escapeXml(item.link)}</g:link>`,
      `      <g:image_link>${escapeXml(item.imageLink)}</g:image_link>`,
      ...item.additionalImageLinks.map(
        (img) => `      <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`,
      ),
      `      <g:availability>${item.availability}</g:availability>`,
      `      <g:price>${escapeXml(item.price)}</g:price>`,
      item.salePrice ? `      <g:sale_price>${escapeXml(item.salePrice)}</g:sale_price>` : null,
      `      <g:condition>${item.condition}</g:condition>`,
      `      <g:brand>${escapeXml(item.brand)}</g:brand>`,
      item.gtin ? `      <g:gtin>${escapeXml(item.gtin)}</g:gtin>` : null,
      item.mpn ? `      <g:mpn>${escapeXml(item.mpn)}</g:mpn>` : null,
      `      <g:identifier_exists>${item.identifierExists ? "yes" : "no"}</g:identifier_exists>`,
      `      <g:google_product_category>${escapeXml(item.googleProductCategory)}</g:google_product_category>`,
      `      <g:product_type>${escapeXml(item.productType)}</g:product_type>`,
      ...item.productHighlights.map(
        (h) => `      <g:product_highlight>${escapeXml(h)}</g:product_highlight>`,
      ),
      item.color ? `      <g:color>${escapeXml(item.color)}</g:color>` : null,
      item.material ? `      <g:material>${escapeXml(item.material)}</g:material>` : null,
      item.shippingWeight
        ? `      <g:shipping_weight>${escapeXml(item.shippingWeight)}</g:shipping_weight>`
        : null,
    ].filter(Boolean);

    return `    <item>\n${lines.join("\n")}\n    </item>`;
  });

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">`,
    `  <channel>`,
    `    <title>${escapeXml(settings.channelTitle)}</title>`,
    `    <link>${escapeXml(SITE_URL)}</link>`,
    `    <description>${escapeXml(settings.channelDescription)}</description>`,
    ...itemBlocks,
    `  </channel>`,
    `</rss>`,
  ].join("\n");
}

async function fetchActiveProductsForFeed(): Promise<RawFeedProductRow[]> {
  if (!isPostgresConfigured()) {
    return [];
  }

  return prisma.product.findMany({
    where: { status: "active" },
    select: {
      id: true,
      slug: true,
      name: true,
      brand: true,
      category: true,
      subcategory: true,
      price: true,
      originalPrice: true,
      stock: true,
      stockQuantity: true,
      reservedStock: true,
      sku: true,
      status: true,
      description: true,
      image: true,
      availability: true,
      condition: true,
      images: true,
      specifications: true,
      detail: true,
      updatedAt: true,
    },
    orderBy: { id: "asc" },
  });
}

export function validateXmlSyntax(xml: string): string[] {
  const errors: string[] = [];
  if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')) {
    errors.push("Missing UTF-8 XML 1.0 declaration");
  }
  if (!xml.includes('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">')) {
    errors.push("Missing RSS 2.0 root element with Google namespace");
  }
  const unescapedAmp = xml.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  if (unescapedAmp && unescapedAmp.length > 0) {
    errors.push(`Found ${unescapedAmp.length} unescaped ampersand(s)`);
  }
  if (!xml.endsWith("</rss>")) {
    errors.push("Missing closing </rss> tag");
  }
  return errors;
}

export async function recordFeedHistory(entry: FeedRunHistoryEntry): Promise<void> {
  if (!isPostgresConfigured()) return;
  try {
    const existing = await prisma.navigationMenu.findUnique({
      where: { handle: FEED_HISTORY_MENU_HANDLE },
      select: { description: true },
    });
    const prev: FeedRunHistoryEntry[] = existing?.description
      ? (JSON.parse(existing.description) as FeedRunHistoryEntry[])
      : [];
    const next = [entry, ...prev].slice(0, 20);
    const now = new Date().toISOString();
    await prisma.navigationMenu.upsert({
      where: { handle: FEED_HISTORY_MENU_HANDLE },
      create: {
        handle: FEED_HISTORY_MENU_HANDLE,
        name: "Google Merchant Feed History",
        description: JSON.stringify(next),
        isActive: false,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        description: JSON.stringify(next),
        updatedAt: now,
      },
    });
  } catch {
    // Non-blocking audit history
  }
}

export async function getFeedHistory(): Promise<FeedRunHistoryEntry[]> {
  if (!isPostgresConfigured()) return [];
  try {
    const existing = await prisma.navigationMenu.findUnique({
      where: { handle: FEED_HISTORY_MENU_HANDLE },
      select: { description: true },
    });
    return existing?.description ? (JSON.parse(existing.description) as FeedRunHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export async function deleteFeedHistory(options: {
  index?: number;
  all?: boolean;
}): Promise<FeedRunHistoryEntry[]> {
  if (!isPostgresConfigured()) return [];
  const prev = await getFeedHistory();
  const next = options.all
    ? []
    : typeof options.index === "number" && options.index >= 0 && options.index < prev.length
      ? prev.filter((_, idx) => idx !== options.index)
      : prev;

  const now = new Date().toISOString();
  await prisma.navigationMenu.upsert({
    where: { handle: FEED_HISTORY_MENU_HANDLE },
    create: {
      handle: FEED_HISTORY_MENU_HANDLE,
      name: "Google Merchant Feed History",
      description: JSON.stringify(next),
      isActive: false,
      createdAt: now,
      updatedAt: now,
    },
    update: {
      description: JSON.stringify(next),
      updatedAt: now,
    },
  });
  return next;
}

export async function getCategoryMappings(): Promise<Record<string, string>> {
  if (!isPostgresConfigured()) return {};
  try {
    const existing = await prisma.navigationMenu.findUnique({
      where: { handle: CATEGORY_MAP_MENU_HANDLE },
      select: { description: true },
    });
    return existing?.description
      ? (JSON.parse(existing.description) as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

export async function saveCategoryMappings(
  mappings: Record<string, string>,
): Promise<Record<string, string>> {
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(mappings)) {
    const key = k.trim();
    const val = v.trim();
    if (key && val) cleaned[key] = val;
  }
  if (isPostgresConfigured()) {
    const now = new Date().toISOString();
    await prisma.navigationMenu.upsert({
      where: { handle: CATEGORY_MAP_MENU_HANDLE },
      create: {
        handle: CATEGORY_MAP_MENU_HANDLE,
        name: "Google Merchant Category Mappings",
        description: JSON.stringify(cleaned),
        isActive: false,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        description: JSON.stringify(cleaned),
        updatedAt: now,
      },
    });
  }
  await invalidateGoogleMerchantFeedCache();
  return cleaned;
}

export async function generateGoogleMerchantFeed(triggeredBy?: string): Promise<{
  xml: string;
  report: FeedGenerationReport;
}> {
  const [rows, categoryOverrides, feedSettings] = await Promise.all([
    fetchActiveProductsForFeed(),
    getCategoryMappings(),
    getFeedSettings(),
  ]);
  const { items, issues, latestUpdatedAt } = validateAndMapFeedProducts(rows, categoryOverrides);
  const xml = buildRssFeedXml(items, feedSettings);
  const xmlErrors = validateXmlSyntax(xml);
  const xmlValid = xmlErrors.length === 0;
  const now = new Date().toISOString();

  const report: FeedGenerationReport = {
    merchantId: MERCHANT_ID,
    feedUrl: `${SITE_URL}/api/google-merchant/feed.xml`,
    totalEligible: rows.length,
    exportedCount: items.length,
    excludedCount: issues.length,
    xmlValid,
    issues,
    xmlErrors,
    lastGeneratedAt: now,
    lastInventoryUpdateAt: latestUpdatedAt,
  };

  if (triggeredBy) {
    await recordFeedHistory({
      id: `run-${Date.now()}`,
      triggeredBy,
      totalEligible: report.totalEligible,
      exportedCount: report.exportedCount,
      excludedCount: report.excludedCount,
      xmlValid,
      xmlBytes: Buffer.byteLength(xml, "utf8"),
      createdAt: now,
    });
  }

  return { xml, report };
}

export async function getCachedGoogleMerchantFeed(): Promise<{
  xml: string;
  report: FeedGenerationReport;
}> {
  const generated = await getCached(
    GOOGLE_MERCHANT_FEED_CACHE_KEY,
    () => generateGoogleMerchantFeed(),
    FEED_CACHE_TTL_SECONDS,
  );

  if (generated.report.xmlValid) {
    void getCached(
      GOOGLE_MERCHANT_LAST_VALID_CACHE_KEY,
      async () => generated,
      FEED_CACHE_TTL_SECONDS * 24,
    ).catch(() => undefined);
    return generated;
  }

  // Atomic safety: never serve invalid XML over a previously valid feed
  const fallback = await getCached(
    GOOGLE_MERCHANT_LAST_VALID_CACHE_KEY,
    async () => generated,
    FEED_CACHE_TTL_SECONDS * 24,
  );
  return fallback;
}

export async function invalidateGoogleMerchantFeedCache(): Promise<void> {
  await invalidateCache(GOOGLE_MERCHANT_FEED_CACHE_KEY).catch(() => undefined);
}
