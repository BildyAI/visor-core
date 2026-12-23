import { z } from "zod";

import { pathSchema, resource } from "../../contract.ts";

import { jsonSchema, normalizeJson } from "./json.ts";

const key = z.string().min(1).refine((value) => value.trim() !== "" && !value.includes("\0"));
export const recordId = z.string().regex(/^[0-9a-f]{64}$/u);

export const systemSchema = z.strictObject({ workspaceId: key, projectId: key, systemId: key });
const revision = z.strictObject({ kind: z.enum(["git", "tree"]), sha: z.string().regex(/^[0-9a-f]{40}$/u) });
const source = z.strictObject({
  key,
  resource,
  revision,
  status: z.literal("withdrawn").optional(),
});
const componentRef = z.strictObject({ sourceKey: key, componentKey: key });
const component = z.strictObject({
  ...componentRef.shape,
  kind: z.enum(["module", "service", "api-operation", "test", "architecture-decision", "business-capability"]),
  path: pathSchema,
});
const factRef = z.strictObject({ subject: componentRef, key });
const versionedMethod = z.strictObject({ id: key, version: key });
const method = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("observed"), analyzer: versionedMethod }),
  z.strictObject({ kind: z.literal("declared"), analyzer: versionedMethod }),
  z.strictObject({ kind: z.literal("manual"), author: key }),
  z.strictObject({ kind: z.literal("inferred"), rule: versionedMethod, inputs: z.array(factRef).min(1) }),
]);
const line = z.number().int().positive();
const evidence = z.strictObject({
  claimKey: key,
  resource,
  revision,
  locator: z.strictObject({
    path: pathSchema,
    range: z.strictObject({ startLine: line, endLine: line })
      .refine(({ startLine, endLine }) => startLine <= endLine).optional(),
    pointer: key.optional(),
  }).refine(({ range, pointer }) => range === undefined || pointer === undefined),
  method,
  status: z.enum(["active", "superseded", "withdrawn"]),
});
const relationKind = z.enum(["import", "calls", "exposes", "verifies", "implements"]);
const relation = z.strictObject({
  kind: relationKind,
  resolution: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("resolved") }),
    z.strictObject({ status: z.literal("ambiguous"), reference: key, candidates: z.array(componentRef).min(2) }),
    z.strictObject({ status: z.literal("unresolved"), reference: key }),
  ]),
});
const fact = z.strictObject({
  ...factRef.shape,
  target: componentRef.nullable(),
  origin: z.strictObject({ kind: z.enum(["observed", "declared", "manual", "inferred"]), sourceKey: key }),
  value: jsonSchema.transform(normalizeJson),
  evidence: evidence.optional(),
  relation: relation.optional(),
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
export type FactRef = z.infer<typeof factRef>;
export type KnowledgeEvidence = z.infer<typeof evidence>;
export type KnowledgeRelationKind = z.infer<typeof relationKind>;
export type KnowledgeRelationAssertion = z.infer<typeof relation>;
