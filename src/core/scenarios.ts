import {
  correlation,
  find,
  get,
  header,
  permissions,
  read,
  requestSchema,
  sameResource,
  snapshotSchema,
  validate,
  VisorError,
} from "../contract.ts";
import type {
  ContextSnapshot,
  FindModules,
  GetContext,
  ModuleList,
  ReadContext,
  RepositorySnapshot,
  Response,
  Scope,
} from "../contract.ts";

import { selectContext } from "./context.ts";
import { failure, invoke } from "./execution.ts";
import { modelQueries, register } from "./models.ts";
import type { Ports, StoredRecord } from "./ports.ts";
import { decodeContext, encode } from "./records.ts";
import { linkQuery, vaultSchema } from "./vault.ts";
import type { LinkQuery, VaultInput } from "./vault.ts";

export function createVisor(ports: Ports) {
  const load = modelQueries(ports);
  const { snapshots, digest, now } = ports;

  function index(scope: Scope, input: RepositorySnapshot) {
    const snapshot = validate(snapshotSchema, input);

    return invoke(ports, scope, snapshot.revision.repository, "index", ports.requestId(), (owner) => {
      const result = register(ports, owner, snapshot, false);

      return { ...result, value: { modelId: result.value.modelId } };
    });
  }

  function selectVaultPaths(root: string) {
    if (!ports.active()) {
      throw new VisorError("temporarily-unavailable");
    }

    return ports.selectVaultPaths(root);
  }

  function indexVault(scope: Scope, input: VaultInput) {
    const source = validate(vaultSchema, input);
    let snapshot: RepositorySnapshot | undefined;

    return invoke(ports, scope, source.repository, "indexVault", ports.requestId(), (owner) => {
      snapshot ??= validate(snapshotSchema, ports.loadFiles(source));
      if (!sameResource(snapshot.revision.repository, source.repository)
        || snapshot.revision.ref !== source.ref) {
        throw new VisorError("stale-revision");
      }

      return register(ports, owner, snapshot, true);
    });
  }

  function findModules(scope: Scope, input: FindModules, requestId = ports.requestId()): ModuleList {
    const { revision, query } = validate(find, input);

    return invoke(ports, scope, revision.repository, "visor.findModules", requestId, (owner) => {
      const { modelId, search } = load(owner, revision);

      return { value: { revision, modelId, modules: search.modules(query) } };
    });
  }

  function findNotes(scope: Scope, input: FindModules) {
    const { revision, query } = validate(find, input);

    return invoke(ports, scope, revision.repository, "findNotes", ports.requestId(), (owner) => ({
      value: load(owner, revision).search.notes(query),
    }));
  }

  function links(scope: Scope, input: LinkQuery) {
    const { revision, path } = validate(linkQuery, input);

    return invoke(ports, scope, revision.repository, "links", ports.requestId(), (owner) => ({
      value: load(owner, revision).links(path),
    }));
  }

  function getContext(scope: Scope, input: GetContext, requestId = ports.requestId()): ContextSnapshot {
    const selection = validate(get, input);
    const { revision } = selection;
    let record: StoredRecord | undefined;

    return invoke(ports, scope, revision.repository, "visor.getContext", requestId, (owner) => {
      const { modelId, model } = load(owner, revision);
      if (selection.modelId !== modelId) {
        throw new VisorError("stale-revision");
      }
      record ??= encode(owner, { ...selectContext(model, selection), generatedAt: now() }, digest);
      const existing = snapshots.read(owner, record.id);
      if (existing && (existing.id !== record.id || existing.body !== record.body)) {
        throw new VisorError("temporarily-unavailable");
      }
      const value = decodeContext(owner, revision, record, digest);

      return existing ? { value } : { value, change: { kind: "contexts", record } };
    });
  }

  function readContext(scope: Scope, input: ReadContext, requestId = ports.requestId()): ContextSnapshot {
    const { contextId, revision } = validate(read, input);

    return invoke(ports, scope, revision.repository, "visor.readContext", requestId, (owner) => {
      const record = snapshots.read(owner, contextId);
      if (!record) {
        throw new VisorError("not-found");
      }
      if (record.id !== contextId) {
        throw new VisorError("temporarily-unavailable");
      }

      return { value: decodeContext(owner, revision, record, digest) };
    });
  }

  function request(scope: Scope, value: unknown): Response {
    const { requestId } = validate(correlation, value);
    try {
      const { version, method } = validate(header, value);
      if (version !== 1) {
        throw new VisorError("unsupported-version");
      }
      if (!Object.hasOwn(permissions, method)) {
        throw new VisorError("unsupported-capability");
      }
      const command = validate(requestSchema, value);
      let data: ModuleList | ContextSnapshot;
      switch (command.method) {
        case "visor.findModules":
          data = findModules(scope, command.input, requestId);
          break;
        case "visor.getContext":
          data = getContext(scope, command.input, requestId);
          break;
        case "visor.readContext":
          data = readContext(scope, command.input, requestId);
          break;
      }

      return { version, requestId, ok: true, data };
    } catch (error) {
      const { code, action, message } = failure(error);

      return { version: 1, requestId, ok: false, error: { code, action, message } };
    }
  }

  return {
    index,
    indexVault,
    selectVaultPaths,
    findModules,
    findNotes,
    links,
    getContext,
    readContext,
    request,
    close: () => ports.close(),
  };
}
