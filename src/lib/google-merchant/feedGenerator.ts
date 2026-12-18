import "server-only";

import { prisma, isPostgresConfigured } from "@/lib/db/prisma";
import { getCached, invalidateCache } from "@/lib/server/redisCache";
import { validateAndMapFeedProducts, type RawFeedProductRow } from "./feedValidator";
import type { FeedGenerationReport, GoogleMerchantFeedItem } from "./types";

export const GOOGLE_MERCHANT_FEED_CACHE_KEY = "google-merchant-feed-xml";
const FEED_CACHE_TTL_SECONDS = 3600;
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://vibemusic.in").replace(/\/+$/, "");
const MERCHANT_ID = process.env.GOOGLE_MERCHANT_ID?.trim() || "5935629558";

export function escapeXml(value: string): string {
  // Strip invalid XML 1.0 control characters before escaping entities
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildRssFeedXml(items: GoogleMerchantFeedItem[]): string {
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
      item.identifierExists === false
        ? `      <g:identifier_exists>no</g:identifier_exists>`
        : null,
      `      <g:google_product_category>${escapeXml(item.googleProductCategory)}</g:google_product_category>`,
      `      <g:product_type>${escapeXml(item.productType)}</g:product_type>`,
    ].filter(Boolean);

    return `    <item>\n${lines.join("\n")}\n    </item>`;
  });

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">`,
    `  <channel>`,
    `    <title>Vibe Music Product Feed</title>`,
    `    <link>${escapeXml(SITE_URL)}</link>`,
    `    <description>Vibe Music India Product Catalogue</description>`,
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

export async function generateGoogleMerchantFeed(): Promise<{
  xml: string;
  report: FeedGenerationReport;
}> {
  const rows = await fetchActiveProductsForFeed();
  const { items, issues, latestUpdatedAt } = validateAndMapFeedProducts(rows);
  const xml = buildRssFeedXml(items);

  const report: FeedGenerationReport = {
    merchantId: MERCHANT_ID,
    feedUrl: `${SITE_URL}/api/google-merchant/feed.xml`,
    totalEligible: rows.length,
    exportedCount: items.length,
    excludedCount: issues.length,
    issues,
    xmlErrors: [],
    lastGeneratedAt: new Date().toISOString(),
    lastInventoryUpdateAt: latestUpdatedAt,
  };

  return { xml, report };
}

export async function getCachedGoogleMerchantFeed(): Promise<{
  xml: string;
  report: FeedGenerationReport;
}> {
  return getCached(
    GOOGLE_MERCHANT_FEED_CACHE_KEY,
    () => generateGoogleMerchantFeed(),
    FEED_CACHE_TTL_SECONDS,
  );
}

export async function invalidateGoogleMerchantFeedCache(): Promise<void> {
  await invalidateCache(GOOGLE_MERCHANT_FEED_CACHE_KEY).catch(() => undefined);
}
