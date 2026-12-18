import "server-only";

import { getMerchantApiAuthStatus } from "./authentication";
import { getMerchantDataSourceConfig } from "./data-sources";
import { getCachedGoogleMerchantFeed, getCategoryMappings, getFeedHistory } from "./feedGenerator";
import type { FeedGenerationReport, FeedRunHistoryEntry, MerchantApiAuthStatus } from "./types";

export interface GoogleMerchantDiagnostics {
  auth: MerchantApiAuthStatus;
  dataSource: ReturnType<typeof getMerchantDataSourceConfig>;
  feed: FeedGenerationReport;
  history: FeedRunHistoryEntry[];
  categoryMappings: Record<string, string>;
}

export async function getGoogleMerchantDiagnostics(): Promise<GoogleMerchantDiagnostics> {
  const [{ report }, history, categoryMappings] = await Promise.all([
    getCachedGoogleMerchantFeed(),
    getFeedHistory(),
    getCategoryMappings(),
  ]);
  return {
    auth: getMerchantApiAuthStatus(),
    dataSource: getMerchantDataSourceConfig(),
    feed: report,
    history,
    categoryMappings,
  };
}
