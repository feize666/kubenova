import assert from "node:assert/strict";
import test from "node:test";
import { analyzeNamespacePolicies, parseKubernetesQuantity } from "./resource-requirements-policy";

const deployment = (replicas: number, requests: Record<string, string>, limits: Record<string, string> = {}) => ({
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: "web", namespace: "prod" },
  spec: { replicas, template: { spec: { containers: [{ name: "web", resources: { requests, limits } }] } } },
});

test("Kubernetes quantities parse decimal, milli, binary and exponent forms", () => {
  assert.equal(parseKubernetesQuantity("250m"), 0.25);
  assert.equal(parseKubernetesQuantity("1.5Gi"), 1.5 * 1024 ** 3);
  assert.equal(parseKubernetesQuantity("1e3"), 1000);
  assert.equal(parseKubernetesQuantity("not-a-quantity"), null);
});

test("quota projection multiplies per-Pod requests by desired replicas and compares remaining capacity", () => {
  const report = analyzeNamespacePolicies(deployment(3, { cpu: "500m", memory: "256Mi" }), [], [{
    metadata: { name: "compute" },
    spec: { hard: { "requests.cpu": "2", "requests.memory": "900Mi", pods: "10" } },
    status: { used: { "requests.cpu": "1", "requests.memory": "256Mi", pods: "4" } },
  }]);
  assert.equal(report.quotaChecks.find((item) => item.resource === "requests.cpu")?.projected, 1.5);
  assert.equal(report.quotaChecks.find((item) => item.resource === "pods")?.projected, 3);
  assert.ok(report.quotaChecks.some((item) => item.resource === "requests.memory" && item.status === "exceeded"));
});

test("LimitRange min, max and ratio constraints are checked per container", () => {
  const report = analyzeNamespacePolicies(deployment(1, { cpu: "100m" }, { cpu: "600m" }), [{
    metadata: { name: "container-bounds" },
    spec: { limits: [{ type: "Container", min: { cpu: "200m" }, max: { cpu: "500m" }, maxLimitRequestRatio: { cpu: "2" } }] },
  }], []);
  assert.equal(report.limitRangeViolations.length, 3);
});

test("missing quota usage remains unknown and never reports a passing capacity guarantee", () => {
  const report = analyzeNamespacePolicies(deployment(1, { cpu: "100m" }), [], [{
    metadata: { name: "incomplete" },
    spec: { hard: { "requests.cpu": "1" } },
    status: { used: {} },
  }]);
  assert.equal(report.quotaChecks[0].status, "unknown");
  assert.match(report.notes.join(" "), /服务端 dry-run/);
});

test("DaemonSet pod count is unknown unless the caller supplies a scheduling estimate", () => {
  const daemon = { ...deployment(2, { cpu: "100m" }), kind: "DaemonSet" };
  const quota = [{ metadata: { name: "pods" }, spec: { hard: { pods: "5" } }, status: { used: { pods: "1" } } }];
  assert.equal(analyzeNamespacePolicies(daemon, [], quota).quotaChecks[0].status, "unknown");
  assert.equal(analyzeNamespacePolicies(daemon, [], quota, { desiredPodCount: 3 }).quotaChecks[0].status, "ok");
});

test("init container resource peaks are accounted for in pod request projection", () => {
  const manifest = deployment(2, { cpu: "500m" });
  const spec = (manifest.spec as Record<string, unknown>).template as Record<string, unknown>;
  const pod = spec.spec as Record<string, unknown>;
  pod.initContainers = [{ name: "init", resources: { requests: { cpu: "1" } } }];
  const quota = [{ metadata: { name: "cpu" }, spec: { hard: { "requests.cpu": "1.5" } }, status: { used: { "requests.cpu": "0" } } }];
  assert.equal(analyzeNamespacePolicies(manifest, [], quota).quotaChecks[0].status, "exceeded");
});
