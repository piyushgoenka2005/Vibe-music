import "server-only";

import { logAuditEvent } from "@/lib/server/auditLog";
import { generateGoogleMerchantFeed, invalidateGoogleMerchantFeedCache } from "./feedGenerator";
import type { FeedGenerationReport } from "./types";

export async function runGoogleMerchantFeedSync(actorEmail: string): Promise<FeedGenerationReport> {
  await invalidateGoogleMerchantFeedCache();
  const { report } = await generateGoogleMerchantFeed(actorEmail);

  void logAuditEvent({
    action: "google_merchant.feed_sync",
    actorEmail,
    resourceType: "google_merchant",
    resourceId: report.merchantId,
    metadata: {
      totalEligible: report.totalEligible,
      exportedCount: report.exportedCount,
      excludedCount: report.excludedCount,
      lastGeneratedAt: report.lastGeneratedAt,
    },
  });

  return report;
}
