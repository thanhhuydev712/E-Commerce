import type { ConfigService } from '@nestjs/config';

export const customerRoles = {
  userRolesByUser: { select: { role: { select: { code: true } } } },
} as const;

type Account = {
  emailVerifiedAt: Date | null;
  userRolesByUser: { role: { code: string } }[];
};

export function isCustomer(user: Account) {
  return (
    user.userRolesByUser.length === 1 &&
    user.userRolesByUser[0].role.code === 'CUSTOMER'
  );
}

export function sessionAllowed(config: ConfigService, user: Account) {
  if (config.get('STAFF_PORTAL') === true)
    return (
      Boolean(user.emailVerifiedAt) &&
      user.userRolesByUser.length > 0 &&
      user.userRolesByUser.every(({ role }) => role.code !== 'CUSTOMER')
    );
  return (
    config.get('CUSTOMER_ACCOUNTS_ENABLED') !== true ||
    (Boolean(user.emailVerifiedAt) && isCustomer(user))
  );
}
