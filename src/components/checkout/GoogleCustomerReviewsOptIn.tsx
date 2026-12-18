"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    gapi?: {
      load: (name: string, callback: () => void) => void;
      surveyoptin?: {
        render: (data: Record<string, unknown>) => void;
      };
    };
    renderOptIn?: () => void;
  }
}

export const GOOGLE_MERCHANT_CENTER_ID = 5935629558;

interface GoogleCustomerReviewsOptInProps {
  orderId: string;
  email: string;
  deliveryCountry: string;
  estimatedDeliveryDate: string;
}

export default function GoogleCustomerReviewsOptIn({
  orderId,
  email,
  deliveryCountry,
  estimatedDeliveryDate,
}: GoogleCustomerReviewsOptInProps) {
  const renderedOrderIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!orderId || !email || !estimatedDeliveryDate) return;
    if (renderedOrderIdRef.current === orderId) return;

    const storageKey = `vibe_gcr_optin_${orderId}`;
    try {
      if (window.localStorage.getItem(storageKey) === "1") {
        renderedOrderIdRef.current = orderId;
        return;
      }
    } catch {
      // Ignore storage errors in restricted browsing modes
    }

    let cancelled = false;
    let rendered = false;

    const renderOptIn = () => {
      if (cancelled || rendered || !window.gapi) return;

      window.gapi.load("surveyoptin", () => {
        if (cancelled || rendered || !window.gapi?.surveyoptin) return;

        rendered = true;
        renderedOrderIdRef.current = orderId;
        try {
          window.localStorage.setItem(storageKey, "1");
        } catch {
          // Ignore storage errors
        }

        window.gapi.surveyoptin.render({
          merchant_id: GOOGLE_MERCHANT_CENTER_ID,
          order_id: orderId,
          email,
          delivery_country: deliveryCountry || "IN",
          estimated_delivery_date: estimatedDeliveryDate,
          opt_in_style: "CENTER_DIALOG",
        });
      });
    };

    window.renderOptIn = renderOptIn;

    const scriptId = "google-customer-reviews-script";
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;

    if (window.gapi) {
      renderOptIn();
    } else if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://apis.google.com/js/platform.js?onload=renderOptIn";
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        // Non-blocking: customer confirmation remains unaffected if script is blocked
      };
      document.body.appendChild(script);
    } else {
      script.addEventListener("load", renderOptIn, { once: true });
    }

    return () => {
      cancelled = true;
      script?.removeEventListener("load", renderOptIn);
      if (window.renderOptIn === renderOptIn) {
        delete window.renderOptIn;
      }
    };
  }, [orderId, email, deliveryCountry, estimatedDeliveryDate]);

  return null;
}
