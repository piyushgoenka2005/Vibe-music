import "server-only";

import type { MerchantApiAuthStatus } from "./types";

const DEFAULT_MERCHANT_ID = "5935629558";

export function getGoogleMerchantId(): string {
  return process.env.GOOGLE_MERCHANT_ID?.trim() || DEFAULT_MERCHANT_ID;
}

export function getMerchantApiAuthStatus(): MerchantApiAuthStatus {
  const merchantId = getGoogleMerchantId();
  const hasServiceAccount = Boolean(
    process.env.GOOGLE_MERCHANT_SERVICE_ACCOUNT_JSON?.trim() ||
    (process.env.GOOGLE_MERCHANT_CLIENT_EMAIL?.trim() &&
      process.env.GOOGLE_MERCHANT_PRIVATE_KEY?.trim()),
  );
  if (hasServiceAccount) {
    return { configured: true, mode: "service_account", merchantId };
  }

  const hasOAuth = Boolean(
    process.env.GOOGLE_MERCHANT_OAUTH_CLIENT_ID?.trim() &&
    process.env.GOOGLE_MERCHANT_OAUTH_CLIENT_SECRET?.trim() &&
    process.env.GOOGLE_MERCHANT_OAUTH_REFRESH_TOKEN?.trim(),
  );
  if (hasOAuth) {
    return { configured: true, mode: "oauth2", merchantId };
  }

  return { configured: false, mode: "unconfigured", merchantId };
}
