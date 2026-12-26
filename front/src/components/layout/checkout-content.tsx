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
export function CommerceOnlyLink({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) {
  const shop = useShop();
  if (shop.codCheckoutEnabled && href === "/account/orders") return children;
  return shop.customerAccountsEnabled ? null : children;
}
