import { posix } from "node:path";

import { parseDocument, visit } from "yaml";
import yaml from "yaml/package.json" with { type: "json" };

import { VisorError } from "../contract.ts";
import type { WatchTarget } from "../core/ports.ts";
import { properties } from "../core/vault.ts";
import type { Note } from "../core/vault.ts";

export const yamlVersion = yaml.version;

function parseNote(content: string): Omit<Note, "path"> {
  const lines = content.replace(/^\uFEFF/u, "").split(/\r?\n/u);
  if (lines[0]?.trimEnd() !== "---") {
    return { properties: {}, text: content };
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
  const header = lines.slice(1, end).join("\n");
  if (end < 0 || header.length > 65536) {
    throw new VisorError("invalid-input");
  }
  const document = parseDocument(header, { schema: "core", resolveKnownTags: false, stringKeys: true });
  if (document.errors.length || document.warnings.length) {
    throw new VisorError("invalid-input");
  }
  visit(document, (_, node) => {
    if (node && typeof node === "object" && (("tag" in node && node.tag) || ("anchor" in node && node.anchor))) {
      throw new VisorError("invalid-input");
    }
  });
  const values: unknown = document.toJS({ maxAliasCount: 0 });
  if (values && typeof values === "object" && Object.hasOwn(values, "__proto__")) {
    throw new VisorError("invalid-input");
  }
  const data = properties.parse(values ?? {});
  if (Object.hasOwn(data, "id") && (typeof data.id !== "string" || !data.id.trim())) {
    throw new VisorError("invalid-input");
  }

  return { properties: data, text: lines.slice(end + 1).join("\n") };
}

function uniqueNames(paths: Set<string>) {
  const names = new Map<string, string | undefined>();
  for (const path of paths) {
    const name = posix.basename(path);
    names.set(name, names.has(name) ? undefined : path);
  }

  return names;
}

export function markdownResolver(paths: Set<string>) {
  let names: ReturnType<typeof uniqueNames> | undefined;

  return (from: string, target: string, wiki: boolean, watch: WatchTarget) => {
    if (/^[/\\]|[\\:]/u.test(target)) {
      return undefined;
    }
    const relative = posix.join(posix.dirname(from), target);
    const options = wiki && !target.startsWith(".") ? [target, relative] : [relative];
    for (const candidate of options) {
      watch(candidate);
      if (paths.has(candidate)) {
        return candidate;
      }
      const markdown = `${candidate}.md`;
      watch(markdown);
      if (paths.has(markdown)) {
        return markdown;
      }
    }
    if (wiki) {
      names ??= uniqueNames(paths);
      watch(target, true);
      const exact = names.get(target);
      if (exact) {
        return exact;
      }
      const markdown = `${target}.md`;
      watch(markdown, true);

      return names.get(markdown);
    }

    return undefined;
  };
}

const references = /\[\[([^\x5b\]\n|#]+)(?:[#|][^\]\n]*)?\]\]|\]\(([^)#]+)(?:#[^)]*)?\)|`([^`]+)`/gu;

function scan(line: string, text?: string) {
  if (line.length > 16384) {
    throw new VisorError("invalid-input");
  }

  return {
    text,
    targets: [...line.matchAll(references)].map(([, wiki, link, literal]) => ({
      literal,
      wiki: wiki !== undefined,
      target: (wiki ?? link ?? "").trim().replaceAll("%20", " "),
    })),
  };
}

export function parseDocumentFacts(content: string) {
  const note = parseNote(content);
  const metadata = Object.values(note.properties).flat()
    .filter((value) => typeof value === "string").map((value) => scan(value));
  const prose = note.text.split(/\r?\n/u).map((line) => scan(line, line.trim()));

  return { note, lines: [...metadata, ...prose].filter(({ targets }) => targets.length) };
}
