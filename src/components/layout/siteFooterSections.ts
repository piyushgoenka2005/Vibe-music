import { STOREFRONT_PROGRAMS } from "@/data/storefrontPrograms";
import { BRAND } from "@/lib/brand";
import {
  CANONICAL_BUSINESS_ADDRESS,
  CANONICAL_GSTIN,
  GRIEVANCE_OFFICER_EMAIL,
  GRIEVANCE_OFFICER_NAME,
} from "@/lib/brand/businessIdentity";
import { ROUTES } from "@/lib/routes";
import { SOCIAL_LINKS } from "@/lib/socialLinks";
import type { FooterAccordionSection } from "@/components/layout/FooterAccordion";
import type { PublicLegalInfo } from "@/types/publicLegal";
import type { FooterConfig } from "@/app/api/admin/footer/route";

/** Footer "04 / Follow" social links — enabled with verified working channels. */
export const FOOTER_FOLLOW_SECTION_ENABLED = true;

export function buildFooterSections(
  legal: PublicLegalInfo,
  footerConfig?: FooterConfig | null,
): FooterAccordionSection[] {
  const gstinDisplay =
    footerConfig?.businessIdentity?.gstin ||
    legal.gstin ||
    process.env.NEXT_PUBLIC_GSTIN?.trim() ||
    CANONICAL_GSTIN;
  const grievanceName =
    footerConfig?.businessIdentity?.grievanceOfficerName || GRIEVANCE_OFFICER_NAME;
  const grievanceEmail =
    footerConfig?.businessIdentity?.grievanceOfficerEmail || GRIEVANCE_OFFICER_EMAIL;
  const grievanceRedressalText =
    footerConfig?.businessIdentity?.grievanceRedressalText?.trim() ||
    "Grievance redressal: Acknowledgement within 48 hours, resolution within 30 days.";
  const legalNoteLines = [
    footerConfig?.businessIdentity?.legalName || legal.legalName || BRAND.name,
    footerConfig?.businessIdentity?.address || legal.address || CANONICAL_BUSINESS_ADDRESS,
    `GSTIN: ${gstinDisplay}`,
    `Grievance officer: ${grievanceName} (${grievanceEmail})`,
    grievanceRedressalText,
  ].filter(Boolean);

  if (footerConfig?.sections && footerConfig.sections.length > 0) {
    const dynamicSections: FooterAccordionSection[] = [...footerConfig.sections]
      .filter((section) => section.isActive !== false)
      .filter((section) => footerConfig.followSectionEnabled || section.id !== "follow")
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((section) => {
        const attachLegalNotes =
          section.showLegalNotes === true ||
          (section.showLegalNotes === undefined && section.id === "legal");
        return {
          id: section.id,
          label: section.label,
          links: [...section.links]
            .filter((link) => link.isActive !== false)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((link) => ({
              label: link.label,
              href: link.url,
              ...(link.external ? { external: true } : {}),
            })),
          ...(attachLegalNotes && legalNoteLines.length > 0 ? { noteLines: legalNoteLines } : {}),
        };
      });

    if (footerConfig.followSectionEnabled && !dynamicSections.some((s) => s.id === "follow")) {
      const social = footerConfig.socialLinks;
      const followLinks = [
        ...(social?.instagram
          ? [{ label: "Instagram", href: social.instagram, external: true }]
          : []),
        ...(social?.youtube ? [{ label: "YouTube", href: social.youtube, external: true }] : []),
        ...(social?.facebook ? [{ label: "Facebook", href: social.facebook, external: true }] : []),
        ...(social?.linkedin ? [{ label: "LinkedIn", href: social.linkedin, external: true }] : []),
        ...(social?.whatsapp ? [{ label: "WhatsApp", href: social.whatsapp, external: true }] : []),
      ];
      if (followLinks.length > 0) {
        dynamicSections.push({
          id: "follow",
          label: "04 / Follow",
          links: followLinks,
        });
      }
    }

    return dynamicSections;
  }

  return [
    {
      id: "programs",
      label: "01 / Programs",
      links: [
        { label: "All programs", href: ROUTES.programs },
        ...STOREFRONT_PROGRAMS.map((program) => ({
          label: program.title,
          href: program.href,
        })),
      ],
    },
    {
      id: "service",
      label: "02 / Customer Service",
      links: [
        { label: "Shop brands", href: ROUTES.brands },
        { label: "Track your order", href: ROUTES.trackOrder },
        { label: "Contact support", href: ROUTES.contact },
        ...(BRAND.phoneTel
          ? [{ label: `Call ${BRAND.phoneDisplay}`, href: `tel:${BRAND.phoneTel}` }]
          : [{ label: `Email ${BRAND.email}`, href: `mailto:${BRAND.email}` }]),
        ...(BRAND.whatsappUrl
          ? [{ label: "Chat on WhatsApp", href: BRAND.whatsappUrl, external: true }]
          : []),
        { label: "Shipping & delivery", href: ROUTES.page("shipping") },
        { label: "Returns & exchanges", href: ROUTES.page("returns") },
      ],
    },
    {
      id: "legal",
      label: "03 / Legal",
      links: [
        { label: "Terms & conditions", href: ROUTES.page("terms") },
        { label: "Privacy policy", href: ROUTES.page("privacy") },
        { label: "Cookie policy", href: ROUTES.page("cookies") },
        { label: "Contact", href: ROUTES.contact },
      ],
      noteLines: legalNoteLines.length > 0 ? legalNoteLines : undefined,
    },
    ...(FOOTER_FOLLOW_SECTION_ENABLED
      ? [
          {
            id: "follow",
            label: "04 / Follow",
            links: [
              { label: "Instagram", href: SOCIAL_LINKS.instagram, external: true },
              { label: "YouTube", href: SOCIAL_LINKS.youtube, external: true },
              { label: "Facebook", href: SOCIAL_LINKS.facebook, external: true },
              { label: "LinkedIn", href: SOCIAL_LINKS.linkedin, external: true },
              ...(BRAND.whatsappUrl
                ? [{ label: "WhatsApp", href: BRAND.whatsappUrl, external: true }]
                : []),
            ],
          },
        ]
      : []),
  ];
}
