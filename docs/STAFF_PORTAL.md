# Giai đoạn 2 — cổng quản trị RIGFORCE STORE

Ngày 26/12/2026. Đường dẫn giao diện là /admin trên máy chủ nhân viên. Không triển khai cổng quản trị vào trang demo. Trang công khai chạy chế độ tài khoản khách hàng vẫn chặn mọi API quản trị.

## Phạm vi quyền

| Mục | Quyền cần có | Thao tác |
| --- | --- | --- |
| Tổng quan | store.read | Số sản phẩm, đơn, tài khoản hoạt động, hỗ trợ đang mở, đã thu trừ đã hoàn, tồn khả dụng và số đơn theo trạng thái. Số liệu tích lũy, chưa phải báo cáo lợi nhuận. |
| Sản phẩm | catalog.read | Xem và tìm theo tên hoặc SKU. Cấp thêm catalog.write để tạo, sửa, phân loại, lưu trữ, quản lý thương hiệu, thuộc tính, biến thể và xuất bản. pricing.write để đặt giá VND, media.write để tải và xem trước ảnh. |
| Kho | inventory.read | Tra theo kho hoặc SKU, xem số dư và lịch sử. Thêm inventory.adjust để tạo kho, tăng hoặc giảm tồn với lý do, số phiên bản và khóa chống ghi lặp. Có nhập kho, tạm ngưng bán và mở bán lại. Không cho điều chỉnh thủ công hàng quản lý theo serial. |
| Đơn hàng | orders.read | Tìm, lọc, xem dòng hàng, tổng tiền và trạng thái thanh toán. Thêm orders.note để lưu ghi chú nội bộ. Xem [quy trình COD](COD_OPERATIONS.md) cho orders.fulfill, orders.settle và shipping.manage. |
| Khuyến mãi | offers.manage | Tạo mã giảm tiền hoặc phần trăm, đơn tối thiểu, hạn và tổng lượt. Mỗi tài khoản một lượt cho mã mới. Có thể tắt và bật lại mã còn hiệu lực. |
| Tài khoản | accounts.read | Lọc và xem hồ sơ. accounts.manage cho khóa, kích hoạt và lưu trữ. Chỉ ADMIN được thay đổi trạng thái nhân viên khác. |
| Hỗ trợ | support.manage | Đọc, phản hồi và giải quyết yêu cầu. Khách xem phản hồi tại /account/support trên bản tài khoản. Không gửi email thông báo. |
| Đánh giá | reviews.manage | Duyệt, từ chối, ẩn hoặc đăng lại đánh giá. Server ghi người duyệt, thời điểm và kiểm tra phiên bản. |
| Phân quyền | access.read | Xem vai trò. Cần ADMIN có access.manage để tạo vai trò và đổi quyền. Gán vai trò ở mục Tài khoản với accounts.read và access.read. Quyền hệ thống do seed quản lý. |
| Nhật ký | audit.read | Tìm theo hành động, email hoặc ID đối tượng. Không xuất mật khẩu, token, IP hay nội dung nhật ký chi tiết. |

## Cách chạy và triển khai

1. Trong lab local, dùng luồng [khởi động hiện hữu](LOCAL_START.md) với PostgreSQL phát triển. Đăng nhập tại /admin bằng tài khoản được cấp quyền. Khi đổi phiên bản, trên đúng DB đích đã sao lưu, dùng npm run build và npm run seed:access trong api để đồng bộ quyền trong bản phát hành. Thao tác seed đó cập nhật quyền của ADMIN, không tự tạo người dùng hay gán quyền. Nếu chưa có quản trị viên, người vận hành DB cần cấp vai trò ADMIN ban đầu cho tài khoản nhân viên đã xác minh qua quy trình nội bộ. Không dùng tài khoản thử chung. Không có mật khẩu quản trị mặc định.
2. Production dùng [compose.staff.yaml](../compose.staff.yaml) ghép riêng với [compose.deploy.yaml](../compose.deploy.yaml), không ghép cùng compose.accounts.yaml hoặc pipeline AWS demo. Chuẩn bị DOMAIN_NAME riêng cho nhân viên, bộ image theo digest, DEPLOY_ENVIRONMENT, SHARED_DIR và chứng chỉ riêng. Cổng mặc định chỉ nghe trên 127.0.0.1 ở 8081 và 8443. Đặt sau mạng nội bộ hoặc cổng truy cập có MFA. Chưa có MFA trong ứng dụng.
3. Thư mục SHARED_DIR cần staff-runtime.env riêng. Cấu hình DATABASE_URL với TLS verify-full và CA đúng như [môi trường tài khoản](CUSTOMER_ACCOUNTS.md), cùng DB kinh doanh nhưng dùng vai trò và khóa JWT riêng. ALLOWED_ORIGINS và STOREFRONT_URL phải đúng origin HTTPS của nhân viên. STAFF_MEDIA_VOLUME phải là volume ảnh đang dùng bởi bản khách hàng trên cùng máy Docker. Nếu tách máy cần kho lưu trữ chung. Không dùng dữ liệu hoặc credential demo.
4. Kiểm tra mô hình trước khi khởi động. Ví dụ sau chỉ kiểm tra cấu hình. Cổng nhân viên không tự chạy migration, seed, gửi thư hoặc nhận đơn.

~~~sh
docker compose --env-file /path/to/staff.compose.env -f compose.deploy.yaml -f compose.staff.yaml config --quiet
~~~

5. Thử bằng tài khoản chỉ đọc, tài khoản quản trị đã xác minh và tài khoản khách. Khách và người chưa xác minh phải bị từ chối tại cổng nhân viên. Kiểm tra khóa người dùng, thu hồi phiên sau thay đổi vai trò, thử ghi lặp và xác minh nhật ký. Kiểm tra cả quyền DB với hai vai trò runtime thật. Khi cần dừng, ngắt ingress nhân viên, không hạ DB hoặc xóa volume ảnh dùng chung.

## Kiểm thử lặp lại

- Backend cần Prisma Client v2 đã generate. Trong api chạy npm test và npm run test:e2e -- staff-portal customer-accounts identity catalog với TEST_DATABASE_URL trỏ PostgreSQL dành riêng cho test. Các suite tạo schema riêng và dọn sau khi chạy.
- Trong front chạy npm run lint, npm run format:check và npm run build. Với Next chạy ở chế độ nhân viên và API storefront thử, đặt LIVE_BASE_URL, LIVE_ADMIN_TEST=1, LIVE_INCLUDE_UI=1 rồi chạy npx playwright test admin.spec.ts. Bài này giả lập API trình duyệt, kiểm tra quyền và trang sản phẩm ở 1366px và 390px.
- Trước khi phát hành thật cần kiểm thử lại với DNS, HTTPS, cơ chế đăng nhập nội bộ, quyền DB giới hạn và ảnh dùng chung của hai cổng. Việc ghép cấu hình trên máy không chứng minh các điều kiện đó đã đạt.
