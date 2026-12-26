"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "@/src/catalog/api-client";
import { money } from "@/src/catalog/model";
import { useApiResource } from "@/src/hooks/use-api-resource";
import type { Order } from "@/src/providers/shop-provider";

const path = "/me/after-sales";
const labels: Record<string, string> = {
  OPEN: "Đã tiếp nhận",
  REQUESTED: "Đã gửi yêu cầu",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
  RECEIVED: "Đã nhận hàng",
  REPAIRING: "Đang sửa",
  RESOLVED: "Đã sửa xong",
  INSPECTED: "Đã kiểm tra hàng",
  CLOSED: "Đã hoàn tất",
  PROCESSING: "Đang xử lý hoàn tiền",
  SUCCEEDED: "Đã hoàn tiền",
  FAILED: "Đang cần kiểm tra",
};
type Timeline = { toStatus: string; note: string | null; createdAt: string };
type Case = {
  id: string;
  number: string;
  status: string;
  reason?: string;
  issue?: string;
  warrantyEvents?: Timeline[];
  resolution?: string;
  orderLinks?: {
    targetOrder: { id: string; number: string; status: string };
  }[];
  refunds?: { id: string; amount: string; status: string }[];
};

export function AfterSalesList() {
  const resource = useApiResource<{ warranties: Case[]; returns: Case[] }>(
    path,
  );
  return (
    <section className="rf-panel grid gap-4 rounded-xl border bg-white p-6">
      <h1>Bảo hành & đổi trả</h1>
      <p>Gửi yêu cầu từ chi tiết đơn đã giao.</p>
      <Link href="/account/orders" className="underline">
        Xem đơn hàng
      </Link>
      <button
        type="button"
        onClick={resource.reload}
        className="justify-self-start underline"
      >
        Cập nhật trạng thái
      </button>
      {resource.error && <p role="alert">{resource.error}</p>}
      {resource.loading && <p role="status">Đang tải yêu cầu…</p>}
      {resource.data &&
        [
          ["Bảo hành", resource.data.warranties],
          ["Trả hàng", resource.data.returns],
        ].map(
          ([title, cases]) =>
            typeof title === "string" &&
            typeof cases !== "string" && (
              <section key={title} className="grid gap-3">
                <h2>{title}</h2>
                {cases.length === 0 && <p>Chưa có yêu cầu.</p>}
                {cases.map((entry) => (
                  <article key={entry.id} className="rounded border p-3">
                    <b className="break-all">{entry.number}</b>
                    <p>{labels[entry.status] ?? entry.status}</p>
                    <p>
                      {entry.issue ?? entry.reason}
                      {entry.resolution === "REPLACEMENT" &&
                        " · Đổi hàng cùng SKU"}
                    </p>
                    {entry.warrantyEvents?.map((event) => (
                      <p key={event.createdAt}>
                        {labels[event.toStatus]} ·{" "}
                        {new Date(event.createdAt).toLocaleDateString("vi-VN")}{" "}
                        {event.note}
                      </p>
                    ))}
                    {entry.orderLinks?.map(({ targetOrder }) => (
                      <p key={targetOrder.id}>
                        <Link href={"/account/orders/" + targetOrder.id}>
                          Đơn đổi hàng {targetOrder.number}
                        </Link>
                      </p>
                    ))}
                    {entry.refunds?.map((refund) => (
                      <p key={refund.id}>
                        {money(refund.amount)} ·{" "}
                        {labels[refund.status] ?? refund.status}
                      </p>
                    ))}
                  </article>
                ))}
              </section>
            ),
        )}
    </section>
  );
}

export function RequestAfterSales({ order }: { order: Order }) {
  const [itemId, setItem] = useState(order.lines[0]?.id ?? "");
  const [kind, setKind] = useState<"returns" | "warranty">("returns");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const item = order.lines.find((line) => line.id === itemId);
  const serials = item?.serials ?? [];
  const eligibleWarranty = serials.some((unit) => unit.warrantyEnd);
  const mode = kind === "warranty" && !eligibleWarranty ? "returns" : kind;
  const canReturn = order.canRequestReturn === true;
  return (
    <details className="my-5 rounded border p-4">
      <summary>Yêu cầu bảo hành hoặc trả hàng</summary>
      <p className="my-3">
        <Link href="/account/after-sales" className="underline">
          Xem yêu cầu đã gửi
        </Link>
      </p>
      <form
        className="grid gap-3"
        aria-busy={busy}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget;
          const data = new FormData(form);
          setBusy(true);
          setStatus("");
          try {
            const result = await api<{ number: string }>(path + "/" + mode, {
              method: "POST",
              body: {
                itemId,
                serialId: data.get("serialId") || undefined,
                reason: data.get("reason"),
                ...(mode === "returns"
                  ? {
                      quantity: Number(data.get("quantity") ?? 1),
                      resolution: data.get("resolution"),
                    }
                  : {}),
              },
            });
            setStatus("Đã gửi " + result.number);
            form.reset();
          } catch (error) {
            setStatus(
              error instanceof Error ? error.message : "Chưa gửi được yêu cầu.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="grid">
          Sản phẩm
          <select
            className="rounded border p-2"
            required
            value={itemId}
            onChange={(e) => setItem(e.target.value)}
          >
            {order.lines.map((line) => (
              <option key={line.id} value={line.id}>
                {line.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid">
          Yêu cầu
          <select
            className="rounded border p-2"
            value={mode}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="returns">Đổi hoặc trả hàng</option>
            {eligibleWarranty && (
              <option value="warranty">Bảo hành theo serial</option>
            )}
          </select>
        </label>
        {serials.length > 0 && (
          <label className="grid">
            Serial
            <select
              className="rounded border p-2"
              name="serialId"
              required
              key={itemId}
            >
              {serials.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.serialNumber}
                </option>
              ))}
            </select>
          </label>
        )}
        {mode === "returns" && serials.length === 0 && (
          <label className="grid">
            Số lượng
            <input
              className="rounded border p-2"
              type="number"
              name="quantity"
              min={1}
              max={item?.quantity}
              defaultValue={1}
              required
            />
          </label>
        )}
        {mode === "returns" && !canReturn && (
          <p>
            Trả hàng áp dụng cho đơn hoàn tất trong vòng 14 ngày từ lúc giao.
          </p>
        )}
        {mode === "returns" && (
          <label className="grid">
            Cách xử lý
            <select name="resolution" className="rounded border p-2">
              <option value="REFUND">Trả hàng và hoàn tiền</option>
              <option value="REPLACEMENT">Đổi hàng cùng SKU</option>
            </select>
          </label>
        )}
        <label className="grid">
          Mô tả tình trạng
          <textarea
            className="rounded border p-2"
            name="reason"
            rows={3}
            required
            maxLength={1000}
          />
        </label>
        <button
          disabled={busy || (mode === "returns" && !canReturn)}
          className="justify-self-start rounded bg-rf-green px-4 py-2 text-white disabled:opacity-50"
        >
          {busy ? "Đang gửi…" : "Gửi yêu cầu"}
        </button>
        {status && <p role="status">{status}</p>}
      </form>
    </details>
  );
}
