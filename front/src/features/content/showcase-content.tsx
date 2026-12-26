"use client";

import type { ReactNode } from "react";
import { useShop } from "@/src/providers/shop-provider";

export function ShowcaseContent({ children }: { children: ReactNode }) {
  return useShop().customerAccountsEnabled ? null : children;
}
