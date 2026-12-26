export type KubernetesObject = Record<string, unknown>;
export type ResourceAmounts = Record<string, string>;

export interface QuotaCheck {
  quota: string;
  resource: string;
  hard: number;
  used: number;
  remaining: number;
  projected: number | null;
  status: "ok" | "exceeded" | "unknown";
}

export interface LimitRangeViolation {
  limitRange: string;
  type: string;
  container: string;
  resource: string;
  rule: "min" | "max" | "maxLimitRequestRatio";
  actual: number;
  expected: number;
}

export interface NamespacePolicyReport {
  quotaChecks: QuotaCheck[];
  limitRangeViolations: LimitRangeViolation[];
  notes: string[];
  policyCount: number;
}

export interface NamespacePolicyOptions {
  desiredPodCount?: number;
}

function record(value: unknown): KubernetesObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as KubernetesObject : {};
}

function stringMap(value: unknown): ResourceAmounts {
  return Object.fromEntries(Object.entries(record(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export function parseKubernetesQuantity(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const value = raw.trim();
  const exponent = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))[eE]([+-]?\d+)$/.exec(value);
  if (exponent) {
    const result = Number(exponent[1]) * 10 ** Number(exponent[2]);
    return Number.isFinite(result) ? result : null;
  }
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(n|u|m|k|K|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$/.exec(value);
  if (!match) return null;
  const multipliers: Record<string, number> = {
    n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3,
    M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18,
    Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6,
  };
  const result = Number(match[1]) * (multipliers[match[2] ?? ""] ?? 1);
  return Number.isFinite(result) ? result : null;
}

function podSpec(manifest: KubernetesObject): KubernetesObject | null {
  const spec = record(manifest.spec);
  if (manifest.kind === "Pod") return spec;
  if (manifest.kind === "CronJob") return record(record(record(spec.jobTemplate).spec).template).spec as KubernetesObject ?? null;
  return record(spec.template).spec as KubernetesObject ?? null;
}

function addResourceAmounts(target: Record<string, number>, source: ResourceAmounts) {
  for (const [resource, quantity] of Object.entries(source)) {
    const parsed = parseKubernetesQuantity(quantity);
    if (parsed === null || parsed < 0) continue;
    target[resource] = (target[resource] ?? 0) + parsed;
  }
}

function perPodResources(manifest: KubernetesObject, notes: string[]): { requests: Record<string, number>; limits: Record<string, number> } | null {
  const spec = podSpec(manifest);
  if (!spec) return null;
  const regular = Array.isArray(spec.containers) ? spec.containers.map(record) : [];
  const init = Array.isArray(spec.initContainers) ? spec.initContainers.map(record) : [];
  if (init.some(container => container.restartPolicy === "Always")) notes.push("检测到可重启 init 容器；init sidecar 调度语义较复杂，配额推算仅供参考。");
  const result = { requests: {} as Record<string, number>, limits: {} as Record<string, number> };
  for (const field of ["requests", "limits"] as const) {
    const regularTotal: Record<string, number> = {};
    const initPeak: Record<string, number> = {};
    for (const container of regular) addResourceAmounts(regularTotal, stringMap(record(container.resources)[field]));
    for (const container of init) {
      const amounts: Record<string, number> = {};
      addResourceAmounts(amounts, stringMap(record(container.resources)[field]));
      for (const [resource, quantity] of Object.entries(amounts)) initPeak[resource] = Math.max(initPeak[resource] ?? 0, quantity);
    }
    const names = new Set([...Object.keys(regularTotal), ...Object.keys(initPeak)]);
    for (const resource of names) result[field][resource] = Math.max(regularTotal[resource] ?? 0, initPeak[resource] ?? 0);
  }
  return result;
}

function validateLimitRange(manifest: KubernetesObject, limits: KubernetesObject[], notes: string[]): LimitRangeViolation[] {
  const spec = podSpec(manifest);
  if (!spec) return [];
  const containers = [...(Array.isArray(spec.containers) ? spec.containers : []), ...(Array.isArray(spec.initContainers) ? spec.initContainers : [])].map(record);
  const podTotals = perPodResources(manifest, notes) ?? { requests: {} as Record<string, number>, limits: {} as Record<string, number> };
  const violations: LimitRangeViolation[] = [];
  for (const range of limits) {
    const rangeName = String(record(range.metadata).name ?? "LimitRange");
    const entries = Array.isArray(record(range.spec).limits) ? record(range.spec).limits as unknown[] : [];
    for (const entryValue of entries) {
      const entry = record(entryValue);
      const type = String(entry.type ?? "");
      if (type !== "Container" && type !== "Pod") continue;
      const targets = type === "Pod" ? [{ name: "Pod", value: podTotals }] : containers.map(container => ({
        name: String(container.name ?? "container"),
        value: {
          requests: Object.fromEntries(Object.entries(stringMap(record(container.resources).requests)).flatMap(([key, value]) => { const parsed = parseKubernetesQuantity(value); return parsed === null ? [] : [[key, parsed]]; })),
          limits: Object.fromEntries(Object.entries(stringMap(record(container.resources).limits)).flatMap(([key, value]) => { const parsed = parseKubernetesQuantity(value); return parsed === null ? [] : [[key, parsed]]; })),
        },
      }));
      for (const target of targets) {
        for (const [resource, raw] of Object.entries(stringMap(entry.min))) {
          const expected = parseKubernetesQuantity(raw); const actual = target.value.requests[resource] ?? target.value.limits[resource];
          if (expected !== null && actual !== undefined && actual < expected) violations.push({ limitRange: rangeName, type, container: target.name, resource, rule: "min", actual, expected });
        }
        for (const [resource, raw] of Object.entries(stringMap(entry.max))) {
          const expected = parseKubernetesQuantity(raw); const actual = target.value.limits[resource] ?? target.value.requests[resource];
          if (expected !== null && actual !== undefined && actual > expected) violations.push({ limitRange: rangeName, type, container: target.name, resource, rule: "max", actual, expected });
        }
        for (const [resource, raw] of Object.entries(stringMap(entry.maxLimitRequestRatio))) {
          const expected = parseKubernetesQuantity(raw); const limit = target.value.limits[resource]; const request = target.value.requests[resource];
          if (expected === null || request === undefined || limit === undefined || request === 0) continue;
          if (limit / request > expected) violations.push({ limitRange: rangeName, type, container: target.name, resource, rule: "maxLimitRequestRatio", actual: limit / request, expected });
        }
      }
    }
  }
  if (containers.length && !containers.some(container => Object.keys(record(record(container.resources).requests)).length || Object.keys(record(record(container.resources).limits)).length)) {
    notes.push("未配置显式容器 requests/limits；LimitRange 可能注入默认值，请以服务端 dry-run 后的清单为准。");
  }
  return violations;
}

function desiredPodCount(manifest: KubernetesObject, options: NamespacePolicyOptions, notes: string[]): number | null {
  if (options.desiredPodCount !== undefined) {
    if (Number.isFinite(options.desiredPodCount) && options.desiredPodCount >= 0) return options.desiredPodCount;
    notes.push("期望 Pod 数量不是有效的非负数，无法进行配额推算。");
    return null;
  }
  const spec = record(manifest.spec);
  switch (manifest.kind) {
    case "Pod": return 1;
    case "DaemonSet":
      notes.push("DaemonSet 的 Pod 数取决于符合调度条件的节点数；未提供预估值，相关配额推算标记为未知。");
      return null;
    case "Job": return Number.isFinite(Number(spec.parallelism)) && Number(spec.parallelism) >= 0 ? Number(spec.parallelism ?? 1) : 1;
    case "CronJob": {
      const jobSpec = record(record(record(spec.jobTemplate).spec));
      notes.push("CronJob 配额推算按一次 Job 的并行 Pod 数估算；历史并发运行和后续调度无法由当前清单确定。");
      return Number.isFinite(Number(jobSpec.parallelism)) && Number(jobSpec.parallelism ?? 1) >= 0 ? Number(jobSpec.parallelism ?? 1) : 1;
    }
    case "Deployment":
    case "ReplicaSet":
    case "StatefulSet": return Number.isFinite(Number(spec.replicas ?? 1)) && Number(spec.replicas ?? 1) >= 0 ? Number(spec.replicas ?? 1) : null;
    default:
      notes.push("未识别该资源的期望 Pod 数量；请以服务端 dry-run 为最终判定。");
      return null;
  }
}

export function analyzeNamespacePolicies(
  manifest: KubernetesObject,
  limitRanges: KubernetesObject[],
  quotas: KubernetesObject[],
  options: NamespacePolicyOptions = {},
): NamespacePolicyReport {
  const notes: string[] = [];
  const estimate = perPodResources(manifest, notes);
  if (!estimate) notes.push("未识别到 Pod 模板，无法进行工作负载配额推算。");
  const pods = desiredPodCount(manifest, options, notes);
  const quotaChecks: QuotaCheck[] = [];
  for (const quota of quotas) {
    const quotaName = String(record(quota.metadata).name ?? "ResourceQuota");
    const hard = stringMap(record(quota.spec).hard);
    const used = stringMap(record(quota.status).used);
    for (const [resource, hardRaw] of Object.entries(hard)) {
      if (resource === "pods" || resource === "count/pods") {
        const hardValue = parseKubernetesQuantity(hardRaw);
        const usedRaw = used[resource] ?? (resource === "pods" ? used["count/pods"] : used.pods);
        const usedValue = parseKubernetesQuantity(usedRaw);
        if (hardValue === null || usedValue === null || pods === null) { quotaChecks.push({ quota: quotaName, resource, hard: hardValue ?? 0, used: usedValue ?? 0, remaining: 0, projected: pods, status: "unknown" }); continue; }
        const remaining = Math.max(0, hardValue - usedValue);
        quotaChecks.push({ quota: quotaName, resource, hard: hardValue, used: usedValue, remaining, projected: pods, status: pods > remaining ? "exceeded" : "ok" });
        continue;
      }
      const separator = resource.indexOf(".");
      if (separator < 0 || !estimate) continue;
      const category = resource.slice(0, separator);
      const name = resource.slice(separator + 1);
      if (category !== "requests" && category !== "limits") continue;
      const perPod = estimate[category][name];
      if (perPod === undefined || perPod === 0) continue;
      const hardValue = parseKubernetesQuantity(hardRaw);
      const usedValue = parseKubernetesQuantity(used[resource]);
      const projected = pods === null ? null : perPod * pods;
      if (hardValue === null || usedValue === null || projected === null) { quotaChecks.push({ quota: quotaName, resource, hard: hardValue ?? 0, used: usedValue ?? 0, remaining: 0, projected, status: "unknown" }); continue; }
      const remaining = Math.max(0, hardValue - usedValue);
      quotaChecks.push({ quota: quotaName, resource, hard: hardValue, used: usedValue, remaining, projected, status: projected > remaining ? "exceeded" : "ok" });
    }
  }
  if (quotaChecks.some(item => item.status === "unknown")) notes.push("部分配额缺少可解析的 used/hard 数据，无法可靠推算；请以服务端 dry-run 为最终判定。");
  if (!quotaChecks.length && quotas.length) notes.push("当前资源未提供可匹配的 requests/limits 配额用量；请以服务端 dry-run 为最终判定。");
  if (quotas.length) notes.push("配额推算使用当前 used 与期望副本数，不包含并发创建和其他控制器后续变更；服务端 dry-run/提交校验为最终判定。");
  return { quotaChecks, limitRangeViolations: validateLimitRange(manifest, limitRanges, notes), notes, policyCount: limitRanges.length + quotas.length };
}
