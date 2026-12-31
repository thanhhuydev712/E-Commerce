import type { Prisma } from '../../../generated/prisma-v2/index.js';

// Các vùng nội dung public có thể chưa được cấu hình khi DB vừa migrate.
const listKeys = [
  'heroCampaigns',
  'featuredDeals',
  'upgradeProducts',
  'collectionTabs',
  'partnerBrands',
  'bannerCampaigns',
  'shelves',
  'storeMenu',
  'showrooms',
  'paymentMethods',
  'categories',
] as const;

export function normalizeStorefrontPresentation(
  value: Prisma.JsonValue | undefined,
): Record<string, Prisma.JsonValue> {
  const config = (
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? { ...value }
      : {}
  ) as Record<string, Prisma.JsonValue>;

  for (const key of listKeys) {
    if (!Array.isArray(config[key])) config[key] = [];
  }
  // PartnerBrands dùng trim() trực tiếp: chỉ chuyển tên thương hiệu dạng chuỗi.
  const brands = config.partnerBrands;
  config.partnerBrands = Array.isArray(brands)
    ? brands.filter((brand) => typeof brand === 'string')
    : [];

  // Không điền phí giao hàng, địa chỉ, sản phẩm hoặc chính sách giả.
  return config;
}
