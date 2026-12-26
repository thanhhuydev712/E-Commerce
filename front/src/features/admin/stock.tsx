"use client";
import { SerialInventory } from "./phase4";
import { useState, useRef } from "react";
import { api } from "@/src/catalog/api-client";
import { useApiResource } from "@/src/hooks/use-api-resource";
import { Action, Status, date, useList } from "./common";
type Warehouse = { id: string; name: string; code: string; status: string };
type Variant = {
  id: string;
  sku: string;
  name: string | null;
  product: { name: string };
  trackSerial: boolean;
};
type Balance = {
  id: string;
  warehouseId: string;
  variantId: string;
  variant: Variant;
  version: number;
  onHand: number;
  reserved: number;
  unavailable: number;
  available: number;
};
type Movement = {
  id: string;
  balance: { variant: { sku: string }; warehouseId: string };
  occurredAt: string;
  kind: string;
  reason: string | null;
  onHandDelta: number;
  reservedDelta: number;
  unavailableDelta: number;
};
const base = "/admin/inventory/";
const movementLabels: Record<string, string> = {
  ADJUST: "Điều chỉnh",
  RESERVE: "Giữ hàng",
  RELEASE: "Giải phóng",
  SHIP: "Xuất giao",
  RETURN: "Nhận hàng hoàn",
  RESTORE: "Mở bán lại",
  RECEIPT: "Nhập kho",
  QUARANTINE: "Tạm ngưng bán / mở lại",
  OPENING: "Tồn đầu kỳ",
};
const change = (n: number) => (n > 0 ? "+" + n : String(n));

type BalanceMovement = Omit<Movement, "balance" | "id"> & {
  actor: { email: string } | null;
};
function BalanceHistory({
  row,
  warehouse,
  close,
}: {
  row: Balance;
  warehouse?: string;
  close: () => void;
}) {
  const history = useApiResource<BalanceMovement[]>(
    "/admin/store/balances/" + row.id + "/movements",
  );
  return (
    <section className="adm-panel">
      <div className="adm-row justify-between">
        <h2>
          {warehouse} · {row.variant.sku}
        </h2>
        <button onClick={close}>Đóng lịch sử</button>
      </div>
      <p>
        {row.variant.product.name}
        {row.variant.name ? " · " + row.variant.name : ""}
      </p>
      <p className="adm-muted">
        Tối đa 50 biến động gần nhất tại kho này. Dấu cộng là tăng, dấu trừ là
        giảm.
      </p>
      <Status resource={history} />
      {history.data?.length === 0 && <p>Chưa có biến động.</p>}
      {history.data && history.data.length > 0 && (
        <div className="adm-scroll">
          <table>
            <thead>
              <tr>
                <th>Thời điểm</th>
                <th>Loại</th>
                <th>Thực tế</th>
                <th>Giữ chỗ</th>
                <th>Tạm ngưng bán</th>
                <th>Người thực hiện</th>
                <th>Lý do</th>
              </tr>
            </thead>
            <tbody>
              {history.data.map((m, i) => (
                <tr key={i}>
                  <td>{date(m.occurredAt)}</td>
                  <td>{movementLabels[m.kind] ?? m.kind}</td>
                  <td>{change(m.onHandDelta)}</td>
                  <td>{change(m.reservedDelta)}</td>
                  <td>{change(m.unavailableDelta)}</td>
                  <td>{m.actor?.email ?? "Hệ thống"}</td>
                  <td>{m.reason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
function Adjustment({
  variant,
  warehouse,
  done,
}: {
  variant: Variant;
  warehouse: Warehouse;
  done: () => void;
}) {
  const r = useApiResource<{ items: Balance[] }>(
    base + "balances?warehouseId=" + warehouse.id + "&variantId=" + variant.id,
  );
  const row = r.data?.items[0],
    attempt = useRef({ key: "", payload: "" });
  const [delta, setDelta] = useState("");
  const [kind, choose] = useState("ADJUST");
  const blocked = kind === "QUARANTINE" || kind === "RESTORE";
  const next = (row?.onHand ?? 0) + (blocked ? 0 : Number(delta));
  const unavailable =
    (row?.unavailable ?? 0) +
    (kind === "QUARANTINE"
      ? Number(delta)
      : kind === "RESTORE"
        ? -Number(delta)
        : 0);
  const free = next - unavailable - (row?.reserved ?? 0);
  return (
    <div className="adm-panel">
      <h2>
        {variant.sku} · {warehouse.name}
      </h2>
      <Status resource={r} />
      {r.data && (
        <>
          <p>
            Thực tế {row?.onHand ?? 0} → <b>{next}</b> · Khả dụng sau điều chỉnh{" "}
            {free} · Tạm ngưng bán {row?.unavailable ?? 0} →{" "}
            <b>{unavailable}</b>
          </p>
          <Action
            label="Ghi nhận điều chỉnh"
            disabled={
              !Number(delta) ||
              free < 0 ||
              unavailable < 0 ||
              (kind !== "ADJUST" && Number(delta) < 0)
            }
            confirmText={
              movementLabels[kind] +
              " · " +
              variant.sku +
              " tại " +
              warehouse.code +
              " từ " +
              (row?.onHand ?? 0) +
              " thành " +
              next +
              " · Khả dụng còn " +
              free +
              "?"
            }
            done={done}
            submit={async (f) => {
              const body = {
                variantId: variant.id,
                warehouseId: warehouse.id,
                expectedVersion: row?.version ?? 0,
                reason: String(f.get("reason")).trim(),
                delta: Number(delta),
                kind,
              };
              const payload = JSON.stringify(body);
              if (attempt.current.payload !== payload)
                attempt.current = { key: crypto.randomUUID(), payload };
              await api(base + "adjustments", {
                method: "POST",
                key: attempt.current.key,
                body,
              });
            }}
          >
            <div className="adm-grid">
              <label>
                Nghiệp vụ
                <select
                  value={kind}
                  onChange={(e) => {
                    choose(e.target.value);
                    setDelta("");
                  }}
                >
                  <option value="ADJUST">Điều chỉnh sau kiểm kê</option>
                  <option value="RECEIPT">Nhập kho</option>
                  <option value="QUARANTINE">Tạm ngưng bán để kiểm tra</option>
                  <option value="RESTORE">Mở bán lại sau kiểm tra</option>
                </select>
              </label>
              <label>
                {kind === "ADJUST"
                  ? "Số lượng tăng (+) hoặc giảm (−)"
                  : "Số lượng"}
                <input
                  type="number"
                  step="1"
                  min={kind === "ADJUST" ? -(row?.available ?? 0) : 1}
                  max={
                    blocked
                      ? kind === "RESTORE"
                        ? (row?.unavailable ?? 0)
                        : (row?.available ?? 0)
                      : 2147483647 - (row?.onHand ?? 0)
                  }
                  required
                  value={delta}
                  onChange={(e) => setDelta(e.target.value)}
                />
              </label>
              <label>
                Lý do
                <input name="reason" minLength={3} maxLength={1000} required />
              </label>
            </div>
          </Action>
          {free < 0 && (
            <p className="adm-error">Không được giảm quá số lượng khả dụng.</p>
          )}
          <button onClick={r.reload}>Kiểm tra lại số dư</button>
        </>
      )}
    </div>
  );
}
export function Stock({
  adjust,
  serial = false,
}: {
  adjust: boolean;
  serial?: boolean;
}) {
  const warehouses = useApiResource<Warehouse[]>(base + "warehouses");
  const [id, choose] = useState(""),
    [version, refresh] = useState(0);
  const warehouse = warehouses.data?.find((w) => w.id === id);
  return (
    <>
      <section className="adm-panel">
        <Status resource={warehouses} />
        <div className="adm-row">
          <label>
            Kho đang xem
            <select value={id} onChange={(e) => choose(e.target.value)}>
              <option value="">Tất cả kho</option>
              {warehouses.data?.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {adjust && (
          <details>
            <summary>Thêm kho</summary>
            <Action
              label="Tạo kho"
              submit={async (f) => {
                const w = await api<Warehouse>(base + "warehouses", {
                  method: "POST",
                  body: Object.fromEntries(f),
                });
                choose(w.id);
                warehouses.reload();
              }}
            >
              <div className="adm-grid">
                <label>
                  Mã kho
                  <input name="code" required pattern="[a-zA-Z0-9_\-]{1,64}" />
                </label>
                <label>
                  Tên kho
                  <input name="name" required maxLength={150} />
                </label>
              </div>
              <label>
                Địa chỉ
                <input name="address" required maxLength={500} />
              </label>
            </Action>
          </details>
        )}
      </section>
      {warehouses.data && (
        <StockData
          key={id + version}
          warehouses={warehouses.data}
          warehouse={warehouse}
          adjust={adjust}
          serial={serial}
          done={() => refresh(version + 1)}
        />
      )}
    </>
  );
}
function StockData({
  warehouses,
  warehouse,
  adjust,
  serial,
  done,
}: {
  warehouses: Warehouse[];
  warehouse?: Warehouse;
  adjust: boolean;
  serial: boolean;
  done: () => void;
}) {
  const variants = useList<Variant>("/admin/store/variants", "", 8);
  const [variant, pick] = useState<Variant>();
  const filter =
    (warehouse ? "&warehouseId=" + warehouse.id : "") +
    (variant ? "&variantId=" + variant.id : "");
  const name = (id: string) => warehouses.find((w) => w.id === id)?.code;
  return (
    <>
      <section className="adm-panel">
        <h2>Tìm mã hàng</h2>
        {variants.tools("Tên sản phẩm hoặc SKU")}
        <div className="adm-row">
          {variants.rows.map((v) => (
            <button
              key={v.id}
              aria-pressed={variant?.id === v.id}
              title={v.product.name}
              onClick={() => pick(v)}
            >
              {v.sku}
            </button>
          ))}
        </div>
        {variants.footer}
        {variant && (
          <div className="adm-row">
            <b>
              {variant.product.name} · {variant.sku}
            </b>
            <button onClick={() => pick(undefined)}>Bỏ lọc SKU</button>
          </div>
        )}
        {adjust && (
          <p className="adm-muted">
            {variant?.trackSerial
              ? "Hàng theo serial cần quy trình nhập riêng."
              : "Chọn một kho và mã hàng để nhập hoặc điều chỉnh tồn."}
          </p>
        )}
      </section>
      {adjust &&
        warehouse?.status === "ACTIVE" &&
        variant &&
        !variant.trackSerial && (
          <Adjustment
            key={variant.id}
            variant={variant}
            warehouse={warehouse}
            done={done}
          />
        )}
      {warehouse && variant && (variant.trackSerial || serial) && (
        <SerialInventory
          key={warehouse.id + variant.id}
          variantId={variant.id}
          warehouseId={warehouse.id}
          receive={serial && warehouse.status === "ACTIVE"}
          refresh={done}
        />
      )}
      <Ledger key={filter} filter={filter} name={name} />
    </>
  );
}
function Ledger({
  filter,
  name,
}: {
  filter: string;
  name: (id: string) => string | undefined;
}) {
  const [selected, setSelected] = useState("");
  const balances = useList<Balance>(base + "balances", filter),
    moves = useList<Movement>(base + "movements", filter);
  const row = balances.rows.find((b) => b.id === selected);
  return (
    <>
      <section className="adm-panel">
        <h2>Số dư tồn kho</h2>
        <div className="adm-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "Kho",
                  "SKU",
                  "Thực tế",
                  "Giữ chỗ",
                  "Tạm ngưng bán",
                  "Khả dụng",
                  "Biến động",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {balances.rows.map((b) => (
                <tr key={b.id}>
                  <td>{name(b.warehouseId)}</td>
                  <td>{b.variant.sku}</td>
                  <td>{b.onHand}</td>
                  <td>{b.reserved}</td>
                  <td>{b.unavailable}</td>
                  <td>
                    <b>{b.available}</b>
                  </td>
                  <td>
                    <button
                      aria-expanded={b.id === selected}
                      onClick={() => setSelected(b.id === selected ? "" : b.id)}
                    >
                      Lịch sử
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {balances.footer}
      </section>
      {row && (
        <BalanceHistory
          key={row.id}
          row={row}
          warehouse={name(row.warehouseId)}
          close={() => setSelected("")}
        />
      )}
      <section className="adm-panel">
        <h2>Lịch sử biến động</h2>
        <div className="adm-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "Thời điểm",
                  "Kho",
                  "SKU",
                  "Loại",
                  "Thực tế",
                  "Giữ chỗ",
                  "Tạm ngưng bán",
                  "Lý do",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {moves.rows.map((m) => (
                <tr key={m.id}>
                  <td>{date(m.occurredAt)}</td>
                  <td>{name(m.balance.warehouseId)}</td>
                  <td>{m.balance.variant.sku}</td>
                  <td>{movementLabels[m.kind] ?? m.kind}</td>
                  <td>{change(m.onHandDelta)}</td>
                  <td>{change(m.reservedDelta)}</td>
                  <td>{change(m.unavailableDelta)}</td>
                  <td>{m.reason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {moves.footer}
      </section>
    </>
  );
}
