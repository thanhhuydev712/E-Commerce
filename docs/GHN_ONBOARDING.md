# Kết nối GHN cho RIGFORCE STORE

Hiện chưa có shop GHN thử nghiệm cho dự án. Website staging trên AWS đang dùng để trình diễn, còn GHN staging là môi trường thử nghiệm riêng của hãng. Bước đầu là tạo tài khoản GHN staging và xác nhận shop lấy hàng. Script nghiệm thu gọi cổng thử của GHN với dữ liệu giả.

## 1. Tạo shop thử và lấy thông tin

1. Đăng ký tại [cổng GHN staging](https://5sao.ghn.dev/) bằng thông tin liên hệ do bạn quản lý. Hoàn thành bước xác thực trên cổng GHN, rồi tạo hoặc chọn shop thử có địa chỉ lấy hàng. Nếu chưa tạo được shop đầu tiên, liên hệ GHN để được hỗ trợ tài khoản staging. [Các bước tích hợp của GHN](https://developer.ghn.vn/vi)
2. Đăng nhập [GHN Developer staging](https://developer.ghn.dev/vi), mở menu tài khoản, chọn **Quản lý token**, bấm biểu tượng xem Token API, nhập OTP và sao chép token. Giữ token và OTP trong phiên của bạn. Khi dùng danh sách IP cho phép, thêm địa chỉ IP công khai của máy sẽ chạy smoke hoặc cổng nhân viên thử. [Cách lấy token](https://developer.ghn.dev/vi/docs/token/get-token)
3. Lấy **ShopId** từ thông tin shop. Nếu cổng quản lý chưa hiển thị mã, đối chiếu shop bằng API **Lấy Shop** của staging. Chọn giá trị `shops[]._id` của shop đang hoạt động và có đúng địa chỉ lấy hàng. `client_id` là mã tài khoản chủ shop. [Lấy Shop](https://developer.ghn.dev/vi/docs/shop/get-shop)
4. Chuẩn bị địa chỉ nhận hàng giả mà GHN chấp nhận trên staging. Dùng tên tỉnh/thành và phường/xã hiện hành theo danh mục hai cấp của GHN, bỏ cấp quận/huyện và dùng số thử 10 chữ số bắt đầu bằng `0`. [Cấu trúc địa chỉ khi tạo đơn](https://developer.ghn.dev/vi/docs/order/create)

## 2. Chạy kiểm tra trực tiếp trên GHN staging

Từ thư mục `Rogforce/E-Commerce`, tạo bản sao mẫu vào đường dẫn Git bỏ qua.

```powershell
New-Item -ItemType Directory -Path infra/.local -Force | Out-Null
if (-not (Test-Path -LiteralPath infra/.local/ghn-sandbox.env)) {
    Copy-Item -LiteralPath infra/deploy/ghn-sandbox.env.example -Destination infra/.local/ghn-sandbox.env
}
```

Điền `GHN_TOKEN`, `GHN_SHOP_ID`, `GHN_TEST_ADDRESS`, `GHN_TEST_WARD`, `GHN_TEST_PROVINCE` và `GHN_TEST_PHONE` trong tệp cục bộ. Khi điền xong, báo rằng tệp đã sẵn sàng và giữ các giá trị trong tệp.

```powershell
Push-Location api
try {
    $env:RUN_GHN_SANDBOX_SMOKE = '1'
    node test/ghn-sandbox-smoke.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra GHN staging chưa đạt' }
} finally {
    Remove-Item Env:RUN_GHN_SANDBOX_SMOKE -ErrorAction SilentlyContinue
    Pop-Location
}
```

Script dùng các dependency API đã cài và từ chối chạy khi `NODE_ENV=production`. Kết quả đạt gồm tạo vận đơn COD thử, đọc lại đúng mã và số tiền, gửi lại cùng mã đơn nội bộ vẫn nhận cùng vận đơn, rồi xác nhận hủy. Nếu script yêu cầu kiểm tra dọn dẹp, tìm vận đơn theo mã `RF-SANDBOX-…` được in ra trong chính shop staging. Xác minh trạng thái, hủy vận đơn còn mở rồi mới chạy một lượt mới. [Tra cứu theo mã shop](https://developer.ghn.vn/vi/docs/order/info-by-client-code) · [Hủy đơn](https://developer.ghn.dev/vi/docs/order/cancel)

## 3. Nghiệm thu quy trình trong cổng nhân viên

Chuẩn bị cổng nhân viên và database thử cô lập, với tài khoản có hai quyền `orders.read` và `orders.fulfill`. API của cổng thử chạy `NODE_ENV=test`, `STAFF_PORTAL=true` và `PREVIEW_READ_ONLY=true`. Cấu hình runtime của API gồm `GHN_MODE=test`, token và ShopId của staging, cùng `GHN_WAREHOUSE_CODE` bằng đúng mã kho trên RIGFORCE. Mã kho RIGFORCE liên kết với địa chỉ lấy hàng của shop GHN và khác trường ShopId. API production từ chối `GHN_MODE=test`, vì vậy dùng cổng thử riêng cho bước này.

- Tạo đơn COD thử và đóng gói từ đúng kho. Trên **Đơn hàng**, chọn **Tạo vận đơn GHN**, nhập địa chỉ hai cấp và số đo kiện tiêu chuẩn dưới 20 kg. Đối chiếu mã vận đơn và số COD trên GHN. Với đơn đã thanh toán hoặc đơn đổi hàng, số tiền thu hộ là 0. [Tạo đơn GHN](https://developer.ghn.dev/vi/docs/order/create)
- Khi phản hồi mơ hồ hoặc bị mất kết nối, tra mã kiện trong GHN rồi thử lại cùng kiện và dữ liệu ban đầu. Kiểm tra rằng ứng dụng chỉ lưu một mã vận đơn. Nếu mã hoặc số tiền lệch, dừng bàn giao và đối chiếu với GHN.
- Dùng **Đồng bộ hành trình GHN** và xác minh chạy lại cùng trạng thái chỉ ghi một sự kiện. Bàn giao và đối soát COD do nhân viên xác nhận theo vận đơn và bảng kê. Hủy vận đơn tại GHN rồi đối chiếu lại trạng thái trong ứng dụng. [Quy trình vận hành trong RIGFORCE](PHASE_4_OPERATIONS.md)

## 4. Chuẩn bị tài khoản thật

- Khi đã có dữ liệu và chính sách kinh doanh được duyệt, chuẩn bị shop riêng trên [GHN Express](https://khachhang.ghn.vn/) và lấy token tại [GHN Developer production](https://developer.ghn.vn/vi/docs/token/get-token). Xác nhận kho lấy và kho nhận hàng hoàn, gói giao đang hoạt động cho từng tuyến, giới hạn COD, quy định khai giá, phí hoàn và lịch đối soát. Kiểm tra tài khoản nhận tiền và bảng kê COD. Nếu cần hợp đồng, dùng kênh chính thức của GHN. [Hỗ trợ hợp đồng](https://ghn.vn/blogs/faq) · [Kiểm tra chuyển khoản COD](https://ghn.vn/blogs/tien-thu-ho-cod/toi-chua-nhan-duoc-tien-thu-ho-cod-ma-ghn-da-chuyen-khoan)
- Sau khi nghiệm thu staging, đặt `GHN_MODE=live`, `GHN_TOKEN`, `GHN_SHOP_ID` và `GHN_WAREHOUSE_CODE` trong cấu hình bí mật của API cổng nhân viên production. Token và shop thật thuộc môi trường production. Ưu tiên giới hạn token tới IP outbound thực tế của cổng nhân viên nếu IP đó ổn định. [Quản lý token và danh sách IP](https://developer.ghn.vn/vi/docs/token/get-token)
- Giữ tạm dừng nhận đơn trong lúc đối chiếu cấu hình. Chỉ tạo vận đơn thật khi đã chốt lần chạy thử có giám sát với operator, rồi đối chiếu giao, hoàn và tiền thu hộ trước khi mở bán. [Checklist mở bán](PRODUCTION_LAUNCH.md)
