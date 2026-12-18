import { BRAND } from "@/lib/brand";
import { cdnSeoImageUrl } from "@/lib/storefrontImages";
import type { ProductDetail, ProductVariant } from "@/types/product";

function availabilitySchema(availability: ProductDetail["availability"]): string {
  switch (availability) {
    case "out-of-stock":
      return "https://schema.org/OutOfStock";
    case "limited":
      return "https://schema.org/LimitedAvailability";
    default:
      return "https://schema.org/InStock";
  }
}

function conditionSchema(condition: ProductDetail["condition"]): string {
  switch (condition) {
    case "used":
      return "https://schema.org/UsedCondition";
    case "open-box":
      return "https://schema.org/RefurbishedCondition";
    default:
      return "https://schema.org/NewCondition";
  }
}

/** Google Product / Offer JSON-LD for PDP SEO. */
export function buildProductJsonLd(
  product: ProductDetail,
  variant?: ProductVariant,
): Record<string, unknown> {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const selectedVariant =
    variant ?? variants.find((entry) => entry.availability !== "out-of-stock") ?? variants[0];
  const displayPrice = selectedVariant?.price ?? product.price;
  const hero = product.images?.[0]?.src || product.image;
  // JSON-LD images must be absolute CDN URLs — crawlers never fetch our proxy.
  const image = hero ? cdnSeoImageUrl(hero) : undefined;
  const url = `${BRAND.siteUrl}/product/${product.slug}`;

  const specs = Array.isArray(product.specs) ? product.specs : [];
  const rawGtin = specs
    .find((s) => /^(gtin|ean|upc|barcode)$/i.test(s.label.trim()))
    ?.value?.trim();
  const gtin = rawGtin && /^\d{8,14}$/.test(rawGtin) ? rawGtin : undefined;
  const rawMpn = specs
    .find((s) => /^(mpn|model|model number|part number)$/i.test(s.label.trim()))
    ?.value?.trim();
  const mpn = rawMpn && !/^VM-/i.test(rawMpn) ? rawMpn.slice(0, 70) : undefined;

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description?.slice(0, 5000) || product.name,
    sku: selectedVariant?.sku ?? product.sku ?? product.id,
    ...(gtin ? { gtin } : {}),
    ...(mpn ? { mpn } : {}),
    brand: {
      "@type": "Brand",
      name: product.brand,
    },
    category: product.category,
    image: image ? [image] : undefined,
    url,
    ...(product.reviewCount > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: Number((product.rating ?? 0).toFixed(1)),
            reviewCount: product.reviewCount,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: "INR",
      price: displayPrice,
      availability: availabilitySchema(selectedVariant?.availability ?? product.availability),
      itemCondition: conditionSchema(product.condition),
      seller: {
        "@type": "Organization",
        name: BRAND.name,
        url: BRAND.siteUrl,
      },
    },
  };
}

/** Google BreadcrumbList JSON-LD for PDP SEO. */
export function buildBreadcrumbListJsonLd(
  items: Array<{ label: string; href?: string }>,
): Record<string, unknown> {
  const elements = items
    .filter((item) => item.href)
    .map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.label,
      item: item.href?.startsWith("http") ? item.href : `${BRAND.siteUrl}${item.href}`,
    }));

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: elements,
  };
}
