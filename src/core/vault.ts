import { z } from "zod";

import { pathSchema, resource, revisionSchema } from "../contract.ts";

export const vaultSchema = z.strictObject({
  root: z.string().min(1),
  repository: resource,
  ref: z.string().min(1).refine((ref) => ref.trim() !== "" && !ref.includes("\0")),
  paths: z.array(pathSchema).min(1).max(2048).refine((paths) => new Set(paths).size === paths.length),
});
export const linkQuery = z.strictObject({ revision: revisionSchema, path: pathSchema });
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const properties = z.record(z.string(), z.union([scalar, z.array(scalar)]));
const noteSchema = z.strictObject({ path: pathSchema, properties, text: z.string() });
const edge = z.strictObject({
  from: pathSchema,
  to: pathSchema,
  kind: z.enum(["import", "test", "link"]),
});
export const knowledgeSchema = z.strictObject({
  notes: z.array(noteSchema),
  links: z.array(edge),
  broken: z.array(z.strictObject({ from: pathSchema, target: z.string() })),
});
export const indexSchema = z.strictObject({
  version: z.literal(1),
  modelId: z.string(),
  edges: z.array(edge),
  modules: z.array(z.array(z.string())),
  notes: z.array(z.string()),
});
export type VaultInput = z.infer<typeof vaultSchema>;
export type LinkQuery = z.infer<typeof linkQuery>;
export type Note = z.infer<typeof noteSchema>;
export type Knowledge = z.infer<typeof knowledgeSchema>;
export type IndexData = z.infer<typeof indexSchema>;
type Edge = z.infer<typeof edge>;
export interface Links {
  incoming: Edge[];
  outgoing: Edge[];
  broken: string[];
}
