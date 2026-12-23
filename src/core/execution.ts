import { permissions, sameResource, scopeSchema, validate, VisorError } from "../contract.ts";
import type { Resource, Scope } from "../contract.ts";

import { PublishedError } from "./ports.ts";
import type { AuditEntry, Change, Ports } from "./ports.ts";

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      freeze(child);
    }
    Object.freeze(value);
  }

  return value;
}

export function failure(error: unknown): VisorError {
  return error instanceof VisorError ? error : new VisorError("temporarily-unavailable");
}

const rights = {
  ...permissions,
  index: "model.write",
  indexVault: "model.write",
  indexDirectory: "model.write",
  links: "context.read",
  findNotes: "context.read",
  projectKnowledgeModelV2: ["modules.read", "context.read"],
} as const;

interface Result<T> {
  value: T;
  change?: Change;
  save?: (() => void) | undefined;
}

export function invoke<T>(
  { audit, commit, now, active, cache }: Ports,
  authority: Scope,
  repository: Resource,
  method: AuditEntry["method"],
  requestId: string,
  perform: (owner: string, scope: Scope) => Result<T>,
): T {
  if (!active()) {
    throw new VisorError("temporarily-unavailable");
  }
  const scope = validate(scopeSchema, authority);
  const owner = JSON.stringify([scope.workspaceId, scope.projectId, repository]);
  function event(outcome: AuditEntry["outcome"]): AuditEntry {
    return { time: now(), subject: scope.subjectId, owner, method, requestId, outcome };
  }

  try {
    const required = rights[method];
    const permissionsForMethod = typeof required === "string" ? [required] : required;
    if (!permissionsForMethod.every((permission) => scope.grants.some((grant) =>
      grant.permission === permission && sameResource(grant.repository, repository)))) {
      throw new VisorError("forbidden");
    }

    const { value, change, save } = perform(owner, scope);
    freeze(value);
    if (!change) {
      audit.append(event("ok"));

      return value;
    }
    if (commit(change, event("ok"))) {
      if (change.kind === "models") {
        try {
          cache.write(change.record.indexHash, change.index);
        } catch {
          // Квитанция уже сохранена. Восстановим индекс при первом чтении.
        }
      }
      try {
        save?.();
      } catch {
        // Ускоряющий пакет можно пересчитать после успешной фиксации.
      }

      return value;
    }
    const winner = perform(owner, scope);
    if (winner.change) {
      throw new VisorError("temporarily-unavailable");
    }
    freeze(winner.value);
    audit.append(event("ok"));

    return winner.value;
  } catch (error) {
    const reason = failure(error);
    if (error instanceof PublishedError) {
      throw reason;
    }
    try {
      audit.append(event(reason.code));
    } catch {
      throw new VisorError("temporarily-unavailable");
    }
    throw reason;
  }
}
