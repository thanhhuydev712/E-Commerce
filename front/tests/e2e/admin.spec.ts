import { test, expect, type Page } from "@playwright/test";
test.skip(
  process.env.LIVE_ADMIN_TEST !== "1",
  "Requires an isolated preview with STAFF_PORTAL=true",
);
async function portal(page: Page, permissions: string[]) {
  const calls: string[] = [];
  const drafts: unknown[] = [];
  const employee = {
    id: "u",
    email: "staff@example.test",
    firstName: "Linh",
    lastName: null,
    phone: null,
    roleCodes: permissions.length ? ["STAFF"] : ["CUSTOMER"],
    permissions,
  };
  await page.route("**/api/v1/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice("/api/v1".length);
    const action = request.method() + " " + path;
    calls.push(action);
    const ok = (data: unknown, status = 200) =>
      route.fulfill({ status, json: { data } });
    switch (action) {
      case "POST /auth/session":
        return ok({
          accessToken: "test-staff-session",
          requiresRefresh: false,
        });
      case "GET /me":
        return ok(employee);
      case "GET /admin/store/overview":
        return ok({
          products: 0,
          orders: 0,
          accounts: 1,
          openTickets: 0,
          stock: { onHand: 0, reserved: 0, unavailable: 0 },
          captured: "0",
          refunded: "0",
          byStatus: [],
        });
      case "GET /admin/products":
        return ok({ total: 0, items: [] });
      case "GET /admin/brands":
      case "GET /admin/tax-classes":
        return ok([]);
      case "POST /admin/products":
        drafts.push(request.postDataJSON());
        return ok({ id: "new-draft" }, 201);
      case "GET /admin/products/new-draft":
        return ok({
          id: "new-draft",
          status: "DRAFT",
          name: "Bàn phím Đen",
          slug: "ban-phim-den",
          brandId: null,
          taxClassId: null,
          summary: null,
          description: null,
          productCategories: [],
          productVariants: [],
          productOptions: [],
          productAttributeValues: [],
          productMedia: [],
        });
      default:
        return route.fulfill({
          status: 403,
          json: { error: { message: "Unexpected test request" } },
        });
    }
  });
  await page.goto("/admin");
  return { calls, drafts };
}

test("customers see no management UI or private admin requests", async ({
  page,
}) => {
  const { calls } = await portal(page, []);
  await expect(
    page.getByRole("heading", { name: "Bạn không có quyền quản trị" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Quản trị", exact: true }),
  ).toHaveCount(0);
  expect([...new Set(calls)]).toEqual(["POST /auth/session", "GET /me"]);
});

test("catalog readers cannot create products", async ({ page }) => {
  const { calls } = await portal(page, ["catalog.read"]);
  await expect(page.getByText("Không có sản phẩm phù hợp.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm sản phẩm" })).toHaveCount(
    0,
  );
  expect(calls).not.toContain("POST /admin/products");
});

for (const width of [1366, 390]) {
  test("staff create a catalog draft at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const { calls, drafts } = await portal(page, [
      "store.read",
      "catalog.read",
      "catalog.write",
    ]);
    const sidebar = page.getByRole("navigation", {
      name: "Quản trị",
      exact: true,
    });
    await expect(
      page.getByRole("heading", { name: "Tổng quan" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "Phân quyền" }),
    ).toHaveCount(0);
    await sidebar.getByRole("button", { name: "Sản phẩm" }).click();
    await expect(page.getByText("Không có sản phẩm phù hợp.")).toBeVisible();
    await page.getByRole("button", { name: "Thêm sản phẩm" }).click();
    await page.getByLabel("Tên sản phẩm", { exact: true }).fill("Bàn phím Đen");
    await expect(page.getByLabel("Đường dẫn (slug)")).toHaveValue(
      "ban-phim-den",
    );
    await page.getByRole("button", { name: "Tạo bản nháp" }).click();
    await expect(
      page.getByRole("heading", { name: "Bàn phím Đen" }),
    ).toBeVisible();
    await expect(page.getByText("Bản nháp", { exact: true })).toBeVisible();
    expect(drafts).toEqual([
      {
        name: "Bàn phím Đen",
        slug: "ban-phim-den",
        brandId: null,
        taxClassId: null,
        summary: null,
        description: null,
      },
    ]);
    await page.getByRole("button", { name: "Biến thể và giá" }).click();
    await expect(
      page.getByRole("button", { name: "Thêm biến thể" }),
    ).toBeVisible();
    expect(calls.filter((call) => call.includes("/me/"))).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  });
}
