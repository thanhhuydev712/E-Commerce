"use client";
import { CheckoutContent } from "@/src/components/layout/checkout-content";
import { money } from "@/src/catalog/model";

// Utility Tailwind v4; marker rf-* chỉ phục vụ trạng thái, selector và kiểm thử.
const tw = {
  summary_list: [
    "rf-summary-list mx-0 my-5 [&>div]:flex [&>div]:items-center [&>div]:justify-between [&>div]:text-rf-small [&>div]:mx-0",
    "[&>div]:my-3.5 [&>div]:gap-3.75 [&_dt]:text-rf-muted [&_dd]:font-semibold [&_dd]:text-right [&_dd]:m-0",
    "[&>small]:text-[#8d988f] [&>small]:text-rf-caption [&>.rf-summary-total]:border-t",
    "[&>.rf-summary-total]:[border-top-style:solid] [&>.rf-summary-total]:border-t-rf-border [&>.rf-summary-total]:pt-4.5",
    "[&>.rf-summary-total]:mt-4.5",
  ].join(" "),
};

// Dữ liệu nghiệp vụ từ CatalogProvider/ShopProvider kết nối API.
export function OrderSummary({
  subtotal,
  discount,
  shipping,
  total,
  shippingLabel,
  totalLabel,
}: {
  subtotal: string;
  discount: string;
  shipping: string;
  total: string;
  shippingLabel?: string;
  totalLabel?: string;
}) {
  return (
    <dl className={tw.summary_list}>
      <div>
        <dt>Tạm tính</dt>
        <dd>{money(subtotal)}</dd>
      </div>
      <div>
        <dt>Giảm giá</dt>
        <dd>-{money(discount)}</dd>
      </div>
      <div>
        <dt>Giao hàng</dt>
        <dd>
          {shippingLabel ?? (shipping === "0" ? "Miễn phí" : money(shipping))}
        </dd>
      </div>
      <div className="rf-summary-total [&_dd]:text-rf-sale [&_dd]:text-[22px]">
        <dt>Tổng cộng</dt>
        <dd>{totalLabel ?? money(total)}</dd>
      </div>
      <small>
        <CheckoutContent cod="Xác nhận giá và phí giao hàng khi đặt đơn">
          Giá demo · Không phát sinh giao dịch thật
        </CheckoutContent>
      </small>
    </dl>
  );
}
