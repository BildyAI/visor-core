import { z } from "zod";

import { pathSchema, resource, revisionSchema, VisorError } from "../contract.ts";

export const vaultReadLimits = { maxFiles: 2048, maxFileBytes: 1024 * 1024, maxTotalBytes: 16 * 1024 * 1024 };

export const directorySchema = z.strictObject({
  root: z.string().min(1),
  repository: resource,
  ref: z.string().min(1).refine((ref) => ref.trim() !== "" && !ref.includes("\0")),
});
export const vaultSchema = directorySchema.extend({
  paths: z.array(pathSchema).min(1).max(vaultReadLimits.maxFiles)
    .refine((paths) => new Set(paths).size === paths.length),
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
export type DirectoryInput = z.infer<typeof directorySchema>;
export interface VaultSelection {
  readonly paths: readonly string[];
  readonly totalBytes: number;
  readonly visitedEntries: number;
}
export interface DirectoryIndex {
  readonly modelId: string;
  readonly revision: z.infer<typeof revisionSchema>;
  readonly selection: VaultSelection;
}
export interface VaultWatchOptions {
  debounceMs?: number;
  reconcileMs?: number;
}
export interface VaultWatchListener {
  onIndex?(result: DirectoryIndex): void;
  onError?(error: VisorError): void;
}
export interface VaultWatch {
  readonly initial: DirectoryIndex;
  stop(): void;
}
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

export interface VaultDiscoveryLimits {
  maxEntries: number;
  maxDepth: number;
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxIgnoreBytes: number;
}
export interface VaultDiscoveryPolicy {
  allowedRoots: readonly string[];
  excludePaths?: readonly string[];
  limits?: Partial<VaultDiscoveryLimits>;
}
export class VaultDiscoveryLimitError extends VisorError {
  readonly limit: keyof VaultDiscoveryLimits;
  readonly maximum: number;

  constructor(limit: keyof VaultDiscoveryLimits, maximum: number) {
    super("invalid-input");
    this.name = "VaultDiscoveryLimitError";
    this.message = `Превышен лимит выбора файлов Vault ${limit} (${maximum}).`;
    this.limit = limit;
    this.maximum = maximum;
  }
}
