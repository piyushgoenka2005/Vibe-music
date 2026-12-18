import "server-only";

import { getMerchantApiAuthStatus } from "./authentication";
import { getMerchantDataSourceConfig } from "./data-sources";
import { getCachedGoogleMerchantFeed } from "./feedGenerator";
import type { FeedGenerationReport, MerchantApiAuthStatus } from "./types";

export interface GoogleMerchantDiagnostics {
  auth: MerchantApiAuthStatus;
  dataSource: ReturnType<typeof getMerchantDataSourceConfig>;
  feed: FeedGenerationReport;
}

export async function getGoogleMerchantDiagnostics(): Promise<GoogleMerchantDiagnostics> {
  const { report } = await getCachedGoogleMerchantFeed();
  return {
    auth: getMerchantApiAuthStatus(),
    dataSource: getMerchantDataSourceConfig(),
    feed: report,
  };
}
