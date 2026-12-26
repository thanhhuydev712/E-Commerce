"use client";
import { useRef, useState, type ReactNode } from "react";
import { api } from "@/src/catalog/api-client";

export type Named = { id: string; name: string };
export type Item = Named & {
  slug: string;
  status: string;
  description: string | null;
  parentId?: string | null;
  sortOrder?: number;
};
export type Attribute = Named & {
  code: string;
  unit: string | null;
  dataType: "TEXT" | "NUMBER" | "BOOLEAN";
};
export type Value = {
  attributeId: string;
  textValue: string | null;
  numberValue: string | null;
  booleanValue: boolean | null;
};
export type Variant = {
  id: string;
  sku: string;
  name: string | null;
  status: string;
  barcode: string | null;
  weightGrams: number | null;
  variantPrices: { amount: string; compareAtAmount: string | null }[];
  variantOptionValues: {
    optionId: string;
    valueId: string;
    value: { label: string };
  }[];
  variantAttributeValues: Value[];
};
export type Product = Item & {
  summary: string | null;
  brandId: string | null;
  taxClassId: string | null;
  productCategories: { categoryId: string; isPrimary: boolean }[];
  productVariants: Variant[];
  productOptions: (Named & {
    productOptionValues: { id: string; label: string }[];
  })[];
  productAttributeValues: Value[];
  productMedia: {
    id: string;
    assetId: string;
    altText: string | null;
    variantId: string | null;
    isPrimary: boolean;
    sortOrder: number;
    asset: { width: number; height: number };
  }[];
};
export type Access = {
  permissions: string[];
  notify: (message: string) => void;
};
export type EditorProps = Access & { product: Product; reload: () => void };
export function value(data: FormData, key: string) {
  return String(data.get(key) ?? "").trim();
}
export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("đ", "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
export function TitleFields({
  item,
  product = false,
}: {
  item?: Item;
  product?: boolean;
}) {
  const [slug, setSlug] = useState(item?.slug ?? "");
  const [custom, setCustom] = useState(!!item);
  return (
    <div className="adm-grid">
      <label>
        Tên{product ? " sản phẩm" : ""}
        <input
          name="name"
          required
          pattern=".*\S.*"
          defaultValue={item?.name}
          maxLength={product ? 250 : 150}
          onChange={(e) => {
            if (!custom) setSlug(slugify(e.target.value));
          }}
        />
      </label>
      <label>
        Đường dẫn (slug)
        <input
          name="slug"
          required
          maxLength={product ? 280 : 180}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          placeholder="ban-phim-co"
          value={slug}
          onChange={(e) => {
            setCustom(true);
            setSlug(e.target.value);
          }}
        />
      </label>
    </div>
  );
}
export function Status({ status }: { status: string }) {
  return (
    <span
      className={
        status === "ACTIVE"
          ? "text-emerald-800"
          : status === "DRAFT"
            ? "text-amber-800"
            : "adm-muted"
      }
    >
      {status === "ACTIVE"
        ? "Hoạt động"
        : status === "DRAFT"
          ? "Bản nháp"
          : "Đã lưu trữ"}
    </span>
  );
}
export function Loading({
  error,
  reload,
}: {
  error: string;
  reload: () => void;
}) {
  return error ? (
    <div role="alert" className="adm-error">
      {error} <button onClick={reload}>Thử lại</button>
    </div>
  ) : (
    <p role="status">Đang tải…</p>
  );
}
export function Save({
  label,
  save,
  confirmText,
  children,
  disabled = false,
  secondary = false,
}: {
  label: string;
  save: (data: FormData) => Promise<void>;
  confirmText?: string;
  children?: ReactNode;
  disabled?: boolean;
  secondary?: boolean;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          lock.current ||
          disabled ||
          (confirmText && !window.confirm(confirmText))
        )
          return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
          await save(new FormData(e.currentTarget));
        } catch (cause) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Không thể lưu thay đổi. Vui lòng thử lại.",
          );
        } finally {
          lock.current = false;
          setBusy(false);
        }
      }}
    >
      <fieldset className="grid min-w-0 gap-4" disabled={busy || disabled}>
        {children}
        {error && (
          <p className="adm-error" role="alert">
            {error}
          </p>
        )}
        {!disabled && (
          <div className="adm-row">
            <button type="submit" className={secondary ? "" : "adm-primary"}>
              {busy ? "Đang lưu…" : label}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
export function ToggleStatus({
  path,
  item,
  reload,
  notify,
}: {
  path: string;
  item: { status: string; name: string };
  reload: () => void;
  notify: Access["notify"];
}) {
  const active = item.status === "ACTIVE";
  return (
    <Save
      secondary
      label={active ? "Lưu trữ" : "Kích hoạt"}
      confirmText={
        active
          ? "Lưu trữ “" +
            item.name +
            "”? Các sản phẩm liên quan có thể ngừng hiển thị."
          : undefined
      }
      save={async () => {
        await api(path + "/status", {
          method: "PUT",
          body: { status: active ? "ARCHIVED" : "ACTIVE" },
        });
        notify("Đã cập nhật trạng thái");
        reload();
      }}
    />
  );
}
