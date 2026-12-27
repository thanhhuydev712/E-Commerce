"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Printer } from "lucide-react";
import { api } from "@/src/catalog/api-client";
import { money } from "@/src/catalog/model";
import { useApiResource } from "@/src/hooks/use-api-resource";
import { Action, Badge, Status, useList, date, labels } from "./common";
import { GhnActions } from "./phase4";
import { Fulfillment } from "./fulfillment";

const base = "/admin/store/orders";
const stages = [
  "READY",
  "SHIPPED",
  "FAILED",
  "RETURNED",
  "AWAITING_COD",
  "SETTLED",
];
type Tracking = {
  status: string;
  carrierCode: string | null;
  trackingNumber: string | null;
};
type Row = {
  id: string;
  number: string;
  placedAt: string;
  status: string;
  customerEmailSnapshot: string;
  grandTotal: string;
  method?: "COD" | "STRIPE" | "REPLACEMENT" | null;
  payment: { status: string } | null;
  shipments: Tracking[];
};
type Recipient = {
  recipientName: string | null;
  phone: string | null;
  regionName: string | null;
  locality: string | null;
  line1: string | null;
  line2: string | null;
};
export type OrderDetail = {
  number: string;
  method: "COD" | "STRIPE" | "REPLACEMENT" | null;
  version: number;
  status: string;
  grandTotal: string;
  express: boolean;
  ghnEnabled?: boolean;
  subtotal: string;
  discountTotal: string;
  shippingTotal: string;
  taxTotal: string;
  customerNote: string | null;
  cancellationReason: string | null;
  settlementReference: string | null;
  payment: { status: string; capturedAmount: string } | null;
  orderAddresses: Recipient[];
  orderItems: {
    skuSnapshot: string;
    variant?: { trackSerial: boolean };
    serialUnits?: {
      serialNumber: string;
      status: string;
      warrantyEnd: string | null;
    }[];
    productNameSnapshot: string;
    quantity: number;
    lineTotal: string;
    stockReservations: {
      quantity: number;
      status: string;
      balance: { warehouse: { code: string; name: string } };
    }[];
  }[];
  shipments: (Tracking & {
    number: string;
    shippedAt: string | null;
    providerShipmentId?: string | null;
    ghnCancelPending?: boolean;
    ghnReturnRequested?: boolean;
    ghnRequest?: {
      province: string;
      ward: string;
      weight: number;
      length: number;
      width: number;
      height: number;
    } | null;
    deliveredAt: string | null;
    shipmentEvents: {
      status: string;
      description: string | null;
      occurredAt: string;
    }[];
  })[];
  orderNotes: {
    id: string;
    body: string;
    createdAt: string;
    author: { email: string } | null;
  }[];
};
function PaymentBadge({
  payment,
  shipments,
  method,
}: Pick<Row, "payment" | "shipments" | "method">) {
  if (!payment) return null;
  if (method === "REPLACEMENT")
    return <span className="adm-badge">Không thu tiền</span>;
  const delivered = shipments.some((s) => s.status === "DELIVERED");
  if (payment.status === "PENDING")
    return delivered && method !== "STRIPE" ? (
      <Badge value="AWAITING_COD" />
    ) : (
      <span className="adm-badge">Chờ thanh toán</span>
    );
  if (delivered && method === "COD" && payment.status === "PAID")
    return <Badge value="SETTLED" />;
  return <Badge value={payment.status} />;
}
export function Orders({ permissions }: { permissions: string[] }) {
  const [stage, setStage] = useState("");
  const list = useList<Row>(base, stage ? "&stage=" + stage : "");
  const [open, setOpen] = useState("");
  return (
    <section className="adm-panel">
      {permissions.includes("shipping.manage") && <ShippingRates />}
      <div
        className="adm-row"
        role="group"
        aria-label="Tiến độ vận chuyển và thu tiền"
      >
        {["", ...stages].map((s) => (
          <button
            key={s}
            aria-pressed={stage === s}
            onClick={() => {
              setOpen("");
              setStage(s);
              list.setPage(1);
            }}
          >
            {s ? labels[s] : "Tất cả"}
          </button>
        ))}
      </div>
      {list.tools("Mã đơn, email hoặc mã vận đơn", [
        "PENDING_PAYMENT",
        "CONFIRMED",
        "PROCESSING",
        "COMPLETED",
        "CANCELLED",
        "EXPIRED",
      ])}
      {list.rows.map((row) => (
        <article className="adm-record" key={row.id}>
          <button
            aria-expanded={open === row.id}
            onClick={() => setOpen(open === row.id ? "" : row.id)}
          >
            <span>
              <b>{row.number}</b>
              <br />
              <span className="adm-muted">{date(row.placedAt)}</span>
            </span>
            <span>
              {row.customerEmailSnapshot}
              {row.shipments.map((s, i) =>
                s.trackingNumber ? (
                  <span key={i} className="block adm-muted">
                    {s.carrierCode} · {s.trackingNumber}
                  </span>
                ) : null,
              )}
            </span>
            <span className="adm-row">
              <Badge value={row.status} />
              {row.shipments.map((s, i) => (
                <Badge key={i} value={s.status} />
              ))}
              {row.method === "STRIPE" && (
                <span className="adm-badge">Stripe</span>
              )}
              <PaymentBadge {...row} />
            </span>
            <b>{money(row.grandTotal)}</b>
            <ChevronDown
              aria-hidden
              size={18}
              className={open === row.id ? "rotate-180" : ""}
            />
          </button>
          {open === row.id && (
            <Detail
              path={base + "/" + row.id}
              permissions={permissions}
              reload={list.reload}
            />
          )}
        </article>
      ))}
      {list.footer}
    </section>
  );
}
function Detail({
  path,
  permissions,
  reload,
}: {
  path: string;
  permissions: string[];
  reload: () => void;
}) {
  const resource = useApiResource<OrderDetail>(path);
  const d = resource.data;
  if (!d) return <Status resource={resource} />;
  const recipient = d.orderAddresses[0];
  const print =
    (d.method === "COD" ||
      ((d.method === "STRIPE" || d.method === "REPLACEMENT") &&
        d.payment?.status === "PAID" &&
        d.payment.capturedAmount === d.grandTotal)) &&
    !!recipient &&
    d.shipments.length === 1 &&
    ["READY", "SHIPPED"].includes(d.shipments[0].status);
  return (
    <div className="adm-stack">
      <div className="adm-grid">
        <section>
          <h3>Người nhận · {d.express ? "Hỏa tốc" : "Tiêu chuẩn"}</h3>
          {recipient ? (
            <Destination address={recipient} />
          ) : (
            <p className="adm-muted">Chưa có địa chỉ giao hàng.</p>
          )}
          {d.customerNote && (
            <blockquote>Khách ghi chú · {d.customerNote}</blockquote>
          )}
          {d.cancellationReason && <p>Lý do hủy · {d.cancellationReason}</p>}
          {print && (
            <>
              <button onClick={() => window.print()}>
                <Printer size={16} />
                In phiếu đóng gói
              </button>
              {createPortal(
                <PackingSlip order={d} address={recipient} />,
                document.body,
              )}
            </>
          )}
        </section>
        <section>
          <div className="adm-row">
            <h3>
              {d.method === "COD"
                ? "Thu hộ khi giao hàng"
                : d.method === "STRIPE"
                  ? "Stripe"
                  : d.method === "REPLACEMENT"
                    ? "Đổi hàng miễn phí"
                    : "Thanh toán"}
            </h3>
            <PaymentBadge {...d} />
          </div>
          <dl>
            <dt>Tiền hàng</dt>
            <dd>{money(d.subtotal)}</dd>
            <dt>Vận chuyển</dt>
            <dd>{money(d.shippingTotal)}</dd>
            <dt>Giảm giá</dt>
            <dd>−{money(d.discountTotal)}</dd>
            <dt>Thuế</dt>
            <dd>{money(d.taxTotal)}</dd>
            <dt>
              <b>Tổng tiền</b>
            </dt>
            <dd>{money(d.grandTotal)}</dd>
            {d.payment?.status === "PAID" && (
              <>
                <dt>Đã ghi nhận</dt>
                <dd>{money(d.payment.capturedAmount)}</dd>
              </>
            )}
            {d.settlementReference && (
              <>
                <dt>Mã đối soát</dt>
                <dd>{d.settlementReference}</dd>
              </>
            )}
          </dl>
        </section>
      </div>
      <div className="adm-scroll">
        <table>
          <caption className="text-left font-bold mb-2">
            Mặt hàng và phân bổ kho
          </caption>
          <thead>
            <tr>
              <th>Sản phẩm</th>
              <th>Số lượng</th>
              <th>Kho · Phân bổ</th>
              <th>Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            {d.orderItems.map((item, i) => (
              <tr key={i}>
                <td>
                  {item.productNameSnapshot}
                  <br />
                  <span className="adm-muted">
                    {item.skuSnapshot}
                    {item.serialUnits?.length ? (
                      <p>
                        {item.serialUnits
                          .map((unit) => unit.serialNumber)
                          .join(", ")}
                      </p>
                    ) : null}
                  </span>
                </td>
                <td>{item.quantity}</td>
                <td>
                  {item.stockReservations.length
                    ? item.stockReservations.map((r, index) => (
                        <p key={index}>
                          <b title={r.balance.warehouse.name}>
                            {r.balance.warehouse.code}
                          </b>{" "}
                          × {r.quantity} <Badge value={r.status} />
                        </p>
                      ))
                    : "—"}
                </td>
                <td>{money(item.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.shipments.map((s) => (
        <section key={s.number}>
          <div className="adm-row">
            <b>Kiện {s.number}</b>
            <Badge value={s.status} />
            {s.trackingNumber && (
              <span>
                {s.carrierCode} · {s.trackingNumber}
              </span>
            )}
          </div>
          {s.shippedAt && <p>Đã bàn giao · {date(s.shippedAt)}</p>}
          {s.deliveredAt && <p>Đã giao · {date(s.deliveredAt)}</p>}
          {s.shipmentEvents.length > 0 && (
            <details>
              <summary>Lịch sử vận chuyển ({s.shipmentEvents.length})</summary>
              <ol>
                {s.shipmentEvents.map((event, i) => (
                  <li className="adm-row" key={i}>
                    <time dateTime={event.occurredAt}>
                      {date(event.occurredAt)}
                    </time>
                    <Badge value={event.status} />
                    {event.description}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </section>
      ))}
      {permissions.includes("orders.fulfill") && (
        <GhnActions path={path} order={d} reload={reload} />
      )}
      {(d.method === "COD" ||
        d.method === "STRIPE" ||
        d.method === "REPLACEMENT") && (
        <Fulfillment
          path={path}
          order={d}
          permissions={permissions}
          reload={reload}
        />
      )}
      <section>
        <h3>Ghi chú nội bộ</h3>
        {d.orderNotes.map((n) => (
          <blockquote key={n.id}>
            {date(n.createdAt)} · {n.author?.email ?? "Hệ thống"}
            <p>{n.body}</p>
          </blockquote>
        ))}
        {!d.orderNotes.length && <p className="adm-muted">Chưa có ghi chú.</p>}
        {permissions.includes("orders.note") && (
          <Action
            label="Lưu ghi chú"
            submit={(f) =>
              api(path + "/notes", {
                method: "POST",
                body: Object.fromEntries(f),
              })
            }
            done={resource.reload}
          >
            <textarea
              aria-label="Nội dung ghi chú"
              name="body"
              required
              maxLength={3000}
            />
          </Action>
        )}
      </section>
    </div>
  );
}
function Destination({ address: a }: { address: Recipient }) {
  return (
    <address className="not-italic">
      <b>{a.recipientName}</b> · {a.phone}
      <p>
        {[a.line1, a.line2, a.locality, a.regionName]
          .filter(Boolean)
          .join(", ")}
      </p>
    </address>
  );
}
// A separate, allow-listed print surface keeps staff notes and other orders off the slip.
function PackingSlip({
  order,
  address,
}: {
  order: OrderDetail;
  address: Recipient;
}) {
  const shipment = order.shipments[0];
  return (
    <section className="adm-pack-slip" aria-hidden="true">
      <h1>RIGFORCE STORE · Phiếu đóng gói</h1>
      <p>
        Đơn {order.number} · Kiện {shipment.number} ·{" "}
        {order.express ? "Hỏa tốc" : "Tiêu chuẩn"}
      </p>
      {shipment.trackingNumber && (
        <p>
          Vận đơn {shipment.trackingNumber} · {shipment.carrierCode}
        </p>
      )}
      <Destination address={address} />
      <table>
        <thead>
          <tr>
            <th>SKU</th>
            <th>Mặt hàng</th>
            <th>Số lượng</th>
          </tr>
        </thead>
        <tbody>
          {order.orderItems.map((item, i) => (
            <tr key={i}>
              <td>{item.skuSnapshot}</td>
              <td>{item.productNameSnapshot}</td>
              <td>{item.quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>
        {order.method !== "COD" ? (
          "Không thu tiền khi giao"
        ) : (
          <>Thu hộ COD · {money(order.grandTotal)}</>
        )}
      </h2>
    </section>
  );
}

function ShippingRates() {
  const path = "/admin/store/shipping";
  const r = useApiResource<{
    standard: string;
    express: string;
    freeAbove: string;
    paused: boolean;
    updatedAt: string;
  }>(path);
  const rates = r.data;
  if (!rates) return <Status resource={r} />;
  return (
    <details className="mb-5">
      <summary>
        Phí giao hàng ·{" "}
        {rates.paused ? "Đang tạm dừng nhận COD" : "Cấu hình nhận COD"}
      </summary>
      <p className="adm-muted">
        Áp dụng cho báo giá mới. Từ ngưỡng miễn phí, giao nhanh chỉ tính phần
        chênh lệch giữa hai mức phí.
      </p>
      <Action
        label="Lưu cấu hình giao hàng"
        confirmText="Cập nhật phí vận chuyển và trạng thái tiếp nhận COD?"
        done={r.reload}
        submit={(f) =>
          api(path, {
            method: "PATCH",
            body: {
              standard: f.get("standard"),
              express: f.get("express"),
              freeAbove: f.get("freeAbove"),
              paused: f.has("paused"),
              updatedAt: rates.updatedAt,
            },
          })
        }
      >
        <div className="adm-grid">
          {(
            [
              ["standard", "Giao tiêu chuẩn (₫)"],
              ["express", "Giao nhanh (₫)"],
              ["freeAbove", "Miễn phí tiêu chuẩn từ (₫)"],
            ] as const
          ).map(([name, label]) => (
            <label key={name}>
              {label}
              <input
                required
                name={name}
                defaultValue={rates[name]}
                inputMode="numeric"
                maxLength={12}
                pattern="0|[1-9][0-9]{0,11}"
              />
            </label>
          ))}
        </div>
        <label className="adm-row">
          <input type="checkbox" name="paused" defaultChecked={rates.paused} />
          Tạm dừng nhận đơn COD mới
        </label>
        <p className="adm-muted">
          Đơn cũ vẫn xử lý được. Mở nhận đơn còn phụ thuộc cấu hình của trang
          bán hàng.
        </p>
      </Action>
    </details>
  );
}
