import { createHash, randomUUID } from "node:crypto";

import { analyze, typescriptVersion } from "./analysis.ts";
import { VisorError } from "./contract.ts";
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
import { createKnowledgeModel, readKnowledgeModel } from "./core/knowledge/model.ts";
import type { ProjectKnowledgeModel } from "./core/knowledge/projection.ts";
import { reconcileKnowledgeModel } from "./core/knowledge/reconcile.ts";
import type { KnowledgeModelRecord } from "./core/knowledge/schema.ts";
import { createKnowledgeSnapshot, readKnowledgeSnapshot } from "./core/knowledge/snapshot.ts";
import type { ParseBatch, SelectVaultPaths } from "./core/ports.ts";
import { createVisor } from "./core/scenarios.ts";
import type {
  DirectoryIndex,
  DirectoryInput,
  LinkQuery,
  Links,
  Note,
  VaultDiscoveryPolicy,
  VaultInput,
  VaultWatch,
  VaultWatchListener,
  VaultWatchOptions,
} from "./core/vault.ts";
import { analysisCache } from "./disk/analysis-cache.ts";
import { initialize } from "./disk/files.ts";
import { graph, memory, search } from "./memory.ts";
import { disk } from "./storage.ts";
import { vaultDirectory } from "./vault/directory.ts";
import { localVaultDiscovery } from "./vault/discovery.ts";
import { vaultFiles } from "./vault/files.ts";
import { knowledge } from "./vault/knowledge.ts";
import { yamlVersion } from "./vault/markdown.ts";
import { watchIntervals, watchVault } from "./vault/watch.ts";

export type { KnowledgeComponent, KnowledgeFact, KnowledgeModel, KnowledgeSource } from "./core/knowledge/model.ts";
export type { ProjectKnowledgeModel } from "./core/knowledge/projection.ts";
export type { KnowledgeRelation } from "./core/knowledge/relations.ts";
export type { FactRef, KnowledgeEvidence, KnowledgeModelInput, KnowledgeModelRecord } from "./core/knowledge/schema.ts";
export type { KnowledgeRelationAssertion, KnowledgeRelationKind } from "./core/knowledge/schema.ts";
export type { KnowledgeSnapshot, KnowledgeSystem } from "./core/knowledge/schema.ts";

export type {
  DirectoryIndex,
  DirectoryInput,
  LinkQuery,
  Links,
  Note,
  VaultInput,
  VaultSelection,
  VaultWatch,
  VaultWatchListener,
  VaultWatchOptions,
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
  projectKnowledgeModelV2(scope: Scope, input: ProjectKnowledgeModel): KnowledgeModelRecord;
  request(scope: Scope, request: unknown): Response;
  close(): void;
}

export interface VisorOptions {
  vaultDiscovery?: VaultDiscoveryPolicy;
  vaultWatch?: VaultWatchOptions;
}

export interface LocalVisor extends Visor {
  watchVault(scope: Scope, input: DirectoryInput, listener?: VaultWatchListener): VaultWatch;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export const createKnowledgeModelV2 = createKnowledgeModel.bind(undefined, digest);
export const readKnowledgeModelV2 = readKnowledgeModel.bind(undefined, digest);
export const reconcileKnowledgeModelV2 = reconcileKnowledgeModel.bind(undefined, digest);
export const createKnowledgeSnapshotV2 = createKnowledgeSnapshot.bind(undefined, digest);
export const readKnowledgeSnapshotV2 = readKnowledgeSnapshot.bind(undefined, digest);

export function openVisor(filename: string, options?: VisorOptions): LocalVisor {
  const intervals = options?.vaultWatch && watchIntervals(options.vaultWatch);
  const root = filename === ":memory:" ? undefined : initialize(filename);
  const discover = localVaultDiscovery(options?.vaultDiscovery ?? { allowedRoots: [] }, root);
  const loadFiles = vaultFiles(root);
  const persistence = root ? disk(root, digest) : memory();
  // Увеличиваем номер при изменении сохраняемых результатов разбора.
  let batches: ParseBatch | undefined = analysisCache(root, digest, [1, typescriptVersion, yamlVersion]);
  let closed = false;
  let stopWatching: (() => void) | undefined;

  const visor = createVisor({
    ...persistence,
    close() {
      closed = true;
      stopWatching?.();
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

  return {
    ...visor,
    watchVault(scope, input, listener = {}) {
      if (closed || stopWatching) {
        throw new VisorError("temporarily-unavailable");
      }
      if (!intervals) {
        throw new VisorError("unsupported-capability");
      }
      const session = watchVault(scope, input, listener, intervals, discover, visor.indexDirectory);
      function stop() {
        if (stopWatching === stop) {
          stopWatching = undefined;
          session.stop();
        }
      }
      stopWatching = stop;

      return { initial: session.initial, stop };
    },
  };
}
