import { sameResource, scopeSchema, validate, VisorError } from "../contract.ts";
import type { Scope } from "../contract.ts";
import { directorySchema } from "../core/vault.ts";
import type { DirectoryIndex, DirectoryInput, VaultWatchListener, VaultWatchOptions } from "../core/vault.ts";

import type { localVaultDiscovery } from "./discovery.ts";
import { watchDirectories } from "./watch-directories.ts";

type Discovery = ReturnType<ReturnType<typeof localVaultDiscovery>>;

function sameSelection(left: Discovery, right: Discovery) {
  return left.visitedEntries === right.visitedEntries && left.stamps.size === right.stamps.size
    && [...left.stamps].every(([path, stamp]) => right.stamps.has(path) && right.stamps.get(path) === stamp);
}

export function watchIntervals({ debounceMs = 75, reconcileMs = 5000 }: VaultWatchOptions) {
  if ([debounceMs, reconcileMs].some((ms) => !Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647)) {
    throw new VisorError("invalid-input");
  }

  return { debounceMs, reconcileMs };
}

export function watchVault(
  authority: Scope,
  input: DirectoryInput,
  listener: VaultWatchListener,
  { debounceMs, reconcileMs }: ReturnType<typeof watchIntervals>,
  discover: ReturnType<typeof localVaultDiscovery>,
  index: (scope: Scope, source: DirectoryInput) => DirectoryIndex,
) {
  // Сохраняем проверенные копии аргументов для фоновых вызовов.
  const source = validate(directorySchema, input);
  const scope = validate(scopeSchema, authority);
  if (!scope.grants.some(({ permission, repository }) =>
    permission === "model.write" && sameResource(repository, source.repository))) {
    throw new VisorError("forbidden");
  }
  const scan = () => discover(source.root, true);
  let previous: Discovery | undefined = scan();
  const initial = index(scope, source);
  let stopped = false;
  let retried = false;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const watchers = watchDirectories();
  const tasks = {
    lost() {
      // При постоянном EMFILE ограничиваем быстрый повтор одной попыткой за интервал.
      if (!retried) {
        retried = true;
        tasks.schedule();
      }
    },
    schedule() {
      if (!stopped && pending === undefined) {
        pending = setTimeout(() => tasks.refresh(), debounceMs);
      }
    },
    refresh() {
      pending = undefined;
      if (stopped) {
        return;
      }
      let result: DirectoryIndex | undefined;
      let issue: VisorError | undefined;
      let current: Discovery | undefined;
      try {
        current = scan();
        if (!watchers.update(current.directories, tasks)) {
          issue = new VisorError("temporarily-unavailable");
        }
        if (!previous || !sameSelection(previous, current)) {
          result = index(scope, source);
          previous = current;
        }
      } catch (error) {
        if (!current) {
          watchers.close();
        }
        previous = undefined;
        issue = error instanceof VisorError ? error : new VisorError("temporarily-unavailable");
      }
      if (result) {
        listener.onIndex?.(result);
      }
      if (issue && !stopped) {
        listener.onError?.(issue);
      }
    },
  };
  const interval = setInterval(() => {
    retried = false;
    if (pending === undefined) {
      tasks.refresh();
    }
  }, reconcileMs);
  if (!watchers.update(previous.directories, tasks)) {
    tasks.schedule();
  }

  return {
    initial,
    stop() {
      stopped = true;
      clearInterval(interval);
      clearTimeout(pending);
      watchers.close();
    },
  };
}
