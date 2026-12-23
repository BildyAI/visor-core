import { openVisor } from "../src/index.ts";

import { revision, scope, snapshot } from "./fixture.ts";

const [, , filename, contextId, systemId] = process.argv;
if (!filename) {
  throw new Error("Не задан путь к истории");
}
const visor = openVisor(filename);
try {
  if (!contextId || contextId === "empty") {
    process.stdout.write(JSON.stringify(visor.index(scope, contextId ? { revision, files: [] } : snapshot)));
  } else {
    const context = visor.readContext(scope, { contextId, revision });
    const projection = systemId && visor.projectKnowledgeModelV2(scope, {
      revision,
      modelId: context.modelId,
      systemId,
    });
    const modules = visor.findModules(scope, { revision, query: "" });
    process.stdout.write(JSON.stringify({ modules, context, projection }));
  }
} finally {
  visor.close();
}
