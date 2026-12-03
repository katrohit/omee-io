export type ErrCode =
  | "forbidden"
  | "not_found"
  | "conflict"
  | "version_mismatch"
  | "invalid"
  | "too_large"
  | "rate_limited"
  | "quota_exceeded";

export const STATUS: Record<ErrCode, number> = {
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  version_mismatch: 412,
  invalid: 400,
  too_large: 413,
  rate_limited: 429,
  quota_exceeded: 403,
};

export type Fail = { ok: false; status: number; code: ErrCode; message: string };
export type Result<T> = { ok: true; value: T } | Fail;

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (code: ErrCode, message: string): Fail => ({ ok: false, status: STATUS[code], code, message });
