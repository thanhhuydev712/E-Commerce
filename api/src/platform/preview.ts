import type { RequestHandler } from 'express';

// HTTP boundary for the public read-only preview; it does not replace route guards.
export function previewBoundary(
  enabled: boolean,
  interactiveDemo = false,
  passwordRecovery = false,
  customers = false,
  staff = false,
  cod = false,
  stripe = false,
): RequestHandler {
  return (request, response, next) => {
    const publicRead =
      /^\/api\/v1\/(storefront\/?$|health(?:\/ready)?\/?$|media\/[^/]+\/?$|products(?:\/[^/]+)?\/?$|categories\/?$|brands\/?$)/.test(
        request.path,
      );
    // Exact method/path allowlist; JWT, ownership, Origin and rate-limit guards
    // still execute downstream. Orders and payments have no demo exception.
    const demoRead = /^\/api\/v1\/(?:auth\/me|me(?:\/cart|\/builds)?)\/?$/.test(
      request.path,
    );
    const demoPost =
      /^\/api\/v1\/(?:auth\/(?:login|session|refresh|logout)|me\/(?:cart\/(?:items|build)|builds))\/?$/.test(
        request.path,
      );
    const demoWrite =
      (request.method === 'POST' && demoPost) ||
      (request.method === 'POST' &&
        passwordRecovery &&
        /^\/api\/v1\/auth\/(?:forgot-password|reset-password)\/?$/.test(
          request.path,
        )) ||
      (request.method === 'PUT' &&
        /^\/api\/v1\/me\/cart\/?$/.test(request.path)) ||
      (request.method === 'DELETE' &&
        /^\/api\/v1\/me\/builds\/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\/?$/.test(
          request.path,
        ));
    const staffRoute =
      staff &&
      (request.path.startsWith('/api/v1/admin/') ||
        (request.method === 'POST' &&
          /^\/api\/v1\/auth\/(?:login|session|refresh|logout)\/?$/.test(
            request.path,
          )) ||
        (request.method === 'GET' && /^\/api\/v1\/me\/?$/.test(request.path)) ||
        (request.method === 'PATCH' && request.path === '/api/v1/me/password'));
    const accountRoute =
      customers &&
      ((request.method === 'POST' &&
        /^\/api\/v1\/(?:auth\/(?:register|verification\/(?:request|confirm))|me\/(?:addresses|support))\/?$/.test(
          request.path,
        )) ||
        (request.method === 'GET' &&
          /^\/api\/v1\/me\/(?:sessions|addresses|support)\/?$/.test(
            request.path,
          )) ||
        (request.method === 'PATCH' &&
          /^\/api\/v1\/me(?:\/password|\/addresses\/[0-9a-fA-F-]{36})?\/?$/.test(
            request.path,
          )) ||
        (request.method === 'DELETE' &&
          /^\/api\/v1\/me\/(?:sessions|addresses)\/[0-9a-fA-F-]{36}\/?$/.test(
            request.path,
          )));
    if (
      (cod &&
        customers &&
        !interactiveDemo &&
        ((request.method === 'GET' &&
          /^\/api\/v1\/me\/orders(?:\/[0-9a-fA-F-]{36})?\/?$/.test(
            request.path,
          )) ||
          (request.method === 'POST' &&
            /^\/api\/v1\/me\/(?:checkout\/quote|orders(?:\/[0-9a-fA-F-]{36}\/cancel)?)\/?$/.test(
              request.path,
            )))) ||
      (cod &&
        customers &&
        !interactiveDemo &&
        ((request.method === 'GET' &&
          request.path === '/api/v1/me/after-sales') ||
          (request.method === 'POST' &&
            [
              '/api/v1/me/after-sales/warranty',
              '/api/v1/me/after-sales/returns',
            ].includes(request.path)))) ||
      (stripe &&
        cod &&
        customers &&
        !interactiveDemo &&
        request.method === 'POST' &&
        /^\/api\/v1\/(?:webhooks\/stripe|me\/orders\/[0-9a-fA-F-]{36}\/stripe-checkout)\/?$/.test(
          request.path,
        )) ||
      staffRoute ||
      accountRoute ||
      !enabled ||
      request.method === 'OPTIONS' ||
      (['GET', 'HEAD'].includes(request.method) && publicRead) ||
      ((interactiveDemo || customers) &&
        ((['GET', 'HEAD'].includes(request.method) && demoRead) || demoWrite))
    ) {
      next();
      return;
    }
    if (customers || staff) {
      response.status(503).json({
        error: {
          code: 'FEATURE_DISABLED',
          message: 'Chức năng này chưa mở.',
        },
        meta: { requestId: response.getHeader('X-Request-Id') },
      });
      return;
    }
    const noSession =
      request.path === '/api/v1/auth/session' ||
      ['GET', 'HEAD'].includes(request.method);
    response.status(interactiveDemo ? 503 : noSession ? 401 : 503).json({
      error: {
        code: interactiveDemo
          ? 'DEMO_FEATURE_DISABLED'
          : noSession
            ? 'UNAUTHENTICATED'
            : 'PREVIEW_READ_ONLY',
        message: interactiveDemo
          ? passwordRecovery
            ? 'Bản demo mở đăng nhập, khôi phục mật khẩu, giỏ hàng và lưu cấu hình; chức năng này đang tắt.'
            : 'Bản demo chỉ mở đăng nhập, giỏ hàng và lưu cấu hình; chức năng này đang tắt.'
          : noSession
            ? 'Bản giới thiệu không mở phiên tài khoản.'
            : 'Bản trải nghiệm chỉ đọc; đăng ký, đặt hàng và thanh toán đang tắt.',
      },
      meta: { requestId: response.getHeader('X-Request-Id') },
    });
  };
}
