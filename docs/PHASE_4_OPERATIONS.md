# Giai đoạn 4 — giao vận, Stripe và hậu mãi

Xem [kết quả sandbox và điều kiện mở production](SANDBOX_ACCEPTANCE.md) trước khi chọn môi trường tích hợp.

Các tính năng dùng schema thương mại v2 hiện có. Chạy build và đồng bộ 24 quyền qua `seed:access` trên môi trường đã chọn. Dùng cùng cơ sở dữ liệu kinh doanh cho cổng khách và cổng nhân viên với vai trò DB, origin và JWT riêng như các giai đoạn trước. Kiểm tra riêng quyền đọc, ghi và khóa hàng của hai vai trò DB trước khi vận hành.

## Vận chuyển GHN

- Cổng nhân viên đọc `GHN_MODE=test|live`, `GHN_TOKEN`, `GHN_SHOP_ID` và `GHN_WAREHOUSE_CODE` từ môi trường runtime. Mã kho phải khớp kho lấy hàng trong hồ sơ shop GHN. Dùng đúng môi trường cho token và shop ID.
- Trong **Đơn hàng**, đóng gói rồi nhập tỉnh/thành, phường/xã theo địa chỉ hai cấp và số đo kiện. Tích hợp dùng gói tiêu chuẩn dưới 20 kg. Cửa hàng trả phí hãng. Mức thu hộ lấy từ tổng đơn phía máy chủ, tối đa 50 triệu đồng cho GHN. Đơn trả trước và đơn đổi cùng SKU có mức thu hộ bằng 0.
- Hệ thống lưu yêu cầu ban đầu và dùng mã kiện làm `client_order_code`. Nếu mất phản hồi, thử lại cùng yêu cầu để lấy lại mã vận đơn. Kiểm tra cổng GHN nếu hãng từ chối dữ liệu.
- Trên đơn chưa bàn giao đủ điều kiện, chọn **Hủy vận đơn GHN**. Hệ thống chặn bàn giao ngay khi gửi yêu cầu. Khi GHN xác nhận hủy, kiện và đơn nội bộ chuyển sang đã hủy, giải phóng tồn giữ và lượt ưu đãi. Tồn thực tế không đổi. Nếu GHN chưa xác nhận, hệ thống tiếp tục giữ tồn. Đối chiếu trên GHN rồi chọn **Thử lại hủy vận đơn GHN**. Khi hủy trực tiếp tại GHN, chọn **Đồng bộ hành trình GHN** trong RIGFORCE.
- Đơn Stripe đã thu tạo một yêu cầu hoàn tiền để kế toán xử lý trong mục **Hoàn tiền**. Hệ thống chỉ ghi số tiền đã hoàn sau khi Stripe xác nhận. Đơn đổi hàng có giá trị bằng 0 và hồ sơ đổi gốc vẫn chờ xử lý.
- Kiện đã bàn giao dùng **Yêu cầu GHN hoàn hàng** khi hãng báo giao thất bại, đang lưu kho hoặc chờ hoàn. Đồng bộ cho tới khi GHN báo **Đã hoàn**, rồi chọn **Nhận hàng hoàn** sau khi kho thực nhận và kiểm đủ hàng nguyên vẹn. Lúc này hệ thống mới nhập lại kho, cập nhật serial nếu có và tạo yêu cầu hoàn tiền Stripe. Đơn đổi hàng không phát sinh hoàn tiền. Kiện báo hủy sau bàn giao, hàng thiếu, hỏng hoặc hoàn một phần cần xử lý ngoại lệ. [Trả hàng GHN](https://developer.ghn.dev/vi/docs/order/return)
- Sau bàn giao thực tế, chọn **Bàn giao vận chuyển**. Chọn **Đồng bộ hành trình GHN** để cập nhật sự kiện theo mã đã lưu. Nhân viên xác nhận giao, hàng hoàn và tiền thu hộ sau đối chiếu. Phí hiển thị cho khách tiếp tục dùng biểu phí cửa hàng.
- Tài liệu GHN về [tạo đơn](https://developer.ghn.vn/vi/docs/order/create), [chi tiết đơn](https://developer.ghn.vn/vi/docs/order/info) và [mã đơn của shop](https://developer.ghn.vn/vi/docs/order/info-by-client-code).

## Stripe Checkout và hoàn tiền

- Dùng tài khoản Stripe đủ điều kiện nhận thẻ VND theo danh sách quốc gia đăng ký doanh nghiệp và các loại tiền hỗ trợ của Stripe. [Quốc gia hỗ trợ](https://stripe.com/global) · [Đơn vị tiền](https://docs.stripe.com/currencies).
- Phát triển dùng Stripe test như [luồng trước](STRIPE_V2.md). Production là lựa chọn riêng bằng [compose.stripe.yaml](../compose.stripe.yaml). Ghép sau stack khách đã bật COD hoặc sau stack nhân viên cần quyền hoàn tiền. Cấu hình live key và webhook signing secret tại runtime của API. Cổng khách đăng ký endpoint `/api/v1/webhooks/stripe`, nhận `checkout.session.completed` và `checkout.session.expired`.
- Nhân viên đóng gói đơn Stripe sau khi webhook có chữ ký hoặc tra soát server xác nhận đã thanh toán. Kiểm tra tài khoản, chế độ, đơn, tiền và VND. Giao đơn trả trước không thu hộ. Với kiện giao thất bại và đã nhập hoàn, kế toán xử lý yêu cầu hoàn tiền toàn đơn.
- Trong **Hoàn tiền**, kế toán xác nhận số tiền theo hồ sơ. Đơn COD ghi nhận mã chuyển khoản sau khi đã chuyển. Với Stripe, API gửi yêu cầu bằng khóa chống lặp và đối chiếu PaymentIntent, số tiền, đơn vị tiền và mã yêu cầu trước khi ghi sổ. Dùng lại thao tác để kiểm tra khoản chờ xử lý. Nếu mất phản hồi và đã quá 23 giờ, đối chiếu Stripe Dashboard trước khi xử lý tiếp.
- Tham chiếu [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment), [Refunds](https://docs.stripe.com/api/refunds/create) và [Idempotent requests](https://docs.stripe.com/api/idempotent_requests).

## Serial, bảo hành và đổi trả

- Trong **Kho hàng**, chọn kho và SKU rồi nhập danh sách serial, số tháng bảo hành và lý do. SKU chuyển sang theo dõi serial khi chưa có tồn và lịch sử bán. Với sản phẩm đã có chính sách, số tháng trên phiếu phải khớp. Nhân viên quét đủ serial đúng SKU và đúng kho khi bàn giao.
- Khi giao thành công, đơn lưu thời hạn bảo hành dựa trên chính sách đã chốt. Khách gửi hồ sơ từ đơn đã giao. Cổng nhân viên duyệt, nhận, sửa và đóng hồ sơ, có lịch sử trạng thái. Phân quyền `inventory.serial`, `warranty.manage`, `returns.manage` và `refunds.manage` theo nghiệp vụ.
- Khách có 14 ngày từ lúc giao để gửi yêu cầu cho từng dòng hàng trên đơn hoàn tất. Hàng theo serial xử lý từng chiếc. Thủ kho nhận, quét đối chiếu serial rồi chọn nhập bán lại hoặc tạm ngưng bán. Khoản hoàn từng phần dùng giá dòng sau giảm giá và giữ nguyên phí giao hàng. Việc ghi tiền hoàn xảy ra ở bước riêng.
- Đổi cùng SKU tạo đơn miễn phí từ kho gốc sau khi kiểm hàng và xác nhận đủ tồn. Khách thấy đơn mới trong tài khoản. Hồ sơ đổi tự đóng khi đơn thay thế giao thành công. Đổi khác SKU, chênh lệch giá, hàng cách ly theo serial cần đánh giá tiếp và kiện đổi giao thất bại được chuyển xử lý ngoại lệ.
- Nghiệm thu với tài khoản GHN đúng kho, hợp đồng hãng, tài khoản Stripe hỗ trợ VND, quyền DB runtime và webhook HTTPS. Kết quả kiểm thử cục bộ dùng PostgreSQL và phản hồi nhà cung cấp giả lập.
