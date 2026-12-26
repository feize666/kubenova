import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  RESOURCE_EDITOR_TYPES,
  WORKLOAD_KINDS,
  resourceTypeForPath,
} from "@/lib/resource-editor";
import { supportsNativeResourceForm } from "./native-model";

const appRoot = join(process.cwd(), "src", "app");
const editorRoot = join(process.cwd(), "src", "components", "resource-editor");
const schemaOrYamlKinds = new Set(["VerticalPodAutoscaler"]);

function routeSource(path: string): string {
  const file = join(appRoot, path, "page.tsx");
  assert.ok(existsSync(file), `registered resource route is missing: ${path}`);
  return readFileSync(file, "utf8");
}

test("every registered resource has an explicit form strategy and route", () => {
  const kinds = new Set(RESOURCE_EDITOR_TYPES.map((item) => item.kind));
  assert.equal(kinds.size, RESOURCE_EDITOR_TYPES.length, "resource kind registration must be unique");
  assert.deepEqual(
    [...schemaOrYamlKinds].filter((kind) => !kinds.has(kind)),
    [],
    "schema/YAML-only strategy list contains an unregistered kind",
  );

  for (const item of RESOURCE_EDITOR_TYPES) {
    const isWorkload = WORKLOAD_KINDS.has(item.kind);
    const isNative = supportsNativeResourceForm(item.kind);
    const isSchemaOrYaml = schemaOrYamlKinds.has(item.kind);
    assert.equal(Number(isWorkload) + Number(isNative) + Number(isSchemaOrYaml), 1, `${item.kind} must have one explicit form strategy`);
    const routeKinds = RESOURCE_EDITOR_TYPES.filter((resource) => resource.path === item.path);
    if (routeKinds.length === 1) {
      assert.equal(resourceTypeForPath(`/${item.path}`)?.kind, item.kind, `${item.kind} route must resolve to its resource type`);
    }

    const source = routeSource(item.path);
    const delegatesCreate = /ResourceAddButton|DynamicConfigResourcePage|AutoscalingConsole/.test(source);
    assert.ok(delegatesCreate, `${item.kind} route must expose a shared or delegated create entry`);
  }

  for (const route of new Set(RESOURCE_EDITOR_TYPES.map((item) => item.path))) {
    const source = routeSource(route);
    assert.match(source, /ResourceAddButton|DynamicConfigResourcePage|AutoscalingConsole/, `${route} must expose one create entry for its registered kinds`);
  }
});

test("the shared editor keeps YAML available for every native and schema-backed resource", () => {
  const source = readFileSync(join(editorRoot, "resource-editor-page.tsx"), "utf8");
  assert.match(source, /key:'yaml',label:'YAML'/);
  assert.match(source, /<NativeResourceForm/);
  assert.match(source, /<SchemaResourceForm/);
});
