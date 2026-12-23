import type { z } from "zod";

import { get, sameRevision, validate, VisorError } from "../../contract.ts";
import type { Model, Scope } from "../../contract.ts";
import { invoke } from "../execution.ts";
import type { Ports } from "../ports.ts";
import { decodeModel } from "../records.ts";

import { factKey } from "./evidence.ts";
import { createKnowledgeModel } from "./model.ts";
import { resolve } from "./records.ts";
import { systemSchema } from "./schema.ts";
import type { ComponentRef, KnowledgeModelInput, KnowledgeModelRecord, KnowledgeSystem } from "./schema.ts";

const projection = get.pick({ revision: true, modelId: true }).extend({ systemId: systemSchema.shape.systemId });
export type ProjectKnowledgeModel = z.infer<typeof projection>;

function project(
  digest: Ports["digest"],
  system: KnowledgeSystem,
  model: Model,
  analysis: string,
): KnowledgeModelRecord {
  const { repository, sha } = model.revision;
  const sourceKey = JSON.stringify(repository);
  const origin = { kind: "observed", sourceKey } as const;
  const revision = { kind: analysis === "vault-1" ? "tree" : "git", sha } as const;
  const moduleRef = (id: string) => ({ sourceKey, componentKey: JSON.stringify(["module", id]) });
  const components: KnowledgeModelInput["components"] = model.modules.map(({ id, paths: [path] }) => {
    if (path === undefined) {
      throw new VisorError("temporarily-unavailable");
    }

    return { ...moduleRef(id), kind: "module", path };
  });
  const facts = new Map<string, KnowledgeModelInput["facts"][number]>();
  function add(fact: KnowledgeModelInput["facts"][number]) {
    facts.set(factKey(fact), fact);
  }

  function addRelation(kind: "import" | "test", subject: ComponentRef, to: string, path: string) {
    const key = JSON.stringify([kind, to]);
    add({
      key,
      subject,
      target: moduleRef(to),
      origin,
      value: null,
      relation: { kind: kind === "test" ? "verifies" : "import", resolution: { status: "resolved" } },
      evidence: {
        claimKey: key,
        resource: repository,
        revision,
        locator: { path },
        method: { kind: "observed", analyzer: { id: "visor-core", version: analysis } },
        status: "active",
      },
    });
  }

  const modulePaths = new Map(components.map(({ componentKey, path }) => [componentKey, path]));
  for (const { from, to } of model.dependencies) {
    const subject = moduleRef(from);
    addRelation("import", subject, to, resolve(modulePaths, subject.componentKey));
  }
  const tests = new Map<string, KnowledgeModelInput["components"][number]>();
  for (const { moduleId, path } of model.tests) {
    const subject = { sourceKey, componentKey: JSON.stringify(["test", path]) };
    tests.set(path, { ...subject, kind: "test", path });
    addRelation("test", subject, moduleId, path);
  }
  for (const { moduleId, path, text } of model.notes) {
    add({
      key: JSON.stringify(["mention", path, text]),
      subject: moduleRef(moduleId),
      target: null,
      origin,
      value: { path, text },
    });
  }

  return createKnowledgeModel(digest, {
    system,
    sources: [{ key: sourceKey, resource: repository, revision }],
    components: [...components, ...tests.values()],
    facts: [...facts.values()],
  });
}

export function projectKnowledgeModel(ports: Ports, scope: Scope, input: ProjectKnowledgeModel): KnowledgeModelRecord {
  const { revision, modelId, systemId } = validate(projection, input);

  return invoke(ports, scope, revision.repository, "projectKnowledgeModelV2", ports.requestId(), (owner, authority) => {
    const record = ports.models.read(owner, revision);
    if (!record) {
      throw new VisorError("not-found");
    }
    const model = decodeModel(owner, record, ports.digest);
    if (!sameRevision(model.revision, revision) || record.id !== modelId) {
      throw new VisorError("stale-revision");
    }
    const { workspaceId, projectId } = authority;

    return { value: project(ports.digest, { workspaceId, projectId, systemId }, model, record.analysis) };
  });
}
