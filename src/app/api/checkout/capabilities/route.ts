import { NextResponse } from "next/server";
import {
  describeRazorpayMisconfiguration,
  isDemoPaymentsAllowed,
  isRazorpayConfigured,
  getRazorpayKeyMode,
} from "@/lib/server/env";
import { isClientAnalyticsConfigured } from "@/lib/analytics/config";
import { isMetaCapiConfigured } from "@/lib/analytics/metaCapi";
import { isMetaPixelConfigured } from "@/lib/analytics/metaPixel";
import { gstinComplianceStatus } from "@/lib/server/integrationChannels";
import { warnIfGooglePlacesMisconfigured } from "@/lib/server/googlePlaces";
import { isAddressAutocompleteConfigured } from "@/lib/server/nominatimAddress";
import { formatIndianPhone } from "@/lib/brand";
import { getStoreSettings } from "@/lib/server/settingsService";
import { logInfo, logError } from "@/lib/server/logger";
import { prewarmRazorpayConnection } from "@/lib/server/payments/razorpayClient";

export const dynamic = "force-dynamic";

/** Non-secret checkout capability flags for storefront UX. */
export async function GET(_request: Request) {
  try {
    const razorpayConfigured = isRazorpayConfigured();
    if (razorpayConfigured) {
      prewarmRazorpayConnection();
    }
    const demoPaymentsAllowed = isDemoPaymentsAllowed();
    const razorpayMode = getRazorpayKeyMode();
    const placesAutocomplete = isAddressAutocompleteConfigured();
    // Log Google Places status for ops; autocomplete still works via Nominatim.
    warnIfGooglePlacesMisconfigured("api/checkout/capabilities");
    const settings = await getStoreSettings();
    const phone = formatIndianPhone(
      process.env.NEXT_PUBLIC_STORE_PHONE?.trim() ||
        process.env.STORE_PHONE?.trim() ||
        settings.storePhone,
    );

    logInfo("Checkout capabilities loaded", "api/checkout/capabilities", {
      razorpayConfigured,
      placesAutocomplete,
      demoPaymentsAllowed,
    });

    return NextResponse.json(
      {
        placesAutocomplete,
        razorpayConfigured,
        razorpayMode,
        razorpayIssue: describeRazorpayMisconfiguration(),
        demoPaymentsAllowed,
        onlinePaymentsAvailable: razorpayConfigured,
        codAvailable: true,
        storePhoneConfigured: Boolean(phone.tel),
        storePhoneDisplay: phone.display || null,
        storePhoneTel: phone.tel || null,
        storeEmail: settings.storeEmail,
        paymentMethods: razorpayConfigured ? (["razorpay", "cod"] as const) : (["cod"] as const),
        analyticsEnabled: isClientAnalyticsConfigured(),
        metaPixelConfigured: isMetaPixelConfigured(),
        metaCapiConfigured: isMetaCapiConfigured(),
        gstinConfigured: gstinComplianceStatus() === "ok",
      },
      {
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
        },
      },
    );
  } catch (error) {
    logError("Failed to load checkout capabilities", error, "api/checkout/capabilities");
    return NextResponse.json({ error: "Failed to load checkout capabilities" }, { status: 500 });
  }
}
