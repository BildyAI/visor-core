import { createHash, randomUUID } from "node:crypto";

import { analyze, typescriptVersion } from "./analysis.ts";
import type {
  ContextSnapshot,
  FindModules,
  GetContext,
  ModuleList,
  ReadContext,
  RepositorySnapshot,
  Response,
  Revision,
  Scope,
} from "./contract.ts";
import type { ParseBatch, SelectVaultPaths } from "./core/ports.ts";
import { createVisor } from "./core/scenarios.ts";
import type { DirectoryIndex, DirectoryInput, LinkQuery, Links, Note, VaultDiscoveryPolicy, VaultInput }
  from "./core/vault.ts";
import { analysisCache } from "./disk/analysis-cache.ts";
import { initialize } from "./disk/files.ts";
import { graph, memory, search } from "./memory.ts";
import { disk } from "./storage.ts";
import { vaultDirectory } from "./vault/directory.ts";
import { localVaultDiscovery } from "./vault/discovery.ts";
import { vaultFiles } from "./vault/files.ts";
import { knowledge } from "./vault/knowledge.ts";
import { yamlVersion } from "./vault/markdown.ts";

export type {
  DirectoryIndex,
  DirectoryInput,
  LinkQuery,
  Links,
  Note,
  VaultInput,
  VaultSelection,
} from "./core/vault.ts";
export type { SelectVaultPaths } from "./core/ports.ts";
export { VaultDiscoveryLimitError } from "./core/vault.ts";
export type { VaultDiscoveryLimits, VaultDiscoveryPolicy } from "./core/vault.ts";

export { VisorError } from "./contract.ts";
export type {
  ContextSnapshot,
  FindModules,
  GetContext,
  Module,
  ModuleList,
  Permission,
  ReadContext,
  RepositorySnapshot,
  Request,
  Resource,
  Response,
  Revision,
  Scope,
  Section,
} from "./contract.ts";

export interface Visor {
  selectVaultPaths: SelectVaultPaths;
  indexVault(scope: Scope, input: VaultInput): { readonly modelId: string; readonly revision: Revision };
  indexDirectory(scope: Scope, input: DirectoryInput): DirectoryIndex;
  links(scope: Scope, input: LinkQuery): Links;
  findNotes(scope: Scope, input: FindModules): readonly Note[];
  index(scope: Scope, snapshot: RepositorySnapshot): { readonly modelId: string };
  findModules(scope: Scope, input: FindModules): ModuleList;
  getContext(scope: Scope, input: GetContext): ContextSnapshot;
  readContext(scope: Scope, input: ReadContext): ContextSnapshot;
  request(scope: Scope, request: unknown): Response;
  close(): void;
}

export interface VisorOptions {
  vaultDiscovery?: VaultDiscoveryPolicy;
}

export function openVisor(filename: string, options?: VisorOptions): Visor {
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const root = filename === ":memory:" ? undefined : initialize(filename);
  const discover = localVaultDiscovery(options?.vaultDiscovery ?? { allowedRoots: [] }, root);
  const loadFiles = vaultFiles(root);
  const persistence = root ? disk(root, digest) : memory();
  // Увеличиваем номер при изменении сохраняемых результатов разбора.
  let batches: ParseBatch | undefined = analysisCache(root, digest, [1, typescriptVersion, yamlVersion]);
  let closed = false;

  return createVisor({
    ...persistence,
    close() {
      closed = true;
      batches = undefined;
      persistence.close();
    },
    active: () => !closed,
    loadFiles,
    loadDirectory: vaultDirectory(discover, loadFiles),
    selectVaultPaths: (directory) => discover(directory).paths,
    knowledge,
    analyze,
    parseBatch: (...args) => batches?.(...args),
    graph,
    search,
    now: () => new Date().toISOString(),
    requestId: randomUUID,
    digest,
  });
}
