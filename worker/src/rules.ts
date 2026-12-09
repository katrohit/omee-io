import { z } from "zod";

export type Action = "read" | "create" | "update" | "delete";
export type Level = "public" | "viewer" | "own" | "owner" | "none";
export type Mode = "public" | "restricted";

export interface Principal {
  email: string | null;
  level: "anonymous" | "viewer" | "owner";
  /** True only for the control plane (API key): the owner administering their own data. Skips rules and rate limits. */
  admin?: boolean;
  /** How the principal proved their email. Informational only; never used for authorization here. */
  method?: "magic" | "otp" | "password" | "google" | "account" | null;
}

const COLLECTION_NAME = /^[a-z][a-z0-9_]{0,63}$/;

const FieldSpec = z
  .object({
    type: z.enum(["string", "number", "boolean", "array", "object"]),
    required: z.boolean().optional(),
    maxLength: z.number().int().min(0).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .strict();

const Simple = z.enum(["public", "viewer", "owner", "none"]);
const Modify = z.enum(["public", "viewer", "own", "owner", "none"]);

const Collection = z
  .object({
    read: Simple.optional(),
    create: Simple.optional(),
    update: Modify.optional(),
    delete: Modify.optional(),
    rateLimit: z
      .string()
      .regex(/^\d{1,6}\/(sec|min|hour)$/)
      .optional(),
    fields: z.record(z.string().min(1).max(64), FieldSpec).optional(),
    strict: z.boolean().optional(),
  })
  .strict();

export const ManifestSchema = z
  .object({
    collections: z
      .record(z.string(), Collection)
      .refine((o) => Object.keys(o).every((k) => COLLECTION_NAME.test(k)), "invalid collection name")
      .optional(),
  })
  .strict();

export type Manifest = z.infer<typeof ManifestSchema>;
export type CollectionRules = z.infer<typeof Collection>;
export type FieldRule = z.infer<typeof FieldSpec>;

export interface Policy {
  rules: Manifest;
  mode: Mode;
  /** policy_version of the site this policy was read from. */
  pv: number;
}

const DEFAULTS: Record<Action, Level> = { read: "viewer", create: "viewer", update: "owner", delete: "owner" };

export function ruleFor(policy: Policy, col: string, action: Action): Level {
  const coll = policy.rules.collections?.[col];
  if (!coll) return "owner"; // unlisted collection: owner only
  return (coll[action] as Level | undefined) ?? DEFAULTS[action];
}

export function collectionRules(policy: Policy, col: string): CollectionRules | undefined {
  return policy.rules.collections?.[col];
}

/**
 * Pure access decision. `createdBy` is only consulted for the `own` level.
 * On a public site `viewer` collapses to `public`.
 */
export function checkAccess(
  rule: Level,
  action: Action,
  p: Principal,
  mode: Mode,
  createdBy: string | null,
): boolean {
  if (p.admin) return true;
  switch (rule) {
    case "none":
      return false;
    case "public":
      return true;
    case "viewer":
      return mode === "public" || p.level === "viewer" || p.level === "owner";
    case "owner":
      return p.level === "owner";
    case "own":
      if (action !== "update" && action !== "delete") return false;
      if (p.level === "owner") return true;
      return !!p.email && p.level === "viewer" && p.email === createdBy;
  }
}

export function parseManifest(json: string): { ok: true; manifest: Manifest } | { ok: false; message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, message: ".omee/app.json is not valid JSON" };
  }
  const r = ManifestSchema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    return { ok: false, message: `.omee/app.json invalid at ${issue.path.join(".") || "(root)"}: ${issue.message}` };
  }
  return { ok: true, manifest: r.data };
}

/** Returns an error message, or null when `data` satisfies the collection's field rules. */
export function validateFields(coll: CollectionRules | undefined, data: Record<string, unknown>): string | null {
  const fields = coll?.fields;
  if (!fields) return null;
  for (const [name, spec] of Object.entries(fields)) {
    const v = data[name];
    if (v === undefined || v === null) {
      if (spec.required) return `field "${name}" is required`;
      continue;
    }
    switch (spec.type) {
      case "string":
        if (typeof v !== "string") return `field "${name}" must be a string`;
        if (spec.maxLength !== undefined && v.length > spec.maxLength) return `field "${name}" exceeds maxLength ${spec.maxLength}`;
        break;
      case "number":
        if (typeof v !== "number" || !Number.isFinite(v)) return `field "${name}" must be a number`;
        if (spec.min !== undefined && v < spec.min) return `field "${name}" must be >= ${spec.min}`;
        if (spec.max !== undefined && v > spec.max) return `field "${name}" must be <= ${spec.max}`;
        break;
      case "boolean":
        if (typeof v !== "boolean") return `field "${name}" must be a boolean`;
        break;
      case "array":
        if (!Array.isArray(v)) return `field "${name}" must be an array`;
        if (spec.maxLength !== undefined && v.length > spec.maxLength) return `field "${name}" exceeds maxLength ${spec.maxLength}`;
        break;
      case "object":
        if (typeof v !== "object" || Array.isArray(v)) return `field "${name}" must be an object`;
        break;
    }
  }
  if (coll?.strict) {
    for (const k of Object.keys(data)) if (!(k in fields)) return `unknown field "${k}"`;
  }
  return null;
}

export function parseRateLimit(s: string): { limit: number; windowMs: number } {
  const [n, unit] = s.split("/");
  return { limit: Number(n), windowMs: { sec: 1000, min: 60_000, hour: 3_600_000 }[unit as "sec" | "min" | "hour"] };
}

export const COL_RE = COLLECTION_NAME;
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
