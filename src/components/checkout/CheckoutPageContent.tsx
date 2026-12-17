"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { preloadRazorpayCheckout } from "@/hooks/useRazorpay";
import CheckoutSummary from "@/components/checkout/CheckoutSummary";
import type { OnlinePaymentChannel } from "@/components/checkout/CheckoutPaymentMethods";
import StorefrontBackButton from "@/components/layout/StorefrontBackButton";
import { AddressStep, ReviewStep, PaymentStep } from "@/components/checkout/CheckoutSteps";
import { useCheckoutPayment } from "@/hooks/useCheckoutPayment";
import { addressToShipping } from "@/lib/address/addressMappers";
import { ROUTES } from "@/lib/routes";
import { normalizeIndianPhone } from "@/lib/validations/address";
import { resolveShippingChargeWithCoupon } from "@/lib/coupons/couponShipping";
import { DEFAULT_GST_RATE } from "@/lib/gstCalculator";
import {
  type ShippingMethod,
  getDefaultShippingMethod,
  getShippingChargeForMethod,
  SHIPPING_METHOD_IDS,
} from "@/lib/shipping/shippingMethods";
import { useCartHydrated } from "@/hooks/useCartHydrated";
import { useBuyNowHydrated } from "@/hooks/useBuyNowHydrated";
import { useCartCatalogReprice } from "@/hooks/useCartCatalogReprice";
import { useAddresses } from "@/hooks/useAddresses";
import { useAccountProfileStore } from "@/store/accountProfileStore";
import { useAuthStore } from "@/store/authStore";
import { computeCouponDiscount, useCartStore } from "@/store/cartStore";
import {
  isBuyNowCheckoutSearchParam,
  setLastCheckoutMode,
  useBuyNowStore,
} from "@/store/buyNowStore";
import { useToastStore } from "@/store/toastStore";
import {
  trackBeginCheckout,
  trackAddShippingInfo,
  trackAddPaymentInfo,
} from "@/lib/analytics/events";
import { cartItemsToAnalyticsLines } from "@/lib/analytics/cartLines";
import type { PaymentMethod, ShippingAddress } from "@/types/order";
import "@/components/checkout/checkout.css";

type CheckoutStep = "address" | "summary" | "payment";

const STEPS: Array<{ id: CheckoutStep; label: string }> = [
  { id: "address", label: "Shipping" },
  { id: "summary", label: "Review" },
  { id: "payment", label: "Payment" },
];

const EMPTY_ADDRESS: ShippingAddress = {
  name: "",
  line1: "",
  line2: "",
  city: "",
  state: "Maharashtra",
  postalCode: "",
  country: "India",
  phone: "",
};

function isAddressComplete(address: ShippingAddress): boolean {
  return Boolean(
    address.name.trim() &&
    address.line1.trim() &&
    address.city.trim() &&
    address.state.trim() &&
    address.postalCode.trim() &&
    address.phone?.trim(),
  );
}

function resolveAddressDraft(
  addressForm: ShippingAddress,
  options: { profilePhone?: string; profileName?: string },
): ShippingAddress {
  const phone = addressForm.phone?.trim() || options.profilePhone?.trim() || "";
  return {
    ...addressForm,
    name: addressForm.name.trim() || options.profileName?.trim() || "",
    phone: phone ? normalizeIndianPhone(phone) : "",
  };
}

function addressesMatch(a: ShippingAddress, b: ShippingAddress): boolean {
  return (
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
    a.line1.trim().toLowerCase() === b.line1.trim().toLowerCase() &&
    a.postalCode.trim() === b.postalCode.trim() &&
    normalizeIndianPhone(a.phone ?? "") === normalizeIndianPhone(b.phone ?? "")
  );
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export default function CheckoutPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isBuyNowMode = isBuyNowCheckoutSearchParam(searchParams.get("buyNow"));
  const cartItems = useCartStore((s) => s.items);
  const buyNowItem = useBuyNowStore((s) => s.item);
  const items = useMemo(
    () => (isBuyNowMode ? (buyNowItem ? [buyNowItem] : []) : cartItems),
    [isBuyNowMode, buyNowItem, cartItems],
  );
  const cartCouponCode = useCartStore((s) => s.couponCode);
  const couponInvalidReason = useCartStore((s) => s.couponInvalidReason);
  const applyCoupon = useCartStore((s) => s.applyCoupon);
  const appliedCoupon = useCartStore((s) => s.appliedCoupon);
  const couponCode = couponInvalidReason ? null : cartCouponCode;
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const phone = useAccountProfileStore((s) => s.phone);
  const { addresses, defaultAddress, createAddress, deleteAddress } = useAddresses();
  const showToast = useToastStore((s) => s.show);
  const cartHydrated = useCartHydrated();
  const buyNowHydrated = useBuyNowHydrated();
  const checkoutHydrated = isBuyNowMode ? buyNowHydrated : cartHydrated;
  useCartCatalogReprice(!isBuyNowMode);
  const checkoutTrackedRef = useRef(false);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, []);

  useEffect(() => {
    if (isBuyNowMode) {
      setLastCheckoutMode("buyNow");
      return;
    }
    setLastCheckoutMode("cart");
    useBuyNowStore.getState().clearBuyNow();
  }, [isBuyNowMode]);

  useEffect(() => {
    if (!checkoutHydrated || items.length === 0 || checkoutTrackedRef.current) return;
    checkoutTrackedRef.current = true;
    trackBeginCheckout(cartItemsToAnalyticsLines(items), couponCode ?? undefined);
  }, [checkoutHydrated, items, couponCode]);

  const [step, setStep] = useState<CheckoutStep>("address");
  const savedAddresses = useMemo(
    () => (isAuthenticated ? addresses : []),
    [isAuthenticated, addresses],
  );
  const [useNewAddressOverride, setUseNewAddressOverride] = useState<boolean | null>(null);
  const useNewAddress = useNewAddressOverride ?? savedAddresses.length === 0;

  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const effectiveSelectedAddressId =
    selectedAddressId ?? (!useNewAddress && defaultAddress ? defaultAddress.id : null);

  const [addressForm, setAddressForm] = useState<ShippingAddress>(EMPTY_ADDRESS);
  const [confirmedAddress, setConfirmedAddress] = useState<ShippingAddress | null>(null);
  const shippingMethod = getDefaultShippingMethod();
  const [zoneQuote, setZoneQuote] = useState<{
    key: string;
    charges: Partial<Record<ShippingMethod, number>>;
  } | null>(null);
  const [onlineChannel, setOnlineChannel] = useState<OnlinePaymentChannel>("upi");
  const [checkoutCapabilities, setCheckoutCapabilities] = useState<{
    placesAutocomplete: boolean;
    razorpayConfigured: boolean;
    razorpayIssue?: string | null;
    demoPaymentsAllowed: boolean;
    onlinePaymentsAvailable: boolean;
    codAvailable?: boolean;
  } | null>(null);
  const [capabilitiesStatus, setCapabilitiesStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [guestEmailInput, setGuestEmailInput] = useState("");
  const guestEmail = guestEmailInput || user?.email || "";
  const [addressError, setAddressError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setCapabilitiesStatus("loading");

    const loadCapabilities = async (attempt = 0): Promise<void> => {
      try {
        const response = await fetch("/api/checkout/capabilities");
        if (!response.ok) {
          if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
            await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)));
            if (!cancelled) return loadCapabilities(attempt + 1);
          }
          if (!cancelled) {
            console.warn("[CheckoutPageContent] Capabilities fetch failed:", response.status);
            setCapabilitiesStatus("error");
          }
          return;
        }

        const data = (await response.json()) as {
          placesAutocomplete: boolean;
          razorpayConfigured: boolean;
          razorpayIssue?: string | null;
          demoPaymentsAllowed: boolean;
          onlinePaymentsAvailable: boolean;
        };

        if (cancelled) return;
        setCheckoutCapabilities(data);
        setCapabilitiesStatus("ready");
      } catch (error) {
        if (attempt < 2 && !cancelled) {
          console.warn(
            "[CheckoutPageContent] Capabilities fetch attempt",
            attempt + 1,
            "failed:",
            error,
          );
          await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)));
          return loadCapabilities(attempt + 1);
        }
        if (!cancelled) {
          console.warn("[CheckoutPageContent] Failed to load capabilities after retries:", error);
          setCapabilitiesStatus("error");
        }
      }
    };

    void loadCapabilities();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    preloadRazorpayCheckout();
    void import("@/components/checkout/SwipeToPayButton");
  }, []);

  const placesAutocomplete = checkoutCapabilities?.placesAutocomplete ?? false;
  const onlinePaymentsAvailable =
    checkoutCapabilities !== null ? checkoutCapabilities.onlinePaymentsAvailable : true;
  const codAvailable = checkoutCapabilities?.codAvailable ?? true;
  const razorpayIssue =
    checkoutCapabilities?.onlinePaymentsAvailable === false
      ? (checkoutCapabilities.razorpayIssue ?? "Razorpay is not configured on this store.")
      : null;

  const checkoutItems = items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    variantSku: item.variantSku,
    variantLabel: item.variantLabel,
    name: item.name,
    quantity: item.quantity,
    price: item.price,
    gstRate: item.gstRate ?? DEFAULT_GST_RATE,
  }));

  const addressDraft = resolveAddressDraft(addressForm, {
    profilePhone: phone,
    profileName: user?.name,
  });

  const resolvedAddress: ShippingAddress | null = useMemo(() => {
    if (confirmedAddress) {
      return confirmedAddress;
    }

    if (useNewAddress || savedAddresses.length === 0) {
      return isAddressComplete(addressDraft) ? addressDraft : null;
    }

    const saved = savedAddresses.find((a) => a.id === effectiveSelectedAddressId);
    if (!saved) return null;
    return addressToShipping(saved);
  }, [confirmedAddress, useNewAddress, addressDraft, savedAddresses, effectiveSelectedAddressId]);

  const cartSubtotal = checkoutItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const checkoutCouponLines = useMemo(
    () =>
      items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        price: item.price,
      })),
    [items],
  );

  useEffect(() => {
    const fromUrl = searchParams.get("coupon") ?? searchParams.get("code");
    if (!fromUrl || cartCouponCode || checkoutCouponLines.length === 0) return;
    void applyCoupon(fromUrl, { items: checkoutCouponLines });
  }, [searchParams, cartCouponCode, applyCoupon, checkoutCouponLines]);

  const couponDiscount = useMemo(
    () => (couponInvalidReason ? 0 : computeCouponDiscount(appliedCoupon, checkoutCouponLines)),
    [appliedCoupon, checkoutCouponLines, couponInvalidReason],
  );

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("razorpay");
  const effectivePaymentMethod: PaymentMethod =
    !onlinePaymentsAvailable && codAvailable ? "cod" : paymentMethod;

  const buyerState = resolvedAddress?.state ?? "Maharashtra";
  const email = (user?.email ?? guestEmail).trim().toLowerCase();
  const contactPhone = resolvedAddress?.phone || phone || "";

  const hasValidContact = isAuthenticated ? Boolean(email) : Boolean(email && isValidEmail(email));

  const canContinueFromAddress =
    Boolean(confirmedAddress) ||
    Boolean(!useNewAddress && effectiveSelectedAddressId) ||
    isAddressComplete(addressDraft);

  const canProceedFromAddress =
    canContinueFromAddress &&
    (isAuthenticated ? hasValidContact : Boolean(guestEmail && isValidEmail(guestEmail)));

  const displayItems = items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    variantSku: item.variantSku,
    variantLabel: item.variantLabel,
    name: item.name,
    quantity: item.quantity,
    price: item.price,
    gstRate: item.gstRate ?? DEFAULT_GST_RATE,
    lineId: item.lineId,
    image: item.image,
    imageColor: item.imageColor,
  }));

  const fallbackShippingCharges = Object.fromEntries(
    SHIPPING_METHOD_IDS.map((id) => [
      id,
      getShippingChargeForMethod(id, cartSubtotal, couponDiscount),
    ]),
  ) as Partial<Record<ShippingMethod, number>>;

  const shippingQuoteKey = resolvedAddress?.postalCode
    ? `${resolvedAddress.postalCode}:${resolvedAddress.state}:${cartSubtotal}:${couponDiscount}`
    : null;

  const shippingMethodCharges =
    zoneQuote?.key === shippingQuoteKey ? zoneQuote.charges : fallbackShippingCharges;

  const baseShippingCharge =
    shippingMethodCharges[shippingMethod] ?? fallbackShippingCharges[shippingMethod] ?? 0;

  const activeShippingCharge = resolveShippingChargeWithCoupon(
    baseShippingCharge,
    appliedCoupon,
    items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      price: item.price,
    })),
    cartSubtotal,
  );

  useEffect(() => {
    if (!shippingQuoteKey || !resolvedAddress?.postalCode) return;

    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/shipping/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subtotal: cartSubtotal,
            discount: couponDiscount,
            postalCode: resolvedAddress.postalCode,
            state: resolvedAddress.state,
          }),
        });
        if (!response.ok || cancelled) {
          if (!response.ok) {
            console.warn("[CheckoutPageContent] Shipping quote failed:", response.status);
          }
          return;
        }
        const data = (await response.json()) as {
          methods?: Array<{ id: ShippingMethod; charge: number }>;
        };
        if (!data.methods?.length || cancelled) return;
        setZoneQuote({
          key: shippingQuoteKey,
          charges: Object.fromEntries(data.methods.map((method) => [method.id, method.charge])),
        });
      } catch (error) {
        console.warn("[CheckoutPageContent] Shipping quote error:", error);
        // Keep fallback charges until the next successful quote fetch.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    shippingQuoteKey,
    resolvedAddress?.postalCode,
    resolvedAddress?.state,
    cartSubtotal,
    couponDiscount,
  ]);

  const payment = useCheckoutPayment({
    items: checkoutItems,
    shippingAddress: resolvedAddress ?? EMPTY_ADDRESS,
    shippingMethod,
    buyerState,
    email,
    customerName: resolvedAddress?.name,
    customerPhone: contactPhone,
    phone: contactPhone || undefined,
    paymentMethod: effectivePaymentMethod,
    onlineChannel,
    checkoutMode: isBuyNowMode ? "buyNow" : "cart",
    disabled: step !== "payment" || !resolvedAddress || !hasValidContact,
    prefetchEnabled: false,
  });

  useEffect(() => {
    if (!checkoutHydrated) return;
    if (items.length === 0 && !payment.isProcessing) {
      router.replace(isBuyNowMode ? ROUTES.home : ROUTES.cart);
    }
  }, [checkoutHydrated, items.length, payment.isProcessing, router, isBuyNowMode]);

  async function handleContinueFromAddress() {
    setAddressError(null);

    if (!canProceedFromAddress) {
      if (!canContinueFromAddress) {
        setAddressError("Please complete all required address fields.");
      } else if (!isAuthenticated && !isValidEmail(guestEmail)) {
        setAddressError("Enter a valid email address to continue.");
      }
      return;
    }

    let shipping: ShippingAddress | null = null;
    let pendingAddressSave: Parameters<typeof createAddress>[0] | null = null;

    if (useNewAddress || savedAddresses.length === 0) {
      if (!isAddressComplete(addressDraft)) {
        setAddressError("Please complete all required address fields.");
        return;
      }
      shipping = addressDraft;

      if (isAuthenticated) {
        const alreadySaved = savedAddresses.some((addr) =>
          addressesMatch(shipping!, addressToShipping(addr)),
        );

        if (!alreadySaved) {
          pendingAddressSave = {
            label: "Checkout",
            fullName: shipping.name,
            phone: shipping.phone ?? "",
            addressLine1: shipping.line1,
            ...(shipping.line2?.trim() ? { addressLine2: shipping.line2.trim() } : {}),
            city: shipping.city,
            state: shipping.state,
            postalCode: shipping.postalCode,
            country: shipping.country || "India",
            isDefault: savedAddresses.length === 0,
          };
        }
      }
    } else {
      const saved = savedAddresses.find((a) => a.id === effectiveSelectedAddressId);
      if (!saved) {
        setAddressError("Select a delivery address to continue.");
        return;
      }
      shipping = addressToShipping(saved);
    }

    setConfirmedAddress(shipping);
    trackAddShippingInfo(cartItemsToAnalyticsLines(items));
    setStep("summary");
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (pendingAddressSave) {
      void createAddress(pendingAddressSave).catch((error) => {
        showToast(
          error instanceof Error
            ? `Address not saved (${error.message}). Continuing checkout.`
            : "Address not saved. Continuing checkout.",
          "info",
        );
      });
    }
  }

  function handleEditAddress() {
    setConfirmedAddress(null);
    setStep("address");
    setAddressError(null);
  }

  function handleContinueToPayment() {
    preloadRazorpayCheckout();
    trackAddPaymentInfo(cartItemsToAnalyticsLines(items), "razorpay");
    setStep("payment");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleStepClick(target: CheckoutStep, index: number) {
    if (index >= stepIndex) return;
    if (target === "address") {
      handleEditAddress();
      return;
    }
    if (target === "summary" && confirmedAddress) {
      setStep("summary");
    }
  }

  function selectSavedAddress(addressId: string) {
    setUseNewAddressOverride(false);
    setSelectedAddressId(addressId);
    setAddressError(null);
  }

  async function handleDeleteAddress(addressId: string, event: MouseEvent) {
    event.stopPropagation();
    if (!window.confirm("Remove this address?")) return;

    const wasSelected =
      !useNewAddress &&
      (selectedAddressId === addressId || effectiveSelectedAddressId === addressId);
    const remaining = savedAddresses.filter((a) => a.id !== addressId);

    try {
      await deleteAddress(addressId);
      showToast("Address removed", "info");

      if (wasSelected) {
        setSelectedAddressId(null);
        setConfirmedAddress(null);
        if (remaining.length === 0) {
          setUseNewAddressOverride(true);
        } else {
          const next = remaining.find((a) => a.isDefault) ?? remaining[0];
          if (next) setSelectedAddressId(next.id);
        }
      } else if (selectedAddressId === addressId) {
        setSelectedAddressId(null);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to delete address", "error");
    }
  }

  if (!checkoutHydrated || items.length === 0) {
    return (
      <div className="checkout-page checkout-page--loading" aria-busy="true">
        <div className="checkout-skeleton checkout-skeleton--title" />
        <div className="checkout-grid">
          <div className="checkout-panel">
            <div className="checkout-skeleton checkout-skeleton--line" />
            <div className="checkout-skeleton checkout-skeleton--field" />
            <div className="checkout-skeleton checkout-skeleton--field" />
            <div className="checkout-skeleton checkout-skeleton--field" />
          </div>
          <aside className="checkout-summary">
            <div className="checkout-skeleton checkout-skeleton--line" />
            <div className="checkout-skeleton checkout-skeleton--line" />
            <div className="checkout-skeleton checkout-skeleton--total" />
          </aside>
        </div>
      </div>
    );
  }

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const addressContactHint =
    isAuthenticated && !hasValidContact
      ? "Add an email address to your account before continuing checkout."
      : !isAuthenticated && guestEmail && !isValidEmail(guestEmail)
        ? "Enter a valid email address to continue."
        : null;

  return (
    <>
      <div className={`checkout-page checkout-page--${step}`}>
        <header className="checkout-hero">
          <div className="checkout-hero__copy storefront-page__header">
            <StorefrontBackButton fallbackHref="/cart" />
            <p className="storefront-page__eyebrow">Secure checkout</p>
            <h1 className="storefront-page__title checkout-page__title">Checkout</h1>
            <p className="storefront-page__subtitle">
              Server-verified totals · Encrypted payments via Razorpay
            </p>
          </div>

          <ol className="checkout-steps" aria-label="Checkout progress">
            {STEPS.map((s, index) => {
              const isActive = s.id === step;
              const isDone = index < stepIndex;
              return (
                <li
                  key={s.id}
                  className="checkout-steps__item"
                  aria-current={isActive ? "step" : undefined}
                >
                  <div
                    className={`checkout-step${
                      isActive ? " checkout-step--active" : isDone ? " checkout-step--done" : ""
                    }${isDone ? " checkout-step--clickable" : ""}`}
                    role={isDone ? "button" : undefined}
                    tabIndex={isDone ? 0 : undefined}
                    onClick={isDone ? () => handleStepClick(s.id, index) : undefined}
                    onKeyDown={
                      isDone
                        ? (event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              handleStepClick(s.id, index);
                            }
                          }
                        : undefined
                    }
                  >
                    <span className="checkout-step__circle" aria-hidden="true">
                      {isDone ? "✓" : index + 1}
                    </span>
                    <span className="checkout-step__label">{s.label}</span>
                  </div>
                  {index < STEPS.length - 1 ? (
                    <span
                      className={`checkout-step__connector${
                        isDone ? " checkout-step__connector--done" : ""
                      }`}
                      aria-hidden="true"
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>
        </header>

        {!isAuthenticated ? (
          <div className="checkout-guest-banner" role="note">
            <p>
              Checking out as a guest.{" "}
              <Link href={`${ROUTES.login}?redirect=${encodeURIComponent(ROUTES.checkout)}`}>
                Log in
              </Link>{" "}
              or{" "}
              <Link href={`${ROUTES.register}?redirect=${encodeURIComponent(ROUTES.checkout)}`}>
                create an account
              </Link>{" "}
              to save your order history.
            </p>
          </div>
        ) : null}

        <div className="checkout-grid">
          <div
            className={`checkout-panel${
              step === "payment" ? " checkout-panel--payment-glass" : ""
            }`}
          >
            {step === "address" ? (
              <AddressStep
                addressForm={addressForm}
                setAddressForm={setAddressForm}
                savedAddresses={savedAddresses}
                effectiveSelectedAddressId={effectiveSelectedAddressId}
                useNewAddress={useNewAddress}
                setUseNewAddressOverride={setUseNewAddressOverride}
                setSelectedAddressId={setSelectedAddressId}
                user={user}
                isAuthenticated={isAuthenticated}
                guestEmail={guestEmail}
                setGuestEmailInput={setGuestEmailInput}
                addressError={addressError}
                canProceedFromAddress={canProceedFromAddress}
                contactHint={addressContactHint}
                placesAutocomplete={placesAutocomplete}
                onContinue={() => void handleContinueFromAddress()}
                onSelectAddress={selectSavedAddress}
                onDeleteAddress={(id, e) => void handleDeleteAddress(id, e)}
              />
            ) : null}

            {step === "summary" ? (
              <ReviewStep
                items={items}
                resolvedAddress={resolvedAddress}
                canContinueToPayment={Boolean(resolvedAddress)}
                onEditAddress={handleEditAddress}
                onContinueToPayment={handleContinueToPayment}
              />
            ) : null}

            {step === "payment" ? (
              <PaymentStep
                onlineChannel={onlineChannel}
                setOnlineChannel={setOnlineChannel}
                effectivePaymentMethod={effectivePaymentMethod}
                setPaymentMethod={setPaymentMethod}
                onlinePaymentsAvailable={onlinePaymentsAvailable}
                codAvailable={codAvailable}
                paymentCapabilitiesLoading={
                  capabilitiesStatus === "loading" && !onlinePaymentsAvailable
                }
                razorpayIssue={razorpayIssue}
                resolvedAddress={resolvedAddress}
                hasValidContact={hasValidContact}
                onBackToReview={() => setStep("summary")}
                onPay={payment.pay}
                payDisabled={payment.isDisabled}
                payLoading={payment.isProcessing || payment.isLoading}
                payLoadingLabel={
                  payment.processingLabel ?? (payment.isLoading ? "Opening Razorpay…" : null)
                }
                payError={payment.error}
              />
            ) : null}
          </div>

          <CheckoutSummary
            buyerState={buyerState}
            couponDiscount={couponDiscount}
            displayItems={displayItems}
            items={checkoutItems}
            shippingMethod={shippingMethod}
            shippingChargeOverride={activeShippingCharge}
            className={
              step === "address" || step === "summary" ? "checkout-summary--pre-payment" : ""
            }
            paymentAction={
              step === "payment" && resolvedAddress && hasValidContact
                ? {
                    onPay: payment.pay,
                    disabled: payment.isDisabled,
                    loading: payment.isProcessing || payment.isLoading,
                    loadingLabel:
                      payment.processingLabel ??
                      (payment.isLoading ? "Opening Razorpay…" : undefined),
                    paymentMethod: effectivePaymentMethod,
                    onlineChannel,
                    error: payment.error,
                  }
                : undefined
            }
            showLineItems={step === "payment"}
            showPromo
            couponLines={checkoutCouponLines}
          />
        </div>
      </div>
    </>
  );
}
