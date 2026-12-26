import { AsyncLocalStorage } from 'async_hooks';

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

const requestMetaStorage = new AsyncLocalStorage<RequestMeta>();

export function extractRequestMeta(req: any): RequestMeta {
  if (!req) {
    return { ipAddress: null, userAgent: null };
  }

  const forwarded = req.headers?.['x-forwarded-for'];
  const forwardedIp = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : undefined;

  const rawIp =
    forwardedIp ||
    req.ip ||
    req.socket?.remoteAddress ||
    req.connection?.remoteAddress;

  const cleanIp =
    typeof rawIp === 'string' && rawIp.trim()
      ? rawIp
          .trim()
          .replace(/^::ffff:/i, '')
          .slice(0, 64)
      : null;

  const rawUa = req.headers?.['user-agent'];
  const cleanUa =
    typeof rawUa === 'string' && rawUa.trim()
      ? rawUa.trim().slice(0, 255)
      : null;

  return { ipAddress: cleanIp, userAgent: cleanUa };
}

export function runWithRequestMeta<T>(meta: RequestMeta, fn: () => T): T {
  return requestMetaStorage.run(meta, fn);
}

export function getCurrentRequestMeta(): RequestMeta {
  return requestMetaStorage.getStore() || { ipAddress: null, userAgent: null };
}
