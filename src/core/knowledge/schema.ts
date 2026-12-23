import { z } from "zod";

import { pathSchema, resource } from "../../contract.ts";

import { jsonSchema, normalizeJson } from "./json.ts";

const key = z.string().min(1).refine((value) => value.trim() !== "" && !value.includes("\0"));
export const recordId = z.string().regex(/^[0-9a-f]{64}$/u);

export const systemSchema = z.strictObject({ workspaceId: key, projectId: key, systemId: key });
const source = z.strictObject({
  key,
  resource,
  revision: z.strictObject({ kind: z.enum(["git", "tree"]), sha: z.string().regex(/^[0-9a-f]{40}$/u) }),
});
const componentRef = z.strictObject({ sourceKey: key, componentKey: key });
const component = z.strictObject({
  ...componentRef.shape,
  kind: z.enum(["module", "service", "api-operation", "test", "architecture-decision", "business-capability"]),
  path: pathSchema,
});
const fact = z.strictObject({
  key,
  subject: componentRef,
  target: componentRef.nullable(),
  origin: z.strictObject({ kind: z.enum(["observed", "declared", "manual", "inferred"]), sourceKey: key }),
  value: jsonSchema.transform(normalizeJson),
});

export const modelInput = z.strictObject({
  system: systemSchema,
  sources: z.array(source),
  components: z.array(component),
  facts: z.array(fact),
});
export const modelRecord = z.strictObject({
  schemaVersion: z.literal(2),
  versionId: recordId,
  data: modelInput,
});
export const snapshotBody = z.strictObject({
  system: systemSchema,
  modelVersionId: recordId,
  factIds: z.array(recordId),
});
export const snapshotRecord = z.strictObject({
  formatVersion: z.literal(1),
  snapshotId: recordId,
  data: snapshotBody,
});

export type KnowledgeSystem = z.infer<typeof systemSchema>;
export type KnowledgeModelInput = z.infer<typeof modelInput>;
export type KnowledgeModelRecord = z.infer<typeof modelRecord>;
export type KnowledgeSnapshot = z.infer<typeof snapshotRecord>;
export type ComponentRef = z.infer<typeof componentRef>;
