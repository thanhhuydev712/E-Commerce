# Giai đoạn 1 — tài khoản khách hàng

Ngày 26/12/2026. Phạm vi là mã nguồn, cấu hình và kiểm thử cục bộ. AWS hiện hữu tiếp tục dùng quy trình demo. Chưa cấp hạ tầng hoặc bí mật production.

## Chọn môi trường

| Thuộc tính | Demo hiện hữu | Production tài khoản |
| --- | --- | --- |
| Cấu hình | [compose.deploy.yaml](../compose.deploy.yaml) | File bên trái cộng [compose.accounts.yaml](../compose.accounts.yaml) |
| CUSTOMER_ACCOUNTS_ENABLED | false | true |
| PREVIEW_READ_ONLY | true | true |
| INTERACTIVE_DEMO | Tùy cấu hình demo | false |
| PASSWORD_RECOVERY_ENABLED | Tùy cấu hình demo | true |
| Email | Khi mở recovery, chỉ reset cho danh sách thử | SMTP bắt buộc, xác minh và reset cho CUSTOMER |
| Tệp môi trường | runtime.env và migration.env | production-runtime.env và production-migration.env |

PREVIEW_READ_ONLY giữ danh sách đường dẫn được phép. Production thiếu cờ này sẽ dừng khởi động. Chế độ mới mở tài khoản cá nhân, hỗ trợ khách hàng, giỏ và cấu hình PC bên cạnh danh mục công khai. API từ chối đơn, báo giá, thanh toán, webhook, quản trị và lưu trữ tài khoản. Local development vẫn dùng compose.yaml.

## Cấu hình trước khi triển khai

1. Dùng domain, thư mục SHARED_DIR, DB, vai trò runtime/migration, khóa JWT, SMTP và chứng chỉ riêng. Không trỏ đến staging. Tên project Compose mặc định là rigforce-production-accounts. Không chia sẻ COMPOSE_PROJECT_NAME, volume hay cổng công khai với demo. Không chạy helper tạo tài khoản demo hoặc trigger giới hạn reset của demo trên DB này.
2. Cấp production-runtime.env ngoài Git. Khai báo DATABASE_URL với sslmode=verify-full và sslrootcert=/run/certs/rds-global-bundle.pem, JWT_SECRET và JWT_REFRESH_SECRET độc lập, ALLOWED_ORIGINS và STOREFRONT_URL đúng origin HTTPS. Cấu hình SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD và SMTP_FROM. Bỏ PASSWORD_RECOVERY_ALLOWED_EMAILS. Không chuyển file này cho frontend. Không dùng credential SES giới hạn người nhận của demo.
3. Cấp production-migration.env riêng với DATABASE_URL và PRISMA_MIGRATION_DATABASE_URL cùng DB, cùng vai trò migration, xác minh TLS theo [quy trình migration](../infra/deploy/README.md). Chỉ bootstrap DB mới bằng track Docker. DB phải có bảng auth_recovery_requests và role CUSTOMER. Không chạy seed dữ liệu demo. Vai trò runtime cần đọc catalog và phân quyền, ghi hồ sơ, gán duy nhất CUSTOMER khi tạo tài khoản, quản lý phiên, địa chỉ, challenge, hàng đợi, yêu cầu hỗ trợ, giỏ và PC, ghi audit. Kiểm chứng quyền DB bằng tài khoản runtime trước khi nhận người dùng. Không cấp quyền ghi giá, tồn kho, đơn hoặc thanh toán.
4. Chuẩn bị file biến Compose riêng gồm DEPLOY_ENVIRONMENT=production, SHARED_DIR, DOMAIN_NAME và ba image API_IMAGE, FRONT_IMAGE, TOOLS_IMAGE theo digest. Kiểm tra mô hình mà không in secret bằng lệnh sau. Workflow deploy AWS hiện tại không tự ghép overlay này.

~~~sh
docker compose --env-file /path/to/production.compose.env -f compose.deploy.yaml -f compose.accounts.yaml config --quiet
~~~

## Hành vi và nghiệm thu

- Đăng ký trả 201 với thông báo chung, không cấp cookie hoặc access token. Đăng ký lại không thay mật khẩu. Khi tạo mới, lưu tài khoản và xếp thư trong cùng giao dịch. Giới hạn gửi theo địa chỉ và mục đích là một lần mỗi phút, tối đa 5 lần trong 24 giờ. Hàng đợi giới hạn 1.000 yêu cầu chờ. Nếu chưa nhận thư, khách có thể gửi lại ở trang xác minh.
- Liên kết có hiệu lực tối đa 30 phút. Mã nằm sau dấu #, giao diện xóa khỏi thanh địa chỉ. Xác minh cần mã và mật khẩu hiện tại. Nếu quên mật khẩu trước khi xác minh, đặt lại mật khẩu rồi xác minh bằng mật khẩu mới. Login, khôi phục phiên, refresh và API dùng access token đều yêu cầu tài khoản ACTIVE đã xác minh, chỉ có vai trò CUSTOMER.
- Kiểm tra đăng nhập, đổi hồ sơ, thêm/sửa/xóa địa chỉ, thu hồi phiên, đổi và đặt lại mật khẩu. Sau đổi/reset, thử lại cookie cũ và access token cũ, cả hai phải bị từ chối. Kiểm tra hộp thư thật, thư rác, liên kết hết hạn, thư gửi lặp và theo dõi số bản ghi FAILED hoặc PROCESSING quá hạn. Không ghi log email, payload hoặc token.
- Chạy trong api với TEST_DATABASE_URL chỉ đến PostgreSQL kiểm thử cô lập, sau khi generate Prisma. Dùng npm test và npm run test:e2e -- customer-accounts identity. Suite tạo và dọn schema ngẫu nhiên. SMTP được giả lập. Trong front, trỏ LIVE_BASE_URL đến Next chạy ở chế độ tài khoản với danh mục kiểm thử, đặt LIVE_INCLUDE_UI=1 và LIVE_CUSTOMER_ACCOUNTS_TEST=1 rồi chạy npx playwright test customer-accounts.spec.ts. Kiểm thử trình duyệt giả lập API.
- Khi cần dừng, tạm ngừng nhận yêu cầu tại ingress, giữ DB và hàng đợi riêng, chuyển về bản đã kiểm chứng với cùng chính sách tài khoản hoặc trang bảo trì. Không chuyển khách sang DB demo, không tắt PREVIEW_READ_ONLY. Nghiệm thu tiếp trên môi trường cô lập với HTTPS, SMTP và quyền DB thực trước khi công khai.
