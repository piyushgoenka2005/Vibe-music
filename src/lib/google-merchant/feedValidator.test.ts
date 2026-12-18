import { describe, expect, it } from "vitest";
import { buildRssFeedXml, escapeXml, validateXmlSyntax } from "./feedGenerator";
import {
  computeGoogleAvailability,
  mapGoogleCondition,
  mapGoogleProductCategory,
  validateAndMapFeedProducts,
  type RawFeedProductRow,
} from "./feedValidator";

function makeRow(overrides: Partial<RawFeedProductRow> = {}): RawFeedProductRow {
  return {
    id: "prod-1",
    slug: "hertz-hz-stmp",
    name: "Hertz HZ-STMP Pro Electric Guitar",
    brand: "Hertz",
    category: "Guitars",
    subcategory: "Electric Guitars",
    price: 11999,
    originalPrice: 14999,
    stock: 5,
    stockQuantity: 5,
    reservedStock: 1,
    sku: "HZ-STMP-001",
    status: "active",
    description: "Solid body electric guitar with humbucker pickups.",
    image: "/images/hz-stmp.webp",
    availability: "in-stock",
    condition: "new",
    images: ["/images/hz-stmp-side.webp"],
    specifications: { mpn: "HZ-STMP" },
    detail: null,
    updatedAt: "2026-12-18T10:00:00.000Z",
    ...overrides,
  };
}

describe("Google Merchant feed validator", () => {
  it("maps active eligible product with sale price and absolute URLs", () => {
    const { items, issues } = validateAndMapFeedProducts([makeRow()]);
    expect(issues).toHaveLength(0);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "HZ-STMP-001",
      price: "14999.00 INR",
      salePrice: "11999.00 INR",
      availability: "in_stock",
      condition: "new",
      brand: "Hertz",
      mpn: "HZ-STMP",
      identifierExists: true,
      link: "https://vibemusic.in/product/hertz-hz-stmp",
      imageLink: "https://vibemusic.in/images/hz-stmp.webp",
      additionalImageLinks: ["https://vibemusic.in/images/hz-stmp-side.webp"],
    });
  });

  it("extracts Model from specifications as MPN and sets identifierExists=true", () => {
    const { items } = validateAndMapFeedProducts([makeRow({ specifications: { Model: "ACM18" } })]);
    expect(items[0]?.mpn).toBe("ACM18");
    expect(items[0]?.identifierExists).toBe(true);
  });

  it("computes out_of_stock when reserved stock consumes available stock", () => {
    expect(
      computeGoogleAvailability({
        stock: 2,
        stockQuantity: 2,
        reservedStock: 2,
        availability: "in-stock",
      }),
    ).toBe("out_of_stock");
  });

  it("excludes inactive, duplicate SKU, and invalid price products", () => {
    const { items, issues } = validateAndMapFeedProducts([
      makeRow(),
      makeRow({ id: "prod-dup", slug: "dup-guitar", sku: "HZ-STMP-001" }),
      makeRow({ id: "prod-draft", slug: "draft-guitar", sku: "DRAFT-1", status: "draft" }),
      makeRow({ id: "prod-zero", slug: "zero-guitar", sku: "ZERO-1", price: 0 }),
    ]);

    expect(items).toHaveLength(1);
    expect(issues).toHaveLength(3);
  });

  it("maps open-box condition to refurbished and categorizes amplifiers, stands & pro audio", () => {
    expect(mapGoogleCondition("open-box")).toBe("refurbished");
    expect(mapGoogleProductCategory("Guitars", "GUITAR AMPLIFIER")).toContain("Amplifiers");
    expect(mapGoogleProductCategory("Cables, Cases & Accessories", "Keyboard Stand")).toContain(
      "Accessories",
    );
    expect(mapGoogleProductCategory("Microphones & Wireless")).toContain("Microphones");
    expect(mapGoogleProductCategory("Studio & Recording")).toContain("Studio & Recording");
  });

  it("omits salePrice when originalPrice is not greater than price", () => {
    const { items } = validateAndMapFeedProducts([makeRow({ price: 14999, originalPrice: 14999 })]);
    expect(items[0]?.price).toBe("14999.00 INR");
    expect(items[0]?.salePrice).toBeUndefined();
  });

  it("escapes XML entities, builds valid RSS 2.0 XML, and passes validateXmlSyntax", () => {
    expect(escapeXml(`Studio & Recording <"Pro"> 'Gear'`)).toBe(
      "Studio &amp; Recording &lt;&quot;Pro&quot;&gt; &apos;Gear&apos;",
    );

    const { items } = validateAndMapFeedProducts([
      makeRow({
        name: "Studio & Recording Guitar <Pro>",
        category: "Studio & Recording",
      }),
    ]);

    const xml = buildRssFeedXml(items, {
      feedTitle: "Vibe Music & Co",
      feedDescription: "Test <Feed>",
      siteUrl: "https://vibemusic.in",
    });

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('xmlns:g="http://base.google.com/ns/1.0"');
    expect(xml).toContain("<g:title>Studio &amp; Recording Guitar &lt;Pro&gt;</g:title>");
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[\da-fA-F]+;)/);

    const syntaxErrors = validateXmlSyntax(xml);
    expect(syntaxErrors).toEqual([]);
  });
});
