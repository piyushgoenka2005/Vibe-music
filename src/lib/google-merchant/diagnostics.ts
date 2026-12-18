import "server-only";

import { getMerchantApiAuthStatus } from "./authentication";
import { getMerchantDataSourceConfig } from "./data-sources";
import { getCachedGoogleMerchantFeed, getFeedHistory } from "./feedGenerator";
import type { FeedGenerationReport, FeedRunHistoryEntry, MerchantApiAuthStatus } from "./types";

export interface GoogleMerchantDiagnostics {
  auth: MerchantApiAuthStatus;
  dataSource: ReturnType<typeof getMerchantDataSourceConfig>;
  feed: FeedGenerationReport;
  history: FeedRunHistoryEntry[];
}

export async function getGoogleMerchantDiagnostics(): Promise<GoogleMerchantDiagnostics> {
  const [{ report }, history] = await Promise.all([
    getCachedGoogleMerchantFeed(),
    getFeedHistory(),
  ]);
  return {
    auth: getMerchantApiAuthStatus(),
    dataSource: getMerchantDataSourceConfig(),
    feed: report,
    history,
  };
}
