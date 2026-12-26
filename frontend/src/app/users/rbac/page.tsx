"use client";

import {
  CheckCircleOutlined,
  CrownOutlined,
  EyeOutlined,
  ReloadOutlined,
  ToolOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Badge,
  Col,
  Descriptions,
  Form,
  Input,
  Row,
  Select,
  Space,
  Tooltip,
  Typography,
} from "antd";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-context";
import { BusinessDetailDrawer, type BusinessDetailSection } from "@/components/business-detail-drawer";
import { OpsFilterChip, OpsFormSection, OpsIconActionButton, OpsMetricTile, OpsModalShell, OpsStatusTag, OpsSurface, type OpsFilterChipTone } from "@/components/ops";
import { ResourcePageHeader } from "@/components/resource-page-header";
import { ResourceAddButton } from "@/components/resource-add-button";
import {
  POD_ACTION_MENU_CLASS,
  POD_ACTION_TRIGGER_CLASS,
  ResourceActionDropdown,
  type ResourceActionItem,
  renderPodLikeResourceActionStyles,
} from "@/components/resource-action-bar";
import { ResourceScopeFilterButton } from "@/components/resource-scope-filter-button";
import { ResourceTable } from "@/components/resource-table";
import type { HeadlampResourceTableColumn, HeadlampTableFilters } from "@/components/resource-table";
import { useClusterNamespaceFilter } from "@/hooks/use-cluster-namespace-filter";
import { useResourceEditorNavigation } from "@/hooks/use-resource-editor-navigation";
import { readResourceFilterFromSearchParams, useSyncResourceFilterUrlState } from "@/hooks/use-resource-filter-url-state";
import { buildTablePagination } from "@/lib/table/pagination";
import { usePersistentTableSortState } from "@/lib/table/use-persistent-table-sort-state";
import {
  createRbac,
  deleteRbac,
  getRbac,
  setRbacState,
  type CreateRbacPayload,
  type RbacKind,
  type RbacListItem,
  type RbacListResponse,
  type RbacState,
  type RbacStateChangeInput,
  type RbacSubjectKind,
} from "@/lib/api/rbac";
import { getClusters } from "@/lib/api/clusters";
import { createTablePreferencesClient } from "@/lib/api/table-preferences";
import { getDynamicResources, type DynamicResourceItem } from "@/lib/api/resources";
import { TABLE_COL_WIDTH, getAdaptiveNameWidth } from "@/lib/table-column-widths";

type RbacTableRecord = RbacListItem & { key: string };
type NativeRbacKind = "Role" | "RoleBinding" | "ClusterRole" | "ClusterRoleBinding";
type NativeRbacRecord = DynamicResourceItem & {
  key: string;
  kind: NativeRbacKind;
  resource: "roles" | "rolebindings" | "clusterroles" | "clusterrolebindings";
};

const NATIVE_RBAC_RESOURCES = [
  { kind: "Role", resource: "roles", namespaced: true },
  { kind: "RoleBinding", resource: "rolebindings", namespaced: true },
  { kind: "ClusterRole", resource: "clusterroles", namespaced: false },
  { kind: "ClusterRoleBinding", resource: "clusterrolebindings", namespaced: false },
] as const;

const RBAC_QUERY_KEY = ["users", "rbac"] as const;

// ---------- 预定义角色 ----------

interface RoleDefinition {
  name: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  color: string;
  permissions: string[];
  bindingKinds: string[];
}

const ROLE_DEFINITIONS: RoleDefinition[] = [
  {
    name: "admin",
    label: "管理员",
    description: "拥有平台所有资源的读写权限，可管理用户、集群和安全策略",
    icon: <CrownOutlined />,
    color: "var(--ops-status-danger-text)",
    permissions: [
      "读写所有 Namespace 下的工作负载",
      "管理集群配置和节点",
      "读写 RBAC 绑定策略",
      "管理用户账户和权限",
      "查看和管理安全审计日志",
      "操作存储和网络资源",
    ],
    bindingKinds: ["ClusterRoleBinding"],
  },
  {
    name: "operator",
    label: "运维工程师",
    description: "可操作工作负载（扩缩容、重启）和配置，但不可修改用户权限",
    icon: <ToolOutlined />,
    color: "var(--ops-status-warning-text)",
    permissions: [
      "读写指定 Namespace 下的工作负载",
      "执行扩缩容、重启、回滚操作",
      "查看和更新 ConfigMap / Secret",
      "查看集群监控和告警",
      "管理存储卷绑定",
      "只读访问安全日志",
    ],
    bindingKinds: ["RoleBinding", "ClusterRoleBinding"],
  },
  {
    name: "read-only",
    label: "只读用户",
    description: "对所有资源仅有只读访问权限，不可执行任何写操作",
    icon: <EyeOutlined />,
    color: "var(--ops-status-info-text)",
    permissions: [
      "只读访问工作负载列表和详情",
      "只读访问集群信息",
      "只读访问网络和存储资源",
      "只读访问配置（ConfigMap）",
      "只读访问监控数据",
      "不可修改任何资源",
    ],
    bindingKinds: ["RoleBinding", "ClusterRoleBinding"],
  },
];

function roleChipTone(roleName: string): OpsFilterChipTone {
  if (roleName === "admin") return "danger";
  if (roleName === "operator") return "warning";
  if (roleName === "read-only") return "info";
  return "neutral";
}

// ---------- RoleCard ----------

function RoleCards() {
  return (
    <OpsSurface
      className="rbac-role-guide"
      variant="panel"
      padding="md"
      title="平台角色权限说明"
    >
      <Row gutter={[16, 16]}>
        {ROLE_DEFINITIONS.map((role) => (
          <Col key={role.name} xs={24} md={8}>
            <OpsSurface
              className="rbac-role-card"
              variant="raised"
              padding="sm"
              style={{ ["--rbac-role-color" as string]: role.color }}
              title={role.label}
              actions={
                <Space size={8} wrap>
                  <span className="rbac-role-card__icon">{role.icon}</span>
                  <OpsFilterChip tone={roleChipTone(role.name)} style={{ fontFamily: "var(--kn-font-mono)", fontSize: 11 }}>
                    {role.name}
                  </OpsFilterChip>
                </Space>
              }
            >
              <Typography.Text type="secondary" className="rbac-role-card__description">
                {role.description}
              </Typography.Text>
              <Descriptions className="rbac-role-card__permissions" column={1} size="small">
                {role.permissions.map((perm, idx) => (
                  <Descriptions.Item key={idx} label={null} style={{ paddingBottom: 2 }}>
                    <Space size={4}>
                      <CheckCircleOutlined className="rbac-role-card__check" />
                      <Typography.Text style={{ fontSize: 12 }}>{perm}</Typography.Text>
                    </Space>
                  </Descriptions.Item>
                ))}
              </Descriptions>
              <div className="rbac-role-card__bindings">
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  支持绑定类型：
                </Typography.Text>
                <Space size={4} wrap>
                  {role.bindingKinds.map((kind) => (
                    <OpsFilterChip key={kind} tone="neutral" style={{ fontSize: 11, margin: 0 }}>
                      {kind}
                    </OpsFilterChip>
                  ))}
                </Space>
              </div>
            </OpsSurface>
          </Col>
        ))}
      </Row>
    </OpsSurface>
  );
}

// ---------- CreateRbacModal ----------

interface CreateRbacFormValues {
  subject: string | string[];
  subjectKind: RbacSubjectKind;
  subjectNamespace?: string;
  name: string | string[];
  namespace?: string;
  kind: RbacKind;
  lookupClusterId?: string;
}

interface CreateRbacModalProps {
  open: boolean;
  accessToken: string;
  onClose: () => void;
  onSuccess: () => void;
}

const PRESET_ROLES = ROLE_DEFINITIONS.map((r) => ({
  label: `${r.label} (${r.name})`,
  value: r.name,
}));

function normalizeSingleSelectValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return String(value[0] ?? "").trim();
  }
  return String(value ?? "").trim();
}

function CreateRbacModal({ open, accessToken, onClose, onSuccess }: CreateRbacModalProps) {
  const [form] = Form.useForm<CreateRbacFormValues>();
  const watchedKind = Form.useWatch("kind", form);
  const watchedSubjectKind = Form.useWatch("subjectKind", form);
  const watchedNamespace = Form.useWatch("namespace", form);
  const watchedSubjectNamespace = Form.useWatch("subjectNamespace", form);
  const watchedLookupClusterId = Form.useWatch("lookupClusterId", form);

  const clustersQuery = useQuery({
    queryKey: ["rbac", "lookup-clusters", accessToken],
    queryFn: () => getClusters({ pageSize: 200, state: "active", selectableOnly: true }, accessToken),
    enabled: open && Boolean(accessToken),
  });

  const effectiveLookupClusterId = useMemo(() => {
    if (watchedLookupClusterId) return watchedLookupClusterId;
    return clustersQuery.data?.items?.[0]?.id ?? "";
  }, [clustersQuery.data?.items, watchedLookupClusterId]);

  const saQuery = useQuery({
    queryKey: [
      "rbac",
      "sa-options",
      effectiveLookupClusterId,
      watchedSubjectNamespace,
      accessToken,
    ],
    queryFn: () =>
      getDynamicResources(
        {
          clusterId: effectiveLookupClusterId,
          group: "",
          version: "v1",
          resource: "serviceaccounts",
          namespace: watchedSubjectNamespace || undefined,
          page: 1,
          pageSize: 200,
        },
        accessToken,
      ),
    enabled:
      open &&
      Boolean(accessToken) &&
      watchedSubjectKind === "ServiceAccount" &&
      Boolean(effectiveLookupClusterId) &&
      Boolean(watchedSubjectNamespace),
  });

  useEffect(() => {
    const subjectKind = form.getFieldValue("subjectKind");
    if (watchedKind === "RoleBinding" && subjectKind === "Group") {
      form.setFieldValue("subjectKind", "User");
    }
    if (watchedKind === "ClusterRoleBinding" && !subjectKind) {
      form.setFieldValue("subjectKind", "User");
    }
    if (watchedKind === "RoleBinding" && !subjectKind) {
      form.setFieldValue("subjectKind", "User");
    }
  }, [form, watchedKind]);

  useEffect(() => {
    if (watchedKind === "RoleBinding" && watchedSubjectKind === "ServiceAccount") {
      if (watchedNamespace && watchedNamespace !== watchedSubjectNamespace) {
        form.setFieldValue("subjectNamespace", watchedNamespace);
      }
    }
  }, [form, watchedKind, watchedNamespace, watchedSubjectKind, watchedSubjectNamespace]);

  const mutation = useMutation({
    mutationFn: (values: CreateRbacFormValues) => {
      const roleName = normalizeSingleSelectValue(values.name);
      const subjectName = normalizeSingleSelectValue(values.subject);
      const payload: CreateRbacPayload = {
        name: roleName,
        kind: values.kind,
        namespace: values.namespace ?? "",
        subject: subjectName,
        subjectKind: values.subjectKind,
        subjectNamespace: values.subjectKind === "ServiceAccount" ? values.subjectNamespace : "",
        subjectRef: {
          kind: values.subjectKind,
          name: subjectName,
          namespace: values.subjectKind === "ServiceAccount" ? values.subjectNamespace : "",
        },
      };
      return createRbac(payload, accessToken);
    },
    onSuccess: () => {
      form.resetFields();
      onSuccess();
      onClose();
    },
  });

  const handleOk = () => {
    void form.validateFields().then((values) => {
      mutation.mutate(values);
    });
  };

  const handleClose = () => {
    form.resetFields();
    onClose();
  };

  return (
    <OpsModalShell
      title="新建角色绑定"
      description="把用户、用户组或 ServiceAccount 绑定到 Kubernetes Role / ClusterRole。"
      identity={watchedKind ?? "RoleBinding"}
      open={open}
      onCancel={handleClose}
      onOk={handleOk}
      okText="创建"
      cancelText="取消"
      confirmLoading={mutation.isPending}
      destroyOnHidden
      width={600}
    >
      {mutation.isError ? (
        <Alert
          className="identity-resource-state-alert"
          type="error"
          showIcon
          title="创建失败"
          description={mutation.error instanceof Error ? mutation.error.message : "创建 RBAC 绑定时发生错误"}
        />
      ) : null}
      <Form
        form={form}
        layout="vertical"
        requiredMark
        initialValues={{ kind: "RoleBinding", subjectKind: "User" }}
      >
        <OpsFormSection title="主体" description="选择被授予权限的账号、用户组或 ServiceAccount。">
          {watchedSubjectKind === "ServiceAccount" ? (
            <Form.Item
              name="subject"
              label="ServiceAccount 名称"
              rules={[
                { required: true, message: "请选择或输入 ServiceAccount 名称" },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: "ServiceAccount 名称需符合 DNS-1123 label" },
              ]}
            >
              <Select
                showSearch
                allowClear
                loading={saQuery.isLoading}
                placeholder="从集群中选择或手动输入"
                options={Array.from(new Set((saQuery.data?.items ?? []).map((item) => item.name))).map((name) => ({
                  label: name,
                  value: name,
                }))}
                notFoundContent="未查到 SA，可手动输入"
              />
            </Form.Item>
          ) : (
            <Form.Item
              name="subject"
              label="主体名称"
              rules={[
                { required: true, message: "请输入主体名称" },
                { pattern: /^[a-zA-Z0-9:._-]{2,64}$/, message: "主体名称仅支持字母数字:._-，长度 2-64" },
              ]}
            >
              <Input prefix={<UserOutlined />} placeholder="例如：ops-admin / dev-team" />
            </Form.Item>
          )}

          <Form.Item name="subjectKind" label="主体类型" rules={[{ required: true, message: "请选择主体类型" }]}>
            <Select
              options={[
                { label: "User", value: "User" },
                ...(watchedKind === "ClusterRoleBinding" ? [{ label: "Group", value: "Group" }] : []),
                { label: "ServiceAccount", value: "ServiceAccount" },
              ]}
            />
          </Form.Item>
        </OpsFormSection>

        <OpsFormSection title="角色绑定" description="选择要授予的 Role / ClusterRole 和绑定类型。">
          <Form.Item name="name" label="角色名（RoleName）" rules={[{ required: true, message: "请选择或输入角色名" }]}>
            <Select
              showSearch
              allowClear
              placeholder="选择预定义角色或输入自定义角色名"
              options={PRESET_ROLES}
              optionFilterProp="label"
              mode="tags"
              maxCount={1}
              tokenSeparators={[",", " "]}
              notFoundContent="无匹配角色，可直接输入自定义角色名"
            />
          </Form.Item>

          <Form.Item name="kind" label="绑定类型" rules={[{ required: true, message: "请选择绑定类型" }]}>
            <Select
              options={[
                {
                  label: (
                    <Tooltip title="绑定到指定名称空间，需填写名称空间">
                      <span>RoleBinding（名称空间级）</span>
                    </Tooltip>
                  ),
                  value: "RoleBinding",
                },
                {
                  label: (
                    <Tooltip title="全集群生效，名称空间留空">
                      <span>ClusterRoleBinding（集群级）</span>
                    </Tooltip>
                  ),
                  value: "ClusterRoleBinding",
                },
              ]}
            />
          </Form.Item>
        </OpsFormSection>

        <OpsFormSection title="作用域" description="RoleBinding 需要名称空间，ClusterRoleBinding 全集群生效。">
          {watchedKind === "RoleBinding" ? (
            <Form.Item
              name="namespace"
              label="名称空间"
              rules={[{ required: true, message: "RoleBinding 需要指定名称空间" }]}
              tooltip="RoleBinding 需指定名称空间，ClusterRoleBinding 留空即可"
            >
              <Input placeholder="例如: default, production" />
            </Form.Item>
          ) : (
            <Form.Item name="namespace" label="名称空间" tooltip="ClusterRoleBinding 全集群生效，留空即可">
              <Input placeholder="ClusterRoleBinding 可留空" disabled />
            </Form.Item>
          )}

          <Form.Item
            name="subjectNamespace"
            label="主体名称空间"
            tooltip="仅 ServiceAccount 需要填写"
            rules={
              watchedSubjectKind === "ServiceAccount"
                ? [
                    { required: true, message: "ServiceAccount 需要主体名称空间" },
                    { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: "名称空间需符合 DNS-1123 label" },
                  ]
                : []
            }
          >
            <Input placeholder={watchedSubjectKind === "ServiceAccount" ? "例如: default" : "非 ServiceAccount 可留空"} />
          </Form.Item>
        </OpsFormSection>

        {watchedSubjectKind === "ServiceAccount" ? (
          <OpsFormSection title="ServiceAccount 查询" description="只用于候选项查询，不写入绑定对象。">
            <Form.Item
              name="lookupClusterId"
              label="SA 来源集群（仅用于查询候选）"
              tooltip="此字段仅用于联动查询现有 ServiceAccount，不写入绑定对象"
            >
              <Select
                allowClear
                showSearch
                placeholder="选择集群"
                options={(clustersQuery.data?.items ?? []).map((item) => ({
                  label: item.name,
                  value: item.id,
                }))}
              />
            </Form.Item>
          </OpsFormSection>
        ) : null}
      </Form>
    </OpsModalShell>
  );
}

// ---------- stateTag ----------

function stateTag(state: RbacState): React.ReactNode {
  if (state === "active") {
    return (
      <Badge status="success" text={<OpsStatusTag state="active" />} />
    );
  }
  return <Badge status="warning" text={<OpsStatusTag state="disabled" />} />;
}

function kindTag(kind: string): React.ReactNode {
  if (kind === "ClusterRoleBinding") {
    return (
      <OpsFilterChip tone="neutral" style={{ fontFamily: "var(--kn-font-mono)" }}>
        {kind}
      </OpsFilterChip>
    );
  }
  return (
    <OpsFilterChip tone="info" style={{ fontFamily: "var(--kn-font-mono)" }}>
      {kind}
    </OpsFilterChip>
  );
}

// ---------- RbacPage ----------

export default function RbacPage() {
  const queryClient = useQueryClient();
  const { accessToken, isInitializing } = useAuth();
  const openEditor = useResourceEditorNavigation();
  const searchParams = useSearchParams();
  const { clusterId: initialClusterId, namespace: initialNamespace, keyword: initialKeyword } =
    readResourceFilterFromSearchParams(searchParams);
  const { clusterId, namespace, namespaceDisabled, namespacePlaceholder, onScopeChange } =
    useClusterNamespaceFilter(initialClusterId, initialNamespace);
  const [kindFilter, setKindFilter] = useState<string>("");
  const [tableFilters, setTableFilters] = useState<HeadlampTableFilters>({});
  const [actionTargetId, setActionTargetId] = useState<string>("");
  const [createOpen, setCreateOpen] = useState(false);
  const [detailRecord, setDetailRecord] = useState<RbacTableRecord | null>(null);
  const [keywordInput, setKeywordInput] = useState(initialKeyword);
  const [keyword, setKeyword] = useState(initialKeyword);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const {
    sortBy,
    sortOrder,
    getSortableColumnProps,
    handleTableChange,
  } = usePersistentTableSortState<RbacTableRecord>({
    storageKey: "users.rbac.sort",
    allowedSortBy: ["name", "kind", "namespace", "subject", "state", "updatedAt"],
    defaultSortBy: "updatedAt",
    defaultSortOrder: "desc",
  });

  useSyncResourceFilterUrlState({
    clusterId,
    namespace,
    keyword,
  });

  const clustersQuery = useQuery({
    queryKey: ["clusters", "rbac-filter", accessToken],
    queryFn: () => getClusters({ pageSize: 200, state: "active", selectableOnly: true }, accessToken!),
    enabled: !isInitializing && Boolean(accessToken),
  });

  const clusterOptions = useMemo(
    () => (clustersQuery.data?.items ?? []).map((item) => ({ label: item.name, value: item.id })),
    [clustersQuery.data?.items],
  );
  const nativeRbacQueries = useQueries({
    queries: NATIVE_RBAC_RESOURCES.map((definition) => ({
      queryKey: ["users", "rbac", "native", clusterId, namespace, definition.resource, accessToken],
      queryFn: () =>
        getDynamicResources(
          {
            clusterId,
            group: "rbac.authorization.k8s.io",
            version: "v1",
            resource: definition.resource,
            namespace: definition.namespaced ? namespace || undefined : undefined,
            page: 1,
            pageSize: 200,
            sortBy: "name",
            sortOrder: "asc",
            missingAsEmpty: true,
          },
          accessToken ?? undefined,
        ),
      enabled: !isInitializing && Boolean(accessToken && clusterId),
    })),
  });
  const nativeRbacRows: NativeRbacRecord[] = nativeRbacQueries.flatMap((result, index) => {
    const definition = NATIVE_RBAC_RESOURCES[index];
    return (result.data?.items ?? [])
      .filter((item) => item.kind === definition.kind)
      .map((item) => ({
        ...item,
        key: `${item.clusterId}:${definition.resource}:${item.namespace}:${item.name}`,
        kind: definition.kind,
        resource: definition.resource,
      }));
  });
  const nativeRbacLoading = nativeRbacQueries.some((result) => result.isLoading);
  const nativeRbacFetching = nativeRbacQueries.some((result) => result.isFetching);
  const nativeRbacErrors = nativeRbacQueries.flatMap((result) => (result.error ? [result.error] : []));
  const currentQueryKey = [
    ...RBAC_QUERY_KEY,
    { clusterId, namespace, keyword, kindFilter, page, pageSize, sortBy, sortOrder },
    accessToken,
  ] as const;

  const query = useQuery({
    queryKey: currentQueryKey,
    queryFn: () =>
      getRbac(
        {
          clusterId: clusterId || undefined,
          namespace: namespace || undefined,
          keyword: keyword || undefined,
          kind: kindFilter || undefined,
          page,
          pageSize,
          sortBy: sortBy || undefined,
          sortOrder: sortOrder || undefined,
        },
        accessToken!,
      ),
    enabled: !isInitializing && Boolean(accessToken),
  });

  const mutation = useMutation({
    mutationFn: ({ id, nextState }: RbacStateChangeInput) => setRbacState(id, nextState, accessToken!),
    onMutate: async ({ id, nextState }) => {
      setActionTargetId(id);
      await queryClient.cancelQueries({ queryKey: currentQueryKey });
      const previous = queryClient.getQueryData<RbacListResponse>(currentQueryKey);

      if (previous) {
        queryClient.setQueryData<RbacListResponse>(currentQueryKey, {
          ...previous,
          items: previous.items.map((item) =>
            item.id === id
              ? {
                  ...item,
                  state: nextState,
                  version: item.version + 1,
                  updatedAt: new Date().toISOString(),
                }
              : item,
          ),
        });
      }

      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(currentQueryKey, context.previous);
      }
    },
    onSettled: async () => {
      setActionTargetId("");
      await queryClient.invalidateQueries({ queryKey: [...RBAC_QUERY_KEY] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteRbac(id, accessToken!),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [...RBAC_QUERY_KEY, accessToken] });
    },
  });

  const sourceItems = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const tableItems = useMemo(() => {
    const nameFilter = typeof tableFilters.name === "string" ? tableFilters.name.toLowerCase() : "";
    const kindColumnFilter = typeof tableFilters.kind === "string" ? tableFilters.kind : "";
    const namespaceFilter = typeof tableFilters.namespace === "string" ? tableFilters.namespace.toLowerCase() : "";
    const subjectFilter = typeof tableFilters.subject === "string" ? tableFilters.subject.toLowerCase() : "";
    const stateFilter = typeof tableFilters.state === "string" ? tableFilters.state : "";
    return sourceItems.filter((item) => {
      const matchName = nameFilter ? item.name.toLowerCase().includes(nameFilter) : true;
      const matchKind = kindColumnFilter ? item.kind === kindColumnFilter : true;
      const matchNamespace = namespaceFilter ? (item.namespace ?? "").toLowerCase().includes(namespaceFilter) : true;
      const subjectText = `${item.subjectKind}:${item.subject}${item.subjectNamespace ? `@${item.subjectNamespace}` : ""}`.toLowerCase();
      const matchSubject = subjectFilter ? subjectText.includes(subjectFilter) : true;
      const matchState = stateFilter ? item.state === stateFilter : true;
      return matchName && matchKind && matchNamespace && matchSubject && matchState;
    });
  }, [
    sourceItems,
    tableFilters.kind,
    tableFilters.name,
    tableFilters.namespace,
    tableFilters.state,
    tableFilters.subject,
  ]);
  const rows = useMemo<RbacTableRecord[]>(
    () => tableItems.map((item) => ({ ...item, key: item.id })),
    [tableItems],
  );
  const nameWidth = useMemo(
    () => getAdaptiveNameWidth(rows.map((item) => item.name), { min: 220, max: 300 }),
    [rows],
  );
  const knownNamespaces = useMemo(
    () => Array.from(new Set(sourceItems.map((item) => item.namespace).filter(Boolean))),
    [sourceItems],
  );

  // 统计信息
  const stats = useMemo(() => {
    const active = sourceItems.filter((i) => i.state === "active").length;
    const clusterLevel = sourceItems.filter((i) => i.kind === "ClusterRoleBinding").length;
    const nsLevel = sourceItems.filter((i) => i.kind === "RoleBinding").length;
    return { total: sourceItems.length, active, clusterLevel, nsLevel };
  }, [sourceItems]);

  const columns: Array<HeadlampResourceTableColumn<RbacTableRecord>> = [
    {
      title: "策略名 / 角色",
      dataIndex: "name",
      key: "name",
      required: true,
      filter: { type: "text", placeholder: "以策略名过滤" },
      width: nameWidth,
      ellipsis: true,
      ...getSortableColumnProps("name", query.isLoading && !query.data),
      render: (value: string, row) => {
        const preset = ROLE_DEFINITIONS.find((r) => r.name === value);
        return (
          <Space size={4}>
            {preset ? <span style={{ color: preset.color }}>{preset.icon}</span> : null}
            <Typography.Link
              onClick={() => setDetailRecord(row)}
              style={{ fontFamily: "var(--kn-font-mono)", fontWeight: 600 }}
              ellipsis
            >
              {value}
            </Typography.Link>
            {preset ? (
              <OpsFilterChip tone={roleChipTone(preset.name)} style={{ fontSize: 11 }}>
                {preset.label}
              </OpsFilterChip>
            ) : null}
          </Space>
        );
      },
    },
    {
      title: "绑定类型",
      dataIndex: "kind",
      key: "kind",
      width: 170,
      filter: {
        type: "select",
        placeholder: "以类型过滤",
        options: [
          { label: "RoleBinding", value: "RoleBinding" },
          { label: "ClusterRoleBinding", value: "ClusterRoleBinding" },
        ],
      },
      ...getSortableColumnProps("kind", query.isLoading && !query.data),
      render: (value: string) => kindTag(value),
    },
    {
      title: "名称空间",
      dataIndex: "namespace",
      key: "namespace",
      width: TABLE_COL_WIDTH.namespace,
      filter: { type: "text", placeholder: "以名称空间过滤" },
      ...getSortableColumnProps("namespace", query.isLoading && !query.data),
      render: (value: string) =>
        value ? (
          <OpsFilterChip tone="neutral" style={{ fontFamily: "var(--kn-font-mono)" }}>{value}</OpsFilterChip>
        ) : (
          <Typography.Text type="secondary" italic>
            集群级
          </Typography.Text>
        ),
    },
    {
      title: "绑定主体",
      dataIndex: "subject",
      key: "subject",
      width: 260,
      filter: { type: "text", placeholder: "以主体过滤" },
      ...getSortableColumnProps("subject", query.isLoading && !query.data),
      render: (value: string, row) => (
        <Space size={4} style={{ minWidth: 0 }}>
          <UserOutlined style={{ color: "var(--kn-text-muted)" }} />
          <Typography.Text copyable={{ text: value }} style={{ fontFamily: "var(--kn-font-mono)" }} ellipsis>
            {row.subjectKind}:{value}
            {row.subjectKind === "ServiceAccount" && row.subjectNamespace ? `@${row.subjectNamespace}` : ""}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: "状态",
      dataIndex: "state",
      key: "state",
      width: TABLE_COL_WIDTH.state,
      filter: {
        type: "select",
        placeholder: "以状态过滤",
        options: [
          { label: "已启用", value: "active" },
          { label: "已禁用", value: "disabled" },
        ],
      },
      ...getSortableColumnProps("state", query.isLoading && !query.data),
      render: (value: RbacState) => stateTag(value),
    },
    {
      title: "更新时间",
      dataIndex: "updatedAt",
      key: "updatedAt",
      width: TABLE_COL_WIDTH.updateTime,
      ...getSortableColumnProps("updatedAt", query.isLoading && !query.data),
      render: (value: string) => (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {value ? new Date(value).toLocaleString("zh-CN") : "-"}
        </Typography.Text>
      ),
    },
    {
      title: "操作",
      key: "actions",
      required: true,
      width: TABLE_COL_WIDTH.actionCompact,
      fixed: "right",
      render: (_, row) => {
        const isActive = row.state === "active";
        const isLoading = mutation.isPending && actionTargetId === row.id;
        const actions: ResourceActionItem[] = [
          {
            key: isActive ? "disable" : "enable",
            label: isActive ? "禁用" : "启用",
            loading: isLoading,
            onClick: () => mutation.mutate({ id: row.id, nextState: isActive ? "disabled" : "active" }),
          },
          {
            key: "delete",
            label: "删除",
            danger: true,
            loading: deleteMutation.isPending && deleteMutation.variables === row.id,
            onClick: () => deleteMutation.mutate(row.id),
            confirm: {
              title: "确认删除绑定",
              description: `删除绑定 "${row.name}" 后将不可恢复，确认继续？`,
              okText: "确认删除",
              cancelText: "取消",
              okDanger: true,
            },
          },
        ];
        return (
          <ResourceActionDropdown
            actions={actions}
            ariaLabel="更多操作"
            triggerClassName={POD_ACTION_TRIGGER_CLASS}
            menuClassName={POD_ACTION_MENU_CLASS}
          />
        );
      },
    },
  ];
  const nativeRbacColumns: Array<HeadlampResourceTableColumn<NativeRbacRecord>> = [
    {
      title: "名称",
      dataIndex: "name",
      key: "name",
      required: true,
      width: 280,
      ellipsis: true,
      render: (value: string, row) => (
        <Typography.Link onClick={() => openEditor({ clusterId: row.clusterId, kind: row.kind, name: row.name, namespace: row.namespace || undefined, apiVersion: row.apiVersion, resource: row.resource })}>
          {value}
        </Typography.Link>
      ),
    },
    { title: "资源类型", dataIndex: "kind", key: "kind", width: 190, render: (value: NativeRbacKind) => <OpsFilterChip tone="info">{value}</OpsFilterChip> },
    { title: "名称空间", dataIndex: "namespace", key: "namespace", width: TABLE_COL_WIDTH.namespace, render: (value: string) => value || "集群级" },
    { title: "更新时间", dataIndex: "updatedAt", key: "updatedAt", width: TABLE_COL_WIDTH.updateTime, render: (value?: string) => (value ? new Date(value).toLocaleString("zh-CN") : "-") },
    {
      title: "操作",
      key: "actions",
      required: true,
      width: TABLE_COL_WIDTH.actionCompact,
      fixed: "right",
      render: (_, row) => (
        <ResourceActionDropdown
          ariaLabel={`操作 ${row.kind} ${row.name}`}
          triggerClassName={POD_ACTION_TRIGGER_CLASS}
          menuClassName={POD_ACTION_MENU_CLASS}
          actions={[{ key: "edit", label: "编辑", onClick: () => openEditor({ clusterId: row.clusterId, kind: row.kind, name: row.name, namespace: row.namespace || undefined, apiVersion: row.apiVersion, resource: row.resource }) }]}
        />
      ),
    },
  ];
  const scopeFilterControl = (
    <div className="resource-workbench__scope">
      <ResourceScopeFilterButton
        clusterId={clusterId}
        namespace={namespace}
        clusterOptions={clusterOptions}
        clusterLoading={clustersQuery.isLoading}
        knownNamespaces={knownNamespaces}
        namespaceDisabled={namespaceDisabled}
        namespacePlaceholder={namespacePlaceholder}
        onApply={({ clusterId: nextClusterId, namespace: nextNamespace }) => {
          onScopeChange(nextClusterId, nextNamespace);
          setPage(1);
        }}
      />
    </div>
  );

  return (
    <Space className="resource-workbench" orientation="vertical" size={16} style={{ width: "100%" }}>
      <OpsSurface variant="panel" padding="sm">
        <ResourcePageHeader
          path="/users/rbac"
          embedded
          className="resource-workbench__header"
          title={
            <span className="resource-workbench__title-row">
              <span className="resource-workbench__title">RBAC</span>
              <OpsFilterChip tone="info" className="resource-workbench__kind-chip" style={{ margin: 0 }}>
                访问控制
              </OpsFilterChip>
            </span>
          }
          description="管理平台角色绑定关系，控制用户对 Kubernetes 资源的访问权限。"
          extra={(
            <Space wrap size={8}>
              <ResourceAddButton compact={false} label="创建 Role" editorKind="Role" editorApiVersion="rbac.authorization.k8s.io/v1" editorResource="roles" aria-label="创建 Role" />
              <ResourceAddButton compact={false} label="创建 RoleBinding" editorKind="RoleBinding" editorApiVersion="rbac.authorization.k8s.io/v1" editorResource="rolebindings" aria-label="创建 RoleBinding" />
              <ResourceAddButton compact={false} label="创建 ClusterRole" editorKind="ClusterRole" editorApiVersion="rbac.authorization.k8s.io/v1" editorResource="clusterroles" aria-label="创建 ClusterRole" />
              <ResourceAddButton compact={false} label="创建 ClusterRoleBinding" editorKind="ClusterRoleBinding" editorApiVersion="rbac.authorization.k8s.io/v1" editorResource="clusterrolebindings" aria-label="创建 ClusterRoleBinding" />
              <ResourceAddButton compact={false} label="新建平台绑定" legacyCreate onClick={() => setCreateOpen(true)} aria-label="新建平台绑定" />
            </Space>
          )}
        />

        <Space className="resource-workbench__content" orientation="vertical" size={12} style={{ width: "100%" }}>
          <Row gutter={[12, 12]}>
            <Col xs={24} sm={12} lg={6}>
              <OpsMetricTile label="绑定总数" meta="当前资源清单中的绑定" tone="info" value={query.isLoading ? "-" : stats.total} />
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <OpsMetricTile label="已启用" meta="可生效访问控制" tone="success" value={query.isLoading ? "-" : stats.active} />
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <OpsMetricTile label="集群级" meta="ClusterRoleBinding" tone="neutral" value={query.isLoading ? "-" : stats.clusterLevel} />
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <OpsMetricTile label="名称空间级" meta="RoleBinding" tone="info" value={query.isLoading ? "-" : stats.nsLevel} />
            </Col>
          </Row>

          <RoleCards />

          <OpsSurface
            variant="raised"
            padding="sm"
            title="集群原生 RBAC 资源"
            actions={(
              <Space size={8} wrap>
                {scopeFilterControl}
                <OpsIconActionButton icon={<ReloadOutlined />} loading={nativeRbacFetching} disabled={!clusterId} onClick={() => void Promise.all(nativeRbacQueries.map((result) => result.refetch()))}>
                  刷新
                </OpsIconActionButton>
              </Space>
            )}
          >
            <Space orientation="vertical" size={12} style={{ width: "100%" }}>
              <Typography.Text type="secondary">
                直接读取所选集群中的 Role、RoleBinding、ClusterRole 与 ClusterRoleBinding；平台绑定记录在下方独立管理。
              </Typography.Text>
              {nativeRbacErrors.length > 0 ? (
                <Alert
                  className="identity-resource-state-alert"
                  type="error"
                  showIcon
                  title="部分原生 RBAC 资源读取失败"
                  description={nativeRbacErrors.map((error) => (error instanceof Error ? error.message : "读取失败")).join("；")}
                />
              ) : null}
              <ResourceTable<NativeRbacRecord>
                rowKey="key"
                tableKey="users.rbac.native"
                columns={nativeRbacColumns}
                dataSource={nativeRbacRows}
                loading={{ spinning: nativeRbacLoading, description: "原生 RBAC 资源加载中..." }}
                pagination={false}
                showToolbar={false}
                viewportScroll={false}
                emptyDescription={clusterId ? "所选集群中暂无原生 RBAC 资源" : "请先选择集群"}
              />
            </Space>
          </OpsSurface>

          {/* 错误提示 */}
          {!isInitializing && !accessToken ? (
            <Alert className="identity-resource-state-alert" type="warning" showIcon title="未检测到登录状态，请先登录。" />
          ) : null}

          {query.isError ? (
            <Alert
              className="identity-resource-state-alert"
              type="error"
              showIcon
              title="加载失败"
              description={query.error instanceof Error ? query.error.message : "获取 RBAC 数据时发生错误"}
            />
          ) : null}

          {mutation.isError ? (
            <Alert
              className="identity-resource-state-alert"
              type="error"
              showIcon
              title="操作失败"
              description={mutation.error instanceof Error ? mutation.error.message : "RBAC 启停操作失败"}
            />
          ) : null}

          {deleteMutation.isError ? (
            <Alert
              className="identity-resource-state-alert"
              type="error"
              showIcon
              title="删除失败"
              description={deleteMutation.error instanceof Error ? deleteMutation.error.message : "删除 RBAC 绑定时发生错误"}
            />
          ) : null}

          <div className="resource-workbench__table-zone">
            <ResourceTable<RbacTableRecord>
              rowKey="key"
              tableKey="business.rbac"
              columns={columns}
              dataSource={rows}
              bordered
              layoutOptions={{ nameValues: rows.map((item) => item.name), actionWidth: TABLE_COL_WIDTH.actionCompact }}
              preferencesClient={createTablePreferencesClient(accessToken || undefined)}
              globalSearch={{
                value: keywordInput,
                onChange: (value) => {
                  setKeywordInput(value);
                  setKeyword(value.trim());
                  setPage(1);
                },
                placeholder: "搜索策略名 / 用户名 / 名称空间",
              }}
              filters={tableFilters}
              onFiltersChange={(nextFilters) => {
                setTableFilters(nextFilters);
                setKindFilter(typeof nextFilters.kind === "string" ? nextFilters.kind : "");
                setPage(1);
              }}
              toolbarExtra={
                <Space size={8} wrap>
                  {scopeFilterControl}
                  <OpsIconActionButton icon={<ReloadOutlined />} onClick={() => void query.refetch()} loading={query.isFetching}>
                    刷新
                  </OpsIconActionButton>
                </Space>
              }
              loading={{ spinning: query.isLoading, description: "RBAC 数据加载中..." }}
              onChange={(pagination, filters, sorter, extra) => {
                handleTableChange(pagination, filters, sorter, extra, query.isLoading && !query.data);
                if (pagination.current && pagination.current !== page) {
                  setPage(pagination.current);
                }
                if (pagination.pageSize && pagination.pageSize !== pageSize) {
                  setPageSize(pagination.pageSize);
                  setPage(1);
                }
              }}
              pagination={buildTablePagination({
                current: page,
                pageSize,
                total: query.data?.total ?? 0,
                onChange: (nextPage, nextPageSize) => {
                  if (nextPageSize !== pageSize) {
                    setPageSize(nextPageSize);
                    setPage(1);
                    return;
                  }
                  setPage(nextPage);
                },
                showTotal: (total) => `共 ${total} 条`,
              })}
              emptyDescription={
                keyword || namespace || clusterId || kindFilter
                  ? "暂无符合条件的 RBAC 绑定"
                  : "暂无 RBAC 绑定，点击「新建绑定」创建"
              }
            />
          </div>
        </Space>
      </OpsSurface>

      <CreateRbacModal
        open={createOpen}
        accessToken={accessToken ?? ""}
        onClose={() => setCreateOpen(false)}
        onSuccess={() => void queryClient.invalidateQueries({ queryKey: [...RBAC_QUERY_KEY] })}
      />
      {renderPodLikeResourceActionStyles({ triggerClassName: POD_ACTION_TRIGGER_CLASS, menuClassName: POD_ACTION_MENU_CLASS })}
      <BusinessDetailDrawer
        open={Boolean(detailRecord)}
        title={detailRecord ? `RBAC 详情 · ${detailRecord.name}` : "RBAC 详情"}
        subtitle={detailRecord ? `${detailRecord.kind} / ${detailRecord.namespace || "集群级"}` : undefined}
        onClose={() => setDetailRecord(null)}
        sections={buildRbacDetailSections(detailRecord)}
      />
    </Space>
  );
}

function buildRbacDetailSections(record: RbacTableRecord | null): BusinessDetailSection[] {
  if (!record) {
    return [];
  }
  return [
    {
      key: "binding",
      title: "绑定信息",
      items: [
        { key: "name", label: "策略名 / 角色", value: <Typography.Text code>{record.name}</Typography.Text> },
        { key: "kind", label: "绑定类型", value: kindTag(record.kind) },
        { key: "namespace", label: "名称空间", value: record.namespace || "集群级" },
        { key: "state", label: "状态", value: stateTag(record.state) },
      ],
    },
    {
      key: "subject",
      title: "绑定主体",
      items: [
        { key: "subjectKind", label: "主体类型", value: record.subjectKind },
        { key: "subject", label: "主体名称", value: <Typography.Text code>{record.subject}</Typography.Text> },
        { key: "subjectNamespace", label: "主体名称空间", value: record.subjectNamespace || "-" },
      ],
    },
    {
      key: "lifecycle",
      title: "生命周期",
      items: [
        { key: "version", label: "版本", value: record.version },
        { key: "updatedAt", label: "更新时间", value: record.updatedAt ? new Date(record.updatedAt).toLocaleString("zh-CN") : "-" },
      ],
    },
  ];
}
