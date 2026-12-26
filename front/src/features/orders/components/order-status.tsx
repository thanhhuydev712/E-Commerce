"use client";
import type { Order } from "@/src/providers/shop-provider";

// Utility Tailwind v4; marker rf-* chỉ phục vụ trạng thái, selector và kiểm thử.
const tw = {
  status: [
    "inline-flex bg-[#e6f3e8] bg-none text-[#37784a] text-rf-caption px-2 py-1 rounded-[4px] [&.warn]:bg-[#faf1da]",
    "[&.warn]:bg-none [&.warn]:text-[#8e7332] [&.neutral]:bg-[#eceded] [&.neutral]:bg-none [&.neutral]:text-[#748077]",
  ].join(" "),
};

// Dữ liệu nghiệp vụ từ CatalogProvider/ShopProvider kết nối API.

const labels: Record<string, string> = {
  PENDING_PAYMENT: "Chờ thanh toán",
  CONFIRMED: "Đã tiếp nhận",
  PROCESSING: "Đang xử lý",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã hủy",
  EXPIRED: "Hết hạn",
  READY: "Đã đóng gói",
  SHIPPED: "Đang giao",
  FAILED: "Giao chưa thành công",
  RETURNED: "Đã hoàn về kho",
  DELIVERED: "Đã giao",
  GHN_READY_TO_PICK: "GHN chờ lấy hàng",
  GHN_PICKING: "GHN đang lấy hàng",
  GHN_PICKED: "GHN đã lấy hàng",
  GHN_STORING: "GHN đang lưu kho",
  GHN_TRANSPORTING: "GHN đang vận chuyển",
  GHN_DELIVERING: "GHN đang giao",
  GHN_DELIVERED: "GHN báo đã giao",
  GHN_DELIVERY_FAIL: "GHN báo giao thất bại",
  GHN_WAITING_TO_RETURN: "GHN chờ hoàn",
  GHN_RETURN: "GHN đang hoàn hàng",
  GHN_RETURNED: "GHN báo đã hoàn",
  GHN_CANCEL: "GHN báo hủy",
  GHN_LOST: "GHN báo thất lạc",
  GHN_DAMAGE: "GHN báo hư hỏng",
};
export const label = (value: string) => labels[value] ?? value;
export const stage = (order: Order) =>
  label(
    order.backendStatus === "COMPLETED"
      ? "COMPLETED"
      : (order.shipment?.status ?? order.backendStatus),
  );
export const paymentLabel = (order: Order) =>
  order.paymentMethod === "REPLACEMENT"
    ? "Không thu tiền khi giao"
    : order.paymentStatus === "REFUNDED"
      ? "Đã hoàn tiền"
      : order.paymentStatus === "PARTIALLY_REFUNDED"
        ? "Đã hoàn tiền một phần"
        : order.payment === "paid"
          ? "Đã thanh toán"
          : order.status === "cancelled"
            ? "Không cần thanh toán"
            : order.paymentMethod === "COD"
              ? order.shipment?.status === "DELIVERED"
                ? "Đã thu tiền khi giao hàng"
                : "Thanh toán khi nhận hàng"
              : order.payment === "failed"
                ? "Thanh toán thất bại"
                : "Chờ thanh toán";
export function OrderStatus({ order }: { order: Order }) {
  return (
    <div className="rf-status-row flex flex-wrap my-3 gap-1.75">
      <span
        className={
          `rf-status ${order.status === "cancelled" ? "neutral" : ""}` +
          " " +
          tw.status
        }
      >
        {stage(order)}
      </span>
      <span
        className={
          `rf-status ${order.payment === "paid" ? "" : "warn"}` +
          " " +
          tw.status
        }
      >
        {paymentLabel(order)}
      </span>
    </div>
  );
}
