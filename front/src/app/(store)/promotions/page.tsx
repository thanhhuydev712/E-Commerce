import { PromotionsPage } from "@/src/features/content/promotions-page";
import { ShowcaseRoute } from "@/src/features/content/showcase-route";

export default function PromotionsRoute() {
  return (
    <ShowcaseRoute>
      <PromotionsPage />
    </ShowcaseRoute>
  );
}
