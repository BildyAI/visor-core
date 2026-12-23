import { z } from "zod";

const id = z.string().min(1).refine((value) => value.trim() !== "" && !value.includes("\0"));
const origin = z.string().refine((value) => {
  const url = URL.parse(value);

  return url !== null && ["http:", "https:"].includes(url.protocol) && url.origin === value;
});
export const pathSchema = id.refine((value) => !/[\\:\p{Cc}]/u.test(value)
  && value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."));
export const resource = z.strictObject({
  provider: id,
  instance: origin,
  id,
  path: pathSchema.refine((value) => !/[%?#]/u.test(value)),
});
export const revisionSchema = z.strictObject({
  repository: resource,
  ref: id,
  sha: z.string().regex(/^[0-9a-f]{40}$/u),
});
const permission = z.enum(["modules.read", "context.read", "model.write"]);
export const scopeSchema = z.strictObject({
  subjectId: id,
  workspaceId: id,
  projectId: id,
  grants: z.array(z.strictObject({ repository: resource, permission })),
});
export const snapshotSchema = z.strictObject({
  revision: revisionSchema,
  files: z.array(z.strictObject({ path: pathSchema, content: z.string() })),
}).refine(({ files }) => new Set(files.map((file) => file.path)).size === files.length);

const section = z.enum(["dependencies", "tests", "architecture"]);
const moduleIds = z.array(id).min(1).refine((ids) => new Set(ids).size === ids.length);
const sections = z.array(section).refine((keys) => new Set(keys).size === keys.length);
export const find = z.strictObject({ revision: revisionSchema, query: z.string() });
export const get = z.strictObject({ revision: revisionSchema, modelId: id, moduleIds, include: sections });
export const read = z.strictObject({ contextId: id, revision: revisionSchema });

export const correlation = z.object({ requestId: id });
export const header = correlation.extend({ version: z.number(), method: id });
const base = z.strictObject({ version: z.literal(1), requestId: id });
export const requestSchema = z.discriminatedUnion("method", [
  base.extend({ method: z.literal("visor.findModules"), input: find }),
  base.extend({ method: z.literal("visor.getContext"), input: get }),
  base.extend({ method: z.literal("visor.readContext"), input: read }),
]);
export const permissions = {
  "visor.findModules": "modules.read",
  "visor.getContext": "context.read",
  "visor.readContext": "context.read",
} as const;

const name = z.string().min(1).refine((value) => !value.includes("\0"));
const component = z.strictObject({ id, name, paths: z.array(pathSchema).min(1) });
const dependency = z.strictObject({ from: id, to: id });
export const modelSchema = z.strictObject({
  revision: revisionSchema,
  fingerprint: id,
  modules: z.array(component),
  dependencies: z.array(dependency),
  tests: z.array(z.strictObject({ moduleId: id, path: pathSchema })),
  notes: z.array(z.strictObject({ moduleId: id, path: pathSchema, text: id })),
});
export const contextSchema = z.strictObject({
  revision: revisionSchema,
  modelId: id,
  generatedAt: z.iso.datetime(),
  moduleIds,
  sections,
  dependencies: z.array(dependency),
  tests: z.array(pathSchema),
  architecture: z.array(id),
  sources: z.array(z.strictObject({ path: pathSchema, revision: revisionSchema })),
});

export type Resource = z.infer<typeof resource>;
export type Revision = z.infer<typeof revisionSchema>;
export type Permission = z.infer<typeof permission>;
export type Scope = z.infer<typeof scopeSchema>;
export type RepositorySnapshot = z.infer<typeof snapshotSchema>;
export type Section = z.infer<typeof section>;
export type Module = z.infer<typeof component>;
export type Model = z.infer<typeof modelSchema>;
export type FindModules = z.infer<typeof find>;
export type GetContext = z.infer<typeof get>;
export type ReadContext = z.infer<typeof read>;
type Immutable<T> = { readonly [K in keyof T]: Immutable<T[K]> };
export type ModuleList = Immutable<{ revision: Revision; modelId: string; modules: Module[] }>;
export type ContextSnapshot = Immutable<z.infer<typeof contextSchema> & { contextId: string }>;
export type Request = z.infer<typeof requestSchema>;

const errors = {
  "invalid-input": "Некорректные данные запроса или снимка.",
  "unsupported-version": "Версия контракта не поддерживается.",
  "unsupported-capability": "Неизвестный метод.",
  forbidden: "Нет доступа к методу для этого репозитория.",
  "not-found": "Модель, модуль или контекст не найден.",
  "stale-revision": "Ревизия или содержимое снимка не совпадает.",
  "temporarily-unavailable": "Не удалось обработать данные. Проверьте хранилище и повторите запрос.",
};
export class VisorError extends Error {
  readonly code: keyof typeof errors;
  readonly action: "stop" | "refresh" | "retry";

  constructor(code: keyof typeof errors) {
    super(errors[code]);
    this.code = code;
    if (code === "stale-revision") {
      this.action = "refresh";
    } else {
      this.action = code === "temporarily-unavailable" ? "retry" : "stop";
    }
  }
}

export type Response = { version: 1; requestId: string } & (
  | { ok: true; data: ModuleList | ContextSnapshot }
  | { ok: false; error: Pick<VisorError, "code" | "action" | "message"> }
);

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new VisorError("invalid-input");
  }

  return result.data;
}

export function sameResource(left: Resource, right: Resource): boolean {
  return left.provider === right.provider && left.instance === right.instance
    && left.id === right.id && left.path === right.path;
}

export function sameRevision(left: Revision, right: Revision): boolean {
  return sameResource(left.repository, right.repository)
    && left.ref === right.ref && left.sha === right.sha;
}
