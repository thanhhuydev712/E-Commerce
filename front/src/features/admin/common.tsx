"use client";
import { useState, useRef, type ReactNode, type FormEvent } from "react";
import { useApiResource } from "@/src/hooks/use-api-resource";
import { useShop } from "@/src/providers/shop-provider";
export const date = (s: string) =>
  new Date(s).toLocaleString("vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  });
export const labels: Record<string, string> = {
  PENDING: "Chờ duyệt",
  PUBLISHED: "Đã đăng",
  REJECTED: "Đã từ chối",
  HIDDEN: "Đã ẩn",
  OPEN: "Mới",
  IN_PROGRESS: "Đang hỗ trợ",
  RESOLVED: "Đã giải quyết",
  CLOSED: "Đã đóng",
  WAITING_CUSTOMER: "Chờ khách",
  PENDING_PAYMENT: "Chờ thanh toán",
  CONFIRMED: "Đã xác nhận",
  PROCESSING: "Đang xử lý",
  READY: "Đã đóng gói",
  SHIPPED: "Đang giao",
  FAILED: "Giao thất bại",
  RETURNED: "Đã nhận hàng hoàn",
  DELIVERED: "Đã giao",
  AWAITING_COD: "Chờ đối soát COD",
  SETTLED: "Đã đối soát",
  COMMITTED: "Đã giữ hàng",
  CONSUMED: "Đã xuất",
  RELEASED: "Đã giải phóng",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã hủy",
  EXPIRED: "Hết hạn",
  ACTIVE: "Hoạt động",
  ARCHIVED: "Lưu trữ",
  LOCKED: "Bị khóa",
  DISABLED: "Đã tắt",
  UNPAID: "Chưa trả",
  PAID: "Đã trả",
  CAPTURED: "Đã thu",
  REFUNDED: "Đã hoàn",
};
export function Badge({ value }: { value: string }) {
  return (
    <span className="adm-badge" data-state={value}>
      {labels[value] ?? value}
    </span>
  );
}
export function Status({
  resource,
}: {
  resource: { loading: boolean; error: string; reload: () => void };
}) {
  return resource.loading ? (
    <p role="status">Đang tải…</p>
  ) : resource.error ? (
    <p className="adm-error" role="alert">
      {resource.error} <button onClick={resource.reload}>Thử lại</button>
    </p>
  ) : null;
}
export function Action({
  children,
  submit,
  label,
  confirmText,
  done,
  disabled = false,
  success = "Đã lưu thay đổi",
}: {
  children?: ReactNode;
  submit: (data: FormData) => Promise<unknown>;
  label: string;
  confirmText?: string;
  done?: () => void;
  disabled?: boolean;
  success?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    lock = useRef(false);
  const { notify } = useShop();
  async function run(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (
      lock.current ||
      disabled ||
      (confirmText && !window.confirm(confirmText))
    )
      return;
    const form = e.currentTarget;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await submit(new FormData(form));
      form.reset();
      if (success) notify(success);
      done?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được thay đổi");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="adm-action" onSubmit={run}>
      <fieldset disabled={busy}>
        {children}
        <button className="adm-primary" disabled={disabled || busy}>
          {busy ? "Đang lưu…" : label}
        </button>
      </fieldset>
      {error && (
        <p className="adm-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
export function useList<T>(base: string, filter = "", size = 12) {
  const [page, setPage] = useState(1),
    [q, setQ] = useState(""),
    [status, setStatus] = useState("");
  const url = new URLSearchParams({ page: String(page), limit: String(size) });
  if (q) url.set("q", q);
  if (status) url.set("status", status);
  const r = useApiResource<{ items: T[]; total: number }>(
    base + "?" + url + filter,
  );
  const total = r.data?.total ?? 0;
  const tools = (placeholder: string, options: string[] = []) => (
    <form
      className="adm-row"
      onSubmit={(e) => {
        e.preventDefault();
        setQ(String(new FormData(e.currentTarget).get("query")).trim());
        setPage(1);
      }}
    >
      <input
        type="search"
        name="query"
        aria-label={placeholder}
        placeholder={placeholder}
        maxLength={150}
        defaultValue={q}
      />
      {options.length > 0 && (
        <select
          aria-label="Lọc trạng thái"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">Tất cả trạng thái</option>
          {options.map((k) => (
            <option key={k} value={k}>
              {labels[k] ?? k}
            </option>
          ))}
        </select>
      )}
      <button>Tìm kiếm</button>
      <button type="button" onClick={r.reload}>
        Tải lại
      </button>
    </form>
  );
  const footer = (
    <>
      <Status resource={r} />
      {r.data && (
        <div className="adm-row adm-foot">
          <span>{total ? total + " kết quả" : "Không có dữ liệu phù hợp"}</span>
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Trước
          </button>
          <span>
            {page} / {Math.max(1, Math.ceil(total / size))}
          </span>
          <button
            disabled={page * size >= total}
            onClick={() => setPage(page + 1)}
          >
            Sau
          </button>
        </div>
      )}
    </>
  );
  return { ...r, setPage, rows: r.data?.items ?? [], tools, footer };
}
