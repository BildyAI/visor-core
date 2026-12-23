import { openVisor } from "../src/index.ts";

import { revision, scope, snapshot } from "./fixture.ts";

const [, , filename, contextId] = process.argv;
if (!filename) {
  throw new Error("Не задан путь к истории");
}
const visor = openVisor(filename);
try {
  const result = contextId && contextId !== "empty"
    ? {
        modules: visor.findModules(scope, { revision, query: "" }),
        context: visor.readContext(scope, { contextId, revision }),
      }
    : visor.index(scope, contextId ? { revision, files: [] } : snapshot);
  process.stdout.write(JSON.stringify(result));
} finally {
  visor.close();
}
