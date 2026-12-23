import type { KnowledgeModelInput, KnowledgeRelationKind } from "../src/index.ts";

import {
  analyzer,
  assertion,
  code,
  declared,
  observed,
  path,
  source,
  subject,
  system,
} from "./knowledge-evidence-fixture.ts";
import type { Fact } from "./knowledge-evidence-fixture.ts";

const billing = source("billing", "b");
const note = source("note");
export const operation = { sourceKey: billing.key, componentKey: "POST /payments" };
export const alternative = { ...operation, componentKey: "sandbox POST /payments" };
export const handler = { ...operation, componentKey: "payment-handler" };
const payments = { ...operation, componentKey: "billing-service" };
const capability = { ...subject, componentKey: "accept-payment" };
const retry = { ...operation, componentKey: "retry-test" };
const business = { ...declared, key: "business", evidence: { ...declared.evidence, claimKey: "business" } };

function resolved(fact: Fact, kind: KnowledgeRelationKind, from: Fact["subject"], target: Fact["target"]): Fact {
  return { ...fact, subject: from, target, relation: { kind, resolution: { status: "resolved" } } };
}

export const call = resolved(observed, "calls", subject, operation);
export const corroboration = resolved({ ...declared, value: call.value }, "calls", subject, operation);
export const payment: KnowledgeModelInput = {
  system,
  sources: [code, billing, note],
  components: [
    { ...subject, kind: "module", path },
    { ...operation, kind: "api-operation", path: "openapi.yaml" },
    { ...alternative, kind: "api-operation", path: "sandbox.yaml" },
    { ...handler, kind: "module", path: "src/payments.ts" },
    { ...payments, kind: "service", path: "src/service.ts" },
    { ...capability, kind: "business-capability", path: "notes/payments.md" },
    { ...retry, kind: "test", path: "test/payments.test.ts" },
  ],
  facts: [
    call,
    corroboration,
    resolved(assertion(billing, { kind: "declared", analyzer }, "/payments", {
      path: "openapi.yaml",
      pointer: "/paths/~1payments/post",
    }), "exposes", payments, operation),
    resolved(assertion(billing, { kind: "observed", analyzer }, "/payments", {
      path: "src/payments.ts",
    }), "implements", handler, operation),
    resolved(assertion(billing, { kind: "observed", analyzer }, "retry", {
      path: "test/payments.test.ts",
    }), "verifies", retry, operation),
    resolved(business, "implements", subject, capability),
  ],
};
export const ambiguous = {
  ...call,
  target: null,
  relation: { kind: "calls", resolution: { status: "ambiguous", reference: "POST /payments", candidates: [
    operation,
    alternative,
  ] } },
} satisfies Fact;
export const missing = {
  ...call,
  target: null,
  relation: { kind: "calls", resolution: { status: "unresolved", reference: "POST /payments" } },
} satisfies Fact;
