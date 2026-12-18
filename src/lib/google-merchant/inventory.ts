import "server-only";

import { invalidateGoogleMerchantFeedCache } from "./feedGenerator";
import { computeGoogleAvailability } from "./feedValidator";

export { computeGoogleAvailability };

/**
 * Called whenever product stock or availability changes in PostgreSQL
 * (manual admin update, order placement, cancellation, refund).
 */
export async function notifyMerchantInventoryChanged(): Promise<void> {
  await invalidateGoogleMerchantFeedCache();
}
