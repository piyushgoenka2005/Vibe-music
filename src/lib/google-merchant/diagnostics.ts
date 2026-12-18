import "server-only";

import { getMerchantApiAuthStatus } from "./authentication";
import { getMerchantDataSourceConfig } from "./data-sources";
import {
  getCachedGoogleMerchantFeed,
  getCategoryMappings,
  getFeedHistory,
  getFeedSettings,
  type GoogleMerchantFeedSettings,
} from "./feedGenerator";
import type { FeedGenerationReport, FeedRunHistoryEntry, MerchantApiAuthStatus } from "./types";

export interface GoogleMerchantDiagnostics {
  auth: MerchantApiAuthStatus;
  dataSource: ReturnType<typeof getMerchantDataSourceConfig>;
  feed: FeedGenerationReport;
  history: FeedRunHistoryEntry[];
  categoryMappings: Record<string, string>;
  feedSettings: GoogleMerchantFeedSettings;
}

export async function getGoogleMerchantDiagnostics(): Promise<GoogleMerchantDiagnostics> {
  const [{ report }, history, categoryMappings, feedSettings] = await Promise.all([
    getCachedGoogleMerchantFeed(),
    getFeedHistory(),
    getCategoryMappings(),
    getFeedSettings(),
  ]);
  return {
    auth: getMerchantApiAuthStatus(),
    dataSource: getMerchantDataSourceConfig(),
    feed: report,
    history,
    categoryMappings,
    feedSettings,
  };
}
