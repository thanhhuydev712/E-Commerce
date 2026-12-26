# Nghiệm thu Stripe và GHN trước khi mở bán

## Stripe sandbox

Đã chạy trên PostgreSQL tạm và Nest ở loopback bằng khóa test sẵn có. Stripe CLI 1.57.0 nhận sự kiện từ cùng sandbox và chuyển tiếp webhook có chữ ký. CLI được lấy từ bản phát hành chính thức và kiểm tra SHA-256. [Bản phát hành CLI](https://github.com/stripe/stripe-cli/releases/tag/v1.57.0) · [Webhook cục bộ](https://docs.stripe.com/webhooks#local-listener)

| Thử nghiệm | Kết quả |
| --- | --- |
| Tạo và truy xuất Checkout Session VND | Đạt. Cùng khóa trả cùng phiên. Tắt Adaptive Pricing. Phiên thử đóng thành công. |
| Thu và hoàn tiền qua SDK | Đạt. Thẻ test thu 1.000.000 VND và hoàn đủ. Gọi lại cùng khóa trả cùng mã hoàn. |
| Thanh toán thẻ trên Stripe Checkout bằng Chrome | Đạt. Đơn thử nhận webhook thật qua Stripe CLI. API chuyển đơn sang CONFIRMED và ghi đúng tiền VND. |
| Hoàn tiền qua API nhân viên | Đạt. Dùng giao nhận giả lập để đủ điều kiện hoàn. Stripe xác nhận hoàn thành và DB ghi một giao dịch khi gửi lại yêu cầu. |
| Webhook hết hạn trên Nest | Đạt. Stripe đánh dấu phiên hết hạn, ứng dụng chuyển đơn EXPIRED và hoàn hàng giữ kho. Ledger không ghi CAPTURE. |
| HTTPS tại môi trường triển khai | Cần nghiệm thu endpoint, chứng chỉ, bí mật ký webhook và chuyển phát sự kiện trước khi bật live. |

### Chạy lại Stripe

Chạy tại `api/` sau build. `api/.env` có khóa `sk_test_` cho cùng sandbox. Lệnh dùng PostgreSQL riêng trên loopback, tạo schema ngẫu nhiên rồi dọn. Dùng PostgreSQL thử dùng một lần. Đặt `TEST_DATABASE_URL` cho database đó và `STRIPE_CLI_PATH` là đường dẫn tuyệt đối tới Stripe CLI đã xác minh. Có thể đặt `STRIPE_SECRET_KEY` trong môi trường tiến trình để dùng khóa test riêng. Chrome cục bộ và dependency Playwright của `front/` cần có sẵn.

~~~powershell
$env:RUN_STRIPE_HOSTED_SMOKE = '1'
node test/stripe-hosted-sandbox-smoke.mjs
Remove-Item Env:RUN_STRIPE_HOSTED_SMOKE
~~~

Đặt thêm `STRIPE_SMOKE_EXPIRE_ONLY=1` để xác minh webhook hết hạn, trả tồn giữ và không tạo giao dịch. Script lấy webhook signing secret do listener cấp, không ghi vào tệp hoặc nhật ký. Phiên chưa thu tiền được đóng sau phép thử. Nếu lần chạy dừng sau khi đã thanh toán mà chưa xác nhận hoàn, đối chiếu khoản thử trong Stripe Dashboard.

## GHN staging

Hiện chưa có tài khoản GHN staging. Hồi quy với phản hồi giả lập đã kiểm tra mã vận đơn, số tiền thu hộ, giữ/xuất kho, lỗi từ chối đầu vào, mất phản hồi và đồng bộ lặp. Trong lần gửi đầu tiên, lỗi HTTP 400 được GHN xác nhận bằng mã đã tài liệu hóa cho phép sửa dữ liệu. Sau kết quả mơ hồ, hệ thống giữ nguyên yêu cầu và mã kiện. Trước khi lưu mã vận đơn, API tra chi tiết và khớp đơn cùng số COD. [Tạo đơn GHN](https://developer.ghn.vn/vi/docs/order/create) · [Thông tin đơn](https://developer.ghn.vn/vi/docs/order/info)

Khi có tài khoản, dùng [mẫu cục bộ](../infra/deploy/ghn-sandbox.env.example) và lưu giá trị tại `infra/.local/ghn-sandbox.env` đã được Git bỏ qua. Token và shop ID phải thuộc môi trường staging. Dùng địa chỉ thử hai cấp và số điện thoại thử hợp lệ do shop cho phép. Chạy tại `api/`.

~~~powershell
$env:RUN_GHN_SANDBOX_SMOKE = '1'
node test/ghn-sandbox-smoke.mjs
Remove-Item Env:RUN_GHN_SANDBOX_SMOKE
~~~

Script gọi cổng staging, thử tạo vận đơn COD, kiểm tra truy xuất bằng mã shop, thử lại cùng mã kiện và xác minh đã hủy. Sau khi phép thử này qua, cấu hình GHN mode test cho cổng nhân viên thử và kiểm tra cả thao tác từ giao diện với cùng shop, kho và địa chỉ. [GHN tra cứu theo mã shop](https://developer.ghn.vn/vi/docs/order/info-by-client-code) · [GHN hủy đơn](https://developer.ghn.vn/vi/docs/order/cancel)

## Vá dependency

| Phạm vi | Trước | Sau |
| --- | --- | --- |
| API production | 9 mục, gồm 1 nghiêm trọng và 7 mức cao | 0 |
| API đầy đủ | 17 mục, gồm 2 nghiêm trọng và 11 mức cao | 0 |
| Frontend production | 1 mục mức vừa | 0 |
| Frontend đầy đủ | 9 mục, gồm 1 nghiêm trọng | 0 |

Cập nhật NestJS Config/Swagger và Vite trong major hiện dùng. Các override khóa bản vá của dependency gián tiếp. Riêng `minimatch` của TypeScript ESLint và `tmp` của external-editor được nâng ngoài khoảng phiên bản cũ của gói cha để lấy bản vá. Kiểm tra lại các override khi gói cha cập nhật. Prisma 7.10.1 và lịch sử migration được giữ nguyên. Nguồn bản vá [Vite](https://github.com/vitejs/vite/releases/tag/v8.3.7), [minimatch](https://github.com/advisories/GHSA-3924-r96c-gp9w) và [tmp](https://github.com/advisories/GHSA-7c78-jf6q-g5cm).

Generate Prisma, build và lint hai ứng dụng, định dạng frontend, 78 ca đơn vị, 65 ca PostgreSQL và 4 ca Chrome quản trị đã qua. Script migration áp dụng thành công trên DB mới, lần chạy thứ hai không có migration chờ, seed tạo 183 sản phẩm. Lượt sau đã dựng image Linux và chạy smoke Docker/Nginx cục bộ. Xem kết quả bên dưới. Vẫn có cảnh báo pg về truy vấn đồng thời trên một client.

## Build Linux và smoke qua Nginx

Docker Engine 29.5.2 đã build API, công cụ migration và frontend cho linux/amd64 từ bản mã đang làm việc. Migration và seed với database mới đã qua. Smoke Nginx đọc 183 sản phẩm, HTML của ba trang, ảnh media và kiểm tra Origin. Diễn tập HTTPS và PostgreSQL TLS đạt 14 kiểm tra, gồm quyền DB chỉ đọc, từ chối CA sai, xác minh migration, khôi phục catalog/media và giữ dữ liệu qua lần thay container. Kiểm quyền đọc khóa trên Linux qua. Đã dọn stack thử. [Bằng chứng](verification/2026-12-26-linux-docker-ci.json)

Khi khởi động trên DB trống, health check vào trang chủ có thể trả HTTP 200 trong khi log frontend báo thiếu cấu hình hiển thị. Cần nạp cấu hình cửa hàng trước khi chuyển lưu lượng và kiểm tra nội dung trang sau seed/import. Lượt chạy cục bộ được đối chiếu với kết quả GitHub Actions dưới đây.

## GitHub Actions

Commit `fa943068988a036398133a4857d31e43c9c4e842` trên nhánh `ci/rigforce-linux-20261226` đã qua workflow CI. Các job `changes`, `application`, `docker`, `infrastructure` và `required` đều thành công. Job Docker đã build image Linux, chạy migration và seed, smoke qua Nginx, kiểm quyền khóa Linux và diễn tập TLS, preview chỉ đọc, khôi phục DB/media. [Kết quả GitHub Actions](https://github.com/thanhhuydev712/E-Commerce/actions/runs/51970794219)

SHA này đã được đưa lên `develop` và triển khai thành công lên AWS staging ở chế độ demo. Sau triển khai, HTTPS, API health, catalog 183 sản phẩm, ảnh và các giới hạn demo đều qua smoke. Đăng nhập thật chưa được nghiệm thu vì thông tin demo lưu cục bộ đã trả HTTP 401 trước triển khai. [Release AWS](https://github.com/thanhhuydev712/E-Commerce/actions/runs/51971769354) · [Deploy AWS](https://github.com/thanhhuydev712/E-Commerce/actions/runs/51972998850)

## Điều kiện mở production

Áp dụng [quy trình triển khai production](PRODUCTION_LAUNCH.md) cho cổng khách và cổng nhân viên. API của hai cổng kiểm tra dấu seed mẫu trong database khi khởi động ở production. Điều kiện mở bán bao gồm việc nhập dữ liệu đã duyệt, xác minh SMTP và nghiệm thu chính sách, tồn, giá, giao hàng và đối soát.

| Ưu tiên | Việc còn thiếu | Điều kiện đạt |
| --- | --- | --- |
| Chặn mở | GHN chưa nghiệm thu với shop staging | Tạo, đọc, hủy và xử lý timeout bằng tài khoản thực trên staging. Kiểm tra kho lấy, địa bàn, phí, COD, gói tiêu chuẩn và hợp đồng live. |
| Đã đạt | Audit dependency sau khi vá | API và frontend đều báo 0 ở audit đầy đủ và ở cây production. Đã build linux/amd64 và smoke Docker/Nginx với lockfile đã vá trên máy và GitHub Actions. |
| Chặn mở | Tài khoản Stripe live và webhook HTTPS | Xác minh tài khoản doanh nghiệp đủ điều kiện, VND, phí và nhận tiền. Cấu hình secret của từng endpoint, thử chữ ký, chi trả, tranh chấp và 3DS/decline theo nhóm ca. |
| Đã đạt cho ứng viên | CI trên SHA `fa943068` | Các job application, docker, infrastructure và required đã qua. Kiểm tra lại CI nếu SHA phát hành khác. [Lượt chạy](https://github.com/thanhhuydev712/E-Commerce/actions/runs/51970794219) |
| Chặn mở | Hạ tầng bán hàng riêng | Dựng với image theo digest, hai origin, DB sao lưu và quyền riêng cho khách và nhân viên. Nghiệm thu TLS, migration, restore, vòng xoay khóa, SMTP, MFA tại cổng nhân viên và rollback. |
| Chặn mở | Dữ liệu và quy trình thật | Thay SKU, tồn, phí, địa chỉ, nội dung đổi trả và bảo hành. Kiểm tra chứng từ bán hàng, ca giao COD hoặc trả trước, hoàn hàng và đối soát. |
| Điều kiện vận hành | Ngoại lệ GHN và xử lý tiền | Cần quy trình với hãng khi vận đơn sai, cần hủy hoặc phản hồi mơ hồ kéo dài. Cần cảnh báo đơn kẹt, Stripe DEAD/UNKNOWN và khoản hoàn chờ đối chiếu. Nhân viên hiện đồng bộ GHN và đối soát COD theo từng đơn. |

Triển khai thử tiếp theo dùng các hướng dẫn [giai đoạn 3](COD_OPERATIONS.md) và [giai đoạn 4](PHASE_4_OPERATIONS.md) trên stack riêng. AWS đang phục vụ demo theo [trạng thái dự án](PROJECT_STATUS.md).
