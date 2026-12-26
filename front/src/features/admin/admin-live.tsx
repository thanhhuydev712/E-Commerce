"use client";
import { useState } from "react";
import {
  LayoutDashboard,
  Boxes,
  Warehouse,
  ReceiptText,
  Users,
  ShieldCheck,
  TicketPercent,
  MessagesSquare,
  Star,
  History,
  LogOut,
  RefreshCw,
  ArrowUpRight,
} from "lucide-react";
import Link from "next/link";
import { useShop, type User } from "@/src/providers/shop-provider";
import { useApiResource } from "@/src/hooks/use-api-resource";
import { money } from "@/src/catalog/model";
import { api } from "@/src/catalog/api-client";
import { Action, Badge, Status } from "./common";
import { Catalog } from "./catalog";
import { Stock } from "./stock";
import { Accounts, Roles } from "./people";
import { Coupons, Tickets, Audit, Reviews } from "./operations";
import { AfterSalesDesk } from "./phase4";
import { Orders } from "./orders";
import "./admin.css";
const tabs = [
  ["store.read", "Tổng quan", LayoutDashboard],
  ["catalog.read", "Sản phẩm", Boxes],
  ["inventory.read", "Kho hàng", Warehouse],
  ["orders.read", "Đơn hàng", ReceiptText],
  ["offers.manage", "Khuyến mãi", TicketPercent],
  ["accounts.read", "Tài khoản", Users],
  ["support.manage", "Hỗ trợ", MessagesSquare],
  ["reviews.manage", "Đánh giá", Star],
  ["access.read", "Phân quyền", ShieldCheck],
  ["audit.read", "Nhật ký", History],
  ["warranty.manage", "Bảo hành", ShieldCheck],
  ["returns.manage", "Đổi trả", Boxes],
  ["refunds.manage", "Hoàn tiền", ReceiptText],
] as const;
export function AdminOverview() {
  const shop = useShop();
  if (shop.readOnlyPreview && !shop.staffPortal)
    return (
      <main className="adm adm-login">
        <h1>Quản trị chưa được mở</h1>
        <Link href="/">Về cửa hàng</Link>
      </main>
    );
  if (!shop.ready) return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (!shop.user)
    return (
      <main className="adm adm-login">
        <section className="adm-panel">
          <small>RIGFORCE STORE</small>
          <h1>Đăng nhập quản trị</h1>
          <Action
            label="Đăng nhập"
            success=""
            submit={(f) =>
              shop.login({
                email: String(f.get("email")).trim(),
                password: String(f.get("password")),
              })
            }
          >
            <label>
              Email nhân viên
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Mật khẩu
              <input
                type="password"
                autoComplete="current-password"
                name="password"
                required
              />
            </label>
          </Action>
        </section>
      </main>
    );
  return <Workspace key={shop.user.id} user={shop.user} />;
}
function Workspace({ user }: { user: User }) {
  const shop = useShop();
  const visible = tabs.filter(([permission]) =>
    user.permissions.includes(permission),
  );
  const [current, set] = useState<string>(""),
    [rev, refresh] = useState(0);
  const tab = visible.find(([p]) => p === current) ?? visible[0];
  if (!tab)
    return (
      <main className="adm adm-login">
        <h1>Bạn không có quyền quản trị</h1>
        <button onClick={() => void shop.logout()}>Đăng xuất</button>
      </main>
    );
  const can = (permission: string) => user.permissions.includes(permission);
  const admin = can("access.manage") && user.roleCodes.includes("ADMIN");
  return (
    <div className="adm adm-shell">
      <aside>
        <div className="adm-brand">
          <b>
            RIG<span>FORCE</span>
          </b>
          <small>QUẢN TRỊ CỬA HÀNG</small>
        </div>
        <nav aria-label="Quản trị">
          {visible.map(([p, label, Icon]) => (
            <button
              key={p}
              aria-current={tab[0] === p ? "page" : undefined}
              onClick={() => set(p)}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>
        {!shop.staffPortal && (
          <Link href="/">
            Xem cửa hàng <ArrowUpRight size={16} />
          </Link>
        )}
      </aside>
      <main>
        <header>
          <div>
            <small>RIGFORCE STORE</small>
            <h1>{tab[1]}</h1>
          </div>
          <div className="adm-row">
            <span>{user.email}</span>
            <button
              title="Tải lại dữ liệu"
              aria-label="Tải lại dữ liệu"
              onClick={() => refresh(rev + 1)}
            >
              <RefreshCw size={16} />
            </button>
            <button onClick={() => void shop.logout()}>
              <LogOut size={16} /> Đăng xuất
            </button>
          </div>
        </header>
        <div className="adm-stack" key={tab[0] + rev}>
          {tab[0] === "store.read" && <Dashboard />}
          {tab[0] === "catalog.read" && (
            <Catalog permissions={user.permissions} notify={shop.notify} />
          )}
          {tab[0] === "inventory.read" && (
            <Stock
              adjust={can("inventory.adjust")}
              serial={can("inventory.serial")}
            />
          )}
          {tab[0] === "accounts.read" && (
            <Accounts user={user} grant={admin && can("access.read")} />
          )}
          {tab[0] === "access.read" && <Roles manage={admin} />}
          {tab[0] === "orders.read" && (
            <Orders permissions={user.permissions} />
          )}
          {tab[0] === "offers.manage" && <Coupons />}
          {tab[0] === "support.manage" && <Tickets />}
          {tab[0] === "reviews.manage" && <Reviews />}
          {tab[0] === "audit.read" && <Audit />}
          {tab[0] === "warranty.manage" && <AfterSalesDesk kind="warranty" />}
          {tab[0] === "returns.manage" && <AfterSalesDesk kind="returns" />}
          {tab[0] === "refunds.manage" && <AfterSalesDesk kind="refunds" />}
        </div>
        <details className="adm-panel">
          <summary>Đổi mật khẩu của tôi</summary>
          <Action
            label="Đổi mật khẩu và đăng xuất"
            submit={(f) =>
              api("/me/password", {
                method: "PATCH",
                body: Object.fromEntries(f),
              })
            }
            done={shop.expireSession}
          >
            <label>
              Mật khẩu hiện tại
              <input
                type="password"
                name="currentPassword"
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              Mật khẩu mới
              <input
                type="password"
                name="newPassword"
                minLength={12}
                autoComplete="new-password"
                required
              />
            </label>
          </Action>
        </details>
      </main>
    </div>
  );
}
type Stats = {
  products: number;
  orders: number;
  accounts: number;
  openTickets: number;
  stock: {
    onHand: number | null;
    reserved: number | null;
    unavailable: number | null;
  };
  pendingCod?: { count: number; amount: string };
  captured: string;
  refunded: string;
  byStatus: { status: string; _count: number }[];
};
function Dashboard() {
  const r = useApiResource<Stats>("/admin/store/overview"),
    s = r.data;
  if (!s) return <Status resource={r} />;
  const physical = s.stock.onHand ?? 0,
    held = s.stock.reserved ?? 0,
    blocked = s.stock.unavailable ?? 0;
  return (
    <>
      <div className="adm-stats">
        {(
          [
            ["Sản phẩm", s.products, Boxes],
            ["Đơn hàng", s.orders, ReceiptText],
            ["Tài khoản hoạt động", s.accounts, Users],
            ["Cần hỗ trợ", s.openTickets, MessagesSquare],
          ] as const
        ).map(([name, value, I]) => {
          return (
            <article className="adm-panel" key={String(name)}>
              <I size={20} />
              <strong>{String(value)}</strong>
              {String(name)}
            </article>
          );
        })}
      </div>
      <div className="adm-grid">
        <section className="adm-panel">
          <h2>Dòng tiền tích lũy</h2>
          <strong>{money(BigInt(s.captured) - BigInt(s.refunded))}</strong>
          <p className="adm-muted">Đã thu trừ đã hoàn</p>
          <dl>
            <dt>Đã thu</dt>
            <dd>{money(s.captured)}</dd>
            {s.pendingCod && (
              <>
                <dt>Chờ đối soát COD ({s.pendingCod.count} đơn)</dt>
                <dd>{money(s.pendingCod.amount)}</dd>
              </>
            )}
            <dt>Đã hoàn</dt>
            <dd>{money(s.refunded)}</dd>
          </dl>
        </section>
        <section className="adm-panel">
          <h2>Tồn kho khả dụng</h2>
          <strong>{physical - held - blocked}</strong>
          <p className="adm-muted">Trên {physical} đơn vị thực tế</p>
          <dl>
            <dt>Đang giữ</dt>
            <dd>{held}</dd>
            <dt>Không thể bán</dt>
            <dd>{blocked}</dd>
          </dl>
        </section>
      </div>
      <section className="adm-panel">
        <h2>Phân bổ đơn hàng</h2>
        {!s.orders && <p className="adm-muted">Chưa có đơn hàng.</p>}
        {s.byStatus.map((row) => (
          <div className="adm-row" key={row.status}>
            <Badge value={row.status} />
            <progress value={row._count} max={s.orders} />
            <b>{row._count}</b>
          </div>
        ))}
      </section>
    </>
  );
}
