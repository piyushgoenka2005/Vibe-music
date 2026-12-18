import "server-only";

import type { GoogleMerchantFeedItem } from "./types";

export interface MerchantApiProductInput {
  offerId: string;
  contentLanguage: "en";
  feedLabel: "IN";
  attributes: {
    title: string;
    description: string;
    link: string;
    imageLink: string;
    additionalImageLinks?: string[];
    availability: GoogleMerchantFeedItem["availability"];
    condition: GoogleMerchantFeedItem["condition"];
    brand: string;
    gtins?: string[];
    mpn?: string;
    identifierExists?: boolean;
    googleProductCategory: string;
    productTypes: string[];
    price: { amountMicros: string; currencyCode: "INR" };
    salePrice?: { amountMicros: string; currencyCode: "INR" };
  };
}

function toAmountMicros(priceString: string): string {
  const numeric = Number.parseFloat(priceString.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(numeric) || numeric <= 0) return "0";
  return String(Math.round(numeric * 1_000_000));
}

export function toMerchantApiProductInput(item: GoogleMerchantFeedItem): MerchantApiProductInput {
  return {
    offerId: item.id,
    contentLanguage: "en",
    feedLabel: "IN",
    attributes: {
      title: item.title,
      description: item.description,
      link: item.link,
      imageLink: item.imageLink,
      ...(item.additionalImageLinks.length > 0
        ? { additionalImageLinks: item.additionalImageLinks }
        : {}),
      availability: item.availability,
      condition: item.condition,
      brand: item.brand,
      ...(item.gtin ? { gtins: [item.gtin] } : {}),
      ...(item.mpn ? { mpn: item.mpn } : {}),
      ...(item.identifierExists === false ? { identifierExists: false } : {}),
      googleProductCategory: item.googleProductCategory,
      productTypes: [item.productType],
      price: { amountMicros: toAmountMicros(item.price), currencyCode: "INR" },
      ...(item.salePrice
        ? { salePrice: { amountMicros: toAmountMicros(item.salePrice), currencyCode: "INR" } }
        : {}),
    },
  };
}
