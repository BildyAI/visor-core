import type { KnowledgeEvidence, KnowledgeModelInput } from "../src/index.ts";

export const system = { workspaceId: "shop", projectId: "store", systemId: "payments" };
export const subject = { sourceKey: "code", componentKey: "checkout" };
export const source = (key: string, sha = "a"): KnowledgeModelInput["sources"][number] => ({
  key,
  resource: { provider: "git", instance: "https://git.example", id: key, path: `shop/${key}` },
  revision: { kind: key === "code" ? "git" : "tree", sha: sha.repeat(40) },
});
export const code = source("code");
export const note = source("note");
export const editor = source("editor");
export const path = "src/payment.ts";
export const components = [{ ...subject, kind: "module", path }] satisfies KnowledgeModelInput["components"];
export const analyzer = { id: "extractor", version: "1" };
export type Fact = KnowledgeModelInput["facts"][number] & { evidence: KnowledgeEvidence };

export function assertion(
  origin: typeof code,
  method: KnowledgeEvidence["method"],
  value: string,
  locator: KnowledgeEvidence["locator"],
): Fact {
  return {
    key: origin.key,
    subject,
    target: null,
    value,
    origin: { kind: method.kind, sourceKey: origin.key },
    evidence: {
      claimKey: "route",
      resource: origin.resource,
      revision: origin.revision,
      locator,
      method,
      status: "active",
    },
  };
}

export const observed = assertion(code, { kind: "observed", analyzer }, "/payments", {
  path,
  range: { startLine: 2, endLine: 4 },
});
export const declared = assertion(note, { kind: "declared", analyzer }, "/charge", {
  path: "Payments.md",
  pointer: "/route",
});
export const manual = assertion(editor, { kind: "manual", author: "architect" }, "/payments", { path: "review.md" });
export const initial = { system, sources: [code, note, editor], components, facts: [declared, manual, observed] };
