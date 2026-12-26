import assert from "node:assert/strict";
import test from "node:test";
import { validateKeyValueEntries, validateKeyValueMap } from "./metadata-key-value-editor";

test("metadata keys accept optional DNS prefix and reject malformed keys", () => {
  assert.deepEqual(validateKeyValueMap({ "app.kubernetes.io/name": "web", tier: "frontend" }), []);
  assert.ok(validateKeyValueMap({ "bad key": "value" }).some((error) => error.includes("命名规则")));
  assert.ok(validateKeyValueMap(Object.fromEntries([["__proto__", "value"]])).some((error) => error.includes("命名规则")));
});

test("empty metadata map is valid", () => {
  assert.deepEqual(validateKeyValueMap({}), []);
  assert.deepEqual(validateKeyValueMap(undefined), []);
});

test("duplicate metadata keys are rejected before rows are collapsed into an object", () => {
  assert.ok(validateKeyValueEntries([
    { key: "app", value: "frontend" },
    { key: "app", value: "backend" },
  ]).some((error) => error.includes("重复 Key")));
  assert.ok(validateKeyValueEntries([
    { key: " app ", value: "frontend" },
    { key: "app", value: "backend" },
  ]).some((error) => error.includes("重复 Key")));
});
