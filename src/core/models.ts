import { modelSchema, sameRevision, VisorError } from "../contract.ts";
import type { Model, RepositorySnapshot, Revision } from "../contract.ts";

import { deriveDirectly } from "./ports.ts";
import type { DeriveFile, Graph, ModelRecord, Ports, Search } from "./ports.ts";
import { decodeModel, encode } from "./records.ts";
import { indexSchema } from "./vault.ts";
import type { IndexData, Knowledge } from "./vault.ts";

export function build(
  modelId: string,
  model: Model,
  knowledge: Knowledge,
  derive: DeriveFile = deriveDirectly,
): IndexData {
  return {
    version: 1,
    modelId,
    edges: [
      ...model.dependencies.map((edge) => ({ ...edge, kind: "import" as const })),
      ...model.tests.map(({ path, moduleId }) => ({ from: path, to: moduleId, kind: "test" as const })),
      ...knowledge.links,
    ],
    modules: model.modules.map(({ id, name, paths }) =>
      derive("module-search", id, () => [name, ...paths].map((key) => key.toLowerCase()))),
    notes: knowledge.notes.map(({ path, properties, text }) => derive("note-search", path, () =>
      [path, JSON.stringify(properties), text].join("\n").toLowerCase())),
  };
}

function restore({ cache, digest }: Ports, record: ModelRecord, model: Model): IndexData {
  const { id, indexHash, knowledge } = record;
  try {
    const hit = cache.read(indexHash);
    if (hit && digest(hit) === indexHash) {
      const data = indexSchema.parse(JSON.parse(hit));
      if (data.modelId === id) {
        return data;
      }
    }
  } catch {
    // Недоступный кэш равносилен промаху.
  }
  const data = build(id, model, knowledge);
  const text = JSON.stringify(data);
  if (digest(text) !== indexHash) {
    throw new VisorError("temporarily-unavailable");
  }
  try {
    cache.write(indexHash, text);
  } catch {
    // Вычисленный индекс уже проверен и пригоден для работы в памяти.
  }

  return data;
}

interface Prepared {
  owner: string;
  modelId: string;
  model: Model;
  links: ReturnType<Graph>;
  search: ReturnType<Search>;
}

export function modelQueries(ports: Ports) {
  const ready = new WeakMap<ModelRecord, Prepared>();

  return (owner: string, revision: Revision) => {
    const record = ports.models.read(owner, revision);
    if (!record) {
      throw new VisorError("not-found");
    }
    let result = ready.get(record);
    if (!result || result.owner !== owner) {
      const model = decodeModel(owner, record, ports.digest);
      const data = restore(ports, record, model);
      result = {
        owner,
        modelId: record.id,
        model,
        links: ports.graph(data, record.knowledge),
        search: ports.search(data, model, record.knowledge),
      };
      ready.set(record, result);
    }
    if (!sameRevision(result.model.revision, revision)) {
      throw new VisorError("stale-revision");
    }

    return result;
  };
}

export function register(ports: Ports, owner: string, snapshot: RepositorySnapshot, vault: boolean) {
  const { revision, files } = snapshot;
  files.sort((a, b) => {
    if (a.path === b.path) {
      return 0;
    }

    return a.path < b.path ? -1 : 1;
  });
  const { digest } = ports;
  const fingerprint = digest(JSON.stringify(files));
  const previous = ports.models.read(owner, revision);
  if (previous) {
    const stored = decodeModel(owner, previous, digest);
    if (!sameRevision(stored.revision, revision) || stored.fingerprint !== fingerprint) {
      throw new VisorError("stale-revision");
    }

    return { value: { modelId: previous.id, revision } };
  }
  const batch = ports.parseBatch?.(owner, vault, files);
  const { modules, dependencies, tests } = ports.analyze(files, batch?.parse, batch?.derive);
  const ids = new Set(modules.map(({ id }) => id));
  const { mentions, ...knowledge } = ports.knowledge(files, ids, vault, batch?.parse, batch?.derive);
  const notes = mentions.filter(({ moduleId }) => ids.has(moduleId));
  const model = modelSchema.parse({ revision, fingerprint, modules, dependencies, tests, notes });
  const encoded = encode(owner, model, digest);
  const index = JSON.stringify(build(encoded.id, model, knowledge, batch?.derive));
  const record = {
    ...encoded,
    analysis: vault ? "vault-1" : "v1",
    selection: vault ? "paths-tree-1" : "provided",
    knowledge,
    indexHash: digest(index),
  };

  return {
    value: { modelId: record.id, revision },
    change: { kind: "models" as const, revision, record, index },
    save: batch?.save,
  };
}
