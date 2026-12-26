# Chuẩn bị danh mục bán hàng

Tải [mẫu Excel RIGFORCE STORE](catalog-import/rigforce-catalog-template.xlsx) và điền trên một bản sao. Mẫu dùng để bàn giao và đối chiếu dữ liệu trước khi nhập lần lượt trong cổng nhân viên. Dự án hiện nhập từng sản phẩm, biến thể, ảnh và nghiệp vụ kho qua giao diện quản trị. Để các sản phẩm ở trạng thái **Bản nháp** đến khi giá, tồn, ảnh và chính sách đã được duyệt.

## Điền mẫu

| Tab | Mỗi dòng ghi | Quy tắc kiểm tra |
| --- | --- | --- |
| Sản phẩm | Một mẫu sản phẩm, định danh bằng slug | Slug duy nhất, dùng chữ thường không dấu, chữ số và gạch nối. Tên tối đa 250 ký tự. Chọn đúng danh mục chính trong cây đang hoạt động. Dùng mô tả và thông số đã kiểm chứng. |
| SKU và giá | Một biến thể bán được của sản phẩm | Lặp slug từ tab Sản phẩm. Mã SKU duy nhất, tối đa 100 ký tự, chỉ dùng `A-Z`, `a-z`, `0-9`, `.`, `_`, `-`. Giữ mã vạch ở dạng văn bản để giữ số 0 đầu. Nhập giá bằng đồng Việt Nam nguyên, không ký hiệu tiền tệ. Giá niêm yết có thể để trống và phải bằng hoặc cao hơn giá bán nếu điền. Khối lượng dùng số nguyên theo gram. |
| Kho | Một địa điểm lưu hàng | Mã kho duy nhất, dài tối đa 64 ký tự và chỉ dùng chữ cái ASCII, số, dấu gạch ngang hoặc gạch dưới. Ghi tên và địa chỉ kho thực tế. |
| Tồn kiểm kê | Một cặp mã kho và SKU | Ghi số lượng thực tế đã đếm, ngày kiểm kê và mã phiếu hoặc lý do. Số 0 nghĩa là đã kiểm kê và không còn hàng. Ô trống nghĩa là chưa xác nhận. Ghi riêng các mặt hàng phải nhập bằng quy trình serial. |
| Ảnh | Một tệp ảnh liên kết với sản phẩm hoặc biến thể | Lặp slug từ tab Sản phẩm. Điền SKU khi ảnh chỉ dành cho một biến thể. Tệp cần là JPEG/PNG hợp lệ, tối đa 5 MiB, mỗi chiều tối đa 20.000 px và tối đa 25 triệu điểm ảnh. Ghi tên tệp, mô tả ảnh, thứ tự, ảnh chính và nguồn được phép sử dụng. Lưu tệp ảnh bên cạnh bản sao workbook để bàn giao. |

## Nhập và đối chiếu trong cổng nhân viên

1. Trong **Sản phẩm**, tạo bản nháp, gán danh mục chính, chọn thương hiệu nếu có và nhập thông số bắt buộc. Tạo nhóm lựa chọn trước nếu có nhiều biến thể. Mỗi SKU cần một tổ hợp lựa chọn riêng. Nhập giá VND cho mọi SKU hoạt động.
2. Trong **Ảnh sản phẩm**, chọn **Tải ảnh lên**, đối chiếu ảnh xem trước và chọn **Gắn ảnh**. Gắn ít nhất một ảnh cấp sản phẩm làm ảnh chính để ảnh xuất hiện trên catalog công khai. Lưu ảnh riêng cho từng biến thể nếu cần.
3. Trong **Kho hàng**, tạo hoặc chọn kho thật. Với SKU không theo dõi serial, dùng **Nhập kho** cho số dư khởi tạo dương khi kho chưa có số dư. Nếu đã có hàng, đối chiếu số đang có rồi dùng **Điều chỉnh sau kiểm kê** cho phần chênh lệch. Với SKU theo dõi serial, nhập từng serial theo [quy trình hậu mãi và serial](PHASE_4_OPERATIONS.md). Kiểm tra lịch sử kho và tổng khả dụng trước khi kết thúc.
4. Đối chiếu SKU, VND, tồn khả dụng, ảnh chính và các trang chính sách. Dùng [checklist triển khai production](PRODUCTION_LAUNCH.md) để kiểm tra trước khi xuất bản sản phẩm hoặc mở nhận đơn. Giữ bản dữ liệu đã duyệt ở nơi lưu trữ của cửa hàng.
