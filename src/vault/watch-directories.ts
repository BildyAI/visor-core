import { lstatSync, realpathSync, watch } from "node:fs";
import type { FSWatcher } from "node:fs";

import { VisorError } from "../contract.ts";

import { directoryId } from "./files.ts";

function checkDirectory(path: string, id: string) {
  if (realpathSync.native(path) !== path || directoryId(lstatSync(path, { bigint: true })) !== id) {
    throw new VisorError("stale-revision");
  }
}

interface DirectorySignals {
  schedule(): void;
  lost(): void;
}

export function watchDirectories() {
  const handles = new Map<string, { id: string; handle: FSWatcher }>();

  function update(directories: ReadonlyMap<string, string>, signals: DirectorySignals) {
    for (const [path, { id, handle }] of handles) {
      if (directories.get(path) !== id) {
        handles.delete(path);
        handle.close();
      }
    }
    let complete = true;
    for (const [path, id] of directories) {
      if (!handles.has(path)) {
        let handle: FSWatcher | undefined;
        try {
          checkDirectory(path, id);
          const watcher = watch(path, { recursive: false }, () => signals.schedule());
          handle = watcher;
          function lost() {
            if (handles.get(path)?.handle === watcher) {
              handles.delete(path);
              watcher.close();
              signals.lost();
            }
          }
          watcher.on("error", lost);
          watcher.on("close", lost);
          checkDirectory(path, id);
          handles.set(path, { id, handle: watcher });
        } catch {
          handle?.close();
          complete = false;
        }
      }
    }

    return complete;
  }

  function close() {
    for (const { handle } of handles.values()) {
      handle.close();
    }
    handles.clear();
  }

  return { update, close };
}
