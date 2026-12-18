import { slugify } from "@/lib/slug";

/** WRD canonical routes */
export const ROUTES = {
  home: "/",
  search: "/search",
  searchResults: "/search/results",
  cart: "/cart",
  checkout: "/checkout",
  checkoutSuccess: "/checkout/success",
  orderPay: (orderId: string, email?: string) =>
    email ? `/orders/${orderId}/pay?email=${encodeURIComponent(email)}` : `/orders/${orderId}/pay`,
  trackOrder: "/track-order",
  account: "/account",
  accountOrders: "/account/orders",
  accountOrder: (orderId: string) => `/account/orders/${orderId}`,
  accountProfile: "/account/profile",
  accountAddresses: "/account/addresses",
  accountSettings: "/account/settings",
  accountNotifications: "/account/notifications",
  accountSupport: "/account/support",
  accountWishlist: "/account/wishlist",
  wishlistShare: (token: string) => `/wishlist/share/${token}`,
  login: "/login",
  register: "/register",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  admin: "/admin",
  adminLogin: "/admin/login",
  adminProducts: "/admin/products",
  adminProductNew: "/admin/products/new",
  adminOrders: "/admin/orders",
  adminCustomers: "/admin/customers",
  adminNewsletter: "/admin/newsletter",
  adminCategories: "/admin/categories",
  adminTaxonomy: "/admin/taxonomy",
  adminAttributes: "/admin/attributes",
  adminCoupons: "/admin/coupons",
  adminReviews: "/admin/reviews",
  adminInventory: "/admin/inventory",
  adminAnalytics: "/admin/analytics",
  adminReports: "/admin/reports",
  adminBanners: "/admin/banners",
  adminNavigation: "/admin/navigation",
  adminHomepage: "/admin/homepage",
  adminMedia: "/admin/media",
  adminAuditLogs: "/admin/audit-logs",
  adminBrands: "/admin/brands",
  adminReturns: "/admin/returns",
  adminQuestions: "/admin/questions",
  adminUsers: "/admin/users",
  adminRoles: "/admin/roles",
  adminSupport: "/admin/support",
  adminNotifications: "/admin/notifications",
  adminCms: "/admin/cms",
  adminFooter: "/admin/footer",
  adminSeo: "/admin/seo",
  adminGoogleMerchant: "/admin/google-merchant",
  adminShipping: "/admin/shipping",
  adminTax: "/admin/tax",
  adminLocalization: "/admin/localization",
  adminSettings: "/admin/settings",
  adminBlog: "/admin/blog",
  blog: "/blog",
  gp9: "/gp9",
  deals: "/deals",
  brands: "/brands",
  categories: "/category",
  compare: "/compare",
  compareShare: (token: string) => `/compare/share/${token}`,
  contact: "/contact",
  careers: "/pages/careers",
  used: "/used",
  programs: "/programs",
  gearExchange: "/gear-exchange",
  studios: "/studios",
  financing: "/financing",
  rentals: "/rentals",
  rentalCategory: (slug: string) => `/rentals/category/${slug}`,
  rentalProduct: (slug: string) => `/rentals/${slug}`,
  rentalCheckout: "/rentals/checkout",
  accountRentals: "/account/rentals",
  accountRental: (id: string) => `/account/rentals/${id}`,
  adminRentals: "/admin/rentals",
  adminRentalProducts: "/admin/rentals/products",
  adminRentalCategories: "/admin/rentals/categories",
  adminRentalBookings: "/admin/rentals/bookings",
  adminRentalAnalytics: "/admin/rentals/analytics",
  adminRentalPolicies: "/admin/rentals/policies",
  instrumentRentals: "/instrument-rentals",
  giveaway: "/giveaway",
  adminGiveaway: "/admin/giveaway",
  adminGiveawayCampaigns: "/admin/giveaway/campaigns",
  adminCompare: "/admin/compare",
  accountGiveaways: "/account/giveaways",
  page: (slug: string) => `/pages/${slug}`,
} as const;

export function adminOrderPath(orderId: string): string {
  return `${ROUTES.adminOrders}?orderId=${encodeURIComponent(orderId)}`;
}

export function adminRentalBookingPath(bookingId: string): string {
  return `${ROUTES.adminRentalBookings}?id=${encodeURIComponent(bookingId)}`;
}

export function adminGiveawayCampaignPath(campaignId: string): string {
  return `${ROUTES.adminGiveawayCampaigns}?id=${encodeURIComponent(campaignId)}`;
}

/** Normalize legacy admin deep-links stored on notifications. */
export function normalizeAdminNotificationLink(link: string): string {
  const bookingMatch = link.match(/^\/admin\/rentals\/bookings\/([^/?#]+)/);
  if (bookingMatch?.[1]) return adminRentalBookingPath(bookingMatch[1]);

  const campaignMatch = link.match(/^\/admin\/giveaway\/campaigns\/([^/?#]+)/);
  if (campaignMatch?.[1]) return adminGiveawayCampaignPath(campaignMatch[1]);

  const orderMatch = link.match(/^\/admin\/orders\/([^/?#]+)/);
  if (orderMatch?.[1]) return adminOrderPath(orderMatch[1]);

  return link;
}

export function categoryPath(slug: string): string {
  return `/category/${slug}`;
}

export function extractCategorySlugFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/\/category\/([a-zA-Z0-9_-]+)/i);
  if (match?.[1]) return match[1].toLowerCase();
  return null;
}

export function extractSlugFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const catSlug = extractCategorySlugFromUrl(url);
  if (catSlug) return catSlug;
  const match = url.match(/^\/([a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1].toLowerCase();
  return null;
}

export function productPath(slug: string): string {
  return `/product/${slug}`;
}

export function brandPath(slug: string): string {
  return `/brands/${slug}`;
}

const PLACEHOLDER_REDIRECTS: Record<string, string> = {
  "/category/recording": categoryPath("studio-recording"),
  "/category/keyboards": categoryPath("keyboards-synthesizers"),
  "/category/cables-cases-accessories": categoryPath("accessories"),
  "/categories": ROUTES.categories,
  "/products": ROUTES.search,
  "/wishlist": ROUTES.accountWishlist,
  "/financing/apply": `${ROUTES.contact}?subject=${encodeURIComponent("Payment / EMI enquiry")}`,
  "/account/financing": ROUTES.account,
  "/admin/financing": ROUTES.admin,
};

/** Longest-prefix shop paths → category slug */
const SHOP_PREFIX_RULES: Array<{ prefix: string; target: string }> = [
  { prefix: "/shop/studio-recording/microphones", target: categoryPath("microphones-wireless") },
  { prefix: "/shop/guitars", target: categoryPath("guitars") },
  { prefix: "/shop/guitar", target: categoryPath("guitars") },
  { prefix: "/shop/bass", target: categoryPath("bass") },
  {
    prefix: "/shop/amplifiers-effects",
    target: `${ROUTES.searchResults}?category=guitars&subcategory=${encodeURIComponent("AMPLIFIER")}`,
  },
  { prefix: "/shop/studio-recording", target: categoryPath("studio-recording") },
  { prefix: "/shop/software", target: categoryPath("software-plug-ins") },
  { prefix: "/shop/pro-tools", target: categoryPath("software-plug-ins") },
  { prefix: "/shop/live-sound", target: categoryPath("live-sound-lighting") },
  { prefix: "/shop/keyboards-synthesizers", target: categoryPath("keyboards-synthesizers") },
  { prefix: "/shop/keyboard-synthesizer", target: categoryPath("keyboards-synthesizers") },
  { prefix: "/shop/pianos", target: categoryPath("keyboards-synthesizers") },
  { prefix: "/shop/dj-equipment", target: categoryPath("dj-equipment") },
  { prefix: "/shop/drums-percussion", target: categoryPath("drums-percussion") },
  { prefix: "/shop/drum-percussion", target: categoryPath("drums-percussion") },
  { prefix: "/shop/drum-month", target: categoryPath("drums-percussion") },
  { prefix: "/shop/band-and-orchestra", target: categoryPath("band-orchestra") },
  { prefix: "/shop/band-orchestra", target: categoryPath("band-orchestra") },
  { prefix: "/shop/home-audio-and-electronics", target: categoryPath("home-audio-electronics") },
  { prefix: "/shop/commercial-audio", target: categoryPath("commercial-audio-installation") },
  { prefix: "/shop/video-equipment", target: categoryPath("video-cameras") },
  { prefix: "/shop/accessories", target: categoryPath("accessories") },
  { prefix: "/shop/cables", target: categoryPath("cables") },
  { prefix: "/shop/cases", target: categoryPath("cases-bags") },
  { prefix: "/shop/stands", target: categoryPath("essentials") },
  { prefix: "/shop/snakes", target: categoryPath("cables") },
  { prefix: "/shop/by-category", target: ROUTES.search },
  { prefix: "/shop/microphone", target: categoryPath("microphones-wireless") },
].sort((a, b) => b.prefix.length - a.prefix.length);

const NAV_TOP_REDIRECTS: Record<string, string> = {
  "/whats-new": `${ROUTES.searchResults}?q=new`,
  "/dealzone": ROUTES.deals,
  "/instrument-rentals": ROUTES.rentals,
  "/insync": ROUTES.blog,
  "/sweetcare": `${ROUTES.search}?q=support`,
  "/outlet-deals": ROUTES.deals,
  "/integration": ROUTES.search,
  "/tracking": ROUTES.trackOrder,
};

/** Exact-match only: sub-paths of these have their own rules (or none). */
const EXACT_ALIAS_REDIRECTS: Record<string, string> = {
  "/shop": ROUTES.search,
  "/brand": ROUTES.brands,
  "/contact-us": ROUTES.contact,
  "/about": ROUTES.contact,
  "/about-us": ROUTES.contact,
  "/other": ROUTES.categories,
  "/others": ROUTES.categories,
};

const ACCOUNT_REDIRECTS: Record<string, string> = {
  "/my-account": ROUTES.account,
  "/dashboard": ROUTES.account,
  "/orders": ROUTES.accountOrders,
  "/myaccount": ROUTES.account,
  "/myaccount/update_account": ROUTES.accountProfile,
  "/myaccount/accounts": ROUTES.accountAddresses,
  "/myaccount/prefs": ROUTES.accountSettings,
  "/myaccount/history": ROUTES.accountOrders,
  "/myaccount/create_account.php": ROUTES.register,
};

const STORE_REDIRECTS: Record<string, string> = {
  "/store/cart.php": ROUTES.cart,
  "/store/cart": ROUTES.cart,
  "/store/search": ROUTES.search,
  "/store/wishlist": ROUTES.accountWishlist,
  "/store/checkout": ROUTES.checkout,
};

const AUTH_REDIRECTS: Record<string, string> = {
  "/auth/signin": ROUTES.login,
  "/auth/signup": ROUTES.register,
  "/signin": ROUTES.login,
  "/sign-in": ROUTES.login,
  "/user/login": ROUTES.login,
  "/signup": ROUTES.register,
  "/sign-up": ROUTES.register,
  "/user/register": ROUTES.register,
};

function normalizePath(pathname: string): string {
  const withoutQuery = pathname.split("?")[0]?.split("#")[0] ?? pathname;
  const trimmed = withoutQuery.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

function isValidAppRoute(path: string): boolean {
  if (path === "/") return true;
  if (path === ROUTES.search) return true;
  if (path.startsWith(`${ROUTES.searchResults}`)) return true;
  if (path === ROUTES.cart || path === ROUTES.checkout) return true;
  if (path.startsWith(`${ROUTES.checkout}/`)) return true;
  if (path === ROUTES.trackOrder) return true;
  if (path === ROUTES.account) return true;
  if (path === ROUTES.accountOrders) return true;
  if (path === ROUTES.accountProfile) return true;
  if (path === ROUTES.accountAddresses) return true;
  if (path === ROUTES.accountSettings) return true;
  if (path === ROUTES.accountWishlist) return true;
  if (path === ROUTES.accountRentals) return true;
  if (path.startsWith("/account/rentals/")) return true;
  if (path === ROUTES.accountGiveaways) return true;
  if (path.startsWith("/wishlist/share/")) return true;
  if (path === ROUTES.accountNotifications) return true;
  if (path === ROUTES.accountSupport) return true;
  if (path === ROUTES.login || path === ROUTES.register) return true;
  if (path === ROUTES.blog || path.startsWith("/blog/")) return true;
  if (path === ROUTES.gp9 || path.startsWith(`${ROUTES.gp9}/`)) return true;
  if (
    path === ROUTES.deals ||
    path === ROUTES.brands ||
    path.startsWith(`${ROUTES.brands}/`) ||
    path === ROUTES.categories ||
    path === ROUTES.compare ||
    path.startsWith("/compare/share/")
  )
    return true;
  if (path === ROUTES.contact) return true;
  if (
    path === ROUTES.used ||
    path === ROUTES.rentals ||
    path === ROUTES.programs ||
    path === ROUTES.gearExchange ||
    path === ROUTES.studios ||
    path === ROUTES.financing
  )
    return true;
  if (path.startsWith("/rentals/")) return true;
  if (path === ROUTES.giveaway) return true;
  if (path.startsWith("/giveaway/")) return true;
  if (path.startsWith("/orders/")) return true;
  if (path === ROUTES.forgotPassword || path === ROUTES.resetPassword) return true;
  if (path === "/careers" || path === ROUTES.careers || path.startsWith("/pages/")) return true;
  if (path === ROUTES.admin) return true;
  if (path.startsWith("/admin/")) return true;

  const categoryMatch = path.match(/^\/category(?:\/([^/]+))?$/);
  if (categoryMatch) return true;

  const productMatch = path.match(/^\/product\/([^/]+)$/);
  if (productMatch) return true;

  return false;
}

function resolveShopPath(path: string): string | null {
  for (const rule of SHOP_PREFIX_RULES) {
    if (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) {
      return rule.target;
    }
  }
  if (path.startsWith("/shop/")) {
    return ROUTES.search;
  }
  return null;
}

/**
 * Maps legacy Vibe Music paths to WRD routes.
 * Returns null when no redirect is needed.
 */
export function resolveLegacyPath(pathname: string): string | null {
  const path = normalizePath(pathname);

  const legacyCategoryMatch = path.match(/^\/categories\/([^/]+)$/i);
  if (legacyCategoryMatch?.[1]) {
    let categoryName = legacyCategoryMatch[1];
    try {
      categoryName = decodeURIComponent(categoryName);
    } catch {
      // Keep the original segment; slugify still produces a safe fallback.
    }
    const target = categoryPath(slugify(categoryName));
    if (normalizePath(target) !== path) {
      return target;
    }
  }

  // Retired / placeholder paths first (before /admin/* validity catch-all).
  if (PLACEHOLDER_REDIRECTS[path]) return PLACEHOLDER_REDIRECTS[path];
  for (const [key, target] of Object.entries(PLACEHOLDER_REDIRECTS)) {
    if (path.startsWith(`${key}/`)) return target;
  }

  if (isValidAppRoute(path)) return null;

  const storeDetail = resolveStoreDetail(path);
  if (storeDetail) return storeDetail;

  if (STORE_REDIRECTS[path]) return STORE_REDIRECTS[path];
  if (AUTH_REDIRECTS[path]) return AUTH_REDIRECTS[path];
  if (ACCOUNT_REDIRECTS[path]) return ACCOUNT_REDIRECTS[path];

  for (const [key, target] of Object.entries(ACCOUNT_REDIRECTS)) {
    if (path.startsWith(`${key}/`)) return target;
  }

  if (EXACT_ALIAS_REDIRECTS[path]) return EXACT_ALIAS_REDIRECTS[path];
  if (NAV_TOP_REDIRECTS[path]) return NAV_TOP_REDIRECTS[path];
  for (const [key, target] of Object.entries(NAV_TOP_REDIRECTS)) {
    if (path.startsWith(`${key}/`)) return target;
  }

  const catalog = resolveCatalogCategory(path);
  if (catalog) return catalog;

  const legacyStore = resolveLegacyStorePath(path);
  if (legacyStore) return legacyStore;

  const shop = resolveShopPath(path);
  if (shop) return shop;

  if (path.startsWith("/dealzone")) {
    return ROUTES.deals;
  }
  if (path.startsWith("/instrument-rentals")) {
    return ROUTES.rentals;
  }
  if (path.startsWith("/nowshipping")) {
    return `${ROUTES.searchResults}?q=new`;
  }
  if (path.startsWith("/insync")) {
    return ROUTES.blog;
  }
  if (path.startsWith("/store/manufacturer/")) {
    return ROUTES.search;
  }
  if (path.startsWith("/about/") || path.startsWith("/help/")) {
    return ROUTES.search;
  }
  if (path.startsWith("/newgearday")) {
    return `${ROUTES.searchResults}?q=new`;
  }

  return null;
}

function resolveStoreDetail(path: string): string | null {
  const match = path.match(/^\/store\/detail\/[^/]+--(.+)$/);
  if (!match?.[1]) return null;
  return productPath(match[1]);
}

/** Previous WooCommerce storefront: /brand/<slug>/… and /product-category/<parent>/<child>. */
function resolveLegacyStorePath(path: string): string | null {
  const brand = path.match(/^\/brand\/([^/]+)/);
  if (brand?.[1]) return brandPath(brand[1]);

  const category = path.match(/^\/product-category\/(.+)$/);
  if (category?.[1]) {
    const leaf = category[1].split("/").filter(Boolean).pop() ?? "";
    const query = leaf.replace(/-and-/g, " ").replace(/-/g, " ").trim();
    return query ? `${ROUTES.searchResults}?q=${encodeURIComponent(query)}` : ROUTES.search;
  }
  return null;
}

function resolveCatalogCategory(path: string): string | null {
  const match = path.match(/^\/c\d+--(.+)$/);
  if (!match?.[1]) return null;
  const slug = slugify(match[1].replace(/_/g, " "));
  if (!slug) return null;
  return categoryPath(slug);
}

/** Resolve href for in-page link interception (preserves query + hash) */
export function resolveLinkHref(href: string): string {
  if (!href) return href;
  // Block XSS / open-redirect vectors from admin or CMS CTAs.
  if (/^\s*javascript:/i.test(href) || href.trimStart().startsWith("//")) {
    return "#";
  }
  if (
    href.startsWith("#") ||
    href.startsWith("mailto:") ||
    href.startsWith("tel:") ||
    href.startsWith("sms:")
  ) {
    return href;
  }

  if (href.startsWith("http://") || href.startsWith("https://")) {
    return href;
  }

  const hashIndex = href.indexOf("#");
  const hash = hashIndex >= 0 ? href.slice(hashIndex) : "";
  const withoutHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const queryIndex = withoutHash.indexOf("?");
  const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const search = queryIndex >= 0 ? withoutHash.slice(queryIndex) : "";

  const resolved = resolveLegacyPath(pathname);
  if (!resolved) return href;

  if (resolved.includes("?")) {
    return `${resolved}${hash}`;
  }

  return `${resolved}${search}${hash}`;
}
