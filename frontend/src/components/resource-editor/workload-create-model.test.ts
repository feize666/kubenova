import assert from "node:assert/strict";
import test from "node:test";
import { createResourceDraft, getManifestValue } from "@/lib/resource-editor";
import { reconcileWorkloadRowIdentities, syncWorkloadIdentity, workloadCreateStepForField } from "./workload-create-model";

test("renaming a controller updates the system-managed pod label and selector", () => {
  const draft = createResourceDraft("Deployment", "prod");
  draft.metadata.name = "old-api";
  draft.spec = {
    replicas: 1,
    selector: { matchLabels: { app: "old-api" } },
    template: { metadata: { labels: { app: "old-api", tier: "backend" } }, spec: { containers: [{ name: "main", image: "nginx" }] } },
  };

  const updated = syncWorkloadIdentity(draft, "new-api", "staging");

  assert.equal(updated.metadata.name, "new-api");
  assert.equal(updated.metadata.namespace, "staging");
  assert.equal(getManifestValue(updated, ["spec", "selector", "matchLabels", "app"]), "new-api");
  assert.equal(getManifestValue(updated, ["spec", "template", "metadata", "labels", "app"]), "new-api");
  assert.equal(getManifestValue(updated, ["spec", "template", "metadata", "labels", "tier"]), "backend");
});

test("renaming a StatefulSet also updates its default governing service name", () => {
  const draft = createResourceDraft("StatefulSet", "prod");
  draft.metadata.name = "old-db";
  draft.spec = { serviceName: "old-db", selector: { matchLabels: { app: "old-db" } }, template: { metadata: { labels: { app: "old-db" } }, spec: { containers: [{ name: "main", image: "db" }] } } };

  const updated = syncWorkloadIdentity(draft, "new-db", "prod");

  assert.equal(getManifestValue(updated, ["spec", "serviceName"]), "new-db");
});

test("Pod identity is stored on its metadata labels", () => {
  const draft = createResourceDraft("Pod", "prod");
  const updated = syncWorkloadIdentity(draft, "worker", "prod");

  assert.equal(getManifestValue(updated, ["metadata", "labels", "app"]), "worker");
});

test("Init container validation errors return to the container configuration step", () => {
  assert.equal(workloadCreateStepForField(["initContainers", 0, "image"]), 1);
});

test("workload list identities follow moved items and preserve the edited row identity", () => {
  const first = { name: "api", image: "api:v1" };
  const second = { name: "sidecar", image: "metrics:v1" };
  const initial = reconcileWorkloadRowIdentities([{ item: first }, { item: second }], [], 0);

  const moved = reconcileWorkloadRowIdentities([{ item: second }, { item: first }], initial.rows, initial.nextId);
  assert.deepEqual(moved.rows.map((row) => row.id), [initial.rows[1].id, initial.rows[0].id]);

  const editedFirst = { ...second, image: "metrics:v2" };
  const edited = reconcileWorkloadRowIdentities([{ item: editedFirst }, { item: first }], moved.rows, moved.nextId);
  assert.equal(edited.rows[0].id, moved.rows[0].id);
  assert.equal(edited.rows[0].item, editedFirst);
});

test("workload list identity matching does not reuse an ID across container groups", () => {
  const container = { name: "same", image: "app:v1" };
  const initial = reconcileWorkloadRowIdentities([{ group: "containers", item: container }], [], 0);
  const initContainer = { ...container };
  const changed = reconcileWorkloadRowIdentities([{ group: "initContainers", item: initContainer }], initial.rows, initial.nextId);
  assert.notEqual(changed.rows[0].id, initial.rows[0].id);
});
