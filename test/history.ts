import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function commits(root: string, kind: string) {
  const folder = join(root, "history", kind);

  return readdirSync(folder).filter((name) => !name.startsWith(".")).map((name) => join(folder, name));
}

export function record(root: string, kind: string) {
  const [directory] = commits(root, kind);
  if (!directory) {
    throw new Error("Нет зафиксированной записи.");
  }

  return join(directory, "record.json");
}

export function events(root: string) {
  return ["models", "contexts", "events"].flatMap((kind) => commits(root, kind)).map((directory) => {
    const data: unknown = JSON.parse(readFileSync(join(directory, "audit.json"), "utf8"));
    if (!data || typeof data !== "object" || !("entry" in data) || !data.entry || typeof data.entry !== "object") {
      throw new Error("Нет аудита.");
    }

    return new Map<string, unknown>(Object.entries(data.entry));
  });
}
