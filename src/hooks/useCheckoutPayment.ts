"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { cacheOrderForConfirmation } from "@/lib/checkout/orderConfirmationCache";
import {
  ensureRazorpayScriptLoaded,
  preloadRazorpayCheckout,
  useRazorpay,
} from "@/hooks/useRazorpay";
import {
  createPaymentOrder,
  releaseOrderReservation,
  verifyPayment,
} from "@/services/orderService";
import { useCartStore } from "@/store/cartStore";
import { useToastStore } from "@/store/toastStore";
import { normalizeIndianPhone } from "@/lib/validations/address";
import type { ShippingMethod } from "@/lib/shipping/shippingMethods";
import type {
  CreateOrderRequest,
  CreateRazorpayOrderResponse,
  PaymentMethod,
  ShippingAddress,
} from "@/types/order";
import type { CheckoutSummaryItem } from "@/components/checkout/CheckoutSummary";
import type { OnlinePaymentChannel } from "@/components/checkout/CheckoutPaymentMethods";

export interface UseCheckoutPaymentOptions {
  items: CheckoutSummaryItem[];
  shippingAddress: ShippingAddress;
  shippingMethod?: ShippingMethod;
  buyerState: string;
  email: string;
  customerName?: string;
  customerPhone?: string;
  phone?: string;
  paymentMethod: PaymentMethod;
  /** Preferred Razorpay instrument tab (UPI / card / netbanking). */
  onlineChannel?: OnlinePaymentChannel;
  disabled?: boolean;
  /** Warm the create-order API while the user reviews payment options. */
  prefetchEnabled?: boolean;
  /** Amazon-style Buy Now vs full cart checkout. */
  checkoutMode?: "cart" | "buyNow";
}

function orderPayloadKey(payload: CreateOrderRequest): string {
  return JSON.stringify({
    items: payload.items,
    email: payload.email,
    shipping: payload.shippingAddress,
    coupon: payload.couponCode,
    method: payload.paymentMethod,
    shippingMethod: payload.shippingMethod,
    buyerState: payload.buyerState,
  });
}

function razorpayPrefillMethod(
  channel: OnlinePaymentChannel | undefined,
): "card" | "upi" | "netbanking" | undefined {
  if (channel === "card") return "card";
  if (channel === "upi") return "upi";
  if (channel === "netbanking") return "netbanking";
  return undefined;
}

export function useCheckoutPayment({
  items,
  shippingAddress,
  shippingMethod = "standard",
  buyerState,
  email,
  customerName,
  customerPhone,
  phone,
  paymentMethod,
  onlineChannel = "upi",
  disabled = false,
  prefetchEnabled = false,
  checkoutMode = "cart",
}: UseCheckoutPaymentOptions) {
  const router = useRouter();
  const { isReady, isLoading, error, openCheckout } = useRazorpay();
  const [isProcessing, setIsProcessing] = useState(false);
  const isProcessingRef = useRef(false);
  const [processingLabel, setProcessingLabel] = useState<string | null>(null);
  const prefetchRef = useRef<{
    key: string;
    promise: Promise<CreateRazorpayOrderResponse>;
  } | null>(null);

  const couponCode = useCartStore((s) => s.couponCode);
  const couponInvalidReason = useCartStore((s) => s.couponInvalidReason);
  const effectiveCouponCode = couponInvalidReason ? null : couponCode;
  const showToast = useToastStore((s) => s.show);

  const isDisabled = disabled || isProcessing;

  const buildPayload = useCallback((): CreateOrderRequest => {
    return {
      items: items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId,
        variantSku: item.variantSku,
        variantLabel: item.variantLabel,
        name: item.name,
        quantity: item.quantity,
      })),
      email,
      customerName: customerName ?? shippingAddress.name,
      customerPhone: customerPhone ?? shippingAddress.phone,
      couponCode: effectiveCouponCode,
      shippingAddress,
      paymentMethod,
      shippingMethod,
      buyerState,
    };
  }, [
    items,
    email,
    customerName,
    customerPhone,
    shippingAddress,
    effectiveCouponCode,
    paymentMethod,
    shippingMethod,
    buyerState,
  ]);

  useEffect(() => {
    prefetchRef.current = null;
    if (paymentMethod !== "razorpay") return;

    preloadRazorpayCheckout();

    if (!prefetchEnabled || disabled || items.length === 0) return;

    const payload = buildPayload();
    const key = orderPayloadKey(payload);
    const timer = window.setTimeout(() => {
      if (isProcessingRef.current) return;
      const promise = createPaymentOrder(payload).catch((err) => {
        if (prefetchRef.current?.key === key) {
          prefetchRef.current = null;
        }
        throw err;
      });
      prefetchRef.current = { key, promise };
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [paymentMethod, prefetchEnabled, disabled, items.length, buildPayload]);

  const goToOrderConfirmation = useCallback(
    (orderId: string, trackingToken?: string, orderEmail?: string) => {
      const params = new URLSearchParams({ orderId });
      const resolvedEmail = (orderEmail ?? email).trim().toLowerCase();
      if (resolvedEmail) {
        params.set("email", resolvedEmail);
      }
      if (trackingToken) {
        params.set("trackingToken", trackingToken);
      }
      router.replace(`/checkout/success?${params.toString()}`);
    },
    [email, router],
  );

  const pay = useCallback(async () => {
    if (disabled || isProcessingRef.current || isProcessing) return;

    isProcessingRef.current = true;
    setIsProcessing(true);
    setProcessingLabel(paymentMethod === "cod" ? "Placing COD order…" : "Creating order…");
    let pendingOrderId: string | null = null;
    let pendingTrackingToken: string | undefined;

    try {
      const payload = buildPayload();

      if (payload.paymentMethod === "cod") {
        const orderResponse = await createPaymentOrder(payload);
        pendingOrderId = orderResponse.orderId;
        pendingTrackingToken = orderResponse.trackingToken;
        if (orderResponse.order) {
          cacheOrderForConfirmation(orderResponse.order, { checkoutMode });
        }
        setProcessingLabel("Redirecting…");
        goToOrderConfirmation(orderResponse.orderId, orderResponse.trackingToken, email);
        return;
      }

      const key = orderPayloadKey(payload);
      const prefetched = prefetchRef.current?.key === key ? prefetchRef.current.promise : null;
      prefetchRef.current = null;

      // Execute script preparation and order creation concurrently for minimum end-to-end latency
      const scriptPromise = ensureRazorpayScriptLoaded();
      const orderPromise = (prefetched ?? createPaymentOrder(payload)).then((res) => {
        pendingOrderId = res.orderId;
        pendingTrackingToken = res.trackingToken;
        return res;
      });

      let orderResponse: CreateRazorpayOrderResponse;
      try {
        const results = await Promise.all([scriptPromise, orderPromise]);
        orderResponse = results[1];
      } catch (firstError) {
        // If scriptPromise failed fast while orderPromise was still in flight on server,
        // await orderPromise with timeout to release any created reservation cleanly.
        try {
          const res = await Promise.race([
            orderPromise,
            new Promise<null>((r) => setTimeout(() => r(null), 4000)),
          ]);
          if (res?.orderId && res?.trackingToken) {
            await releaseOrderReservation(res.orderId, res.trackingToken).catch(() => undefined);
          }
        } catch {
          // ignore
        }
        throw firstError;
      }

      const trackingToken = pendingTrackingToken;
      setProcessingLabel("Opening Razorpay…");

      if (
        !orderResponse.keyId?.startsWith("rzp_") ||
        orderResponse.keyId.toLowerCase().includes("your_") ||
        orderResponse.keyId.toLowerCase().includes("placeholder")
      ) {
        throw new Error(
          "Online payments are not configured. Add Razorpay keys to .env.local and restart the dev server.",
        );
      }

      if (
        !orderResponse.razorpayOrderId ||
        orderResponse.amount == null ||
        !orderResponse.currency
      ) {
        throw new Error("Unable to start Razorpay checkout.");
      }

      setProcessingLabel("Opening Razorpay…");

      const resolvedPhone = phone || customerPhone || shippingAddress.phone;
      const normalizedContact = resolvedPhone ? normalizeIndianPhone(resolvedPhone) : undefined;
      const preferredMethod = razorpayPrefillMethod(onlineChannel);

      const logoUrl =
        typeof window !== "undefined" && window.location.origin.startsWith("http")
          ? `${window.location.origin}/icon-192.png`
          : `${BRAND.siteUrl}/icon-192.png`;

      const result = await openCheckout({
        key: orderResponse.keyId,
        amount: orderResponse.amount,
        currency: orderResponse.currency,
        name: BRAND.name,
        description: `Order ${orderResponse.orderId}`,
        image: logoUrl,
        order_id: orderResponse.razorpayOrderId,
        prefill: {
          name: customerName?.trim() || shippingAddress.name?.trim() || undefined,
          email: email.trim() || undefined,
          contact:
            normalizedContact && normalizedContact.length === 10
              ? normalizedContact
              : resolvedPhone || undefined,
          ...(preferredMethod ? { method: preferredMethod } : {}),
        },
        notes: { orderId: orderResponse.orderId },
        theme: {
          color: "#1253ED",
          backdrop_color: "rgba(0, 0, 0, 0.65)",
        },
        modal: {
          confirm_close: true,
          escape: true,
          animation: true,
          backdropclose: false,
        },
        retry: {
          enabled: true,
          max_count: 3,
        },
        handler: () => undefined,
      });

      if (result.status !== "success") {
        if (trackingToken) {
          await releaseOrderReservation(orderResponse.orderId, trackingToken).catch(
            () => undefined,
          );
        }
        if (result.status === "failed") {
          showToast(result.message || "Unable to complete checkout. Please try again.", "error");
        } else {
          showToast("Payment was cancelled. You can try again whenever you're ready.", "info");
        }
        return;
      }

      setProcessingLabel("Verifying payment…");

      const verified = await verifyPayment({
        orderId: orderResponse.orderId,
        razorpayOrderId: result.response.razorpay_order_id,
        razorpayPaymentId: result.response.razorpay_payment_id,
        razorpaySignature: result.response.razorpay_signature,
      });

      if (verified.order) {
        cacheOrderForConfirmation(verified.order, { checkoutMode });
      }

      setProcessingLabel("Redirecting…");
      goToOrderConfirmation(orderResponse.orderId, trackingToken, email);
    } catch (err) {
      if (pendingOrderId && pendingTrackingToken) {
        await releaseOrderReservation(pendingOrderId, pendingTrackingToken).catch(() => undefined);
      }
      showToast(
        err instanceof Error ? err.message : "Unable to complete checkout. Please try again.",
        "error",
      );
    } finally {
      isProcessingRef.current = false;
      setProcessingLabel(null);
      setIsProcessing(false);
    }
  }, [
    disabled,
    isProcessing,
    paymentMethod,
    buildPayload,
    email,
    phone,
    customerName,
    customerPhone,
    shippingAddress,
    onlineChannel,
    showToast,
    openCheckout,
    goToOrderConfirmation,
    checkoutMode,
  ]);

  return {
    pay,
    isProcessing,
    isLoading,
    isDisabled,
    isReady,
    error,
    paymentMethod,
    processingLabel,
  };
}
