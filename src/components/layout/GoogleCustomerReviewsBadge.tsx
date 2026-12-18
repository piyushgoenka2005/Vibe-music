"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

declare global {
  interface Window {
    merchantwidget?: {
      start: (config: {
        merchant_id: number;
        position?: "BOTTOM_RIGHT" | "BOTTOM_LEFT" | "INLINE";
        region?: string;
      }) => void;
    };
  }
}

const MERCHANT_ID = 5935629558;

export default function GoogleCustomerReviewsBadge() {
  const pathname = usePathname();
  const isAdminRoute = pathname?.startsWith("/admin");

  useEffect(() => {
    if (isAdminRoute) return;

    const scriptId = "merchantWidgetScript";
    const startWidget = () => {
      try {
        window.merchantwidget?.start({
          merchant_id: MERCHANT_ID,
          position: "BOTTOM_LEFT",
          region: "IN",
        });
      } catch {
        // Non-blocking: ignore widget errors
      }
    };

    if (window.merchantwidget) {
      startWidget();
      return;
    }

    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://www.gstatic.com/shopping/merchant/merchantwidget.js";
      script.defer = true;
      script.addEventListener("load", startWidget, { once: true });
      document.body.appendChild(script);
    } else {
      script.addEventListener("load", startWidget, { once: true });
    }

    return () => {
      script?.removeEventListener("load", startWidget);
    };
  }, [isAdminRoute]);

  return null;
}
