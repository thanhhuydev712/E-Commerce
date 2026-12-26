"use client";
import { useState } from "react";
import { api } from "@/src/catalog/api-client";
import { money } from "@/src/catalog/model";
import {
  Save,
  Status,
  ToggleStatus,
  value,
  slugify,
  type EditorProps,
} from "./catalog-common";

export function Variants({
  product,
  permissions,
  reload,
  notify,
}: EditorProps) {
  const [selected, select] = useState("");
  const [pricing, setPricing] = useState(false);
  const draft = product.status === "DRAFT";
  const write = permissions.includes("catalog.write");
  const variant = product.productVariants.find((v) => v.id === selected);
  const price = variant?.variantPrices[0];
  const path = "/admin/products/" + product.id;
  const back = (
    <button
      onClick={() => {
        select("");
        setPricing(false);
      }}
    >
      ← Biến thể
    </button>
  );
  if (variant && pricing)
    return (
      <div className="grid gap-4">
        <div>{back}</div>
        <h3>Định giá · {variant.sku}</h3>
        <Save
          label="Lưu giá"
          confirmText={
            product.status === "ACTIVE"
              ? "Cập nhật giá đang hiển thị trên cửa hàng?"
              : undefined
          }
          save={async (d) => {
            const amount = value(d, "amount"),
              compareAtAmount = value(d, "compare") || null;
            if (compareAtAmount && BigInt(compareAtAmount) < BigInt(amount))
              throw Error("Giá niêm yết phải bằng hoặc cao hơn giá bán.");
            await api("/admin/variants/" + variant.id + "/price", {
              method: "PUT",
              body: { amount, compareAtAmount },
            });
            notify("Đã lưu giá bán");
            reload();
          }}
        >
          <div className="adm-grid">
            <label>
              Giá bán (VND)
              <input
                required
                name="amount"
                inputMode="numeric"
                pattern="0|[1-9][0-9]{0,18}"
                defaultValue={price?.amount}
              />
            </label>
            <label>
              Giá niêm yết (VND)
              <input
                name="compare"
                inputMode="numeric"
                pattern="0|[1-9][0-9]{0,18}"
                defaultValue={price?.compareAtAmount ?? ""}
              />
            </label>
          </div>
          <p className="adm-muted">
            Nhập số nguyên, không dùng dấu phân cách. Để trống giá niêm yết nếu
            không giảm giá.
          </p>
        </Save>
      </div>
    );
  if (selected === "options")
    return (
      <div className="grid gap-4">
        <div>{back}</div>
        <h3>Thêm nhóm lựa chọn</h3>
        <Save
          label="Tạo nhóm"
          save={async (d) => {
            const values = value(d, "values")
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((label) => ({ label, code: slugify(label) }));
            if (
              !values.length ||
              values.length > 30 ||
              values.some((v) => !v.code || v.code.length > 100) ||
              new Set(values.map((v) => v.code)).size !== values.length
            )
              throw Error(
                "Nhập 1–30 giá trị khác nhau, mỗi giá trị cần có chữ hoặc số.",
              );
            await api(path + "/options", {
              method: "POST",
              body: { name: value(d, "name"), code: value(d, "code"), values },
            });
            notify("Đã thêm nhóm lựa chọn");
            reload();
          }}
        >
          <div className="adm-grid">
            <label>
              Tên nhóm
              <input
                name="name"
                maxLength={100}
                required
                placeholder="Màu sắc"
              />
            </label>
            <label>
              Mã nhóm
              <input
                required
                name="code"
                maxLength={64}
                pattern="[a-zA-Z0-9_\-]+"
                placeholder="color"
              />
            </label>
          </div>
          <label>
            Giá trị, mỗi dòng một lựa chọn
            <textarea
              rows={4}
              required
              name="values"
              placeholder={"Đen\nTrắng"}
            />
          </label>
          <p className="adm-muted">
            Sau khi tạo nhóm, cần cập nhật lựa chọn cho từng SKU hiện có trước
            khi xuất bản.
          </p>
        </Save>
      </div>
    );
  if (selected)
    return (
      <div className="grid gap-4">
        <div>{back}</div>
        <h3>{variant ? "Sửa biến thể" : "Thêm biến thể"}</h3>
        <Save
          label={variant ? "Lưu biến thể" : "Tạo biến thể"}
          save={async (d) => {
            await api(
              variant ? "/admin/variants/" + variant.id : path + "/variants",
              {
                method: variant ? "PATCH" : "POST",
                body: {
                  sku: variant ? undefined : value(d, "sku"),
                  name: value(d, "name") || undefined,
                  barcode: value(d, "barcode") || null,
                  weightGrams: Number(value(d, "weight")) || undefined,
                  optionValueIds: draft ? d.getAll("choice") : undefined,
                },
              },
            );
            notify(
              variant
                ? "Đã cập nhật biến thể"
                : "Đã tạo biến thể. Hãy nhập giá bán.",
            );
            reload();
          }}
        >
          <div className="adm-grid">
            <label>
              Mã SKU
              <input
                required
                name="sku"
                readOnly={!!variant}
                defaultValue={variant?.sku}
                maxLength={100}
                pattern="[a-zA-Z0-9._\-]+"
              />
            </label>
            <label>
              Tên biến thể
              <input
                name="name"
                defaultValue={variant?.name ?? ""}
                maxLength={200}
              />
            </label>
            <label>
              Mã vạch
              <input
                name="barcode"
                maxLength={100}
                defaultValue={variant?.barcode ?? ""}
              />
            </label>
            <label>
              Khối lượng (g)
              <input
                type="number"
                name="weight"
                min={1}
                max={2147483647}
                defaultValue={variant?.weightGrams ?? ""}
              />
            </label>
            {draft &&
              product.productOptions.map((o) => (
                <label key={o.id}>
                  {o.name}
                  <select
                    required
                    name="choice"
                    defaultValue={
                      variant?.variantOptionValues.find(
                        (v) => v.optionId === o.id,
                      )?.valueId ?? ""
                    }
                  >
                    <option value="">Chọn giá trị</option>
                    {o.productOptionValues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
          </div>
        </Save>
      </div>
    );
  return (
    <div className="grid gap-4">
      {write && draft && (
        <div className="adm-row">
          <button className="adm-primary" onClick={() => select("new")}>
            Thêm biến thể
          </button>
          <button onClick={() => select("options")}>Thêm nhóm lựa chọn</button>
        </div>
      )}
      {write && (
        <p className="adm-muted">
          {draft
            ? "Mỗi SKU cần một tổ hợp riêng. Nếu có nhiều biến thể, hãy tạo nhóm lựa chọn như màu sắc hoặc dung lượng trước."
            : "Chuyển sản phẩm về bản nháp để thêm SKU hoặc sửa lựa chọn."}
        </p>
      )}
      {product.productOptions.map((o) => (
        <p key={o.id}>
          <strong>{o.name}</strong> ·{" "}
          {o.productOptionValues.map((v) => v.label).join(", ")}
        </p>
      ))}
      <div className="adm-scroll">
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Biến thể</th>
              <th>Giá bán</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {product.productVariants.map((v) => (
              <tr key={v.id}>
                <td>{v.sku}</td>
                <td>
                  {v.name}
                  <p className="adm-muted">
                    {v.variantOptionValues
                      .map((o) => o.value.label)
                      .join(" · ")}
                  </p>
                </td>
                <td>
                  {v.variantPrices.length
                    ? money(v.variantPrices[0].amount)
                    : "Chưa định giá"}
                </td>
                <td>
                  <Status status={v.status} />
                </td>
                <td>
                  <div className="adm-row">
                    {write && <button onClick={() => select(v.id)}>Sửa</button>}
                    {permissions.includes("pricing.write") &&
                      product.status !== "ARCHIVED" &&
                      v.status === "ACTIVE" && (
                        <button
                          onClick={() => {
                            select(v.id);
                            setPricing(true);
                          }}
                        >
                          Định giá
                        </button>
                      )}
                    {write && (
                      <ToggleStatus
                        path={"/admin/variants/" + v.id}
                        item={{ name: v.sku, status: v.status }}
                        {...{ reload, notify }}
                      />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!product.productVariants.length && <p>Chưa có biến thể.</p>}
    </div>
  );
}
