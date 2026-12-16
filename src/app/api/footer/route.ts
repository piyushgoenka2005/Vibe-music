import { NextResponse } from "next/server";
import { prisma, isPostgresConfigured } from "@/lib/db/prisma";
import type { FooterConfig } from "@/app/api/admin/footer/route";

export const dynamic = "force-dynamic";

export async function GET() {
  let config: FooterConfig | null = null;

  if (isPostgresConfigured()) {
    try {
      const menu = await prisma.navigationMenu.findUnique({
        where: { handle: "footer_nav" },
        select: { description: true, updatedAt: true },
      });
      if (menu?.description) {
        config = {
          ...(JSON.parse(menu.description) as FooterConfig),
          updatedAt: menu.updatedAt || new Date().toISOString(),
        };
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
