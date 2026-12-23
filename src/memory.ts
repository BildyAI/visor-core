import type { AuditEntry, Graph, ModelRecord, Persistence, Search, StoredRecord } from "./core/ports.ts";
import type { Links } from "./core/vault.ts";

export const graph: Graph = ({ edges }, { broken }) => {
  const nodes = new Map<string, Links>();
  function node(path: string): Links {
    const value = nodes.get(path) ?? { incoming: [], outgoing: [], broken: [] };
    nodes.set(path, value);

    return value;
  }
  const seen = new Set<string>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.kind, edge.from, edge.to]);
    if (!seen.has(key)) {
      seen.add(key);
      node(edge.from).outgoing.push(edge);
      node(edge.to).incoming.push(edge);
    }
  }
  for (const link of broken) {
    node(link.from).broken.push(link.target);
  }

  return (path) => nodes.get(path) ?? { incoming: [], outgoing: [], broken: [] };
};

export const search: Search = (data, model, knowledge) => ({
  modules(query) {
    const needle = query.trim().toLowerCase();

    return model.modules.filter((_, i) => data.modules[i]?.some((key) => key.includes(needle)));
  },
  notes(query) {
    const needle = query.trim().toLowerCase();

    return knowledge.notes.filter((_, i) => data.notes[i]?.includes(needle));
  },
});

export function memory(): Persistence {
  const models = new Map<string, ModelRecord>();
  const contexts = new Map<string, StoredRecord>();
  const events: AuditEntry[] = [];
  const cache = new Map<string, string>();

  return {
    models: { read: (owner, revision) => models.get(JSON.stringify([owner, revision])) },
    snapshots: { read: (owner, id) => contexts.get(JSON.stringify([owner, id])) },
    audit: { append(entry) {
      events.push(entry);
    } },
    commit(change, entry) {
      if (change.kind === "models") {
        const key = JSON.stringify([entry.owner, change.revision]);
        if (models.has(key)) {
          return false;
        }
        models.set(key, change.record);
      } else {
        const key = JSON.stringify([entry.owner, change.record.id]);
        if (contexts.has(key)) {
          return false;
        }
        contexts.set(key, change.record);
      }
      events.push(entry);

      return true;
    },
    cache: {
      read: (key) => cache.get(key),
      write(key, data) {
        cache.set(key, data);
      },
    },
    close() {
      models.clear();
      contexts.clear();
      events.length = 0;
      cache.clear();
    },
  };
}
