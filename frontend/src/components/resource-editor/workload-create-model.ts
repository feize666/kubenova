import { getManifestValue, setManifestValue, type ResourceManifest } from "@/lib/resource-editor";
import { workloadPodPath } from "./workload-fields";

const text = (value: unknown) => typeof value === "string" ? value : "";

export type WorkloadRowIdentity<T = unknown> = { item: T; id: number; group?: string };

export function reconcileWorkloadRowIdentities<T>(
  rows: Array<{ item: T; group?: string }>,
  previous: WorkloadRowIdentity<T>[],
  nextId: number,
): { rows: WorkloadRowIdentity<T>[]; nextId: number } {
  const used = new Set<number>();
  const matched = rows.map(({ item, group }) => {
    const prior = previous.find((entry) => entry.group === group && entry.item === item && !used.has(entry.id));
    if (prior) used.add(prior.id);
    return prior;
  });
  const identified = rows.map(({ item, group }, index) => {
    const positional = previous[index];
    const prior = matched[index] ?? (positional && positional.group === group && !used.has(positional.id) ? positional : undefined);
    const id = prior?.id ?? ++nextId;
    used.add(id);
    return { item, group, id };
  });
  return { rows: identified, nextId };
}

export function workloadCreateStepForField(path: Array<string | number>): number {
  const first = String(path[0] ?? "");
  if (["clusterId", "namespace", "kind", "name", "replicas"].includes(first)) return 0;
  if (["containerName", "image", "workloadSpec", "containers", "initContainers"].includes(first)) return 1;
  if (["mountPvc", "pvcMount", "createService", "createIngress", "networkMode", "service", "ingress", "ingressRoute", "scheduling", "probes"].includes(first)) return 2;
  return 3;
}

function withAppLabel(value: unknown, name: string): Record<string, unknown> {
  return { ...(value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}), app: name };
}

export function syncWorkloadIdentity(
  manifest: ResourceManifest,
  name: string,
  namespace: string,
): ResourceManifest {
  const previousName = text(manifest.metadata.name);
  let next = structuredClone(manifest);
  next.metadata = { ...next.metadata, name, namespace };
  next = setManifestValue(next, ["metadata", "labels"], withAppLabel(next.metadata.labels, name));

  if (manifest.kind !== "Pod") {
    const podPath = workloadPodPath(manifest.kind);
    const templatePath = [...podPath.slice(0, -1), "metadata", "labels"];
    next = setManifestValue(next, templatePath, withAppLabel(getManifestValue(next, templatePath), name));

    const selectorPath = manifest.kind === "CronJob" ? undefined : ["spec", "selector", "matchLabels"];
    if (selectorPath) {
      const selector = getManifestValue(next, selectorPath);
      const selectorLabels = withAppLabel(selector, name);
      next = setManifestValue(next, selectorPath, selectorLabels);
    }

    if (manifest.kind === "StatefulSet") {
      const serviceName = text(getManifestValue(next, ["spec", "serviceName"]));
      if (!serviceName || serviceName === previousName) {
        next = setManifestValue(next, ["spec", "serviceName"], name);
      }
    }
  }

  return next;
}
