import { VisorError } from "../contract.ts";
import type { LoadDirectory } from "../core/ports.ts";
import { VaultDiscoveryLimitError } from "../core/vault.ts";

import type { localVaultDiscovery } from "./discovery.ts";
import { unchanged } from "./files.ts";
import type { vaultFiles } from "./files.ts";

export function vaultDirectory(
  discover: ReturnType<typeof localVaultDiscovery>,
  load: ReturnType<typeof vaultFiles>,
): LoadDirectory {
  return (source) => {
    const { root } = source;
    const { stamps, paths, totalBytes, visitedEntries } = discover(root, true);
    const selection = { paths, totalBytes, visitedEntries };
    if (paths.length === 0) {
      throw new VisorError("invalid-input");
    }

    function confirm() {
      try {
        const current = discover(root, true);
        if (current.paths.length === paths.length && paths.every((path, i) => path === current.paths[i])
          && current.visitedEntries === selection.visitedEntries && current.totalBytes === selection.totalBytes
          && current.stamps.size === stamps.size
          && [...stamps].every(([name, stamp]) => current.stamps.has(name) && current.stamps.get(name) === stamp)
          && unchanged(stamps)) {
          return;
        }
      } catch (error) {
        if (error instanceof VaultDiscoveryLimitError) {
          throw error;
        }
      }
      throw new VisorError("stale-revision");
    }

    try {
      const snapshot = load({ ...source, paths }, stamps);

      return { snapshot, selection, confirm };
    } catch (error) {
      confirm();
      throw error;
    }
  };
}
