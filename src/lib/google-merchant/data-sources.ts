import "server-only";

import { getGoogleMerchantId } from "./authentication";

export interface MerchantDataSourceConfig {
  merchantId: string;
  targetCountry: "IN";
  contentLanguage: "en";
  currency: "INR";
  primaryFeedUrl: string;
  feedMode: "xml_scheduled_feed";
  merchantApiEnabled: boolean;
}

export function getMerchantDataSourceConfig(): MerchantDataSourceConfig {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://vibemusic.in").replace(/\/+$/, "");
  return {
    merchantId: getGoogleMerchantId(),
    targetCountry: "IN",
    contentLanguage: "en",
    currency: "INR",
    primaryFeedUrl: `${siteUrl}/api/google-merchant/feed.xml`,
    feedMode: "xml_scheduled_feed",
    merchantApiEnabled: process.env.GOOGLE_MERCHANT_API_ENABLED === "true",
  };
}
