import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import type { BigIntStats } from "node:fs";

import ignore from "ignore";

import { VisorError } from "../contract.ts";
import { VaultDiscoveryLimitError } from "../core/vault.ts";

import { stampOf } from "./files.ts";

export interface IgnoreLayer {
  prefix: string;
  matcher: ReturnType<typeof ignore>;
}

export function ignoreLayer(
  filename: string,
  prefix: string,
  stat: BigIntStats | undefined,
  budget: number,
  maximum: number,
) {
  if (!stat?.isFile() || stat.nlink !== 1n) {
    return undefined;
  }
  const fd = openSync(filename, constants.O_NOFOLLOW + constants.O_NONBLOCK);
  try {
    const stamp = stampOf(stat);
    if (stampOf(fstatSync(fd, { bigint: true })) !== stamp) {
      throw new VisorError("invalid-input");
    }
    if (stat.size > budget) {
      throw new VaultDiscoveryLimitError("maxIgnoreBytes", maximum);
    }
    const buffer = Buffer.alloc(Number(stat.size) + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      const count = readSync(fd, buffer, { offset: bytes });
      if (count === 0) {
        break;
      }
      bytes += count;
    }
    if (bytes > budget) {
      throw new VaultDiscoveryLimitError("maxIgnoreBytes", maximum);
    }
    if (bytes !== buffer.length - 1 || stampOf(fstatSync(fd, { bigint: true })) !== stamp) {
      throw new VisorError("invalid-input");
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytes));

    return { layer: { prefix, matcher: ignore({ ignoreCase: false }).add(text) }, bytes };
  } finally {
    closeSync(fd);
  }
}

export function ignoredByGit(layers: readonly IgnoreLayer[], path: string, directory: boolean) {
  let ignored = false;
  const overridden: IgnoreLayer[] = [];
  for (const layer of layers) {
    const result = layer.matcher.test(path.slice(layer.prefix.length));
    if (result.ignored) {
      ignored = true;
      overridden.push(layer);
    } else if (result.unignored) {
      ignored = false;
    }
  }
  if (directory && !ignored) {
    // При обходе уже открытого каталога старый слой не должен наследовать его исключение.
    // Точное отрицание действует только на этот каталог в пределах данного слоя.
    for (const { prefix, matcher } of overridden) {
      matcher.add(`!/${path.slice(prefix.length).replace(/[\\*?[\]]/gu, "\\$&")}`);
    }
  }

  return ignored;
}
