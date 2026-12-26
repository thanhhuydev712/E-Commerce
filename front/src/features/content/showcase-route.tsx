import { Suspense, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

async function Content({ children }: { children: ReactNode }) {
  await connection();
  if (process.env.CUSTOMER_ACCOUNTS_ENABLED === "true") notFound();
  return children;
}

export function ShowcaseRoute({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Content>{children}</Content>
    </Suspense>
  );
}
