"use client";

import { useMemo, useState } from "react";
import { Lock, Package, Tag } from "lucide-react";
import { CHECKOUT_TRUST_SUMMARY } from "@/data/trustSignals";
import { useCurrency } from "@/utils/currency";
import { useTranslation } from "@/lib/i18n";
import type { ShippingMethod } from "@/lib/shipping/shippingMethods";
import { getShippingChargeForMethod } from "@/lib/shipping/shippingMethods";
import {
  calculateGST,
  DEFAULT_GST_RATE,
  SELLER_STATE,
  type GSTInvoiceData,
  type GSTRate,
} from "@/lib/gstCalculator";
import { formatCouponLabel } from "@/lib/coupons/formatCouponLabel";
import { type CouponLineInput, useCartStore } from "@/store/cartStore";
import SwipeToPayButton from "@/components/checkout/SwipeToPayButton";
import CheckoutStaticPayButton from "@/components/checkout/CheckoutStaticPayButton";
import type { OnlinePaymentChannel } from "@/components/checkout/CheckoutPaymentMethods";
import { getSwipePayLabel } from "@/components/checkout/checkoutPayLabels";
import ActiveCouponsDropdown from "@/components/checkout/ActiveCouponsDropdown";
import { useAppliedCouponSync } from "@/hooks/useAppliedCouponSync";
import { useCartActiveCoupons } from "@/hooks/useCartActiveCoupons";
import StorefrontThumbImage from "@/components/common/StorefrontThumbImage";
import type { PaymentMethod } from "@/types/order";

export interface CheckoutSummaryItem {
  productId: string;
  variantId?: string;
  variantSku?: string;
  variantLabel?: string;
  name: string;
  quantity: number;
  price: number;
  gstRate: GSTRate;
}

export interface CheckoutSummaryDisplayItem extends CheckoutSummaryItem {
  lineId?: string;
  image?: string;
  imageColor?: string;
}

export interface CheckoutSummaryProps {
  items: CheckoutSummaryItem[];
  displayItems?: CheckoutSummaryDisplayItem[];
  couponDiscount: number;
  buyerState: string;
  platformFee?: number;
  showLineItems?: boolean;
  showPromo?: boolean;
  couponLines?: CouponLineInput[];
  className?: string;
  shippingMethod?: ShippingMethod;
  shippingChargeOverride?: number;
  paymentAction?: {
    onPay: () => void | Promise<void>;
    disabled?: boolean;
    loading?: boolean;
    preparing?: boolean;
    loadingLabel?: string;
    paymentMethod: PaymentMethod;
    onlineChannel?: OnlinePaymentChannel;
    error?: string | null;
  };
}

function SummaryRow({
  label,
  value,
  highlight,
  negative,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  negative?: boolean;
}) {
  return (
    <div className={`checkout-summary__row${highlight ? " checkout-summary__row--total" : ""}`}>
      <span>{label}</span>
      <span className={negative ? "checkout-summary__negative" : undefined}>{value}</span>
    </div>
  );
}

export function computeCheckoutInvoice(
  items: CheckoutSummaryItem[],
  couponDiscount: number,
  buyerState: string,
  platformFee = 0,
  shippingMethod: ShippingMethod = "standard",
  shippingChargeOverride?: number,
): GSTInvoiceData {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const shippingCharge =
    shippingChargeOverride ?? getShippingChargeForMethod(shippingMethod, subtotal, couponDiscount);

  return calculateGST({
    items: items.map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.price,
      gstRate: item.gstRate ?? DEFAULT_GST_RATE,
    })),
    couponDiscount,
    shippingCharge,
    platformFee,
    sellerState: SELLER_STATE,
    buyerState,
  });
}

export default function CheckoutSummary({
  items,
  displayItems,
  couponDiscount,
  buyerState,
  platformFee = 0,
  showLineItems = false,
  showPromo = false,
  couponLines,
  shippingMethod = "standard",
  shippingChargeOverride,
  className = "",
  paymentAction,
}: CheckoutSummaryProps) {
  const { isBase, formatPrecise, formatInrPrecise } = useCurrency();
  const { t } = useTranslation();

  const invoice = computeCheckoutInvoice(
    items,
    couponDiscount,
    buyerState,
    platformFee,
    shippingMethod,
    shippingChargeOverride,
  );

  const couponCode = useCartStore((s) => s.couponCode);
  const appliedCoupon = useCartStore((s) => s.appliedCoupon);
  const couponInvalidReason = useCartStore((s) => s.couponInvalidReason);
  const isApplyingCoupon = useCartStore((s) => s.isApplyingCoupon);
  const applyCoupon = useCartStore((s) => s.applyCoupon);
  const removeCoupon = useCartStore((s) => s.removeCoupon);

  const [couponInput, setCouponInput] = useState("");
  const lineItems: CheckoutSummaryDisplayItem[] =
    displayItems ?? items.map((item) => ({ ...item }));
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const productIds = useMemo(() => [...new Set(items.map((item) => item.productId))], [items]);

  const applyOptions = couponLines?.length ? { items: couponLines } : undefined;
  const {
    coupons: activeCoupons,
    isLoading: offersLoading,
    isError: offersError,
  } = useCartActiveCoupons(productIds);

  const syncLineItems = useMemo(
    () =>
      couponLines ??
      items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        price: item.price,
      })),
    [couponLines, items],
  );

  useAppliedCouponSync({
    lineItems: syncLineItems,
    activeCoupons,
    isLoadingActiveCoupons: offersLoading,
    isActiveCouponsError: offersError,
  });

  async function handleApplyCoupon() {
    const ok = await applyCoupon(couponInput, applyOptions);
    if (ok) setCouponInput("");
  }

  return (
    <aside className={`checkout-summary ${className}`.trim()}>
      <div className="checkout-summary__crystal" aria-hidden />
      <div className="checkout-summary__header">
        <div className="checkout-summary__head">
          <div className="checkout-summary__title-wrap">
            <span className="checkout-summary__title-icon" aria-hidden>
              <Package size={17} strokeWidth={2.25} />
            </span>
            <h3 className="checkout-summary__title">
              {t("checkout.orderSummary", "Order Summary")}
            </h3>
          </div>
          <span className="checkout-summary__badge">
            {itemCount}{" "}
            {itemCount === 1 ? t("checkout.item", "item") : t("checkout.items", "items")}
          </span>
        </div>
      </div>

      <div className="checkout-summary__body">
        {showLineItems ? (
          <ul className="checkout-summary__items" aria-label="Order items">
            {lineItems.map((item, index) => {
              const key = item.lineId ?? `${item.productId}-${item.variantId ?? "base"}-${index}`;
              return (
                <li key={key} className="checkout-summary__product">
                  {item.image ? (
                    <StorefrontThumbImage
                      src={item.image}
                      className="checkout-summary__thumb"
                      width={48}
                      height={48}
                    />
                  ) : (
                    <div
                      className="checkout-summary__thumb"
                      style={{
                        background: item.imageColor ?? "#eee",
                      }}
                    />
                  )}
                  <div className="checkout-summary__product-info">
                    <strong>{item.name}</strong>
                    <span>Qty {item.quantity}</span>
                  </div>
                  <span className="checkout-summary__product-price">
                    {formatPrecise(item.price * item.quantity)}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {showPromo ? (
          <div className="checkout-summary__promo">
            <p className="checkout-summary__promo-label">
              <Tag size={13} strokeWidth={2.25} aria-hidden />
              Promo code
            </p>
            {couponCode ? (
              <>
                <div className="checkout-summary__promo-applied">
                  <span>
                    <strong>{couponCode}</strong>
                    {appliedCoupon && !couponInvalidReason
                      ? ` (${formatCouponLabel(appliedCoupon)})`
                      : null}
                  </span>
                  <button type="button" onClick={removeCoupon}>
                    Remove
                  </button>
                </div>
                {couponInvalidReason ? (
                  <p
                    className="checkout-summary__promo-hint checkout-summary__promo-invalid"
                    role="alert"
                  >
                    {couponInvalidReason}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <ActiveCouponsDropdown productIds={productIds} couponLines={couponLines} />
                <div className="checkout-summary__promo-row">
                  <input
                    type="text"
                    placeholder="Enter promo code"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    aria-label="Promo code"
                    disabled={isApplyingCoupon}
                  />
                  <button
                    type="button"
                    className="checkout-summary__promo-apply"
                    onClick={() => void handleApplyCoupon()}
                    disabled={isApplyingCoupon || !couponInput.trim()}
                  >
                    {isApplyingCoupon ? "..." : "Apply"}
                  </button>
                </div>
                <p className="checkout-summary__promo-hint">
                  Select an offer above or enter a promo code manually.
                </p>
              </>
            )}
          </div>
        ) : null}

        <div className="checkout-summary__totals">
          <p className="checkout-summary__totals-label">
            {t("checkout.priceBreakdown", "Price breakdown")}
          </p>
          <SummaryRow
            label={t("checkout.subtotal", "Subtotal")}
            value={formatPrecise(invoice.subtotal)}
          />

          {invoice.couponDiscount > 0 ? (
            <SummaryRow
              label={t("checkout.discount", "Discount")}
              value={`-${formatPrecise(invoice.couponDiscount)}`}
              negative
            />
          ) : null}

          <SummaryRow
            label={t("checkout.shipping", "Shipping")}
            value={
              invoice.shippingCharge > 0
                ? formatPrecise(invoice.shippingCharge)
                : t("checkout.free", "FREE")
            }
          />
          {invoice.platformFee > 0 ? (
            <SummaryRow
              label={t("checkout.platformFee", "Platform Fee")}
              value={formatPrecise(invoice.platformFee)}
            />
          ) : null}

          <SummaryRow
            label={t("checkout.total", "Total")}
            value={formatPrecise(invoice.grandTotal)}
            highlight
          />

          {!isBase ? (
            <span className="checkout-summary__currency-inr-note">
              (Approx. {formatInrPrecise(invoice.grandTotal)} INR)
            </span>
          ) : null}
        </div>

        {!isBase ? (
          <div className="checkout-summary__fx-notice" role="note">
            <span>
              {t("checkout.currencyNotice", "Prices converted according to active exchange rates.")}{" "}
              {t(
                "checkout.billingNotice",
                "Payment will be processed in INR via Razorpay as required by Indian banking regulations.",
              )}
            </span>
          </div>
        ) : null}

        {paymentAction ? (
          <div className="checkout-summary__pay">
            {paymentAction.paymentMethod === "razorpay" ? (
              <SwipeToPayButton
                onConfirm={paymentAction.onPay}
                disabled={paymentAction.disabled}
                loading={paymentAction.loading}
                preparing={paymentAction.preparing}
                loadingLabel={paymentAction.loadingLabel}
                label={getSwipePayLabel(paymentAction.onlineChannel)}
              />
            ) : (
              <CheckoutStaticPayButton
                disabled={paymentAction.disabled}
                loading={paymentAction.loading}
                loadingLabel={paymentAction.loadingLabel ?? "Placing COD order…"}
                label="Place COD Order"
                hint="Pay with cash or UPI when your order arrives"
                onClick={paymentAction.onPay}
              />
            )}
            {paymentAction.error ? (
              <p className="payment-button__error" role="alert">
                {paymentAction.error}
              </p>
            ) : null}
          </div>
        ) : null}

        <p className="checkout-summary__trust">
          <Lock size={12} aria-hidden />
          {CHECKOUT_TRUST_SUMMARY}
        </p>
      </div>
    </aside>
  );
}

export { type GSTInvoiceData };
