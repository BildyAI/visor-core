import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { Cache } from "../core/ports.ts";

export function syncDirectory(path: string) {
  const fd = openSync(path, constants.O_DIRECTORY + constants.O_NOFOLLOW);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function directory(path: string, create = false) {
  if (create) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
  }
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode % 64 !== 0) {
    throw new Error("Нужен личный каталог Visor с правами 0700 без симлинков.");
  }
}

export function initialize(filename: string) {
  if (!filename.trim()) {
    throw new Error("Не задан каталог Visor.");
  }
  const path = resolve(filename);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isFile()) {
    throw new Error("Укажите каталог Visor. Для SQLite нужен перенос. Исходный файл не изменён.");
  }
  directory(path, true);
  const root = realpathSync.native(path);
  const history = join(root, "history");
  const marker = join(root, "format-v1");
  const fresh = !lstatSync(marker, { throwIfNoEntry: false });
  directory(history, fresh);
  for (const name of ["models", "contexts", "events"]) {
    directory(join(history, name), fresh);
  }
  syncDirectory(history);
  if (fresh) {
    // Путь мог остаться видимым после прерванной или параллельной инициализации.
    let current = root;
    for (;;) {
      syncDirectory(current);
      const parent = dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }
  }
  directory(marker, fresh);
  syncDirectory(root);
  if (!fresh) {
    syncDirectory(dirname(root));
  }

  return root;
}

export function signature(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.mode % 64n !== 0n) {
    throw new Error("Ожидается личный файл Visor.");
  }

  return [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join("-");
}

export function readText(path: string) {
  signature(path);
  const fd = openSync(path, constants.O_NOFOLLOW + constants.O_NONBLOCK);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

export function writeText(path: string, text: string) {
  writeFileSync(path, text, { mode: 0o600, flag: "wx", flush: true });
}

export function diskCache(root: string): Cache {
  const folder = join(root, "cache");
  function target(key: string) {
    directory(root);
    directory(folder, true);

    return join(folder, `v1-${key}.json`);
  }

  return {
    read(key) {
      const path = target(key);

      return lstatSync(path, { throwIfNoEntry: false }) && readText(path);
    },
    write(key, data) {
      const path = target(key);
      const temporary = join(folder, randomUUID());
      try {
        writeText(temporary, data);
        renameSync(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
  };
}
