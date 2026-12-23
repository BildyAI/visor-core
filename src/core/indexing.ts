import { sameResource, snapshotSchema, validate, VisorError } from "../contract.ts";
import type { RepositorySnapshot, Scope } from "../contract.ts";

import { invoke } from "./execution.ts";
import { register } from "./models.ts";
import type { Ports } from "./ports.ts";
import { directorySchema, vaultSchema } from "./vault.ts";
import type { DirectoryInput, VaultInput } from "./vault.ts";

function vaultSnapshot(source: DirectoryInput, input: RepositorySnapshot) {
  const snapshot = validate(snapshotSchema, input);
  if (!sameResource(snapshot.revision.repository, source.repository) || snapshot.revision.ref !== source.ref) {
    throw new VisorError("stale-revision");
  }

  return snapshot;
}

export function vaultIndexing(ports: Ports) {
  function indexVault(scope: Scope, input: VaultInput) {
    const source = validate(vaultSchema, input);
    let snapshot: RepositorySnapshot | undefined;

    return invoke(ports, scope, source.repository, "indexVault", ports.requestId(), (owner) => {
      snapshot ??= vaultSnapshot(source, ports.loadFiles(source));

      return register(ports, owner, snapshot, true);
    });
  }

  function indexDirectory(scope: Scope, input: DirectoryInput) {
    const source = validate(directorySchema, input);
    let batch: ReturnType<Ports["loadDirectory"]> | undefined;

    return invoke(ports, scope, source.repository, "indexDirectory", ports.requestId(), (owner) => {
      batch ??= ports.loadDirectory(source);
      const result = register(ports, owner, vaultSnapshot(source, batch.snapshot), true);
      batch.confirm();

      return { ...result, value: { ...result.value, selection: batch.selection } };
    });
  }

  return { indexVault, indexDirectory };
}
