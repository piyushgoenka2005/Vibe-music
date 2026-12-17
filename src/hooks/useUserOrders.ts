"use client";

import { useQuery } from "@tanstack/react-query";
import { orderNeedsInvoiceRefresh } from "@/features/invoice/utils/invoice-utils";
import { fetchUserOrders } from "@/services/orderService";
import type { Order } from "@/types/order";

const PLACEMENT_REFETCH_MS = 5_000;
const TRACKING_REFETCH_MS = 12_000;
const IDLE_REFETCH_MS = 60_000;
const INITIAL_STALE_MS = 10_000;

export function useUserOrders(initialOrders?: Order[]) {
  const hasInitial = initialOrders !== undefined;

  return useQuery({
    queryKey: ["user-orders"],
    queryFn: fetchUserOrders,
    initialData: initialOrders,
    staleTime: hasInitial ? INITIAL_STALE_MS : 0,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      const orders = query.state.data ?? [];
      if (orders.length === 0) return false;
      if (orders.some(orderNeedsInvoiceRefresh)) return PLACEMENT_REFETCH_MS;
      if (orders.some((o) => o.status !== "delivered" && o.status !== "cancelled")) {
        return TRACKING_REFETCH_MS;
      }
      return IDLE_REFETCH_MS;
    },
  });
}
