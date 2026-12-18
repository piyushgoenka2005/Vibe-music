import "server-only";

import { getGoogleMerchantId } from "./authentication";

export interface MerchantDataSourceConfig {
  merchantId: string;
  googleAdsAccountId: string;
  googleAnalyticsPropertyId: string;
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
    googleAdsAccountId: process.env.GOOGLE_ADS_ACCOUNT_ID?.trim() || "959-415-2786",
    googleAnalyticsPropertyId: process.env.GOOGLE_ANALYTICS_PROPERTY_ID?.trim() || "552161070",
    targetCountry: "IN",
    contentLanguage: "en",
    currency: "INR",
    primaryFeedUrl: `${siteUrl}/api/google-merchant/feed.xml`,
    feedMode: "xml_scheduled_feed",
    merchantApiEnabled: process.env.GOOGLE_MERCHANT_API_ENABLED === "true",
  };
}
