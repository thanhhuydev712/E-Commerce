# Triển khai RIGFORCE STORE

Website hiện tại trên AWS là môi trường staging. Cổng bán hàng dùng HTTPS, tài khoản khách và quy trình COD. Cổng nhân viên dùng origin, khóa JWT và vai trò database riêng trên cùng database kinh doanh. Chọn đúng tệp cấu hình và image đã qua CI theo digest trước khi khởi động.

[Cấu hình AWS production](../infra/aws/production/README.md) · [Mẫu nhập danh mục](CATALOG_INPUT.md) · [Thiết lập GHN](GHN_ONBOARDING.md)

## Dữ liệu và cấu hình bắt buộc

- Dùng PostgreSQL riêng với TLS `verify-full`, sao lưu tự động và kế hoạch khôi phục. Chạy migration bằng tài khoản chuyên trách và đồng bộ quyền ứng dụng bằng `npm run seed:access`. Quyền đọc dấu kiểm tra trong `audit_logs` cần có ở cả hai vai trò runtime. API từ chối khởi động nếu database chứa dấu do seed catalog mẫu của repo tạo. Giữ nhật ký để đối soát.
- Nhập mã SKU, biến thể, giá VND, tồn đã kiểm kê, kho, ảnh có quyền sử dụng và thông tin bảo hành theo SKU. Dùng cổng nhân viên cho catalog, giá, ảnh và tồn. Nạp nội dung hiển thị và các trang giao hàng, bảo hành, đổi trả, quyền riêng tư đã duyệt vào database. Kiểm tra danh tính người bán và thông tin liên hệ trên các trang đã xuất bản.
- Cấu hình SMTP gửi được đến địa chỉ khách, với sender đã xác minh. Xác nhận nhận được email đăng ký, xác thực và khôi phục trên trình duyệt. Dùng thông tin xác thực riêng cho production. [Cấu hình tài khoản](CUSTOMER_ACCOUNTS.md)
- Đặt cổng nhân viên sau mạng nội bộ hoặc hệ thống truy cập có MFA. Nghiệm thu đăng nhập nhân viên, quyền theo vai trò, ảnh dùng chung và log nghiệp vụ. [Cấu hình nhân viên](STAFF_PORTAL.md)
- Cấu hình kho lấy hàng, địa bàn, biểu phí và đối soát. Giữ tiếp nhận COD ở trạng thái tạm dừng trong lúc nhập dữ liệu và kiểm tra. GHN và Stripe live chỉ mở khi có tài khoản, hợp đồng hoặc thông tin đối soát phù hợp và đã nghiệm thu từng tích hợp. [Vận hành COD](COD_OPERATIONS.md) · [Thanh toán, giao vận và hậu mãi](PHASE_4_OPERATIONS.md)

## Kiểm tra cấu hình phát hành

Mỗi tệp Compose env đặt `DEPLOY_ENVIRONMENT=production` và trỏ đến thư mục cấu hình, chứng chỉ và origin tương ứng. Cổng khách dùng `production-runtime.env` và `production-migration.env`. Cổng nhân viên dùng `staff-runtime.env`. Cất các tệp runtime ngoài Git. Cả hai cổng giữ allowlist API bật và có `INTERACTIVE_DEMO=false`.

```sh
docker compose --env-file /path/to/customer.compose.env -f compose.deploy.yaml -f compose.accounts.yaml config --quiet
docker compose --env-file /path/to/staff.compose.env -f compose.deploy.yaml -f compose.staff.yaml config --quiet
```

Triển khai hai cấu hình đã kiểm tra vào hạ tầng dành cho production. Cấp TLS cho hai origin, chạy migration trước API, rồi chờ healthcheck của API, Next và Nginx. Kiểm tra trang sản phẩm, ảnh thực tế, trang chính sách và việc website công khai từ chối các API nhân viên. Lưu bản phát hành trước, bản sao lưu và bằng chứng khôi phục trước khi chuyển DNS.

Nghiệm thu trọn luồng đăng ký, xác thực, đặt COD, giữ tồn, bàn giao, giao hàng, hủy hoặc hoàn, đối soát và hậu mãi trên HTTPS. Đối chiếu số tiền, số dư kho, mã vận đơn và nhật ký. Mở nhận đơn sau khi hai cổng và các quy trình này đạt. [Checklist mở bán](SANDBOX_ACCEPTANCE.md)

Khi có dữ liệu và chính sách đã duyệt, bổ sung overlay COD cho cổng khách trong đợt nghiệm thu trước khi mở nhận đơn. Release AWS có cấu hình xuất bản image production sau CI. Lần triển khai bán hàng cần stack production và thao tác qua quyền vận hành riêng.
