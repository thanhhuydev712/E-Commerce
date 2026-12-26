# Rà soát mở bán RIGFORCE STORE

Phạm vi ngày 26/12/2026 trên nhánh develop, commit 4332ae4. Mục tiêu đánh giá là nhận đơn và tiền thật. Đề xuất thử COD trên staging trước, giữ thanh toán online tắt cho đến khi nghiệm thu riêng.

## Kết luận

Chưa nên mở bán. Có thể tiếp tục dùng bản demo giới hạn. Theo [bằng chứng staging ngày 20/11](verification/2026-11-20-password-recovery-live.json), ứng dụng 56aff7c đã thử SMTP cho tài khoản mẫu, còn đăng ký, báo giá và tạo đơn trả 503. Đây là kết quả lịch sử. Chưa kiểm tra AWS hiện tại.

## Điều kiện trước đơn COD đầu tiên

| Việc cần làm | Bằng chứng trong mã | Cách nghiệm thu trên staging |
| --- | --- | --- |
| Tách chế độ bán hàng khỏi demo | [Compose](../compose.deploy.yaml#L31) và [trình lấy biến môi trường](../infra/deploy/fetch-env.sh#L110) cố định preview. [API](../api/src/platform/preview.ts#L14) chỉ cho phép một số đường dẫn. | Dùng môi trường và quyền DB riêng cho bán hàng. Kiểm tra khách đặt được COD, khách khác không xem được đơn, admin và webhook vẫn bị giới hạn đúng quyền. Thử quay về trạng thái ngừng nhận đơn mà vẫn xử lý được đơn cũ. |
| Hoàn thiện tài khoản khách | [Cấu hình](../api/src/platform/environment.ts#L15) buộc recovery chạy cùng demo và preview. [SMTP production](../api/src/platform/environment.ts#L119) phụ thuộc recovery và danh sách tối đa 5 email. [Đăng ký](../api/src/modules/auth/auth.service.ts#L137) kích hoạt tài khoản và cấp phiên ngay. | Chốt khi nào bắt buộc xác minh email. Thử đăng ký, nhận thư trong hộp thư thật, đổi mật khẩu, kiểm tra phiên cũ bị thu hồi và link không dùng lại được. Giữ giới hạn tần suất và theo dõi gửi lỗi. |
| Hoàn tất xuất kho, giao hàng và thu hộ | [Tạo đơn](../api/src/modules/commerce/order.service.ts#L279) xác nhận COD chưa thanh toán và [giữ tồn](../api/src/modules/commerce/order.service.ts#L375). [API đơn](../api/src/modules/commerce/commerce.controller.ts#L77) có tạo, xem, hủy. [Admin](../api/src/modules/commerce/admin.controller.ts#L16) mới có tổng quan. Chưa thấy thao tác kết thúc giữ tồn khi giao thành công. | Cho nhân viên xử lý đóng gói, xuất kho, mã vận đơn, giao thành công hoặc thất bại, nhập hàng trả và đối soát tiền thu hộ. Mỗi bước có phân quyền, nhật ký và chống ghi lặp. Hai người mua sản phẩm cuối cùng chỉ một người thành công. Gửi lại sự kiện giao hàng không trừ kho hay ghi tiền hai lần. |
| Chốt dữ liệu bán thật | [Phí giao](../api/src/modules/commerce/order.service.ts#L154) tính theo gói và ngưỡng. [Tóm tắt đơn](../front/src/features/checkout/components/order-summary.tsx#L49), [footer](../front/src/components/layout/store-footer.tsx#L115) và [showroom](../front/src/features/content/showrooms-page.tsx#L92) ghi dữ liệu minh họa. [Trang tài khoản](../front/src/features/auth/auth-live.tsx#L77) còn dùng RIGFORGE. | Duyệt SKU, ảnh, giá, tồn, phí theo vùng, thuế, bảo hành, đổi trả, thông tin người bán và tên thương hiệu. Đối chiếu tổng ở trang thanh toán, đơn lưu và số tiền thu hộ. Tách dữ liệu mẫu khỏi danh mục bán. |

## Trước khi bật thanh toán online

- [Gateway](../api/src/modules/commerce/stripe.gateway.ts#L17) chỉ nhận khóa thử nghiệm. [Webhook](../api/src/modules/commerce/stripe-payment.service.ts#L261) bỏ qua sự kiện live. Cần tách cấu hình, dữ liệu và webhook theo môi trường. Thử thanh toán thành công, thất bại, hết hạn, sự kiện lặp và sai thứ tự.
- [Thanh toán đến sau khi hủy](../api/src/modules/commerce/stripe-payment.service.ts#L429) tạo yêu cầu hoàn REQUESTED. Lệnh hoàn trong [script sandbox](../api/test/stripe-refund-sandbox-smoke.mjs#L13) chưa phải quy trình vận hành. Cần duyệt, gọi nhà cung cấp, lưu mã giao dịch, thử lại an toàn và xác nhận tiền đã hoàn. Cảnh báo khi [đối soát](../api/src/modules/commerce/stripe-payment.service.ts#L586) lỗi liên tiếp hoặc giao dịch treo quá hạn.

## Vận hành và kiểm thử

- [CI](../.github/workflows/ci.yml#L57) có build, lint, unit và Docker smoke. [Smoke](../infra/scripts/smoke-docker.mjs#L62) không tạo đơn. Bổ sung kiểm thử PostgreSQL và trình duyệt cho hành trình mua, hủy, giao và thu tiền trước khi phát hành. Theo dõi tỷ lệ tạo đơn lỗi, chênh lệch tồn và số đơn chưa thu tiền.
- [CloudFormation](../infra/aws/cloudformation.yaml#L276) có backup RDS, MultiAZ tắt. Một EC2 chạy ứng dụng, [media nằm trên volume](../compose.deploy.yaml#L40). Chốt thời gian khôi phục và mức mất dữ liệu chấp nhận được, sao lưu media ngoài máy, thử phục hồi DB cùng ảnh trên máy mới. Đồng bộ bootstrap với helper đang dùng trước khi thay EC2 theo [ghi chú triển khai](PROJECT_STATUS.md#L7).
- Kiểm tra lại trên máy với Node 24.19.0, npm ci theo lockfile và bỏ qua lifecycle scripts. Prisma generate, build API, 71/71 unit test trong 10 tệp và build Next.js 30/30 trang đều thành công. Chưa chạy E2E PostgreSQL, trình duyệt, tải đồng thời, gửi thư, thanh toán hay diễn tập phục hồi thật. Không thay đổi cấu hình AWS hoặc dữ liệu.
