"use client";
import { useState } from "react";
import { api } from "@/src/catalog/api-client";
import { money } from "@/src/catalog/model";
import { Action } from "./common";
import { latestGhnStatus } from "./phase4";
import type { OrderDetail } from "./orders";

const steps = {
  PACK: [
    "Đóng gói",
    "Kiểm đếm đủ hàng trước khi tạo kiện. Hàng vẫn được giữ tại kho cho đến khi bàn giao.",
  ],
  SHIP: [
    "Bàn giao vận chuyển",
    "Bàn giao toàn bộ kiện cho đơn vị vận chuyển. Số lượng thực tế và số lượng giữ chỗ sẽ cùng giảm.",
  ],
  FAIL: [
    "Báo giao thất bại",
    "Kiện hàng vẫn bên vận chuyển. Chỉ nhập lại kho khi đã nhận và kiểm tra hàng hoàn.",
  ],
  RETRY: [
    "Giao lại",
    "Giao lại cùng kiện hàng và mã vận đơn. Kho không xuất thêm hàng.",
  ],
  RETURN: [
    "Nhận hàng hoàn",
    "Chỉ xác nhận khi đã kiểm tra đầy đủ hàng nguyên vẹn. Thao tác này nhập lại toàn bộ hàng vào kho và hủy đơn.",
  ],
  DELIVER: [
    "Xác nhận giao và thu COD",
    "Xác nhận người nhận đã trả đủ tiền cho bên giao hàng. Khoản thu sẽ chuyển sang chờ đối soát.",
  ],
  SETTLE: [
    "Xác nhận đối soát",
    "Đối chiếu số tiền thu hộ trước khi trừ phí. Chỉ xác nhận sau khi kiểm tra chứng từ thanh toán của đơn vị vận chuyển.",
  ],
  CANCEL: [
    "Hủy đơn",
    "Hủy đơn trước khi bàn giao và giải phóng toàn bộ hàng đang giữ.",
  ],
} as const;
type Step = keyof typeof steps;
function availableSteps(order: OrderDetail): Step[] {
  if (
    order.settlementReference ||
    order.status === "CANCELLED" ||
    order.status === "COMPLETED" ||
    order.shipments.length > 1
  )
    return [];
  const shipment = order.shipments[0];
  const boundGhn =
    shipment?.carrierCode === "GHN" && !!shipment.providerShipmentId;
  const carrierStatus = boundGhn ? latestGhnStatus(shipment) : undefined;
  const carrierClosing =
    boundGhn &&
    (shipment.ghnCancelPending ||
      shipment.ghnReturnRequested ||
      shipment.shipmentEvents.some((event) => event.status === "GHN_CANCEL") ||
      carrierStatus === "GHN_WAITING_TO_RETURN" ||
      carrierStatus === "GHN_RETURN" ||
      carrierStatus === "GHN_RETURNED");
  if (
    order.status === "PROCESSING" &&
    shipment?.status === "DELIVERED" &&
    order.payment?.status === "PENDING"
  )
    return !boundGhn || (carrierStatus === "GHN_DELIVERED" && !carrierClosing)
      ? ["SETTLE"]
      : [];
  const prepaid = order.method !== "COD";
  if (order.payment?.status !== (prepaid ? "PAID" : "UNPAID")) return [];
  if (!shipment && order.status === "CONFIRMED") {
    const warehouses = new Set(
      order.orderItems.flatMap((item) =>
        item.stockReservations.map((r) => r.balance.warehouse.code),
      ),
    );
    return warehouses.size > 1
      ? prepaid
        ? []
        : ["CANCEL"]
      : prepaid
        ? ["PACK"]
        : ["PACK", "CANCEL"];
  }
  if (order.status !== "PROCESSING") return [];
  if (boundGhn) {
    if (
      (shipment.status === "SHIPPED" || shipment.status === "FAILED") &&
      carrierStatus === "GHN_RETURNED" &&
      shipment.shippedAt
    )
      return ["RETURN"];
    if (carrierClosing) return [];
    if (shipment.status === "SHIPPED")
      return carrierStatus === "GHN_DELIVERED" ? ["DELIVER"] : ["FAIL"];
    if (shipment.status === "FAILED")
      return carrierStatus === "GHN_DELIVERED" ? [] : ["RETRY"];
  }
  switch (shipment?.status) {
    case "READY":
      if (
        shipment.ghnCancelPending ||
        shipment.shipmentEvents.some((event) => event.status === "GHN_CANCEL")
      )
        return [];
      return prepaid || shipment.ghnRequest ? ["SHIP"] : ["SHIP", "CANCEL"];
    case "SHIPPED":
      return ["DELIVER", "FAIL"];
    case "FAILED":
      return ["RETRY", "RETURN"];
    default:
      return [];
  }
}
function payload(step: Step, order: OrderDetail, data: FormData) {
  const field = (name: string) => String(data.get(name) ?? "").trim();
  const version = order.version;
  const operation = { version, action: step };
  if (step === "SHIP")
    return {
      ...operation,
      carrierCode: field("carrierCode") || undefined,
      trackingNumber: field("trackingNumber") || undefined,
      serials: field("serials").split(/\s+/).filter(Boolean),
    };
  if (step === "CANCEL" || step === "FAIL" || step === "RETURN") {
    const reason = field("reason");
    if (Array.from(reason).length < 3)
      throw Error("Lý do phải có ít nhất 3 ký tự.");
    return step === "RETURN"
      ? {
          ...operation,
          reason,
          receivedIntact: field("receivedIntact") === "on",
        }
      : { ...operation, reason };
  }
  if (step === "SETTLE" || (step === "DELIVER" && order.method === "COD")) {
    const amount = field("amount");
    if (amount !== order.grandTotal)
      throw Error(
        "Số tiền phải khớp tổng đơn " + money(order.grandTotal) + ".",
      );
    return step === "SETTLE"
      ? { version, amount, reference: field("reference") }
      : { ...operation, amount };
  }
  return operation;
}
export function Fulfillment({
  order,
  path,
  permissions,
  reload,
}: {
  order: OrderDetail;
  path: string;
  permissions: string[];
  reload: () => void;
}) {
  const options = availableSteps(order);
  const [selected, select] = useState<Step | null>(null);
  if (!options.length) return null;
  const step = selected && options.includes(selected) ? selected : options[0];
  const settling = step === "SETTLE";
  if (!permissions.includes(settling ? "orders.settle" : "orders.fulfill"))
    return (
      <p className="adm-muted">
        {settling
          ? "Chờ nhân viên có quyền đối soát COD."
          : "Bạn chỉ có quyền xem tiến độ xử lý đơn này."}
      </p>
    );
  const [stepLabel, stepDescription] = steps[step];
  const prepaid = order.method !== "COD";
  const label = prepaid && step === "DELIVER" ? "Xác nhận đã giao" : stepLabel;
  const description =
    prepaid && step === "DELIVER"
      ? "Xác nhận kiện trả trước đã tới người nhận."
      : order.method === "STRIPE" && step === "RETURN"
        ? "Nhận hàng nguyên vẹn và chuyển yêu cầu hoàn tiền cho kế toán."
        : stepDescription;
  const financial = (step === "DELIVER" && !prepaid) || settling;
  const serialCount = order.orderItems
    .filter((i) => i.variant?.trackSerial)
    .reduce((n, i) => n + i.quantity, 0);
  const multi = options[0] === "CANCEL";
  return (
    <section className="adm-fulfillment">
      <h3>{settling ? "Đối soát COD" : "Xử lý đơn hàng"}</h3>
      {multi && (
        <p className="adm-error">
          Đơn phân bổ ở nhiều kho. Hiện chỉ hỗ trợ đóng gói toàn bộ đơn từ một
          kho.
        </p>
      )}
      <Action
        key={step}
        label={label}
        done={reload}
        success={"Đã cập nhật đơn " + order.number}
        confirmText={
          label +
          " cho đơn " +
          order.number +
          (financial ? " · " + money(order.grandTotal) : "") +
          "?"
        }
        submit={(data) =>
          api(path + (settling ? "/settle" : "/fulfill"), {
            method: "POST",
            body: payload(step, order, data),
          })
        }
      >
        {options.length > 1 && (
          <label>
            Thao tác
            <select
              value={step}
              onChange={(e) => select(e.target.value as Step)}
            >
              {options.map((option) => (
                <option value={option} key={option}>
                  {prepaid && option === "DELIVER"
                    ? "Xác nhận đã giao"
                    : steps[option][0]}
                </option>
              ))}
            </select>
          </label>
        )}
        <p>{description}</p>
        {step === "SHIP" && serialCount > 0 && (
          <label>
            Quét {serialCount} serial
            <textarea
              name="serials"
              rows={3}
              required
              placeholder="Mỗi serial một dòng"
            />
          </label>
        )}
        {step === "SHIP" && !order.shipments[0]?.providerShipmentId && (
          <>
            <div className="adm-grid">
              <Code name="carrierCode" label="Mã đơn vị vận chuyển" />
              <Code name="trackingNumber" label="Mã vận đơn" />
            </div>
            <p className="adm-muted">
              Dịch vụ đã chọn · {order.express ? "Hỏa tốc" : "Tiêu chuẩn"}. Mỗi
              mã có tối đa 64 ký tự, gồm chữ cái không dấu, số, dấu chấm, gạch
              dưới hoặc gạch ngang.
            </p>
          </>
        )}
        {["FAIL", "CANCEL", "RETURN"].includes(step) && (
          <label>
            Lý do
            <textarea
              name="reason"
              minLength={3}
              maxLength={500}
              required
              placeholder="Ghi rõ lý do (3–500 ký tự)"
            />
          </label>
        )}
        {step === "RETURN" && (
          <label>
            <input type="checkbox" name="receivedIntact" required />
            Đã nhận đủ hàng và kiểm tra tất cả sản phẩm còn nguyên vẹn.
          </label>
        )}
        {financial && (
          <>
            <div>
              <span className="adm-muted">Số tiền cần đối chiếu</span>
              <strong>{money(order.grandTotal)}</strong>
            </div>
            <div className="adm-grid">
              <label>
                {settling ? "Số tiền đối soát (VND)" : "Số tiền đã thu (VND)"}
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  name="amount"
                  required
                  pattern="[0-9]+"
                  maxLength={19}
                  placeholder="Nhập số nguyên, không có dấu phân cách"
                />
              </label>
              {settling && <Code label="Mã đối soát" name="reference" />}
            </div>
            {settling && (
              <p className="adm-muted">
                Mỗi đơn dùng một mã riêng. Tối đa 64 ký tự, gồm chữ cái không
                dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.
              </p>
            )}
          </>
        )}
      </Action>
      <button type="button" onClick={reload}>
        Tải lại đơn
      </button>
    </section>
  );
}
function Code({ name, label }: { name: string; label: string }) {
  return (
    <label>
      {label}
      <input
        name={name}
        required
        pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}"
        maxLength={64}
        title="Bắt đầu bằng chữ cái không dấu hoặc số. Có thể dùng thêm dấu chấm, gạch dưới hoặc gạch ngang."
        autoComplete="off"
      />
    </label>
  );
}
