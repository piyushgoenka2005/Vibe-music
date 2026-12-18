export type GoogleAvailability = "in_stock" | "out_of_stock" | "preorder" | "backorder";
export type GoogleCondition = "new" | "used" | "refurbished";

export interface GoogleMerchantFeedItem {
  id: string;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  availability: GoogleAvailability;
  price: string;
  salePrice?: string;
  condition: GoogleCondition;
  brand: string;
  gtin?: string;
  mpn?: string;
  identifierExists?: boolean;
  googleProductCategory: string;
  productType: string;
  productHighlights: string[];
  color?: string;
  material?: string;
  shippingWeight?: string;
}

export interface FeedValidationIssue {
  productId: string;
  sku: string;
  attribute: string;
  severity: "critical" | "warning";
  reason: string;
  recommendedAction: string;
}

export interface FeedRunHistoryEntry {
  id: string;
  triggeredBy: string;
  totalEligible: number;
  exportedCount: number;
  excludedCount: number;
  xmlValid: boolean;
  xmlBytes: number;
  createdAt: string;
}

export interface FeedGenerationReport {
  merchantId: string;
  feedUrl: string;
  totalEligible: number;
  exportedCount: number;
  excludedCount: number;
  xmlValid: boolean;
  issues: FeedValidationIssue[];
  xmlErrors: string[];
  lastGeneratedAt: string;
  lastInventoryUpdateAt: string;
}

export interface MerchantApiAuthStatus {
  configured: boolean;
  mode: "service_account" | "oauth2" | "unconfigured";
  merchantId: string;
}
