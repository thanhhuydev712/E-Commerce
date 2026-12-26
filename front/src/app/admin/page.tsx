import { AdminOverview } from "@/src/features/admin/admin-overview";
export const metadata = {
  title: "Quản trị cửa hàng",
  robots: { index: false, follow: false },
};
export default function AdminRoute() {
  return <AdminOverview />;
}
