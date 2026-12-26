"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import { api, adminImage } from "@/src/catalog/api-client";
import { useApiResource } from "@/src/hooks/use-api-resource";
import {
  Loading,
  Save,
  Status,
  TitleFields,
  value,
  type Access,
  type Item,
  type Attribute,
  type Named,
  type EditorProps,
  type Product,
} from "./catalog-common";
import { Variants } from "./catalog-variants";

const sections = [
  "Thông tin",
  "Phân loại",
  "Biến thể và giá",
  "Hình ảnh",
  "Thông số",
  "Xuất bản",
];
export function ProductEditor({
  id,
  back,
  ...access
}: Access & { id: string; back: () => void }) {
  const {
    data: product,
    error,
    reload,
  } = useApiResource<Product>("/admin/products/" + id);
  const [tab, setTab] = useState(0);
  if (!product)
    return (
      <section className="adm-panel">
        <button onClick={back}>← Danh sách</button>
        <Loading {...{ error, reload }} />
      </section>
    );
  const props = { ...access, product, reload };
  return (
    <section className="adm-panel">
      <div className="adm-row">
        <button onClick={back}>← Danh sách</button>
        <Status status={product.status} />
      </div>
      <h2>{product.name}</h2>
      <nav className="adm-row" aria-label="Chi tiết sản phẩm">
        {sections.map((s, i) => (
          <button
            key={s}
            aria-pressed={tab === i}
            className={tab === i ? "adm-primary" : ""}
            onClick={() => setTab(i)}
          >
            {s}
          </button>
        ))}
      </nav>
      {tab === 0 && <ProductInfo {...props} onSave={reload} />}
      {tab === 1 && <Classification {...props} />}
      {tab === 2 && <Variants {...props} />}
      {tab === 3 && <Images {...props} />}
      {tab === 4 && <Attributes {...props} />}
      {tab === 5 && <Publication {...props} />}
    </section>
  );
}
export function ProductInfo({
  product,
  onSave,
  permissions,
  notify,
}: Access & { product?: Product; onSave: (id: string) => void }) {
  const brands = useApiResource<Item[]>("/admin/brands");
  const taxes = useApiResource<Named[]>("/admin/tax-classes");
  if (!brands.data) return <Loading {...brands} />;
  if (!taxes.data) return <Loading {...taxes} />;
  return (
    <Save
      disabled={!permissions.includes("catalog.write")}
      label={product ? "Lưu thông tin" : "Tạo bản nháp"}
      save={async (d) => {
        const result = await api<Named>(
          product ? "/admin/products/" + product.id : "/admin/products",
          {
            method: product ? "PATCH" : "POST",
            body: {
              name: value(d, "name"),
              slug: value(d, "slug"),
              summary: value(d, "summary") || null,
              description: value(d, "description") || null,
              brandId: value(d, "brand") || null,
              taxClassId: value(d, "tax") || null,
            },
          },
        );
        notify(
          product
            ? "Đã lưu thông tin"
            : "Đã tạo bản nháp. Hãy chọn danh mục và thêm biến thể.",
        );
        onSave(result.id);
      }}
    >
      <TitleFields item={product} product />
      <div className="adm-grid">
        <label>
          Thương hiệu
          <select name="brand" defaultValue={product?.brandId ?? ""}>
            <option value="">Không gắn thương hiệu</option>
            {brands.data.map((b) => (
              <option value={b.id} key={b.id}>
                {b.name}
                {b.status === "ARCHIVED" ? " (đã lưu trữ)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          Nhóm thuế
          <select name="tax" defaultValue={product?.taxClassId ?? ""}>
            <option value="">Chưa chọn</option>
            {taxes.data.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Tóm tắt
        <textarea
          name="summary"
          maxLength={2000}
          rows={2}
          defaultValue={product?.summary ?? ""}
        />
      </label>
      <label>
        Mô tả chi tiết
        <textarea
          name="description"
          maxLength={50000}
          rows={6}
          defaultValue={product?.description ?? ""}
        />
      </label>
    </Save>
  );
}
function Classification({ product, permissions, reload, notify }: EditorProps) {
  const {
    data,
    error,
    reload: retry,
  } = useApiResource<Item[]>("/admin/categories");
  const [primary, setPrimary] = useState(
    product.productCategories.find((c) => c.isPrimary)?.categoryId ?? "",
  );
  const [extra, setExtra] = useState(
    product.productCategories
      .filter((c) => !c.isPrimary)
      .map((c) => c.categoryId),
  );
  if (!data) return <Loading error={error} reload={retry} />;
  if (!data.length) return <p>Tạo danh mục trước khi phân loại sản phẩm.</p>;
  return (
    <Save
      disabled={!permissions.includes("catalog.write")}
      label="Lưu phân loại"
      save={async () => {
        const categoryIds = [primary, ...extra.filter((id) => id !== primary)];
        if (categoryIds.length > 20)
          throw Error("Mỗi sản phẩm thuộc tối đa 20 danh mục.");
        await api("/admin/products/" + product.id + "/categories", {
          method: "PUT",
          body: { primaryCategoryId: primary, categoryIds },
        });
        notify("Đã lưu danh mục");
        reload();
      }}
    >
      <label>
        Danh mục chính
        <select
          value={primary}
          onChange={(e) => setPrimary(e.target.value)}
          required
        >
          <option value="">Chọn danh mục</option>
          {data.map((c) => (
            <option key={c.id} value={c.id} disabled={c.status !== "ACTIVE"}>
              {c.name} / {c.slug}
            </option>
          ))}
        </select>
      </label>
      <label>
        Danh mục bổ sung
        <select
          multiple
          size={Math.min(8, data.length)}
          value={extra}
          onChange={(e) =>
            setExtra(Array.from(e.target.selectedOptions, (o) => o.value))
          }
        >
          {data
            .filter((c) => c.id !== primary)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} / {c.slug}
              </option>
            ))}
        </select>
      </label>
      <p className="adm-muted">
        Giữ Ctrl hoặc ⌘ để chọn hoặc bỏ chọn nhiều mục. Tối đa 20 danh mục gồm
        cả danh mục chính.
      </p>
    </Save>
  );
}
function Publication({ product, permissions, reload, notify }: EditorProps) {
  const active = product.productVariants.filter((v) => v.status === "ACTIVE");
  const missing = active.filter((v) => !v.variantPrices.length);
  const actions =
    product.status === "ACTIVE"
      ? [
          ["unpublish", "Gỡ về bản nháp"],
          ["archive", "Lưu trữ"],
        ]
      : product.status === "ARCHIVED"
        ? [["unpublish", "Khôi phục bản nháp"]]
        : [
            ["publish", "Xuất bản"],
            ["archive", "Lưu trữ"],
          ];
  return (
    <div className="grid gap-3">
      <h3>Điều kiện xuất bản</h3>
      <p>
        {product.productCategories.some((c) => c.isPrimary)
          ? "Đã chọn danh mục chính"
          : "Chưa chọn danh mục chính"}{" "}
        · {active.length} biến thể hoạt động
      </p>
      {missing.length > 0 && (
        <p className="adm-error">
          Chưa định giá cho {missing.map((v) => v.sku).join(", ")}
        </p>
      )}
      <p className="adm-muted">
        Cần danh mục đang hoạt động và ít nhất một biến thể. Mỗi biến thể đang
        hoạt động phải có giá VND, đủ lựa chọn và thông số bắt buộc. Máy chủ
        kiểm tra trước khi đăng.
      </p>
      {permissions.includes("catalog.write") && (
        <div className="adm-row">
          {actions.map(([action, label]) => (
            <Save
              key={action}
              label={label}
              confirmText={label + " “" + product.name + "”?"}
              secondary={action === "archive"}
              save={async () => {
                await api("/admin/products/" + product.id + "/" + action, {
                  method: "POST",
                });
                notify("Đã cập nhật trạng thái sản phẩm");
                reload();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
function VariantScope({
  product,
  selected,
  onSelect,
}: {
  product: Product;
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <label>
      Áp dụng cho
      <select value={selected} onChange={(e) => onSelect(e.target.value)}>
        <option value="">Sản phẩm</option>
        {product.productVariants.map((v) => (
          <option key={v.id} value={v.id}>
            {v.sku}
          </option>
        ))}
      </select>
    </label>
  );
}
function Attributes({ product, permissions, reload, notify }: EditorProps) {
  const {
    data,
    error,
    reload: retry,
  } = useApiResource<Attribute[]>("/admin/attributes");
  const [scope, setScope] = useState("");
  if (!data) return <Loading error={error} reload={retry} />;
  if (!data.length)
    return <p>Hãy tạo thuộc tính kỹ thuật trong mục Thuộc tính.</p>;
  const values =
    product.productVariants.find((v) => v.id === scope)
      ?.variantAttributeValues ?? product.productAttributeValues;
  return (
    <div className="grid gap-4">
      <VariantScope product={product} selected={scope} onSelect={setScope} />
      <Save
        key={scope}
        label="Lưu thông số"
        disabled={!permissions.includes("catalog.write")}
        save={async (d) => {
          const attributes = data
            .filter((a) => value(d, a.id) !== "")
            .map((a) => {
              const raw = value(d, a.id);
              return {
                attributeId: a.id,
                ...(a.dataType === "TEXT"
                  ? { textValue: raw }
                  : a.dataType === "NUMBER"
                    ? { numberValue: raw }
                    : { booleanValue: raw === "true" }),
              };
            });
          if (attributes.length > 50)
            throw Error("Chỉ lưu tối đa 50 thông số.");
          await api(
            scope
              ? "/admin/variants/" + scope + "/attributes"
              : "/admin/products/" + product.id + "/attributes",
            { method: "PUT", body: { attributes } },
          );
          notify("Đã lưu thông số");
          reload();
        }}
      >
        <p className="adm-muted">
          Để trống để bỏ thông số. Dùng dấu chấm cho số thập phân.
        </p>
        <div className="adm-grid">
          {data.map((a) => {
            const v = values.find((item) => item.attributeId === a.id);
            const initial = String(
              v?.textValue ?? v?.numberValue ?? v?.booleanValue ?? "",
            );
            return (
              <label key={a.id}>
                {a.name}
                {a.unit ? " (" + a.unit + ")" : ""}
                {a.dataType === "BOOLEAN" ? (
                  <select name={a.id} defaultValue={initial}>
                    <option value="">Chưa chọn</option>
                    <option value="true">Có</option>
                    <option value="false">Không</option>
                  </select>
                ) : (
                  <input
                    name={a.id}
                    defaultValue={initial}
                    maxLength={1000}
                    pattern={
                      a.dataType === "NUMBER"
                        ? "-?[0-9]{1,14}([.][0-9]{1,6})?"
                        : undefined
                    }
                  />
                )}
              </label>
            );
          })}
        </div>
      </Save>
    </div>
  );
}
function Preview({ id }: { id: string }) {
  const [url, setUrl] = useState(""),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true,
      src = "";
    adminImage(id)
      .then((blob) => {
        if (active) {
          src = URL.createObjectURL(blob);
          setUrl(src);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [id]);
  if (failed) return <p className="adm-error">Không tải được ảnh xem trước.</p>;
  return url ? (
    <Image
      width={280}
      height={180}
      unoptimized
      className="max-h-48 object-contain"
      alt="Xem trước ảnh sản phẩm"
      src={url}
    />
  ) : (
    <p>Đang tải ảnh…</p>
  );
}
function Images({ product, permissions, reload, notify }: EditorProps) {
  const [scope, setScope] = useState("");
  const [assetId, setAssetId] = useState("");
  const [selection, setSelection] = useState("");
  const current = product.productMedia.find((m) => m.id === selection);
  const write = permissions.includes("catalog.write");
  return (
    <div className="grid gap-4">
      <h3>Ảnh sản phẩm</h3>
      <div className="adm-row">
        <button
          onClick={() => {
            setSelection("");
            setScope("");
            setAssetId("");
          }}
        >
          Ảnh mới
        </button>
        {product.productMedia.map((m, i) => (
          <button
            key={m.id}
            aria-pressed={selection === m.id}
            onClick={() => {
              setSelection(m.id);
              setScope(m.variantId ?? "");
              setAssetId(m.assetId);
            }}
          >
            {m.altText || "Ảnh " + (i + 1)} · {m.asset.width} × {m.asset.height}
            {m.isPrimary ? " · Chính" : ""}
          </button>
        ))}
      </div>
      {permissions.includes("media.write") &&
        /^[a-f0-9-]{36}$/i.test(assetId) && (
          <Preview key={assetId} id={assetId} />
        )}
      {!current && permissions.includes("media.write") && (
        <Save
          secondary
          label="Tải ảnh lên"
          save={async (d) => {
            const file = d.get("file");
            if (
              !(file instanceof File) ||
              !file.size ||
              file.size > 5 * 1024 * 1024
            )
              throw Error("Chọn ảnh PNG hoặc JPEG tối đa 5 MB.");
            const asset = await api<Named>("/admin/media", {
              method: "POST",
              body: d,
            });
            setAssetId(asset.id);
            notify("Đã tải ảnh. Hãy gắn ảnh vào sản phẩm.");
          }}
        >
          <label>
            Ảnh PNG hoặc JPEG tối đa 5 MB
            <input
              type="file"
              accept="image/jpeg,image/png"
              required
              name="file"
            />
          </label>
        </Save>
      )}
      <Save
        key={selection}
        disabled={!write}
        label={current ? "Cập nhật ảnh" : "Gắn ảnh"}
        save={async (d) => {
          await api("/admin/products/" + product.id + "/media", {
            method: "POST",
            body: {
              assetId: assetId.trim(),
              variantId: scope || null,
              altText: value(d, "alt"),
              sortOrder: Number(value(d, "order")),
              isPrimary: d.has("primary"),
            },
          });
          notify("Đã gắn ảnh");
          reload();
        }}
      >
        <label>
          Mã ảnh đã tải lên
          <input
            required
            value={assetId}
            readOnly={!!current}
            onChange={(e) => setAssetId(e.target.value)}
            placeholder="ID tài nguyên"
          />
        </label>
        <VariantScope product={product} selected={scope} onSelect={setScope} />
        <div className="adm-grid">
          <label>
            Mô tả ảnh
            <input
              name="alt"
              maxLength={300}
              defaultValue={current?.altText ?? ""}
            />
          </label>
          <label>
            Thứ tự
            <input
              type="number"
              min={0}
              max={2147483647}
              name="order"
              required
              defaultValue={current?.sortOrder ?? 0}
            />
          </label>
        </div>
        <label>
          <input
            type="checkbox"
            name="primary"
            defaultChecked={current?.isPrimary ?? !product.productMedia.length}
          />
          Dùng làm ảnh chính
        </label>
      </Save>
    </div>
  );
}
