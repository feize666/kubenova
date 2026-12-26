"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Card, Space, Table, Tag, Typography } from "antd";
import type { TableProps } from "antd";
import { apiRequest } from "@/lib/api/client";
import { analyzeNamespacePolicies, type KubernetesObject, type QuotaCheck } from "./resource-requirements-policy";
import type { ResourceManifest } from "@/lib/resource-editor";

type NamespacePolicyResponse = {
  limitRanges: KubernetesObject[];
  quotas: KubernetesObject[];
  timestamp: string;
};

type Props = { clusterId?: string; namespace?: string; token?: string; manifest: ResourceManifest };

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const amount = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value) : "—";

export function NamespaceResourcePolicyContext({ clusterId, namespace, token, manifest }: Props) {
  const query = useQuery({
    queryKey: ["resource-editor-namespace-policies", clusterId, namespace, token],
    enabled: Boolean(clusterId && namespace && token),
    retry: false,
    staleTime: 30_000,
    queryFn: () => apiRequest<NamespacePolicyResponse>("/api/resources/editor/namespace-policies", {
      query: { clusterId: clusterId!, namespace: namespace! },
      token,
    }),
  });

  if (!namespace) return <Alert type="info" showIcon title="选择命名空间后可查看该空间的 LimitRange 与 ResourceQuota 策略。" />;
  if (query.isPending || query.isFetching && !query.data) return <Alert type="info" showIcon title="正在读取命名空间资源策略…" />;
  if (query.error) return <Alert type="warning" showIcon title="暂时无法读取命名空间资源策略" description={`${query.error.message} 仍可继续编辑；最终结果以服务端 dry-run 为准。`} />;
  if (!query.data) return null;

  const { limitRanges, quotas } = query.data;
  const report = analyzeNamespacePolicies(manifest, limitRanges, quotas);
  const quotaColumns: TableProps<QuotaCheck>["columns"] = [
    { title: "配额项", dataIndex: "resource", key: "resource" },
    { title: "硬上限", dataIndex: "hard", key: "hard", render: amount },
    { title: "已使用", dataIndex: "used", key: "used", render: amount },
    { title: "本次预估", dataIndex: "projected", key: "projected", render: value => value === null ? "无法估算" : amount(value) },
    { title: "结果", dataIndex: "status", key: "status", render: status => <Tag color={status === "ok" ? "success" : status === "exceeded" ? "error" : "default"}>{status === "ok" ? "预计可用" : status === "exceeded" ? "预计超限" : "待服务端判断"}</Tag> },
  ];
  const boundedPolicies = limitRanges.flatMap(range => {
    const name = String(object(range.metadata).name ?? "LimitRange");
    const entries = Array.isArray(object(range.spec).limits) ? object(range.spec).limits as unknown[] : [];
    return entries.map((entry, index) => {
      const item = object(entry);
      return { key: `${name}-${index}`, name, type: amount(item.type), min: JSON.stringify(item.min ?? {}), max: JSON.stringify(item.max ?? {}), defaults: JSON.stringify(item.defaultRequest ?? item.default ?? {}), ratio: JSON.stringify(item.maxLimitRequestRatio ?? {}) };
    });
  });

  return <Card size="small" data-resource-editor-pending={report.limitRangeViolations.length ? "true" : undefined} title={<Space><span>命名空间资源策略</span><Tag>{namespace}</Tag><Tag>{report.policyCount} 项</Tag></Space>}>
    <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      {limitRanges.length > 0 && <div>
        <Typography.Text strong>LimitRange</Typography.Text>
        <Table size="small" pagination={false} rowKey="key" dataSource={boundedPolicies} columns={[
          { title: "策略", dataIndex: "name" }, { title: "类型", dataIndex: "type" }, { title: "最小值", dataIndex: "min" },
          { title: "最大值", dataIndex: "max" }, { title: "默认请求/限制", dataIndex: "defaults" }, { title: "最大比例", dataIndex: "ratio" },
        ]} />
      </div>}
      {report.quotaChecks.length > 0 && <div>
        <Typography.Text strong>ResourceQuota 与本次资源需求估算</Typography.Text>
        <Table size="small" pagination={false} rowKey={row => `${row.quota}-${row.resource}`} dataSource={report.quotaChecks} columns={quotaColumns} />
      </div>}
      {report.limitRangeViolations.length > 0 && <Alert type="error" showIcon title={`当前配置发现 ${report.limitRangeViolations.length} 项 LimitRange 冲突`} description={report.limitRangeViolations.map(item => `${item.limitRange} · ${item.container} · ${item.resource} · ${item.rule}`).join("；")} />}
      {report.notes.map(note => <Typography.Text type="secondary" key={note}>{note}</Typography.Text>)}
      {report.policyCount === 0 && <Typography.Text type="secondary">该命名空间当前未发现 LimitRange 或 ResourceQuota。</Typography.Text>}
      <Typography.Text type="secondary">策略可能在校验期间发生变化；这里只做本地预估，最终仍以服务端 dry-run 的准入结果为准。</Typography.Text>
    </Space>
  </Card>;
}
