function buildContentSecurityPolicy(): string {
  const isProd = process.env.NODE_ENV === "production";
  // Webpack/Next.js dev tooling evaluates scripts; production bundles do not need this.
  const allowEval = !isProd;
  const imgSrc = isProd
    ? "img-src 'self' data: blob: https:"
    : "img-src 'self' data: blob: https: http:";
  const scriptSrc = [
    "script-src 'self' 'unsafe-inline'",
    allowEval ? "'unsafe-eval'" : null,
    "https://checkout.razorpay.com",
    "https://*.razorpay.com",
    "https://apis.google.com",
    "https://accounts.google.com",
    "https://www.google.com",
    "https://www.gstatic.com",
    "https://ssl.gstatic.com",
    "https://www.googletagmanager.com",
    "https://connect.facebook.net",
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://cdn.vibemusic.in https://fonts.googleapis.com https://accounts.google.com https://checkout.razorpay.com https://*.razorpay.com",
    imgSrc,
    "font-src 'self' data: https://fonts.gstatic.com https://cdn.vibemusic.in https://checkout.razorpay.com https://*.razorpay.com",
    "connect-src 'self' blob: https://*.googleapis.com https://www.googleapis.com https://apis.google.com https://api.razorpay.com https://*.razorpay.com https://lumberjack.razorpay.com https://api.web3forms.com https://static.roland.com https://tonejs.github.io https://www.google-analytics.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.google.com https://www.googletagmanager.com https://www.facebook.com https://*.facebook.com",
    "media-src 'self' data: blob: https://cdn.vibemusic.in https://*.vibemusic.in https://static.roland.com https://tonejs.github.io http://localhost:3000",
    "worker-src 'self' blob:",
    "child-src 'self' blob: https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com",
    "frame-src 'self' https://accounts.google.com https://apis.google.com https://www.google.com https://*.google.com https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://sketchfab.com https://www.youtube.com https://www.youtube-nocookie.com https://www.facebook.com https://*.facebook.com",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self' https://api.razorpay.com https://*.razorpay.com https: upi: intent:",
  ].join("; ");
}

export const SECURITY_HEADERS = [
  { key: "X-DNS-Prefetch-Control", value: "on" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin-allow-popups",
  },
  {
    key: "Cross-Origin-Resource-Policy",
    value: "same-site",
  },
  {
    key: "X-Permitted-Cross-Domain-Policies",
    value: "none",
  },
  {
    key: "Content-Security-Policy",
    value: buildContentSecurityPolicy(),
  },
];

export const API_SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
] as const;

/** Applied by the proxy only — routes may override Cache-Control with s-maxage. */
export const API_PROXY_CACHE_HEADER = { key: "Cache-Control", value: "no-store" } as const;
