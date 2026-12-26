import { expect, test } from "@playwright/test";
test.skip(
  process.env.LIVE_CUSTOMER_ACCOUNTS_TEST !== "1",
  "Requires accounts-only preview",
);
test("signup requires email and original password, never bootstraps commerce", async ({
  page,
}) => {
  const token = "x".repeat(48);
  const email = "customer@example.test";
  const password = "example-only-123";
  const user = {
    id: "u",
    firstName: "Buyer",
    lastName: null,
    email,
    phone: null,
    permissions: [],
    roleCodes: ["CUSTOMER"],
  };
  const requests: string[] = [];
  await page.route("**/api/v1/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.slice("/api/v1".length);
    requests.push(path);
    if (path === "/auth/session")
      return route.fulfill({ status: 401, json: {} });
    if (path === "/auth/register")
      return route.fulfill({
        status: 201,
        json: { data: { message: "Check inbox" } },
      });
    if (path === "/auth/verification/request") {
      expect(req.postDataJSON()).toEqual({ email });
      return route.fulfill({
        status: 202,
        json: { data: { message: "Accepted" } },
      });
    }
    if (path === "/auth/verification/confirm")
      expect(req.postDataJSON()).toEqual({ token, password });
    const data =
      path === "/auth/login"
        ? { user, accessToken: "isolated-token" }
        : path === "/me"
          ? user
          : path === "/me/cart"
            ? { lines: [] }
            : [];
    return route.fulfill({ json: { data } });
  });
  await page.goto("/register");
  await page.locator('[name="name"]:visible').fill("Buyer");
  await page.locator('[name="email"]:visible').fill(email);
  await page.locator('[name="password"]:visible').fill(password);
  await page.locator('[name="confirmPassword"]:visible').fill(password);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  expect(requests).not.toContain("/me");
  await expect(
    page
      .locator('input[type="password"]')
      .evaluateAll((inputs) =>
        inputs.some((input) => (input as HTMLInputElement).value.length > 0),
      ),
  ).resolves.toBe(false);
  await page.getByRole("button", { name: "Gửi lại liên kết xác minh" }).click();
  await page.locator('[name="email"]:visible').fill(email);
  await page.getByRole("button", { name: "Gửi lại email" }).click();
  await expect(page.getByText(/Nếu tài khoản cần xác minh/)).toBeVisible();
  await page.goto("/login");
  await page.goto("/verify-email#token=" + token);
  await expect(page.locator('[name="token"]:visible')).toHaveValue(token);
  expect(page.url()).not.toContain(token);
  await page
    .getByRole("button", { name: "Xác minh email", exact: true })
    .click();
  expect(requests).not.toContain("/auth/verification/confirm");
  await page.locator('[name="password"]:visible').fill(password);
  await page
    .getByRole("button", { name: "Xác minh email", exact: true })
    .click();
  await expect(page).toHaveURL(/\/login$/);
  await page.locator('[name="email"]:visible').fill(email);
  await page.locator('[name="password"]:visible').fill(password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Xin chào, Buyer/ }),
  ).toBeVisible();
  await expect(
    page.locator('a[href="/account/orders"], a[href="/account/wishlist"]'),
  ).toHaveCount(0);
  expect(requests.filter((p) => p.startsWith("/me")).sort()).toEqual([
    "/me",
    "/me/builds",
    "/me/cart",
  ]);
  await page.goto("/checkout");
  await expect(
    page.getByRole("heading", { name: "Chưa nhận đơn hàng" }),
  ).toBeVisible();
  expect(requests).not.toContain("/me/checkout/quote");
});

test("customer address book, sessions and password recovery are available", async ({
  page,
}) => {
  const token = "y".repeat(48);
  const password = "new-password-only";
  const paths: string[] = [];
  await page.route("**/api/v1/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.slice("/api/v1".length);
    paths.push(req.method() + " " + path);
    if (path === "/auth/reset-password")
      expect(req.postDataJSON()).toEqual({ token, newPassword: password });
    const data =
      path === "/auth/session"
        ? { requiresRefresh: false, accessToken: "test-token" }
        : path === "/me"
          ? {
              id: "u",
              firstName: "Buyer",
              roleCodes: ["CUSTOMER"],
              permissions: [],
            }
          : path === "/me/cart"
            ? { lines: [] }
            : path === "/me/sessions"
              ? [
                  {
                    id: "s",
                    createdAt: new Date().toISOString(),
                    deviceLabel: "Test Browser",
                  },
                ]
              : [];
    return route.fulfill({ json: { data } });
  });
  await page.goto("/account");
  await page.getByRole("link", { name: "Sổ địa chỉ" }).click();
  await page.getByLabel("Người nhận").fill("Buyer");
  await page.getByLabel("Số điện thoại").fill("0900000000");
  await page.getByLabel("Địa chỉ", { exact: true }).fill("Test Address");
  await page.getByRole("button", { name: "Lưu địa chỉ" }).click();
  await expect(page.getByText("Đã lưu địa chỉ")).toBeVisible();
  expect(paths).toContain("POST /me/addresses");
  await page.getByRole("link", { name: "Bảo mật & phiên" }).click();
  await expect(page.getByText(/Test Browser/)).toBeVisible();
  await page.getByLabel("Mật khẩu hiện tại").fill("old-password-only");
  await page.getByLabel("Mật khẩu mới").fill(password);
  await page.getByRole("button", { name: /Đổi mật khẩu và đăng xuất/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(paths).toContain("PATCH /me/password");
  await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
  await page.locator('[name="email"]:visible').fill("customer@example.test");
  await page.getByRole("button", { name: "Gửi yêu cầu" }).click();
  await expect(page.getByText(/Nếu email đủ điều kiện/)).toBeVisible();
  await page.goto("/reset-password#token=" + token);
  await expect(page.locator('[name="token"]:visible')).toHaveValue(token);
  expect(page.url()).not.toContain(token);
  await page.locator('[name="password"]:visible').fill(password);
  await page.locator('[name="confirmPassword"]:visible').fill(password);
  await page.getByRole("button", { name: "Gửi yêu cầu" }).click();
  await expect(
    page.getByText("Đã đổi mật khẩu. Vui lòng đăng nhập lại."),
  ).toBeVisible();
  await expect(page.locator('[name="token"]:visible')).toHaveValue("");
  await expect(page.locator('[name="password"]:visible')).toHaveValue("");
  expect(paths).toContain("POST /auth/reset-password");
});
