import { NextResponse } from "next/server";
import { getCachedGoogleMerchantFeed } from "@/lib/google-merchant/feedGenerator";
import { logError } from "@/lib/server/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { xml } = await getCachedGoogleMerchantFeed();
    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300, s-maxage=900, stale-while-revalidate=1800",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    logError("Failed to generate Google Merchant XML feed", error, "api/google-merchant/feed.xml");
    return new NextResponse(
      `<?xml version="1.0" encoding="UTF-8"?><error>Unable to generate product feed</error>`,
      {
        status: 500,
        headers: { "Content-Type": "application/xml; charset=utf-8" },
      },
    );
  }
}
