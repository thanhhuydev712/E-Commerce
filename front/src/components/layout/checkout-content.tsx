"use client";
import type { ReactNode } from "react";
import { useShop } from "@/src/providers/shop-provider";
export function CheckoutContent({
  children,
  cod = null,
}: {
  children: ReactNode;
  cod?: ReactNode;
}) {
  return useShop().codCheckoutEnabled ? cod : children;
}
