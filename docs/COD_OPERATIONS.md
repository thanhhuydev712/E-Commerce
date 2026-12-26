# Giai đoạn 3 — vận hành đơn COD

Bản này phục vụ cửa hàng giao nguyên đơn từ một kho, dùng một vận đơn và thu đủ tiền VND. Nhân viên tạo vận đơn ở cổng của hãng rồi nhập mã vào RIGFORCE. Hệ thống không tự gọi hãng, theo dõi GPS, chuyển tiền hay phát hành hóa đơn.

## Chuẩn bị trước khi nhận đơn

1. Tạo môi trường riêng theo [tài khoản khách](CUSTOMER_ACCOUNTS.md) và [cổng quản trị](STAFF_PORTAL.md). Mỗi cổng dùng tên miền, JWT và vai trò DB riêng trên cùng DB kinh doanh. Không dùng DB hoặc thông tin xác thực demo. Bước này không tạo thêm bảng. Cần schema thương mại v2 cùng các migration hiện hành.
2. Trên đúng DB đích đã sao lưu, chạy `npm run build` rồi `npm run seed:access` trong api sau khi generate Prisma v2. Kiểm tra các quyền có trong bản phát hành. Xem [giai đoạn 4](PHASE_4_OPERATIONS.md) nếu dùng Stripe, GHN hoặc hậu mãi. Thao tác này cấp thêm quyền cho vai trò ADMIN hiện có. Cấp cho các vai trò khác theo bảng bên dưới, kiểm tra lại phiên đăng nhập sau khi đổi quyền.
3. Cấu hình dữ liệu thật, chính sách và địa bàn giao, giá VND, tồn đầu kỳ, kho hoạt động, phương thức liên hệ và nội dung trang giao hàng. Cần có cấu hình cửa hàng `storefront.presentation`. Kiểm tra mức phí ở **Đơn hàng → Phí giao hàng**. Chọn tạm dừng nhận COD cho tới khi sẵn sàng. Không chạy seed danh mục demo trên production.
4. Kiểm tra quyền DB tối thiểu bằng cả hai vai trò runtime. Ngoài quyền tài khoản, cổng khách cần đọc danh mục, phí, ưu đãi, tồn, đơn, vận đơn, lịch sử, chứng từ và thanh toán, khóa hàng người dùng và sản phẩm, ghi giao dịch giỏ, báo giá, đơn, giữ hoặc trả tồn, áp dụng hoặc giải phóng ưu đãi, tạo thanh toán chưa thu, ghi thông báo, khóa chống lặp và nhật ký. Cổng nhân viên cần quyền tương ứng cho kho, xuất hàng, thay đổi phí, giao nhận, thanh toán và đối soát. Vai trò DB chỉ đọc của demo không đủ. Không cấp quyền toàn schema. Thử cả lỗi quyền để xác minh rollback.
5. Chỉ ghép [compose.cod.yaml](../compose.cod.yaml) vào bản khách hàng sau [compose.accounts.yaml](../compose.accounts.yaml). Kiểm tra cấu hình bằng lệnh sau. Cổng quản trị vẫn chạy riêng với compose.staff.yaml.

~~~sh
docker compose --env-file /path/to/production.compose.env -f compose.deploy.yaml -f compose.accounts.yaml -f compose.cod.yaml config --quiet
~~~

Cả Next và Nest cần `COD_CHECKOUT_ENABLED=true` khi dùng cấu hình khách hàng. Giữ `PREVIEW_READ_ONLY=true`, `CUSTOMER_ACCOUNTS_ENABLED=true`, `PASSWORD_RECOVERY_ENABLED=true`, `INTERACTIVE_DEMO=false`, `STAFF_PORTAL=false` và không cấp khóa Stripe. Cấu hình COD mặc định tắt ở bản triển khai. Chế độ development đầy đủ vẫn phục vụ kiểm thử nội bộ. Không ghép overlay COD vào pipeline demo.

| Vai trò | Quyền ứng dụng | Công việc |
| --- | --- | --- |
| Điều phối | orders.read, orders.fulfill | Đọc địa chỉ và vận đơn, in phiếu, xử lý giao, hoàn hoặc hủy |
| Thủ kho | inventory.read, inventory.adjust | Nhập, kiểm kê, tạm ngưng bán và mở bán lại |
| Kế toán | orders.read, orders.settle | Đối soát từng đơn đã thu hộ |
| Quản lý | orders.read, shipping.manage | Đổi biểu phí, tạm dừng và mở lại tiếp nhận COD |
| Theo dõi | store.read, audit.read | Xem tiền chờ đối soát và nhật ký |

Nên dùng tài khoản riêng cho giao hàng và kế toán. Hệ thống kiểm tra từng quyền, chưa buộc hai người khác nhau. Thêm orders.note để lưu ghi chú nội bộ.

[Ảnh màn hình đóng gói và bàn giao trên dữ liệu thử](verification/2026-12-26-cod-pack.png)

## Quy trình tại cửa hàng

| Thao tác | Tác động và điểm kiểm tra |
| --- | --- |
| Báo giá và xác nhận | Khách đã xác minh chọn địa chỉ và phương thức giao. Máy chủ tính lại SKU, giá, ưu đãi, phí và tồn. Báo giá có hạn 10 phút. Phí chuẩn được miễn khi tổng trước giảm giá đạt ngưỡng. Giao nhanh vẫn thu phần chênh lệch. Đơn đã tạo giữ nguyên giá cũ. |
| Tiếp nhận | Chọn một kho hoạt động có đủ tất cả SKU. Giữ hàng khi đặt thành công. Giỏ và báo giá chưa giữ hàng. Khách tự hủy được trước đóng gói. |
| Đóng gói | Kiểm tra người nhận, điện thoại, địa chỉ, dịch vụ và số tiền thu hộ. Đóng gói tạo kiện ở trạng thái READY. In phiếu, đối chiếu SKU. Nhân viên có thể hủy kèm lý do trước bàn giao. Hủy giải phóng giữ hàng và lượt ưu đãi. |
| Bàn giao | Nhập mã hãng và vận đơn sau khi giao kiện cho hãng. SHIPPED trừ cả tồn thực tế và tồn giữ đúng một lần. Tìm đơn bằng mã đơn, email hoặc vận đơn. |
| Giao thất bại | Nhập lý do. FAILED vẫn ở ngoài kho. Chọn giao lại trên cùng vận đơn hoặc nhận hàng hoàn. Chỉ nhập hoàn khi đã kiểm đủ hàng nguyên vẹn. RETURNED nhập lại kho gốc, hủy đơn, giải phóng ưu đãi. |
| Giao và thu hộ | Chỉ xác nhận khi hãng báo đã giao và thu đủ tiền. Nhập đúng tổng tiền đơn. DELIVERED và thanh toán PENDING nghĩa là hãng đã thu hộ. Khách thấy đã thu tiền, cửa hàng chưa ghi nhận tiền về. |
| Đối soát | Lọc **Chờ đối soát COD**, kiểm tra bảng kê và tiền về. Nhập tổng thu hộ trước phí và mã dòng đối soát duy nhất, ví dụ mã bảng kê ghép với mã đơn. Khi khớp, ghi một giao dịch CAPTURE, chuyển thanh toán PAID và đơn COMPLETED. Theo dõi phí hãng riêng. |

**Kho hàng** hiển thị khả dụng bằng tồn thực tế trừ số giữ chỗ và số tạm ngưng bán. Nhập kho dùng số dương và ghi mã phiếu trong lý do. Điều chỉnh sau kiểm kê dùng số có dấu. Tạm ngưng bán và mở lại không thay đổi tồn thực tế. Chọn **Lịch sử** trên dòng kho và SKU để xem 50 biến động gần nhất. Lịch sử chung có phân trang.

## Ngoại lệ và kết ca

- Nếu bị báo phiên bản cũ, mất mạng hoặc thao tác trùng, tải lại đơn, đối chiếu trạng thái và nhật ký trước khi thử lại. Mã hãng, vận đơn và mã đối soát dùng 1–64 ký tự chữ số ASCII, dấu chấm, gạch dưới hoặc gạch ngang, bắt đầu bằng chữ hoặc số. Hệ thống chuẩn hóa thành chữ hoa.
- Chênh lệch tiền, sai vận đơn sau bàn giao, hàng thiếu hoặc hỏng, thay vận đơn, giao một phần và trả sau giao cần xử lý ngoại lệ riêng. Giữ nguyên trạng thái, ghi chú nội bộ, đối chiếu với kho và hãng. Không xác nhận thu đủ, tự nhập lại hàng hay sửa trực tiếp số dư để xóa chênh lệch. Chưa có luồng bù trừ, hoàn tiền hoặc quản lý serial.
- Cuối ca kiểm tra đơn mới còn giữ tồn, đơn giao thất bại và tổng **Chờ đối soát COD** trong Tổng quan. So khớp từng mã với bảng kê, kiểm tra tiền đã thu và lịch sử kho. Đơn COD không tự hết hạn.
- Khi tạm dừng nhận đơn, bật **Tạm dừng nhận đơn COD mới**. Cổng khách vẫn xem và hủy đơn đủ điều kiện. Khi cần đóng cả API đơn hàng, bỏ overlay COD ở cả Next và Nest, giữ dữ liệu và duy trì cổng nhân viên để xử lý đơn tồn.
- Trước khi phát hành, thử trên HTTPS với tài khoản giới hạn, SMTP, phí và hợp đồng hãng thật, một đơn giao thành công, một đơn hủy, một đơn hoàn, in phiếu, đối soát và khôi phục sao lưu. Kiểm thử cục bộ dùng dữ liệu giả, chưa kiểm chứng hạ tầng hay giao dịch thực.

## Kiểm thử lại

Trong api chạy build, lint và `npm test`. Đặt TEST_DATABASE_URL trỏ đến PostgreSQL kiểm thử riêng rồi chạy `npm run test:e2e -- storefront staff-portal customer-accounts identity catalog stripe`. Các bài kiểm thử dựng schema riêng. Xem [ca COD](../api/test/storefront.e2e-spec.ts), [kho](../api/test/catalog.e2e-spec.ts) và [giới hạn API](../api/src/platform/preview.spec.ts). Trong front chạy lint, format:check và build. Thử cả bản khách chỉ mở tài khoản, bản mở COD và cổng nhân viên.
