import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();
const page = readFileSync(join(root, "src/app/users/rbac/page.tsx"), "utf8");
const addButton = readFileSync(join(root, "src/components/resource-add-button.tsx"), "utf8");

const resourceEntries = [
  ["Role", "roles"],
  ["RoleBinding", "rolebindings"],
  ["ClusterRole", "clusterroles"],
  ["ClusterRoleBinding", "clusterrolebindings"],
] as const;

test("RBAC page exposes fixed-kind shared editor create entries for native Kubernetes RBAC resources", () => {
  for (const [kind, resource] of resourceEntries) {
    assert.match(
      page,
      new RegExp(`<ResourceAddButton\\b(?=[^>]*editorKind="${kind}")(?=[^>]*editorApiVersion="rbac.authorization.k8s.io/v1")(?=[^>]*editorResource="${resource}")[^>]*>`),
      `${kind} create entry must pin its API version and resource`,
    );
  }
});

test("explicit resource kinds may use the shared editor on the RBAC route while generic user-page buttons stay legacy", () => {
  assert.match(
    addButton,
    /editorKind \|\| \(!pathname\.startsWith\('\/users\/'\) && resourceType\)/,
    "an explicitly pinned Kubernetes kind must bypass the users-route resource path guard",
  );
  assert.match(
    page,
    /label="新建平台绑定" legacyCreate onClick=\{\(\) => setCreateOpen\(true\)\}/,
    "the separate platform binding workflow must remain available through its existing modal",
  );
});

test("native RBAC inventory reads all four resource kinds without mapping platform binding rows", () => {
  for (const [kind, resource] of resourceEntries) {
    assert.match(page, new RegExp(`kind: "${kind}", resource: "${resource}", namespaced: (?:true|false)`));
  }
  assert.match(page, /getDynamicResources\(/);
  assert.match(page, /group: "rbac\.authorization\.k8s\.io"/);
  assert.match(page, /version: "v1"/);
  assert.match(page, /enabled: !isInitializing && Boolean\(accessToken && clusterId\)/);
  assert.doesNotMatch(page, /editorIdentity=/);
});

test("every real native RBAC row opens the shared editor with its exact returned identity", () => {
  assert.match(page, /clusterId: row\.clusterId,[\s\S]*kind: row\.kind,[\s\S]*name: row\.name,[\s\S]*namespace: row\.namespace \|\| undefined,[\s\S]*apiVersion: row\.apiVersion,[\s\S]*resource: row\.resource/);
  assert.match(page, /filter\(\(item\) => item\.kind === definition\.kind\)/);
  assert.match(page, /title="集群原生 RBAC 资源"/);
  assert.match(page, /title="部分原生 RBAC 资源读取失败"/);
  assert.match(page, /平台绑定记录在下方独立管理/);
});
