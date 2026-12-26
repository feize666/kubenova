"use client";

import { Alert, Button, Input, Space, Table, Typography } from "antd";
import type { TableProps } from "antd";
import { useState } from "react";

export type ResourceRequirements = {
  requests?: Record<string, string>;
  limits?: Record<string, string>;
};

export const RESOURCE_QUANTITY_KEYS = ["cpu", "memory", "ephemeral-storage", "nvidia.com/gpu"] as const;
export const DEFAULT_RESOURCE_QUANTITY_KEYS = ["cpu", "memory"] as const;
export const OPTIONAL_RESOURCE_QUANTITY_KEYS = ["ephemeral-storage", "nvidia.com/gpu"] as const;
export type ResourceQuantityKey = (typeof RESOURCE_QUANTITY_KEYS)[number];

export function getVisibleResourceQuantityKeys(
  value: ResourceRequirements | undefined,
  expanded: boolean,
): ResourceQuantityKey[] {
  const configured = new Set([
    ...Object.keys(value?.requests ?? {}),
    ...Object.keys(value?.limits ?? {}),
  ]);
  return RESOURCE_QUANTITY_KEYS.filter(
    (resource) =>
      DEFAULT_RESOURCE_QUANTITY_KEYS.includes(resource as (typeof DEFAULT_RESOURCE_QUANTITY_KEYS)[number]) ||
      expanded ||
      configured.has(resource),
  );
}

const NUMERIC = "(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)";
const DECIMAL_SUFFIX = "(?:m|k|M|G|T|P|E)?";
const MEMORY_SUFFIX = "(?:m|Ki|Mi|Gi|Ti|Pi|Ei|k|M|G|T|P|E|[eE][+-]?[0-9]+)?";

export function validateResourceQuantity(value: string, resource: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const valid = resource === "cpu"
    ? new RegExp(`^(?:${NUMERIC}${DECIMAL_SUFFIX})$`).test(text)
    : resource === "nvidia.com/gpu"
      ? /^\d+$/.test(text)
      : new RegExp(`^(?:${NUMERIC}${MEMORY_SUFFIX})$`).test(text);
  if (!valid) return `${resource} 的资源量「${value}」格式无效`;
  return undefined;
}

function quantityToNumber(value: string, resource: string): number | undefined {
  const text = value.trim();
  if (!text || validateResourceQuantity(text, resource)) return undefined;
  const match = text.match(/^(.*?)(m|Ki|Mi|Gi|Ti|Pi|Ei|k|M|G|T|P|E|[eE][+-]?\d+)?$/);
  if (!match) return undefined;
  const base = Number(match[1]);
  const suffix = match[2] ?? "";
  if (!Number.isFinite(base)) return undefined;
  if (suffix === "m") return base / 1000;
  if (/^[eE][+-]?\d+$/.test(suffix)) return base * (10 ** Number(suffix.slice(1)));
  const factors: Record<string, number> = { k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6 };
  return base * (factors[suffix] ?? 1);
}

export function validateResourceRequirements(value: ResourceRequirements | undefined): string[] {
  const errors: string[] = [];
  const requests = value?.requests ?? {};
  const limits = value?.limits ?? {};
  for (const resource of new Set([...Object.keys(requests), ...Object.keys(limits)])) {
    const request = requests[resource];
    const limit = limits[resource];
    if (request) errors.push(...(validateResourceQuantity(request, resource) ? [validateResourceQuantity(request, resource)!] : []));
    if (limit) errors.push(...(validateResourceQuantity(limit, resource) ? [validateResourceQuantity(limit, resource)!] : []));
    if (request && limit) {
      const requestValue = quantityToNumber(request, resource);
      const limitValue = quantityToNumber(limit, resource);
      if (requestValue !== undefined && limitValue !== undefined && limitValue < requestValue) {
        errors.push(`${resource} 的 limits 不能小于 requests`);
      }
    }
  }
  return errors;
}

export function hasResourceRequirementsErrors(value: ResourceRequirements | undefined): boolean {
  return validateResourceRequirements(value).length > 0;
}

type Props = {
  value?: ResourceRequirements;
  onChange?: (value: ResourceRequirements | undefined) => void;
  disabled?: boolean;
  title?: string;
  description?: string;
};

export function ResourceRequirementsEditor({ value, onChange, disabled = false, title = "资源限制", description = "按容器设置 requests（调度保障）和 limits（运行上限）。支持 CPU、内存、临时存储和 GPU。" }: Props) {
  const [showOptionalTypes, setShowOptionalTypes] = useState(false);
  const update = (scope: "requests" | "limits", resource: string, next: string) => {
    const requests = { ...(value?.requests ?? {}) };
    const limits = { ...(value?.limits ?? {}) };
    const target = scope === "requests" ? requests : limits;
    if (next.trim()) target[resource] = next.trim();
    else delete target[resource];
    const nextValue = { requests, limits };
    onChange?.(Object.keys(requests).length || Object.keys(limits).length ? nextValue : undefined);
  };
  const errors = validateResourceRequirements(value);
  const columns: TableProps<{ resource: ResourceQuantityKey }>['columns'] = [
    { title: "资源", dataIndex: "resource", width: 150, render: (resource) => <Typography.Text strong>{resource}</Typography.Text> },
    { title: "Requests", render: (_, row) => <Input aria-label={`${row.resource} requests`} disabled={disabled} value={value?.requests?.[row.resource] ?? ""} placeholder={row.resource === "cpu" ? "例如 100m" : row.resource === "memory" ? "例如 256Mi" : "可选"} onChange={(event) => update("requests", row.resource, event.target.value)} /> },
    { title: "Limits", render: (_, row) => <Input aria-label={`${row.resource} limits`} disabled={disabled} value={value?.limits?.[row.resource] ?? ""} placeholder={row.resource === "cpu" ? "例如 500m" : row.resource === "memory" ? "例如 512Mi" : "可选"} onChange={(event) => update("limits", row.resource, event.target.value)} /> },
  ];
  const configuredOptionalTypes = OPTIONAL_RESOURCE_QUANTITY_KEYS.some(
    (resource) => value?.requests?.[resource] || value?.limits?.[resource],
  );
  const visibleResourceTypes = getVisibleResourceQuantityKeys(value, showOptionalTypes);
  return <Space
    orientation="vertical"
    size={8}
    style={{ width: "100%" }}
    data-resource-editor-pending={errors.length > 0 ? "true" : undefined}
  >
    <div><Typography.Title level={5} style={{ margin: 0 }}>{title}</Typography.Title><Typography.Text type="secondary">{description}</Typography.Text></div>
    <Table rowKey="resource" size="small" pagination={false} columns={columns} dataSource={visibleResourceTypes.map((resource) => ({ resource }))} />
    {!configuredOptionalTypes ? (
      <Button type="link" size="small" disabled={disabled} onClick={() => setShowOptionalTypes((visible) => !visible)}>
        {showOptionalTypes ? "收起更多资源类型" : "更多资源类型"}
      </Button>
    ) : null}
    {errors.length > 0 ? <Alert type="error" showIcon title={errors[0]} description="请修正资源单位，且确保 limits 不小于 requests。" /> : null}
  </Space>;
}

export default ResourceRequirementsEditor;
