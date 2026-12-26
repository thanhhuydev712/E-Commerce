"use client";
import { useState } from "react";
import { api } from "@/src/catalog/api-client";
import type { User } from "@/src/providers/shop-provider";
import { useApiResource } from "@/src/hooks/use-api-resource";
import { Action, Badge, Status, date, useList } from "./common";
type Account = User & {
  status: string;
  emailVerifiedAt: string | null;
  createdAt: string;
};
type Role = {
  id: string;
  code: string;
  name: string;
  isSystem: boolean;
  rolePermissions: { permission: { code: string } }[];
};
const access = "/admin/access/";
function Assign({ account, done }: { account: Account; done: () => void }) {
  const roles = useApiResource<Role[]>(access + "roles");
  return (
    <>
      <Status resource={roles} />
      {roles.data && (
        <Action
          label="Lưu vai trò"
          confirmText={"Thay đổi quyền của " + account.email + "?"}
          done={done}
          submit={(f) =>
            api(access + "users/" + account.id + "/roles", {
              method: "PUT",
              body: { roleIds: f.getAll("roles") },
            })
          }
        >
          <p className="adm-muted">
            Chọn vai trò nhân viên riêng, bỏ CUSTOMER khi cấp quyền nội bộ.
            Không cấp quyền nếu chưa xác nhận danh tính.
          </p>
          <div className="adm-checks">
            {roles.data.map((r) => (
              <label key={r.id}>
                <input
                  name="roles"
                  value={r.id}
                  type="checkbox"
                  defaultChecked={account.roleCodes.includes(r.code)}
                />
                {r.code}
              </label>
            ))}
          </div>
        </Action>
      )}
    </>
  );
}
export function Accounts({ user, grant }: { user: User; grant: boolean }) {
  const [open, setOpen] = useState("");
  const list = useList<Account>("/admin/accounts");
  return (
    <section className="adm-panel">
      {list.tools("Email, tên hoặc số điện thoại", [
        "ACTIVE",
        "LOCKED",
        "ARCHIVED",
      ])}
      {list.rows.map((a) => (
        <details
          key={a.id}
          open={a.id === open}
          onToggle={(e) => {
            if (e.currentTarget.open) setOpen(a.id);
            else setOpen((old) => (old === a.id ? "" : old));
          }}
        >
          <summary>
            {a.email} <Badge value={a.status} />{" "}
            <small>{a.roleCodes.join(", ")}</small>
          </summary>
          <p>
            {[a.firstName, a.lastName, a.phone].filter(Boolean).join(" · ")} ·{" "}
            {a.emailVerifiedAt ? "Đã xác minh" : "Chưa xác minh"} · Tạo ngày{" "}
            {date(a.createdAt)}
          </p>
          {a.id !== user.id && (
            <>
              {user.permissions.includes("accounts.manage") &&
                (user.roleCodes.includes("ADMIN") ||
                  a.roleCodes.every((c) => c === "CUSTOMER")) && (
                  <div className="adm-row">
                    {["ACTIVE", "LOCKED", "ARCHIVED"]
                      .filter((k) => k !== a.status)
                      .map((k) => {
                        const label =
                          k === "ACTIVE"
                            ? "Kích hoạt"
                            : k === "LOCKED"
                              ? "Khóa"
                              : "Lưu trữ";
                        return (
                          <Action
                            key={k}
                            label={label}
                            confirmText={label + " tài khoản " + a.email + "?"}
                            done={list.reload}
                            submit={() =>
                              api("/admin/accounts/" + a.id + "/status", {
                                method: "PATCH",
                                body: { status: k },
                              })
                            }
                          />
                        );
                      })}
                  </div>
                )}
              {grant && open === a.id && a.status === "ACTIVE" && (
                <Assign account={a} done={list.reload} />
              )}
            </>
          )}
        </details>
      ))}
      {list.footer}
    </section>
  );
}
export function Roles({ manage }: { manage: boolean }) {
  const r = useApiResource<Role[]>(access + "roles"),
    p = useApiResource<{ code: string; description: string }[]>(
      access + "permissions",
    );
  return (
    <>
      {manage && (
        <section className="adm-panel">
          <h2>Tạo vai trò nhân viên</h2>
          <Action
            label="Tạo vai trò"
            submit={(f) =>
              api(access + "roles", {
                method: "POST",
                body: Object.fromEntries(f),
              })
            }
            done={r.reload}
          >
            <div className="adm-grid">
              <label>
                Mã vai trò
                <input
                  name="code"
                  pattern="[A-Z][A-Z0-9_]{1,63}"
                  placeholder="SUPPORT"
                  required
                />
              </label>
              <label>
                Tên hiển thị
                <input name="name" maxLength={100} pattern=".*\S.*" required />
              </label>
            </div>
          </Action>
        </section>
      )}
      <section className="adm-panel">
        <h2>Quyền theo vai trò</h2>
        <p className="adm-muted">
          Vai trò hệ thống chỉ cho phép xem. Chỉ ADMIN được thay đổi phân quyền.
        </p>
        <Status resource={r} />
        <Status resource={p} />
        {r.data?.map((role) => {
          const codes = role.rolePermissions.map((x) => x.permission.code);
          return (
            <details key={role.id}>
              <summary>
                {role.name} · {role.code} ({codes.length})
              </summary>
              {role.isSystem || !manage ? (
                <p>{codes.join(" · ") || "Không có quyền quản trị"}</p>
              ) : (
                p.data && (
                  <Action
                    label="Lưu quyền"
                    confirmText={
                      "Cập nhật quyền cho mọi nhân viên thuộc " +
                      role.code +
                      "?"
                    }
                    done={r.reload}
                    submit={(f) =>
                      api(access + "roles/" + role.id + "/permissions", {
                        method: "PUT",
                        body: { codes: f.getAll("codes") },
                      })
                    }
                  >
                    <div className="adm-checks">
                      {p.data
                        .filter((x) => x.code !== "access.manage")
                        .map((x) => (
                          <label key={x.code} title={x.description}>
                            <input
                              name="codes"
                              type="checkbox"
                              value={x.code}
                              defaultChecked={codes.includes(x.code)}
                            />
                            {x.code}
                          </label>
                        ))}
                    </div>
                  </Action>
                )
              )}
            </details>
          );
        })}
      </section>
    </>
  );
}
