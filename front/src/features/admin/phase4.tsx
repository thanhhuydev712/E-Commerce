"use client";
import { useState } from "react";
import { api } from "@/src/catalog/api-client";
import { money } from "@/src/catalog/model";
import { useApiResource } from "@/src/hooks/use-api-resource";
import { Action, Badge, date, Status } from "./common";
import type { OrderDetail } from "./orders";

export function latestGhnStatus(shipment: OrderDetail["shipments"][number]) {
  return shipment.shipmentEvents.findLast(({ status }) =>
    status.startsWith("GHN_"),
  )?.status;
}

export function GhnActions({
  order,
  path,
  reload,
}: {
  order: OrderDetail;
  path: string;
  reload: () => void;
}) {
  const parcel = order.shipments[0];
  if (!parcel || !order.ghnEnabled) return null;
  if (parcel.carrierCode === "GHN" && parcel.providerShipmentId) {
    const carrierStatus = latestGhnStatus(parcel);
    const cancelled = parcel.shipmentEvents.some(
      (event) => event.status === "GHN_CANCEL",
    );
    const isStripe = order.method === "STRIPE";
    const canManage =
      order.status === "PROCESSING" && order.shipments.length === 1;
    const canCancel =
      canManage &&
      ((order.method === "COD" && order.payment?.status === "UNPAID") ||
        ((isStripe || order.method === "REPLACEMENT") &&
          order.payment?.status === "PAID")) &&
      parcel.status === "READY" &&
      !parcel.shippedAt &&
      !cancelled &&
      (!carrierStatus ||
        [
          "GHN_READY_TO_PICK",
          "GHN_PICKING",
          "GHN_MONEY_COLLECT_PICKING",
        ].includes(carrierStatus));
    const dispatched =
      canManage &&
      Boolean(parcel.shippedAt) &&
      (parcel.status === "SHIPPED" || parcel.status === "FAILED");
    const canRequestReturn =
      dispatched &&
      (carrierStatus === "GHN_DELIVERY_FAIL" ||
        carrierStatus === "GHN_STORING" ||
        carrierStatus === "GHN_WAITING_TO_RETURN");
    return (
      <div className="adm-stack">
        {parcel.ghnCancelPending && !cancelled && (
          <p role="status">Đang chờ GHN xác nhận hủy. Kiện bị chặn bàn giao.</p>
        )}
        {canCancel && (
          <Action
            label={
              parcel.ghnCancelPending
                ? "Thử lại hủy vận đơn GHN"
                : "Hủy vận đơn GHN"
            }
            confirmText={
              isStripe
                ? "Hủy vận đơn và đơn trả trước? Khi GHN xác nhận, tồn giữ sẽ được giải phóng và yêu cầu hoàn tiền sẽ chuyển đến kế toán."
                : "Hủy vận đơn và đơn hàng? Tồn giữ sẽ được giải phóng sau khi GHN xác nhận."
            }
            success={
              isStripe
                ? "Đã hủy vận đơn và đơn hàng. Yêu cầu hoàn tiền đang chờ kế toán."
                : "Đã hủy vận đơn, hủy đơn hàng và giải phóng tồn giữ."
            }
            submit={() => api(path + "/ghn/cancel", { method: "POST" })}
            done={reload}
          />
        )}
        {dispatched && carrierStatus === "GHN_RETURNED" && (
          <p role="status">
            GHN đã báo trả hàng. Kiểm đủ hàng nguyên vẹn tại kho rồi chọn Nhận
            hàng hoàn.
          </p>
        )}
        {dispatched &&
          carrierStatus !== "GHN_RETURNED" &&
          (parcel.ghnReturnRequested ||
            carrierStatus === "GHN_WAITING_TO_RETURN" ||
            carrierStatus === "GHN_RETURN") && (
            <p role="status">Đang theo dõi kiện hoàn từ GHN.</p>
          )}
        {canRequestReturn && (
          <Action
            label="Yêu cầu GHN hoàn hàng"
            confirmText="Yêu cầu GHN chuyển kiện này về kho lấy hàng?"
            success="Đã gửi yêu cầu hoàn hàng đến GHN."
            submit={() => api(path + "/ghn/return", { method: "POST" })}
            done={reload}
          />
        )}
        <Action
          label="Đồng bộ hành trình GHN"
          submit={() => api(path + "/ghn/sync", { method: "POST" })}
          done={reload}
        />
      </div>
    );
  }
  if (parcel.status !== "READY") return null;
  const defaults = parcel.ghnRequest;
  return (
    <details className="adm-panel">
      <summary>{defaults ? "Thử lại yêu cầu GHN" : "Tạo vận đơn GHN"}</summary>
      <p className="adm-muted">
        Dùng tên phường/xã và tỉnh/thành theo địa chỉ hành chính hai cấp của
        GHN. Kiện tiêu chuẩn dưới 20 kg.
      </p>
      <Action
        label="Gửi yêu cầu tạo vận đơn"
        confirmText="Tạo vận đơn tại shop GHN đã cấu hình?"
        done={reload}
        submit={(f) =>
          api(path + "/ghn", {
            method: "POST",
            body: {
              version: order.version,
              province: f.get("province"),
              ward: f.get("ward"),
              weight: Number(f.get("weight")),
              length: Number(f.get("length")),
              width: Number(f.get("width")),
              height: Number(f.get("height")),
            },
          })
        }
      >
        <div className="adm-grid">
          <label>
            Tỉnh/thành
            <input
              name="province"
              required
              maxLength={120}
              defaultValue={defaults?.province}
              readOnly={!!defaults}
            />
          </label>
          <label>
            Phường/xã
            <input
              name="ward"
              required
              maxLength={120}
              defaultValue={defaults?.ward}
              readOnly={!!defaults}
            />
          </label>
          {(
            [
              ["weight", "Khối lượng (g)", 19999],
              ["length", "Dài (cm)", 200],
              ["width", "Rộng (cm)", 200],
              ["height", "Cao (cm)", 200],
            ] as const
          ).map(([name, label, max]) => (
            <label key={name}>
              {label}
              <input
                type="number"
                min={1}
                max={max}
                name={name}
                required
                defaultValue={defaults?.[name]}
                readOnly={!!defaults}
              />
            </label>
          ))}
        </div>
      </Action>
    </details>
  );
}

const steps: Record<string, string[]> = {
  OPEN: ["APPROVED", "REJECTED"],
  REQUESTED: ["APPROVED", "REJECTED"],
  APPROVED: ["RECEIVED"],
  RECEIVED: ["INSPECTED"],
  REPAIRING: ["RESOLVED"],
  RESOLVED: ["CLOSED"],
};
const labels: Record<string, string> = {
  OPEN: "Mới",
  REQUESTED: "Đã yêu cầu",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
  RECEIVED: "Đã nhận hàng",
  REPAIRING: "Đang sửa",
  RESOLVED: "Đã sửa xong",
  CLOSED: "Đã đóng",
  INSPECTED: "Đã kiểm tra",
  PROCESSING: "Chờ xác nhận hoàn",
  SUCCEEDED: "Đã hoàn tiền",
  FAILED: "Hoàn tiền lỗi",
};
type Cases = {
  id: string;
  number?: string;
  status: string;
  updatedAt: string;
  issue?: string;
  reason?: string;
  amount?: string;
  orderItem?: { productNameSnapshot: string; order: { number: string } };
  serialUnit?: { serialNumber: string } | null;
  order?: { number: string };
  returnItems?: {
    quantity: number;
    requestedCondition?: string | null;
    orderItem: { productNameSnapshot: string };
  }[];
  warrantyEvents?: {
    toStatus: string;
    note: string | null;
    createdAt: string;
  }[];
  resolution?: string;
  orderLinks?: {
    targetOrder: { id: string; number: string; status: string };
  }[];
  payment?: {
    order: { number: string };
    paymentAttempts: { method: string }[];
  };
  providerRefundId?: string | null;
  refunds?: { id: string; amount: string; status: string }[];
};
export function AfterSalesDesk({
  kind,
}: {
  kind: "warranty" | "returns" | "refunds";
}) {
  const path =
    "/admin/store/" + (kind === "refunds" ? kind : "after-sales/" + kind);
  const r = useApiResource<Cases[]>(path);
  const [open, setOpen] = useState("");
  return (
    <section className="adm-panel">
      <Status resource={r} />
      {r.data?.length === 0 && <p>Chưa có yêu cầu.</p>}
      {r.data?.map((row) => {
        const transitions =
          kind === "warranty" && row.status === "RECEIVED"
            ? ["REPAIRING"]
            : (steps[row.status] ?? []);
        const refund = kind === "refunds";
        const manual = row.payment?.paymentAttempts[0]?.method === "COD";
        return (
          <article key={row.id} className="adm-record">
            <button
              type="button"
              aria-expanded={open === row.id}
              onClick={() => setOpen(open === row.id ? "" : row.id)}
            >
              {row.order?.number ??
                row.orderItem?.order.number ??
                row.payment?.order.number ??
                row.number}
              <span>
                {labels[row.status] ?? row.status}
                {row.amount ? " · " + money(row.amount) : ""}
              </span>
            </button>
            {open === row.id && (
              <div className="adm-stack">
                {row.number && <small>{row.number}</small>}
                <p>
                  {row.issue ?? row.reason}
                  {row.resolution === "REPLACEMENT" && " · Đổi hàng cùng SKU"}
                </p>
                {row.orderItem && (
                  <p>
                    {row.orderItem.productNameSnapshot} ·{" "}
                    {row.serialUnit?.serialNumber}
                  </p>
                )}
                {row.returnItems?.map((item, i) => (
                  <p key={i}>
                    {item.quantity} × {item.orderItem.productNameSnapshot}
                  </p>
                ))}
                {row.warrantyEvents?.map((event) => (
                  <p key={event.createdAt}>
                    {date(event.createdAt)} ·{" "}
                    {labels[event.toStatus] ?? event.toStatus} {event.note}
                  </p>
                ))}
                {row.orderLinks?.map(({ targetOrder }) => (
                  <p key={targetOrder.id}>
                    Đơn đổi {targetOrder.number} · {targetOrder.status}
                  </p>
                ))}
                {row.refunds?.map((item) => (
                  <p key={item.id}>
                    Hoàn {money(item.amount)} ·{" "}
                    {labels[item.status] ?? item.status}
                  </p>
                ))}
                {row.providerRefundId && (
                  <p>Mã hoàn tiền {row.providerRefundId}</p>
                )}
                {!refund && transitions.length > 0 && (
                  <Action
                    label="Lưu xử lý"
                    done={r.reload}
                    submit={(f) =>
                      api(path + "/" + row.id, {
                        method: "POST",
                        body: {
                          updatedAt: row.updatedAt,
                          status: f.get("status"),
                          note: f.get("note"),
                          disposition: f.get("disposition") || undefined,
                          serialNumber: f.get("serialNumber") || undefined,
                        },
                      })
                    }
                  >
                    <label>
                      Trạng thái
                      <select name="status">
                        {transitions.map((step) => (
                          <option key={step} value={step}>
                            {labels[step]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {kind === "returns" && row.status === "RECEIVED" && (
                      <label>
                        Tình trạng sau kiểm tra
                        <select name="disposition">
                          <option value="QUARANTINE">
                            Tạm ngưng bán để kiểm tra
                          </option>
                          <option value="RESTOCK">
                            Nguyên vẹn, nhập lại tồn khả dụng
                          </option>
                        </select>
                      </label>
                    )}
                    {kind === "returns" &&
                      row.status === "RECEIVED" &&
                      row.returnItems?.[0]?.requestedCondition && (
                        <label>
                          Quét serial trên hàng nhận
                          <input name="serialNumber" required maxLength={100} />
                        </label>
                      )}
                    <label>
                      Ghi chú xử lý
                      <textarea name="note" required maxLength={1000} />
                    </label>
                  </Action>
                )}
                {refund &&
                  ["REQUESTED", "PROCESSING", "UNKNOWN"].includes(
                    row.status,
                  ) && (
                    <Action
                      label={
                        manual
                          ? "Xác nhận đã chuyển khoản"
                          : "Gửi hoặc kiểm tra hoàn tiền Stripe"
                      }
                      confirmText="Xác nhận xử lý đúng số tiền cho đơn này?"
                      done={r.reload}
                      submit={async (f) => {
                        const result = await api<{ status: string }>(
                          path + "/" + row.id,
                          {
                            method: "POST",
                            body: {
                              amount: f.get("amount"),
                              reference: f.get("reference") || undefined,
                            },
                          },
                        );
                        if (!result.status)
                          throw Error("Không nhận được trạng thái hoàn tiền.");
                      }}
                    >
                      <label>
                        Số tiền hoàn (₫)
                        <input
                          name="amount"
                          inputMode="numeric"
                          required
                          pattern="[1-9][0-9]{0,18}"
                        />
                      </label>
                      {manual && (
                        <label>
                          Mã chuyển khoản đã thực hiện
                          <input name="reference" required maxLength={64} />
                        </label>
                      )}
                    </Action>
                  )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function SerialInventory({
  variantId,
  warehouseId,
  receive,
  refresh,
}: {
  variantId: string;
  warehouseId: string;
  receive: boolean;
  refresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const path = "/admin/store/serials";
  const r = useApiResource<
    { serialNumber: string; status: string; warrantyEnd: string | null }[]
  >(
    path +
      "?variantId=" +
      variantId +
      "&warehouseId=" +
      warehouseId +
      (query ? "&q=" + encodeURIComponent(query) : ""),
  );
  return (
    <section className="adm-panel">
      <h3>Serial tại kho</h3>
      {receive && (
        <Action
          label="Nhập serial"
          confirmText="Nhập các serial và tăng tồn kho?"
          done={() => {
            r.reload();
            refresh();
          }}
          submit={(f) =>
            api(path, {
              method: "POST",
              body: {
                variantId,
                warehouseId,
                serials: String(f.get("serials")).trim().split(/\s+/),
                months: Number(f.get("months")),
                reason: f.get("reason"),
              },
            })
          }
        >
          <label>
            Serial nhận hàng
            <textarea
              name="serials"
              placeholder="Mỗi serial một dòng"
              rows={4}
              required
            />
          </label>
          <label>
            Thời hạn bảo hành (tháng)
            <input name="months" type="number" min={1} max={120} required />
          </label>
          <label>
            Lý do hoặc số phiếu nhập
            <input name="reason" maxLength={500} minLength={3} required />
          </label>
        </Action>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(String(new FormData(e.currentTarget).get("q") ?? "").trim());
        }}
      >
        <label>
          Tìm serial <input name="q" maxLength={100} />
        </label>
        <button>Tìm</button>
      </form>
      <Status resource={r} />
      {r.data?.map((unit) => (
        <div key={unit.serialNumber} className="adm-row">
          <b>{unit.serialNumber}</b> <Badge value={unit.status} />
        </div>
      ))}
    </section>
  );
}
