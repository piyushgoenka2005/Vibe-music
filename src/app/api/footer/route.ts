import { NextResponse } from "next/server";
import { prisma, isPostgresConfigured } from "@/lib/db/prisma";
import type { FooterConfig } from "@/app/api/admin/footer/route";

export const dynamic = "force-dynamic";

function sanitizePublicFooterConfig(raw: Partial<FooterConfig>, updatedAt?: string): FooterConfig {
  const bio = raw.businessIdentity;
  const officer = bio?.grievanceOfficerName?.trim() || "";
  return {
    sections: raw.sections ?? [],
    followSectionEnabled: raw.followSectionEnabled ?? true,
    socialLinks: raw.socialLinks ?? {
      instagram: "",
      youtube: "",
      facebook: "",
      linkedin: "",
      whatsapp: "",
    },
    businessIdentity: {
      legalName: bio?.legalName?.trim() || "",
      address: bio?.address?.trim() || "",
      gstin: bio?.gstin?.trim() || "",
      grievanceOfficerName: officer.toLowerCase().includes("piyush")
        ? "Vibe Music Grievance Desk"
        : officer,
      grievanceOfficerEmail: bio?.grievanceOfficerEmail?.trim() || "",
      grievanceRedressalText: bio?.grievanceRedressalText?.trim() || "",
    },
    newsletter: raw.newsletter,
    updatedAt: updatedAt || raw.updatedAt || new Date().toISOString(),
  };
}

export async function GET() {
  let config: FooterConfig | null = null;

  if (isPostgresConfigured()) {
    try {
      const menu = await prisma.navigationMenu.findUnique({
        where: { handle: "footer_nav" },
        select: { description: true, updatedAt: true },
      });
      if (menu?.description) {
        const parsed = JSON.parse(menu.description) as Partial<FooterConfig>;
        config = sanitizePublicFooterConfig(parsed, menu.updatedAt || undefined);
      }
    } catch {
      // Fallback to null so client uses default sections
    }
  }

  return NextResponse.json(
    { config },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
