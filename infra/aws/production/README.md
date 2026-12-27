# AWS production của RIGFORCE STORE

Chuẩn bị stack **`rigforce-production`** bằng [CloudFormation](../cloudformation.yaml) và [tham số production](parameters.example.json). Production có VPC, EC2/EIP, RDS riêng, ECR, S3 phiên bản hóa, KMS, IAM và CloudWatch riêng với staging. RDS chạy private có TLS, mã hóa, chống xóa và backup 7 ngày theo mẫu. Baseline dùng một EC2 và RDS Single-AZ. Duyệt region, AZ, loại máy, thời gian giữ backup và chi phí trước khi thực thi change set tạo tài nguyên.

## 1. Chuẩn bị foundation

1. Chốt AWS account, region, tên miền khách, tên miền nhân viên, người trực và ngân sách. Dùng tên stack `rigforce-production` và `EnvironmentName=production`. Giữ `ProductionPublicIngress=false` trước nghiệm thu. Khi dùng chung account, chọn CIDR độc lập với staging và kiểm tra xung đột với mạng kết nối.
2. Tạo hoặc chỉ định bucket foundation private, versioned trong region production. Dùng [quy trình đóng gói bootstrap](../README.md) với `bootstrap.sh`, `apply-release.sh` và `fetch-env.sh` từ cùng commit đã kiểm tra. Ghi đúng VersionId và SHA256 vào tham số. Bootstrap cài Docker, SSM và các helper. Hai helper preview vẫn giới hạn ở staging/demo.
3. Thay các placeholder trong tham số bằng giá trị của production. Tạo change set kiểu `CREATE` cho stack mới, xem trước tài nguyên và quyền IAM, rồi duyệt chi phí trước khi thực thi. Các lệnh sau dùng AWS profile và vùng production đã chọn. [AWS CloudFormation change sets](https://docs.aws.amazon.com/cli/latest/reference/cloudformation/create-change-set.html)

```bash
aws cloudformation validate-template --template-body file://infra/aws/cloudformation.yaml
aws cloudformation create-change-set \
  --stack-name rigforce-production --change-set-name review-foundation \
  --change-set-type CREATE --template-body file://infra/aws/cloudformation.yaml \
  --parameters file://infra/.local/production.parameters.json \
  --capabilities CAPABILITY_IAM
aws cloudformation describe-change-set \
  --stack-name rigforce-production --change-set-name review-foundation
```

## 2. Chuẩn bị image và bí mật

- Tạo GitHub Environment `production`, giới hạn ở nhánh mặc định và đặt kiểm duyệt theo khả năng của repo. Đối chiếu OIDC subject và cấu hình `AWS_RELEASE_ROLE_ARN`, `AWS_REGION`, `API_REPOSITORY_URI`, `FRONT_REPOSITORY_URI` và `RELEASE_BUCKET` từ output production. **Release AWS** với `environment=production` và `deploy=false` chỉ xuất bản sau CI. Lấy ba digest API, frontend, tools cùng commit từ tóm tắt release. Production không có GitHub deploy role hoặc SSM release document. Lấy các tệp Compose và Nginx từ đúng commit đó cho lần triển khai có giám sát.
- Tạo database sạch và ba vai trò có quyền tối thiểu cho migration, khách và nhân viên. Hai vai trò runtime dùng chung RDS đích với tài khoản và khóa JWT riêng. Lấy endpoint từ output stack production. Chuẩn bị CA RDS cho cả hai thư mục cấu hình và xác minh hostname bằng TLS.
- Dùng KMS key từ stack production để lưu ba mẫu runtime đã điền dưới dạng SSM SecureString. Operator trên EC2 production qua Session Manager lấy đúng các tham số dưới đây ra file root-only mode `0600`. Giữ nội dung payload ra khỏi log và Git. Cấu hình SES với sender đã xác minh và quyền gửi cho khách tại region dự kiến. [Amazon SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)

| SSM SecureString | Mẫu | Tệp trên EC2 |
| --- | --- | --- |
| `/rigforce/production/runtime-env` | [Customer](production-runtime.env.example) | `/opt/rigforce/production/customer/production-runtime.env` |
| `/rigforce/production/migration-env` | [Migration](production-migration.env.example) | `/opt/rigforce/production/customer/production-migration.env` |
| `/rigforce/production/staff-runtime-env` | [Staff](staff-runtime.env.example) | `/opt/rigforce/production/staff/staff-runtime.env` |

## 3. Cấu hình kiểm tra nội bộ

Điền [Compose env cổng khách](customer.compose.env.example) và [Compose env cổng nhân viên](staff.compose.env.example). Giữ hai cổng Nginx trên loopback, dùng chứng chỉ phù hợp từng origin. Có thể chuẩn bị cert qua DNS challenge trong lúc firewall đóng. Nghiệm thu qua SSM port forwarding hoặc cổng truy cập nội bộ có MFA. Cổng nhân viên dùng volume ảnh của bản khách trên cùng máy. [AWS Session Manager port forwarding](https://docs.aws.amazon.com/systems-manager/latest/userguide/getting-started-specify-session-document.html)

```bash
docker compose --env-file /opt/rigforce/production/customer.compose.env \
  -f compose.deploy.yaml -f compose.aws.yaml -f compose.accounts.yaml config --quiet
docker compose --env-file /opt/rigforce/production/staff.compose.env \
  -f compose.deploy.yaml -f compose.aws.yaml -f compose.staff.yaml config --quiet
```

Cấu hình trên phục vụ kiểm tra tài khoản, nhập liệu và quản trị. Chạy migration một lần từ cấu hình khách đã kiểm tra, đồng bộ quyền, khởi động cổng khách để tạo volume ảnh rồi khởi động cổng nhân viên. Giữ overlay COD và Stripe ngoài cấu hình kiểm tra nội bộ.

Điền [mẫu danh mục thật](../../../docs/CATALOG_INPUT.md), đối chiếu chính sách đã duyệt, gửi thử email, nghiệm thu hai cổng và hoàn thành [checklist mở bán](../../../docs/SANDBOX_ACCEPTANCE.md). [GHN staging](../../../docs/GHN_ONBOARDING.md) có quy trình thử riêng. Sau khi đã duyệt mở bán, chuyển binding cổng khách sang 80/443 công khai, review change set mở ingress và chuyển DNS theo [runbook production](../../../docs/PRODUCTION_LAUNCH.md). Cổng nhân viên tiếp tục qua đường truy cập nội bộ.
