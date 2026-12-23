import { VisorError } from "../contract.ts";
import type { ContextSnapshot, GetContext, Model } from "../contract.ts";

export function selectContext(model: Model, input: GetContext): Omit<ContextSnapshot, "contextId" | "generatedAt"> {
  const { revision, modelId, moduleIds, include: sections } = input;
  const selected = new Set(moduleIds);
  const modules = model.modules.filter((module) => selected.has(module.id));
  if (modules.length !== selected.size) {
    throw new VisorError("not-found");
  }

  const dependencies = sections.includes("dependencies")
    ? model.dependencies.filter((edge) => selected.has(edge.from))
    : [];
  const tests = sections.includes("tests")
    ? model.tests.filter((test) => selected.has(test.moduleId)).map((test) => test.path)
    : [];
  const notes = sections.includes("architecture")
    ? model.notes.filter((note) => selected.has(note.moduleId))
    : [];

  const paths = new Set([...tests, ...notes.map((note) => note.path)]);
  const targets = new Set(dependencies.map((edge) => edge.to));
  for (const module of model.modules) {
    if (selected.has(module.id) || targets.has(module.id)) {
      for (const path of module.paths) {
        paths.add(path);
      }
    }
  }

  return {
    revision,
    modelId,
    moduleIds,
    sections,
    dependencies,
    tests: [...new Set(tests)],
    architecture: [...new Set(notes.map((note) => note.text))],
    sources: [...paths].sort().map((path) => ({ path, revision })),
  };
}
