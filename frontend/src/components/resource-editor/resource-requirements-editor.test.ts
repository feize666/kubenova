import assert from "node:assert/strict";
import test from "node:test";
import { getVisibleResourceQuantityKeys, hasResourceRequirementsErrors, validateResourceQuantity, validateResourceRequirements } from "./resource-requirements-editor";

test("resource editor shows only cpu and memory until more resource types are requested", () => {
  assert.deepEqual(getVisibleResourceQuantityKeys(undefined, false), ["cpu", "memory"]);
  assert.deepEqual(getVisibleResourceQuantityKeys(undefined, true), ["cpu", "memory", "ephemeral-storage", "nvidia.com/gpu"]);
});

test("configured optional resource types remain visible while collapsed", () => {
  assert.deepEqual(
    getVisibleResourceQuantityKeys({ limits: { "nvidia.com/gpu": "1" } }, false),
    ["cpu", "memory", "nvidia.com/gpu"],
  );
});

test("resource quantities accept Kubernetes cpu and memory units", () => {
  assert.equal(validateResourceQuantity("250m", "cpu"), undefined);
  assert.equal(validateResourceQuantity("512Mi", "memory"), undefined);
  assert.equal(validateResourceQuantity("3Gi", "memory"), undefined);
  assert.match(validateResourceQuantity("five", "memory") ?? "", /格式无效/);
});

test("limits must not be smaller than requests", () => {
  const errors = validateResourceRequirements({ requests: { cpu: "500m", memory: "1Gi" }, limits: { cpu: "250m", memory: "2Gi" } });
  assert.ok(errors.some((error) => error.includes("cpu") && error.includes("limits")));
  assert.ok(!errors.some((error) => error.includes("memory") && error.includes("limits")));
});

test("invalid resource requirements are marked as pending wizard input", () => {
  assert.equal(hasResourceRequirementsErrors({ requests: { cpu: "500m" }, limits: { cpu: "250m" } }), true);
  assert.equal(hasResourceRequirementsErrors({ requests: { cpu: "250m" }, limits: { cpu: "500m" } }), false);
  assert.equal(hasResourceRequirementsErrors(undefined), false);
});

test("empty rows remain optional and GPU quantities are supported", () => {
  assert.deepEqual(validateResourceRequirements({ requests: {}, limits: { "nvidia.com/gpu": "1" } }), []);
});
