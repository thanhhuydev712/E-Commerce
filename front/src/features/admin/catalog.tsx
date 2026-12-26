"use client";
import { useState } from "react";
import { api } from "@/src/catalog/api-client";
import { money } from "@/src/catalog/model";
import { useApiResource } from "@/src/hooks/use-api-resource";
import {
  Loading,
  Save,
  Status,
  TitleFields,
  ToggleStatus,
  value,
  type Access,
  type Item,
  type Attribute,
} from "./catalog-common";
import { ProductEditor, ProductInfo } from "./catalog-editor";

const pages = {
  products: "Sản phẩm",
  brands: "Thương hiệu",
  categories: "Danh mục",
  attributes: "Thuộc tính",
};
export function Catalog(props: Access) {
  const [tab, setTab] = useState<keyof typeof pages>("products");
  if (!props.permissions.includes("catalog.read"))
    return <p className="adm-muted">Bạn chưa có quyền xem danh mục.</p>;
  return (
    <div className="grid min-w-0 gap-4">
      <nav className="adm-row" aria-label="Quản lý sản phẩm">
        {(Object.keys(pages) as (keyof typeof pages)[]).map((key) => (
          <button
            key={key}
            className={tab === key ? "adm-primary" : ""}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {pages[key]}
          </button>
        ))}
      </nav>
      {tab === "products" ? (
        <Products {...props} />
      ) : tab === "attributes" ? (
        <Definitions {...props} />
      ) : (
        <Directory key={tab} tab={tab} {...props} />
      )}
    </div>
  );
}
type Page = {
  total: number;
  items: {
    id: string;
    name: string;
    status: string;
    brand: { name: string } | null;
    variants: { price: { amount: string } }[];
  }[];
};
function Products(props: Access) {
  const [selected, select] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  if (selected === "new")
    return (
      <section className="adm-panel">
        <button onClick={() => select("")}>← Danh sách</button>
        <h2>Tạo sản phẩm</h2>
        <p className="adm-muted">
          Lưu bản nháp trước khi thêm danh mục, mã SKU, giá và hình ảnh.
        </p>
        <ProductInfo {...props} onSave={select} />
      </section>
    );
  if (selected)
    return <ProductEditor id={selected} back={() => select("")} {...props} />;
  return (
    <section className="adm-panel">
      <div className="adm-row justify-between">
        <h2>Danh sách sản phẩm</h2>
        {props.permissions.includes("catalog.write") && (
          <button className="adm-primary" onClick={() => select("new")}>
            Thêm sản phẩm
          </button>
        )}
      </div>
      <form
        className="adm-row"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(value(new FormData(e.currentTarget), "q"));
          setPage(1);
        }}
      >
        <input
          aria-label="Tìm sản phẩm"
          name="q"
          type="search"
          className="min-w-0 flex-1"
          maxLength={150}
          defaultValue={query}
          placeholder="Tên sản phẩm hoặc SKU"
        />
        <button>Tìm kiếm</button>
      </form>
      <ProductList {...{ page, setPage, query, select }} />
    </section>
  );
}
function ProductList({
  page,
  setPage,
  query,
  select,
}: {
  page: number;
  setPage: (page: number) => void;
  query: string;
  select: (id: string) => void;
}) {
  const { data, error, reload } = useApiResource<Page>(
    "/admin/products?limit=20&page=" + page + "&q=" + encodeURIComponent(query),
  );
  if (!data) return <Loading {...{ error, reload }} />;
  const end = Math.max(1, Math.ceil(data.total / 20));
  return (
    <>
      <div className="adm-scroll">
        <table>
          <thead>
            <tr>
              <th>Sản phẩm</th>
              <th>Thương hiệu</th>
              <th>Trạng thái</th>
              <th>Giá từ</th>
              <th>Chi tiết</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => {
              const min = item.variants.reduce<string | null>(
                (prev, v) =>
                  prev === null || BigInt(v.price.amount) < BigInt(prev)
                    ? v.price.amount
                    : prev,
                null,
              );
              return (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td>{item.brand?.name ?? "—"}</td>
                  <td>
                    <Status status={item.status} />
                  </td>
                  <td>{min ? money(min) : "Chưa định giá"}</td>
                  <td>
                    <button
                      aria-label={"Mở " + item.name}
                      onClick={() => select(item.id)}
                    >
                      Mở
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!data.items.length && (
        <p className="adm-muted">Không có sản phẩm phù hợp.</p>
      )}
      <div className="adm-row">
        <span className="adm-muted">
          {data.total} sản phẩm · Trang {page}/{end}
        </span>
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Trước
        </button>
        <button disabled={page >= end} onClick={() => setPage(page + 1)}>
          Sau
        </button>
      </div>
    </>
  );
}
function Directory({
  tab,
  permissions,
  notify,
}: Access & { tab: "brands" | "categories" }) {
  const url = "/admin/" + tab;
  const { data, error, reload } = useApiResource<Item[]>(url);
  const [selected, select] = useState("");
  const write = permissions.includes("catalog.write");
  if (!data) return <Loading {...{ error, reload }} />;
  const item = data.find((entry) => entry.id === selected);
  const category = tab === "categories";
  return (
    <section className="adm-panel">
      <div className="adm-row justify-between">
        <h2>{pages[tab]}</h2>
        {write && (
          <button
            className={selected ? "" : "adm-primary"}
            onClick={() => select(selected ? "" : "new")}
          >
            {selected ? "Quay lại" : "Thêm " + pages[tab].toLowerCase()}
          </button>
        )}
      </div>
      {selected ? (
        <Save
          key={selected}
          label={item ? "Lưu thay đổi" : "Tạo mới"}
          save={async (d) => {
            await api(url + (item ? "/" + item.id : ""), {
              method: item ? "PATCH" : "POST",
              body: {
                name: value(d, "name"),
                slug: value(d, "slug"),
                description: value(d, "description"),
                ...(category
                  ? {
                      parentId: value(d, "parentId") || null,
                      sortOrder: Number(value(d, "sortOrder")),
                    }
                  : {}),
              },
            });
            notify("Đã lưu " + pages[tab].toLowerCase());
            select("");
            reload();
          }}
        >
          <TitleFields item={item} />
          {category && (
            <div className="adm-grid">
              <label>
                Danh mục cha
                <select name="parentId" defaultValue={item?.parentId ?? ""}>
                  <option value="">Cấp cao nhất</option>
                  {data
                    .filter((p) => p.id !== selected)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Thứ tự hiển thị
                <input
                  type="number"
                  required
                  min={0}
                  max={2147483647}
                  name="sortOrder"
                  defaultValue={item?.sortOrder ?? 0}
                />
              </label>
            </div>
          )}
          <label>
            Mô tả
            <textarea
              name="description"
              rows={4}
              maxLength={10000}
              defaultValue={item?.description ?? ""}
            />
          </label>
        </Save>
      ) : (
        <div className="adm-scroll">
          <table>
            <thead>
              <tr>
                <th>Tên</th>
                <th>Đường dẫn</th>
                {category && <th>Danh mục cha</th>}
                <th>Trạng thái</th>
                {write && <th>Thao tác</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((entry) => (
                <tr key={entry.id}>
                  <td>{entry.name}</td>
                  <td>{entry.slug}</td>
                  {category && (
                    <td>
                      {data.find((p) => p.id === entry.parentId)?.name ?? "—"}
                    </td>
                  )}
                  <td>
                    <Status status={entry.status} />
                  </td>
                  {write && (
                    <td>
                      <div className="adm-row">
                        <button onClick={() => select(entry.id)}>Sửa</button>
                        <ToggleStatus
                          path={url + "/" + entry.id}
                          item={entry}
                          {...{ reload, notify }}
                        />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {!data.length && <p>Chưa có dữ liệu.</p>}
        </div>
      )}
    </section>
  );
}
function Definitions({ permissions, notify }: Access) {
  const { data, error, reload } =
    useApiResource<Attribute[]>("/admin/attributes");
  if (!data) return <Loading {...{ error, reload }} />;
  return (
    <section className="adm-panel">
      <h2>Thuộc tính kỹ thuật</h2>
      {permissions.includes("catalog.write") && (
        <details>
          <summary className="cursor-pointer font-semibold">
            Thêm thuộc tính
          </summary>
          <Save
            label="Tạo thuộc tính"
            save={async (d) => {
              await api("/admin/attributes", {
                method: "POST",
                body: {
                  name: value(d, "name"),
                  code: value(d, "code"),
                  unit: value(d, "unit") || undefined,
                  dataType: value(d, "dataType"),
                  isFilterable: d.has("filter"),
                },
              });
              notify("Đã tạo thuộc tính");
              reload();
            }}
          >
            <div className="adm-grid">
              <label>
                Tên
                <input required maxLength={150} name="name" />
              </label>
              <label>
                Mã
                <input
                  required
                  pattern="[a-zA-Z0-9_\-]+"
                  name="code"
                  maxLength={64}
                />
              </label>
              <label>
                Kiểu dữ liệu
                <select name="dataType">
                  <option value="TEXT">Văn bản</option>
                  <option value="NUMBER">Số</option>
                  <option value="BOOLEAN">Có hoặc không</option>
                </select>
              </label>
              <label>
                Đơn vị
                <input name="unit" maxLength={32} />
              </label>
            </div>
            <label>
              <input type="checkbox" name="filter" />
              Cho phép lọc
            </label>
          </Save>
        </details>
      )}
      <div className="adm-scroll">
        <table>
          <thead>
            <tr>
              <th>Tên</th>
              <th>Mã</th>
              <th>Kiểu dữ liệu</th>
              <th>Đơn vị</th>
            </tr>
          </thead>
          <tbody>
            {data.map((a) => (
              <tr key={a.id}>
                <td>{a.name}</td>
                <td>{a.code}</td>
                <td>
                  {
                    { TEXT: "Văn bản", NUMBER: "Số", BOOLEAN: "Có hoặc không" }[
                      a.dataType
                    ]
                  }
                </td>
                <td>{a.unit || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
