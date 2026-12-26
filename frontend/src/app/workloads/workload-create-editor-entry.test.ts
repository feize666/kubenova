import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { resourceTypeForPath } from "@/lib/resource-editor";

const root = process.cwd();

for (const [route, kind] of [
  ["/workloads/pods", "Pod"],
  ["/workloads/deployments", "Deployment"],
  ["/workloads/replicasets", "ReplicaSet"],
  ["/workloads/daemonsets", "DaemonSet"],
  ["/workloads/statefulsets", "StatefulSet"],
  ["/workloads/jobs", "Job"],
  ["/workloads/cronjobs", "CronJob"],
  ["/configs/serviceaccounts", "ServiceAccount"],
  ["/configs/secrets", "Secret"],
  ["/configs/configmaps", "ConfigMap"],
  ["/namespaces", "Namespace"],
  ["/network/networkpolicy", "NetworkPolicy"],
  ["/network/services", "Service"],
  ["/network/ingress", "Ingress"],
  ["/network/endpoints", "Endpoints"],
  ["/network/endpointslices", "EndpointSlice"],
  ["/storage/pv", "PersistentVolume"],
  ["/storage/pvc", "PersistentVolumeClaim"],
  ["/storage/sc", "StorageClass"],
] as const) {
  test(`${route} create actions are pinned to ${kind}`, () => {
    const pagePath = `src/app${route}/page.tsx`;
    const source = readFileSync(
      join(root, pagePath),
      "utf8",
    );

    assert.equal(resourceTypeForPath(route)?.kind, kind);
    assert.ok(source.includes(`editorKind="${kind}"`), `${pagePath} form create must pin kind`);
    assert.match(
      source,
      new RegExp(`<ResourceAddButton\\b(?=[^>]*editorKind="${kind}")(?=[^>]*editorMode="yaml")[^>]*>`),
      `${pagePath} YAML create must pin kind`,
    );
    if (["/workloads/jobs", "/workloads/cronjobs"].includes(route)) {
      assert.ok(!source.includes("OpsModalShell"));
      assert.ok(source.includes(`openEditor({clusterId:row.clusterId,namespace:row.namespace,kind:"${kind}",name:row.name})`));
    }
  });
}

test("Pod table memoization declares the permissions value it reads", () => {
  const source = readFileSync(
    join(root, "src/app/workloads/pods/page.tsx"),
    "utf8",
  );
  const file = ts.createSourceFile("pods/page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let columnsMemo: ts.CallExpression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === "columns" && node.initializer && ts.isCallExpression(node.initializer)) {
      columnsMemo = node.initializer;
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  assert.ok(columnsMemo, "Pod columns must remain memoized");
  assert.match(columnsMemo.arguments[0]?.getText(file) ?? "", /\brole\b/);
  assert.ok(
    columnsMemo.arguments[1] && ts.isArrayLiteralExpression(columnsMemo.arguments[1]) &&
      columnsMemo.arguments[1].elements.some(item => item.getText(file) === "role"),
    "the columns memo must refresh when the user's role changes",
  );
});
