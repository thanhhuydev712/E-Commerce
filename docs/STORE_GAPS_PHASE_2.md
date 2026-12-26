# Rà lại khả năng vận hành cửa hàng sau giai đoạn 2

Ngày 26/12/2026. Đánh giá dựa trên mã nguồn trong Rogforce/E-Commerce và kiểm thử cục bộ. Phạm vi [quản trị](STAFF_PORTAL.md) đã mở rộng, website chưa sẵn sàng nhận tiền hoặc giao hàng thật.

## Ưu tiên trước đơn COD đầu tiên

| Phần việc | Hiện trạng và bằng chứng | Điều kiện để mở |
| --- | --- | --- |
| Vòng đời đơn hàng | [API đơn](../api/src/modules/commerce/commerce.controller.ts) có tạo và hủy. [Quản trị](../api/src/modules/commerce/operations.controller.ts) có tra cứu và ghi chú, chưa có đóng gói hay bàn giao. | Mỗi lần chuyển trạng thái phải kiểm tra trạng thái cũ, quyền, phiên bản và ghi lịch sử. Kiểm thử hai nhân viên thao tác cùng lúc, khách hủy khi đang đóng gói và giao thất bại. |
| Kho và serial | [Điều chỉnh kho](../api/src/modules/inventory/inventory.service.ts) kiểm tra phiên bản, không xử lý hàng theo serial. [Đặt đơn](../api/src/modules/commerce/order.service.ts) có giữ tồn, chưa có luồng hoàn tất xuất. | Chốt giữ, xuất và nhập trả theo đơn, không trừ hai lần. Thêm nhập hàng từ nhà cung cấp, kiểm kê, quản lý serial, kích hoạt bảo hành khi giao. |
| Giao vận và COD | Phí [hiện tính theo giá trị giỏ và loại dịch vụ](../api/src/modules/commerce/order.service.ts#L151). [Theo dõi](../front/src/features/orders/order-live.tsx) đọc lịch sử đơn. | Chọn khu vực phục vụ, tính phí theo địa chỉ và kiện hàng, tạo vận đơn, cập nhật hành trình, xử lý giao lại. Phân biệt đã giao, đã thu hộ và tiền đã về cửa hàng. |
| Dữ liệu và cam kết | [Showroom](../front/src/features/content/showrooms-page.tsx#L92), [chính sách](../front/src/features/content/content-page.tsx) và [ảnh](../front/src/features/catalog/product-gallery.tsx) còn ghi minh họa. | Duyệt pháp nhân, liên hệ, SKU, tồn đầu kỳ, giá, phí, đổi trả, dữ liệu cá nhân, chứng từ và nội dung bảo hành. Không xóa nhãn demo trước khi thay dữ liệu. |
| Quyền và vận hành | Cổng nhân viên có phân quyền và nhật ký. Chưa chạy trên AWS với quyền DB thực, chưa có MFA tích hợp, chưa nghiệm thu email thật cho khách. | Chuẩn bị người quản trị đầu tiên, xác thực nhiều lớp, quy trình khôi phục và thu hồi tài khoản nhân viên. Diễn tập sao lưu, phục hồi DB và ảnh cùng nhau, giám sát lỗi và cảnh báo khi tồn bất thường. |

## Trước khi thu tiền trực tuyến

- [Stripe](../api/src/modules/commerce/stripe.gateway.ts) vẫn giới hạn test. [Đối soát](../api/src/modules/commerce/stripe-payment.service.ts#L543) tự thử lại nhưng thiếu cảnh báo sự cố kéo dài. Xác nhận phương thức thanh toán, webhook, giao dịch đến muộn, chi phí và khớp sổ.
- Hỗ trợ trả lời được yêu cầu, chưa có quy trình duyệt trả từng mặt hàng, kiểm hàng trả, duyệt hoàn một phần, gửi yêu cầu đến nhà cung cấp và nhận kết quả. Tách hoàn tiền khỏi nhập lại tồn.
- Tra cứu chứng từ trong giao diện chưa bao gồm phát hành hóa đơn, điều chỉnh hóa đơn và báo cáo doanh thu theo kỳ.

## Khoảng trống khác khi mở rộng

- [Storefront](../api/src/modules/storefront/storefront.service.ts) giới hạn 1.000 sản phẩm, trả một ảnh chung và chỉ đọc một số thuộc tính hiển thị. Cần phân trang từ máy chủ, đồng bộ ảnh theo SKU và ánh xạ thông số kỹ thuật sang bộ lọc và PC Studio. Không mặc định mọi thuộc tính mới sẽ có mặt trên trang bán.
- [Trang khuyến mãi](../front/src/features/content/promotions-page.tsx) vẫn sử dụng nhóm nội dung biên tập. Mã tạo trong quản trị dùng cho logic báo giá, không tự biến thành banner công khai. Còn thiếu lịch chiến dịch, quản lý bài viết, trang chính sách và banner trên giao diện.
- [Đánh giá](../api/src/modules/commerce/commerce.service.ts) yêu cầu đơn hoàn tất. Đã có kiểm duyệt nhưng chưa thể tạo đánh giá sau mua trên bản khách đang khóa đơn. Còn thiếu thông báo trả lời hỗ trợ, theo dõi thời hạn xử lý, báo cáo hiệu quả theo nhân viên.
- Bảng tổng quan hiện hiển thị số liệu tích lũy. Cần thêm lọc theo kỳ, giá vốn, chi phí vận chuyển, lợi nhuận, hàng chậm bán và xuất báo cáo phục vụ đối soát.

Đề xuất giai đoạn 3 bắt đầu bằng một đơn COD đi từ xác nhận, giữ kho, đóng gói, xuất kho, giao hàng đến đối soát. Nghiệm thu cả nhánh hủy và hoàn hàng trên dữ liệu thử trước khi thay giới hạn tại [lớp kiểm soát API](../api/src/platform/preview.ts).
