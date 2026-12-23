import type { Model, Module, RepositorySnapshot, Request, Revision, VisorError } from "../contract.ts";

import type { DirectoryInput, IndexData, Knowledge, Links, Note, VaultInput, VaultSelection } from "./vault.ts";

export type SourceFiles = readonly Readonly<RepositorySnapshot["files"][number]>[];
export type ParseFile = <T>(kind: string, content: string, parse: () => T) => T;
export const parseDirectly: ParseFile = (_kind, _content, parse) => parse();
export type WatchTarget = (target: string, basename?: boolean) => void;
export type DeriveFile = <T>(
  kind: "imports" | "links" | "module-search" | "note-search",
  path: string,
  build: (watch: WatchTarget) => T,
) => T;
export const deriveDirectly: DeriveFile = (_kind, _path, build) => build(() => undefined);
export type ParseBatch = (owner: string, vault: boolean, files: SourceFiles) => {
  parse: ParseFile;
  derive?: DeriveFile;
  save: () => void;
} | undefined;
export type Analyze = (
  files: SourceFiles,
  parse?: ParseFile,
  derive?: DeriveFile,
) => Pick<Model, "modules" | "dependencies" | "tests">;
export type LoadFiles = (input: VaultInput) => RepositorySnapshot;
export type SelectVaultPaths = (root: string) => string[];
export type LoadDirectory = (input: DirectoryInput) => {
  snapshot: RepositorySnapshot;
  selection: VaultSelection;
  confirm(): void;
};
export type ExtractKnowledge = (
  files: SourceFiles,
  modules: Set<string>,
  vault: boolean,
  parse?: ParseFile,
  derive?: DeriveFile,
) => Knowledge & { mentions: Model["notes"] };

export interface StoredRecord {
  id: string;
  body: string;
}

export interface ModelRecord extends StoredRecord {
  analysis: string;
  selection: string;
  knowledge: Knowledge;
  indexHash: string;
}

export interface AuditEntry {
  time: string;
  subject: string;
  owner: string;
  method: Request["method"] | "index" | "indexVault" | "indexDirectory" | "links" | "findNotes"
    | "projectKnowledgeModelV2";
  requestId: string;
  outcome: "ok" | VisorError["code"];
}

export interface Models {
  read(owner: string, revision: Revision): ModelRecord | undefined;
}
export interface Snapshots {
  read(owner: string, id: string): StoredRecord | undefined;
}
export interface Audit {
  append(entry: AuditEntry): void;
}
export type Change = { kind: "models"; revision: Revision; record: ModelRecord; index: string }
  | { kind: "contexts"; record: StoredRecord };

// false означает, что другой вызов успел занять ключ. Аудит этой попытки ещё не записан.
export type Commit = (change: Change, success: AuditEntry) => boolean;

// Каталог уже опубликован, но подтверждение долговечности записи не получено.
export class PublishedError extends Error {}

export interface Cache {
  read(key: string): string | undefined;
  write(key: string, data: string): void;
}
export type Graph = (data: IndexData, knowledge: Knowledge) => (path: string) => Links;
export type Search = (data: IndexData, model: Model, knowledge: Knowledge) => {
  modules(query: string): Module[];
  notes(query: string): Note[];
};

export interface Persistence {
  models: Models;
  snapshots: Snapshots;
  audit: Audit;
  commit: Commit;
  cache: Cache;
  close(): void;
}
export interface Ports extends Persistence {
  active: () => boolean;
  loadFiles: LoadFiles;
  loadDirectory: LoadDirectory;
  selectVaultPaths: SelectVaultPaths;
  analyze: Analyze;
  parseBatch?: ParseBatch;
  knowledge: ExtractKnowledge;
  graph: Graph;
  search: Search;
  now: () => string;
  requestId: () => string;
  digest: (text: string) => string;
}
