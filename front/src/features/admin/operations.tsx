"use client";
import { useState } from "react";
import { money } from "@/src/catalog/model";
import { api } from "@/src/catalog/api-client";
import { Action, Badge, date, useList } from "./common";
const base = "/admin/store/";
type Ticket = {
  id: string;
  number: string;
  subject: string;
  status: string;
  updatedAt: string;
  userId: string;
  user: { email: string };
  supportMessages: {
    id: string;
    authorId: string;
    body: string;
    createdAt: string;
  }[];
};
export function Tickets() {
  const r = useList<Ticket>(base + "tickets");
  return (
    <section className="adm-panel">
      {r.tools("Mã, chủ đề hoặc email", [
        "OPEN",
        "IN_PROGRESS",
        "WAITING_CUSTOMER",
        "RESOLVED",
        "CLOSED",
      ])}
      {r.rows.map((t) => (
        <details key={t.id}>
          <summary>
            {t.number} · {t.subject} <Badge value={t.status} />
          </summary>
          <p>{t.user.email}</p>
          {t.supportMessages.map((m) => (
            <blockquote key={m.id}>
              <b>{m.authorId === t.userId ? "Khách hàng" : "Nhân viên"}</b> ·{" "}
              {date(m.createdAt)}
              <p>{m.body}</p>
            </blockquote>
          ))}
          {t.status !== "CLOSED" && (
            <Action
              label="Gửi phản hồi"
              confirmText="Lưu phản hồi để khách xem trong yêu cầu hỗ trợ?"
              done={r.reload}
              submit={(f) =>
                api(base + "tickets/" + t.id + "/replies", {
                  method: "POST",
                  body: { ...Object.fromEntries(f), updatedAt: t.updatedAt },
                })
              }
            >
              <label>
                Phản hồi cho khách
                <textarea required name="body" maxLength={3000} />
              </label>
              <label>
                Trạng thái sau khi gửi
                <select name="status">
                  <option value="IN_PROGRESS">Đang hỗ trợ</option>
                  <option value="RESOLVED">Đã giải quyết</option>
                  <option value="CLOSED">Đóng vĩnh viễn</option>
                </select>
              </label>
            </Action>
          )}
        </details>
      ))}
      {r.footer}
    </section>
  );
}
type Coupon = {
  id: string;
  code: string;
  status: string;
  expiresAt: string | null;
  promotion: {
    name: string;
    type: string;
    percentBps: number;
    fixedAmount: string;
    minSubtotal: string | null;
    endsAt: string;
    globalLimit: number | null;
  };
  _count: { promotionRedemptions: number };
};
export function Coupons() {
  const r = useList<Coupon>(base + "coupons");
  const [kind, set] = useState("PERCENT");
  return (
    <>
      <section className="adm-panel">
        <details>
          <summary>Tạo mã giảm giá</summary>
          <p className="adm-muted">
            Áp dụng ngay cho toàn giỏ hàng, mỗi tài khoản một lượt. Thời hạn
            theo giờ trên thiết bị.
          </p>
          <Action
            label="Kích hoạt mã"
            confirmText="Kích hoạt mã giảm giá này?"
            done={() => {
              set("PERCENT");
              r.reload();
            }}
            submit={(f) =>
              api(base + "coupons", {
                method: "POST",
                body: {
                  code: String(f.get("code")).toUpperCase(),
                  name: f.get("name"),
                  type: kind,
                  amount: Number(f.get("amount")),
                  minimum: Number(f.get("minimum")),
                  limit: Number(f.get("limit")),
                  endsAt: new Date(String(f.get("end"))).toISOString(),
                },
              })
            }
          >
            <div className="adm-grid">
              <label>
                Mã ưu đãi
                <input
                  name="code"
                  required
                  pattern="[a-zA-Z0-9_\-]{3,48}"
                  placeholder="WELCOME10"
                />
              </label>
              <label>
                Tên chương trình
                <input name="name" maxLength={150} required />
              </label>
              <label>
                Hình thức
                <select value={kind} onChange={(e) => set(e.target.value)}>
                  <option value="PERCENT">Phần trăm</option>
                  <option value="FIXED">Số tiền cố định</option>
                </select>
              </label>
              <label>
                Mức giảm ({kind === "PERCENT" ? "%" : "₫"})
                <input
                  type="number"
                  name="amount"
                  required
                  min={1}
                  max={kind === "PERCENT" ? 100 : 1000000000}
                />
              </label>
              <label>
                Đơn tối thiểu (₫)
                <input
                  name="minimum"
                  type="number"
                  min={0}
                  max={1000000000}
                  required
                  defaultValue={0}
                />
              </label>
              <label>
                Tổng lượt dùng
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  name="limit"
                  defaultValue={100}
                  required
                />
              </label>
              <label>
                Hết hạn
                <input type="datetime-local" name="end" required />
              </label>
            </div>
          </Action>
        </details>
      </section>
      <section className="adm-panel">
        {r.tools("Tìm mã giảm giá", ["ACTIVE", "DISABLED"])}
        {r.rows.map((c) => {
          const p = c.promotion,
            active = c.status === "ACTIVE";
          return (
            <article className="adm-record" key={c.id}>
              <div className="adm-row">
                <b>{c.code}</b>
                <Badge value={c.status} />
                {p.name}
                <b>
                  {p.type === "PERCENT"
                    ? p.percentBps / 100 + "%"
                    : p.fixedAmount
                      ? money(p.fixedAmount)
                      : p.type}
                </b>
              </div>
              <p>
                Từ {money(p.minSubtotal ?? "0")} ·{" "}
                {c._count.promotionRedemptions} / {p.globalLimit ?? "∞"} lượt ·
                Đến {date(c.expiresAt ?? p.endsAt)}
              </p>
              <Action
                label={active ? "Tắt mã" : "Bật lại"}
                confirmText={"Đổi trạng thái mã " + c.code + "?"}
                submit={() =>
                  api(base + "coupons/" + c.id, {
                    method: "PATCH",
                    body: { status: active ? "DISABLED" : "ACTIVE" },
                  })
                }
                done={r.reload}
              />
            </article>
          );
        })}
        {r.footer}
      </section>
    </>
  );
}
export function Audit() {
  const r = useList<{
    id: string;
    createdAt: string;
    actor: { email: string } | null;
    actorType: string;
    action: string;
    entityType: string;
    entityId: string;
  }>(base + "audit", "", 25);
  return (
    <section className="adm-panel">
      {r.tools("Hành động, mã hoặc email")}
      <div className="adm-scroll">
        <table>
          <thead>
            <tr>
              <th>Thời điểm</th>
              <th>Người thực hiện</th>
              <th>Hành động</th>
              <th>Đối tượng</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((a) => (
              <tr key={a.id}>
                <td>{date(a.createdAt)}</td>
                <td>{a.actor?.email ?? a.actorType}</td>
                <td>{a.action}</td>
                <td>
                  {a.entityType} · {a.entityId}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.footer}
    </section>
  );
}

export function Reviews() {
  const r = useList<{
    id: string;
    product: { name: string };
    title: string | null;
    rating: number;
    status: string;
    body: string;
    updatedAt: string;
    createdAt: string;
  }>(base + "reviews");
  return (
    <section className="adm-panel">
      {r.tools("Sản phẩm hoặc nội dung", [
        "PENDING",
        "PUBLISHED",
        "REJECTED",
        "HIDDEN",
      ])}
      {r.rows.map((review) => (
        <article key={review.id} className="adm-record">
          <div className="adm-row">
            <b>{review.product.name}</b>
            <span>{review.rating}/5 ★</span>
            <Badge value={review.status} />
            <span>{date(review.createdAt)}</span>
          </div>
          <blockquote>
            {review.title && <b>{review.title}</b>}
            <p>{review.body}</p>
          </blockquote>
          <div className="adm-row">
            {(review.status === "PUBLISHED"
              ? ["HIDDEN"]
              : review.status === "PENDING"
                ? ["PUBLISHED", "REJECTED"]
                : ["PUBLISHED"]
            ).map((status) => {
              const label =
                status === "PUBLISHED"
                  ? "Đăng công khai"
                  : status === "HIDDEN"
                    ? "Ẩn đánh giá"
                    : "Từ chối";
              return (
                <Action
                  key={status}
                  label={label}
                  confirmText={label + " đánh giá này?"}
                  done={r.reload}
                  submit={() =>
                    api(base + "reviews/" + review.id, {
                      method: "PATCH",
                      body: { status, updatedAt: review.updatedAt },
                    })
                  }
                />
              );
            })}
          </div>
        </article>
      ))}
      {r.footer}
    </section>
  );
}
