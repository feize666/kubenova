"use client";

import { PlusOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  App,
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Steps,
  Switch,
  Typography,
} from "antd";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { ClusterSelect } from "@/components/cluster-select";
import { useOptionalClusterWorkspace } from "@/components/cluster-workspace-context";
import { OpsCommandPreview, OpsConfirmModal, OpsFilterChip, OpsFormSection, OpsPageHeader, OpsSurface } from "@/components/ops";
import { ResourceCreateMethodTabs, type ResourceCreateMode } from "@/components/resource-create-method-tabs";
import { getClusters } from "@/lib/api/clusters";
import { getNamespaces } from "@/lib/api/namespaces";
import { getStorageResources } from "@/lib/api/storage";
import { ApiError } from "@/lib/api/client";
import { EditorDocument } from "@/components/resource-editor/resource-editor-page";
import type { KeyValueMap } from "@/components/resource-editor/metadata-key-value-editor";
import { createResourceDraft, getManifestValue, parseResourceDocuments, serializeResourceDocuments, setManifestValue, type ResourceManifest } from "@/lib/resource-editor";
import { WorkloadResourceForm } from "@/components/resource-editor/workload-resource-form";
import { workloadPodPath } from "@/components/resource-editor/workload-fields";
import { syncWorkloadIdentity, workloadCreateStepForField } from "@/components/resource-editor/workload-create-model";
import { validateWorkloadStep } from "@/components/resource-editor/workload-step-validation";
import {
  renderWorkloadWorkspaceYaml,
  validateWorkloadWorkspace,
  type WorkloadWorkspacePayload,
  type WorkloadWorkspaceValidationIssue,
} from "@/lib/api/workloads";
import { mapApiErrorToWorkspaceIssues } from "./error-mapping";
import { resolveWorkspaceResourceHref } from "@/lib/cluster-workspace";
import editorStyles from "@/components/resource-editor/resource-editor-page.module.css";

type SupportedKind = "Pod" | "Deployment" | "StatefulSet" | "ReplicaSet" | "DaemonSet";

interface WorkspaceFormValues {
  clusterId: string;
  namespace: string;
  kind: SupportedKind;
  name: string;
  replicas?: number;
  metadata?: {
    labels?: KeyValueMap;
    annotations?: KeyValueMap;
  };
  mountPvc?: boolean;
  pvcMount?: {
    storageSourceType?: "PVC" | "PV";
    useExistingPvc?: boolean;
    existingPvcName?: string;
    existingPvName?: string;
    newPvcName?: string;
    newPvcCapacity?: string;
    newPvcStorageClass?: string;
    mountPath?: string;
  };
  createService?: boolean;
  service?: {
    name?: string;
    type?: "ClusterIP" | "NodePort" | "LoadBalancer";
    containerPort?: number;
    servicePort?: number;
  };
  createIngress?: boolean;
  networkMode?: "ingress" | "ingressroute";
  ingress?: {
    name?: string;
    host?: string;
    path?: string;
    ingressClassName?: string;
  };
  ingressRoute?: {
    name?: string;
    entryPoints?: string;
    match?: string;
    middlewares?: string;
    tlsSecretName?: string;
    serviceName?: string;
    servicePort?: number;
  };
}

const TARGET_ROUTE_MAP: Record<SupportedKind, string> = {
  Pod: "/workloads/pods",
  Deployment: "/workloads/deployments",
  StatefulSet: "/workloads/statefulsets",
  ReplicaSet: "/workloads/replicasets",
  DaemonSet: "/workloads/daemonsets",
};

const WORKSPACE_STEPS = [
  "基础信息",
  "容器配置",
  "高级选项",
  "预览提交",
];

const STEP_INDEX: Record<NonNullable<WorkloadWorkspaceValidationIssue["step"]>, number> = {
  basic: 0,
  image: 1,
  storage: 2,
  network: 2,
  init: 1,
  advanced: 2,
  submit: 3,
};

function normalizeKind(input: string | null): SupportedKind {
  const value = (input ?? "").trim().toLowerCase();
  if (value === "deployment" || value === "deployments" || value === "deploy") return "Deployment";
  if (value === "statefulset" || value === "statefulsets" || value === "sts") return "StatefulSet";
  if (value === "replicaset" || value === "replicasets" || value === "rs") return "ReplicaSet";
  if (value === "daemonset" || value === "daemonsets" || value === "ds") return "DaemonSet";
  return "Pod";
}

function buildWorkspaceFormPayload(
  values: Partial<WorkspaceFormValues> | undefined,
  manifest: ResourceManifest,
  kind: SupportedKind,
): WorkloadWorkspacePayload {
  return {
    ...(values ?? {}),
    clusterId: values?.clusterId,
    namespace: manifest.metadata.namespace || values?.namespace,
    kind,
    name: manifest.metadata.name || values?.name,
    replicas: typeof getManifestValue(manifest, ["spec", "replicas"]) === "number"
      ? getManifestValue(manifest, ["spec", "replicas"]) as number
      : values?.replicas,
    workloadSpec: manifest.spec as Record<string, unknown>,
    metadata: {
      labels: manifest.metadata.labels as KeyValueMap | undefined,
      annotations: manifest.metadata.annotations as KeyValueMap | undefined,
    },
  };
}

function toNamePath(field: string): Array<string | number> {
  return field
    .split(".")
    .filter(Boolean)
    .map((item) => (/^\d+$/.test(item) ? Number(item) : item));
}

function flattenChangedValuePaths(
  input: unknown,
  prefix: Array<string | number> = [],
): Array<Array<string | number>> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return prefix.length > 0 ? [prefix] : [];
  }
  const obj = input as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return prefix.length > 0 ? [prefix] : [];
  }
  const paths: Array<Array<string | number>> = [];
  for (const key of keys) {
    const value = obj[key];
    const nextPrefix = [...prefix, key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      paths.push(...flattenChangedValuePaths(value, nextPrefix));
    } else {
      paths.push(nextPrefix);
    }
  }
  return paths;
}

export default function WorkloadCreateWorkspacePage() {
  const { message } = App.useApp();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { accessToken, isInitializing, role } = useAuth();
  const workspace = useOptionalClusterWorkspace();
  const [submitting, setSubmitting] = useState(false);
  const [prepared,setPrepared] = useState<{yaml:string;clusterId:string;namespace:string;kind:string}|null>(null);
  const [createMode, setCreateMode] = useState<ResourceCreateMode>("form");
  const [createYaml, setCreateYaml] = useState("");
  const [createYamlEdited, setCreateYamlEdited] = useState(false);
  const [yamlImportNotice, setYamlImportNotice] = useState("");
  const [createYamlClusterId, setCreateYamlClusterId] = useState(workspace?.clusterId ?? "");
  const [createYamlNamespace, setCreateYamlNamespace] = useState("default");
  const [currentStep, setCurrentStep] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [form] = Form.useForm<WorkspaceFormValues>();

  const initialKind = useMemo(() => normalizeKind(searchParams.get("kind")), [searchParams]);
  const [workloadManifest, setWorkloadManifest] = useState<ResourceManifest>(() => createResourceDraft(initialKind, "default"));

  const clustersQuery = useQuery({
    queryKey: ["clusters", "all-for-workload-create-workspace", accessToken],
    queryFn: () => getClusters({ pageSize: 200, state: "active", selectableOnly: true }, accessToken!),
    enabled: !isInitializing && Boolean(accessToken),
  });

  const clusterOptions = useMemo(
    () => (clustersQuery.data?.items ?? []).map((item) => ({ label: item.name, value: item.id })),
    [clustersQuery.data?.items],
  );
  const clusterUnavailable = Boolean(clustersQuery.data?.selectableUnavailable);

  const watchOptions = useMemo(() => ({ form, preserve: true }), [form]);
  const kind = initialKind;
  const previewValues = Form.useWatch([], watchOptions) as Partial<WorkspaceFormValues> | undefined;
  const clusterId = Form.useWatch("clusterId", watchOptions);
  const namespace = Form.useWatch("namespace", watchOptions);
  const mountPvc = Form.useWatch("mountPvc", watchOptions);
  const createService = Form.useWatch("createService", watchOptions);
  const createIngress = Form.useWatch("createIngress", watchOptions);
  const networkMode = (Form.useWatch("networkMode", watchOptions) ?? "ingress") as "ingress" | "ingressroute";
  const useExistingPvc = Form.useWatch(["pvcMount", "useExistingPvc"], watchOptions);
  const storageSourceType = (Form.useWatch(["pvcMount", "storageSourceType"], watchOptions) ?? "PVC") as "PVC" | "PV";
  const supportsReplicas = kind === "Deployment" || kind === "StatefulSet" || kind === "ReplicaSet";
  const previewSpec = workloadManifest.spec as Record<string, unknown> | undefined;
  const previewPodSpec = getManifestValue(workloadManifest, workloadPodPath(kind)) as Record<string, unknown> | undefined;
  const previewContainers = Array.isArray(previewPodSpec?.containers)
    ? previewPodSpec.containers as Array<Record<string, unknown>>
    : [];
  const previewMainImage = typeof previewContainers[0]?.image === "string" ? previewContainers[0].image : "";
  const previewInitContainers = Array.isArray(previewPodSpec?.initContainers)
    ? previewPodSpec.initContainers as Array<Record<string, unknown>>
    : [];
  const hasScheduling = Boolean(
    (previewPodSpec?.nodeSelector && Object.keys(previewPodSpec.nodeSelector as object).length) ||
    (Array.isArray(previewPodSpec?.tolerations) && previewPodSpec.tolerations.length) ||
    (previewPodSpec?.affinity && Object.keys(previewPodSpec.affinity as object).length),
  );
  const hasProbes = [...previewContainers, ...previewInitContainers].some((container) =>
    Boolean(container.livenessProbe || container.readinessProbe || container.startupProbe),
  );
  const hasResourceRequirements = [
    ...previewContainers,
    ...previewInitContainers,
  ].some((container) => {
    const resources = container.resources as { requests?: object; limits?: object } | undefined;
    return Boolean(
      (resources?.requests && Object.keys(resources.requests).length) ||
      (resources?.limits && Object.keys(resources.limits).length),
    );
  }) || Boolean(previewPodSpec?.resources);
  const previewPayload = useMemo(
    () => buildWorkspaceFormPayload(previewValues, workloadManifest, kind),
    [previewValues, workloadManifest, kind],
  );
  const previewPayloadKey = useMemo(
    () => JSON.stringify(previewPayload),
    [previewPayload],
  );

  const namespacesQuery = useQuery({
    queryKey: ["namespaces", "workload-create", clusterId, accessToken],
    queryFn: () => getNamespaces({ clusterId: clusterId || undefined, page: 1, pageSize: 500 }, accessToken),
    enabled: Boolean(accessToken) && Boolean(clusterId),
    staleTime: 30_000,
    retry: false,
  });
  const namespaceOptions = useMemo(
    () => (namespacesQuery.data?.items ?? []).map((item) => ({ label: item.namespace, value: item.namespace })),
    [namespacesQuery.data?.items],
  );

  const pvcQuery = useQuery({
    queryKey: ["storage", "workspace-pvc", "cached", clusterId, namespace, accessToken],
    queryFn: () =>
      getStorageResources(
        {
          kind: "PVC",
          clusterId: clusterId || undefined,
          namespace: namespace?.trim() || undefined,
          pageSize: 200,
          // The wizard should use the last readable snapshot and let the
          // storage list refresh in the background. A transient kube-apiserver
          // timeout must not turn an optional selector into a blocking 500.
          sync: "false",
        },
        accessToken,
      ),
    enabled:
      Boolean(accessToken) &&
      Boolean(clusterId) &&
      Boolean(namespace?.trim()) &&
      Boolean(mountPvc) &&
      Boolean(useExistingPvc) &&
      storageSourceType === "PVC",
    retry: false,
  });

  const storageClassQuery = useQuery({
    queryKey: ["storage", "workspace-sc", "cached", clusterId, accessToken],
    queryFn: () =>
      getStorageResources(
        {
          kind: "SC",
          clusterId: clusterId || undefined,
          pageSize: 200,
          sync: "false",
        },
        accessToken,
      ),
    enabled:
      Boolean(accessToken) &&
      Boolean(clusterId) &&
      Boolean(mountPvc) &&
      (!useExistingPvc || storageSourceType === "PV"),
    retry: false,
  });
  const pvQuery = useQuery({
    queryKey: ["storage", "workspace-pv", "cached", clusterId, accessToken],
    queryFn: () =>
      getStorageResources(
        {
          kind: "PV",
          clusterId: clusterId || undefined,
          pageSize: 200,
          sync: "false",
        },
        accessToken,
      ),
    enabled:
      Boolean(accessToken) &&
      Boolean(clusterId) &&
      Boolean(mountPvc) &&
      Boolean(useExistingPvc) &&
      storageSourceType === "PV",
    retry: false,
  });


  const pvcOptions = useMemo(
    () =>
      (pvcQuery.data?.items ?? []).map((item) => ({
        label: `${item.name}（${clusterOptions.find((cluster) => cluster.value === item.clusterId)?.label ?? item.clusterId}/${item.namespace ?? "-"}）`,
        value: item.name,
      })),
    [clusterOptions, pvcQuery.data?.items],
  );
  const selectedClusterLabel = useMemo(() => {
    const match = clusterOptions.find((item) => item.value === clusterId);
    return match?.label ?? clusterId ?? "-";
  }, [clusterOptions, clusterId]);
  const pvcScopeText = useMemo(() => {
    const ns = namespace?.trim();
    if (!clusterId) {
      return "请先选择集群";
    }
    if (storageSourceType === "PVC" && !ns) {
      return "请先填写名称空间";
    }
    if (storageSourceType === "PVC") {
      return `当前作用域：集群 ${selectedClusterLabel} / 名称空间 ${ns}`;
    }
    return `当前作用域：集群 ${selectedClusterLabel}`;
  }, [clusterId, namespace, selectedClusterLabel, storageSourceType]);
  const pvOptions = useMemo(
    () =>
      (pvQuery.data?.items ?? []).map((item) => ({
        label: `${item.name}（${clusterOptions.find((cluster) => cluster.value === item.clusterId)?.label ?? item.clusterId}）`,
        value: item.name,
      })),
    [clusterOptions, pvQuery.data?.items],
  );
  const showPvcEmptyScopedState =
    Boolean(mountPvc) &&
    Boolean(useExistingPvc) &&
    Boolean(clusterId) &&
    !(
      storageSourceType === "PVC"
        ? pvcQuery.isLoading || !namespace?.trim() || pvcOptions.length > 0
        : pvQuery.isLoading || pvOptions.length > 0
    );
  const storageQueryErrorMessage = useMemo(() => {
    if (useExistingPvc && storageSourceType === "PVC" && pvcQuery.error instanceof Error) {
      return pvcQuery.error.message;
    }
    if (useExistingPvc && storageSourceType === "PV" && pvQuery.error instanceof Error) {
      return pvQuery.error.message;
    }
    if ((!useExistingPvc || storageSourceType === "PV") && storageClassQuery.error instanceof Error) {
      return storageClassQuery.error.message;
    }
    return null;
  }, [useExistingPvc, storageSourceType, pvcQuery.error, pvQuery.error, storageClassQuery.error]);
  const storageClassOptions = useMemo(
    () =>
      (storageClassQuery.data?.items ?? []).map((item) => ({
        label: `${item.name}（${clusterOptions.find((cluster) => cluster.value === item.clusterId)?.label ?? item.clusterId}）`,
        value: item.name,
      })),
    [clusterOptions, storageClassQuery.data?.items],
  );
  const storageSelectionDisabled = !clusterId || (storageSourceType === "PVC" && !namespace?.trim());
  const storageSelectionPlaceholder = !clusterId
    ? "请先在基础信息选择集群"
    : storageSourceType === "PVC" && !namespace?.trim()
      ? "请先在基础信息填写名称空间"
        : storageSourceType === "PVC"
          ? "选择已有 PVC"
          : "选择已有 PV";

  const previewYamlQuery = useQuery({
    queryKey: ["workloads", "workspace", "render-yaml", accessToken, currentStep, previewPayloadKey],
    queryFn: () => renderWorkloadWorkspaceYaml(previewPayload, accessToken),
    enabled: Boolean(accessToken) && currentStep === 3,
    retry: false,
  });


  useEffect(() => {
    if (!workspace) return;
    form.setFieldValue("clusterId", workspace.clusterId);
    setCreateYamlClusterId(workspace.clusterId);
  }, [form, workspace]);

  useEffect(() => {
    if (!clusterId || namespacesQuery.isLoading || namespacesQuery.error) return;
    const available = namespacesQuery.data?.items.map((item) => item.namespace) ?? [];
    if (available.includes(namespace ?? "")) return;
    const nextNamespace = available.includes("default") ? "default" : available[0];
    form.setFieldValue("namespace", nextNamespace);
    if (nextNamespace) {
      setWorkloadManifest((current) => syncWorkloadIdentity(current, current.metadata.name ?? "", nextNamespace));
    }
  }, [clusterId, form, namespace, namespacesQuery.data?.items, namespacesQuery.error, namespacesQuery.isLoading]);

  useEffect(() => {
    setWorkloadManifest((current) => current.kind === initialKind ? current : createResourceDraft(initialKind, namespace || "default"));
    form.setFieldValue("kind", initialKind);
  }, [form, initialKind, namespace]);

  useEffect(() => {
    if (typeof window === "undefined" || !isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const persistDraft = () => setIsDirty(true);

  const handleGoBack = () => {
    if (!isDirty) {
      router.back();
      return;
    }
    setLeaveConfirmOpen(true);
  };

  const validateStep = async (step: number) => {
    if (step === 0) {
      await form.validateFields(["clusterId", "namespace", "name", ...(supportsReplicas ? ["replicas"] : [])]);
      return;
    }
    if (step === 1) {
      const errors = validateWorkloadStep(workloadManifest, 1);
      if (errors.length) throw new Error(errors[0]);
      return;
    }
    if (step === 2) {
      const fields: Array<string | string[]> = [];
      if (mountPvc) {
        fields.push(["pvcMount", "mountPath"]);
        if (useExistingPvc) {
          fields.push(storageSourceType === "PV" ? ["pvcMount", "existingPvName"] : ["pvcMount", "existingPvcName"]);
        } else fields.push(["pvcMount", "newPvcName"]);
      }
      if (createService) {
        fields.push(["service", "name"], ["service", "containerPort"], ["service", "servicePort"]);
      }
      if (createIngress) {
        if (networkMode === "ingressroute") {
          fields.push(["ingressRoute", "name"], ["ingressRoute", "entryPoints"], ["ingressRoute", "match"]);
        } else {
          fields.push(["ingress", "name"], ["ingress", "host"]);
        }
      }
      if (fields.length > 0) {
        await form.validateFields(fields);
      }
    }
  };

  const getPreviewRequiredFields = (): Array<string | string[]> => {
    const values = form.getFieldsValue(true) as Partial<WorkspaceFormValues>;
    const needsReplicas = kind === "Deployment" || kind === "StatefulSet" || kind === "ReplicaSet";
    const fields: Array<string | string[]> = [
      "clusterId",
      "namespace",
      "name",
      ...(needsReplicas ? ["replicas"] : []),
    ];

    if (values.mountPvc) {
      fields.push(["pvcMount", "mountPath"]);
      if (values.pvcMount?.useExistingPvc ?? true) {
        const sourceType = values.pvcMount?.storageSourceType ?? "PVC";
        if (sourceType === "PVC") {
          fields.push(["pvcMount", "existingPvcName"]);
        } else if (sourceType === "PV") {
          fields.push(["pvcMount", "existingPvName"]);
        }
      } else {
        fields.push(["pvcMount", "newPvcName"]);
      }
    }

    if (values.createService) {
      fields.push(["service", "name"], ["service", "containerPort"], ["service", "servicePort"]);
    }
    if (values.createIngress) {
      const mode = values.networkMode ?? "ingress";
      if (mode === "ingressroute") {
        fields.push(["ingressRoute", "name"], ["ingressRoute", "entryPoints"], ["ingressRoute", "match"]);
      } else {
        fields.push(["ingress", "name"], ["ingress", "host"]);
      }
    }

    return fields;
  };

  const routeToEarliestInvalidStep = (error: unknown): void => {
    const fields = (
      error &&
      typeof error === "object" &&
      "errorFields" in error &&
      Array.isArray((error as { errorFields?: unknown[] }).errorFields)
    )
      ? ((error as { errorFields: Array<{ name?: Array<string | number> }> }).errorFields)
      : [];

    const firstPath = fields.find((item) => Array.isArray(item?.name) && item.name.length > 0)?.name;
    if (!firstPath) return;
    const targetStep = workloadCreateStepForField(firstPath);
    setCurrentStep(targetStep);
    form.scrollToField(firstPath as never, { behavior: "smooth", block: "center" });
  };

  const validateStepsBefore = async (targetStep: number): Promise<void> => {
    const lastStep = Math.min(targetStep - 1, WORKSPACE_STEPS.length - 2);
    for (let step = 0; step <= lastStep; step += 1) {
      await validateStep(step);
    }
  };

  const handleStepChange = async (targetStep: number) => {
    if (targetStep < 0 || targetStep >= WORKSPACE_STEPS.length) return;
    if (targetStep <= currentStep) {
      setCurrentStep(targetStep);
      return;
    }

    try {
      if (targetStep === WORKSPACE_STEPS.length - 1) {
        await validateStepsBefore(targetStep);
        await form.validateFields(getPreviewRequiredFields());
      } else {
        await validateStepsBefore(targetStep);
      }
      setCurrentStep(targetStep);
    } catch (error) {
      routeToEarliestInvalidStep(error);
    }
  };

  const nextStep = async () => {
    const targetStep = Math.min(currentStep + 1, WORKSPACE_STEPS.length - 1);
    try {
      if (targetStep === WORKSPACE_STEPS.length - 1) {
        await validateStepsBefore(targetStep);
        await form.validateFields(getPreviewRequiredFields());
      } else {
        await validateStepsBefore(targetStep);
      }
      setCurrentStep(targetStep);
    } catch (error) {
      routeToEarliestInvalidStep(error);
      return;
    }
  };

  const prevStep = () => setCurrentStep((prev) => Math.max(prev - 1, 0));

  const switchCreateMode = (nextMode: ResourceCreateMode) => {
    if (nextMode === createMode) return;
    if (nextMode === "yaml") {
      setCreateYamlClusterId(clusterId || workspace?.clusterId || "");
      setCreateYamlNamespace(namespace || "default");
      if (!createYamlEdited) setCreateYaml(serializeResourceDocuments([workloadManifest]));
      setYamlImportNotice("");
      setCreateMode("yaml");
      return;
    }

    if (createYaml.trim()) {
      try {
        const documents = parseResourceDocuments(createYaml);
        if (documents.length !== 1) {
          setYamlImportNotice("YAML 草稿包含多个资源，已保留在 YAML 标签中；表单草稿未被覆盖。支持单个工作负载的 YAML 回填。");
        } else if (documents[0].kind !== kind) {
          setYamlImportNotice(`YAML 类型为 ${documents[0].kind}，当前表单类型为 ${kind}；两份草稿均已保留，未覆盖表单。`);
        } else {
          const imported = documents[0];
          const importedReplicas = getManifestValue(imported, ["spec", "replicas"]);
          setWorkloadManifest(imported);
          form.setFieldsValue({
            clusterId: workspace?.clusterId || createYamlClusterId || clusterId || "",
            name: imported.metadata.name,
            namespace: imported.metadata.namespace || createYamlNamespace || namespace || "default",
            ...(typeof importedReplicas === "number" ? { replicas: importedReplicas } : {}),
          });
          setYamlImportNotice("已将名称、名称空间、副本数和完整工作负载配置回填到表单；无法由常规表单编辑的字段仍保留在资源草稿中。");
          setIsDirty(true);
        }
      } catch (error) {
        setYamlImportNotice(error instanceof Error
          ? `YAML 无法回填：${error.message}。原 YAML 草稿已保留，表单草稿未修改。`
          : "YAML 无法回填；原 YAML 草稿已保留，表单草稿未修改。");
      }
    }
    setCreateMode("form");
  };

  const applyWorkspaceIssues = (issues: WorkloadWorkspaceValidationIssue[]) => {
    if (!issues.length) return;

    const formIssues = issues.map((issue) => ({
      name: toNamePath(issue.fieldPath ?? issue.field),
      errors: [issue.message],
    }));
    form.setFields(formIssues as never);

    const first = issues[0];
    const step = first.step ?? first.section ?? "submit";
    setCurrentStep(STEP_INDEX[step] ?? STEP_INDEX.submit);
    form.scrollToField(toNamePath(first.fieldPath ?? first.field) as never, { behavior: "smooth", block: "center" });
  };

  const extractWorkspaceIssuesFromError = (
    error: unknown,
  ): WorkloadWorkspaceValidationIssue[] => {
    if (!(error instanceof ApiError)) {
      return [];
    }
    return mapApiErrorToWorkspaceIssues(error);
  };

  const handleYamlSubmit = async () => {
    if (!accessToken) {
      message.warning("请先登录");
      return;
    }
    const targetClusterId = workspace?.clusterId || createYamlClusterId.trim();
    if (!targetClusterId) {
      message.warning("请选择集群");
      return;
    }
    if (!createYaml.trim()) {
      message.warning("请输入或上传 YAML");
      return;
    }
    setSubmitting(true);
    try {
      const documents=parseResourceDocuments(createYaml);
      setPrepared({yaml:createYaml,clusterId:targetClusterId,namespace:createYamlNamespace.trim()||'default',kind:documents[0].kind});
      setIsDirty(false);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "YAML 创建失败");
    } finally {
      setSubmitting(false);
    }
  };

  if (prepared) return <Space className={editorStyles.wizard} orientation="vertical" size={16} style={{width:'100%'}}>
    <Typography.Title level={3}>伴生资源 · 校验与创建</Typography.Title>
    <Alert type="info" title="以下为工作负载及伴生资源草稿。创建前将逐个预检；同名资源不会被覆盖。" />
    <EditorDocument clusterId={prepared.clusterId} token={accessToken} initialKind={prepared.kind} initialVersion="" initialNamespace={prepared.namespace} initialDraftYaml={prepared.yaml} initialMode="yaml" readOnly={!['admin','platform-admin','operator','cluster-operator'].includes(role.trim().toLowerCase())} returnTo={resolveWorkspaceResourceHref(workspace?.clusterId,TARGET_ROUTE_MAP[prepared.kind as SupportedKind]??'/workloads/deployments')} resourceOptions={[]}/>
  </Space>;

  return (
    <>
    <Space className={`workload-create-workspace ${editorStyles.wizard}`} orientation="vertical" size={16} style={{ width: "100%" }}>
      <OpsPageHeader
        className="resource-page-header"
        title="工作负载与伴生资源向导"
        subtitle="支持 Pod / Deployment / StatefulSet / ReplicaSet / DaemonSet，集中配置镜像、存储、网络与初始化容器。"
        scope={`${kind} / ${namespace || "default"}`}
        actions={(
          <Space>
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                const nextClusterId = clusterId || clusterOptions[0]?.value || "";
                setCreateYamlClusterId(nextClusterId);
                setCreateYamlNamespace(namespace || "default");
                switchCreateMode(createMode === "yaml" ? "form" : "yaml");
              }}
            >
              {createMode === "yaml" ? "表单创建" : "YAML / 上传"}
            </Button>
          </Space>
        )}
      />

      {!isInitializing && !accessToken ? (
        <Alert className="workload-resource-state-alert" type="warning" showIcon title="未检测到登录状态，请先登录后再创建资源。" />
      ) : null}

      {createMode === "yaml" ? (
        <OpsSurface variant="workbench" padding="md" className="workload-create-workspace__surface">
          <ResourceCreateMethodTabs
            mode={createMode}
            onModeChange={switchCreateMode}
            yaml={createYaml}
            onYamlChange={(yaml) => { setCreateYaml(yaml); setCreateYamlEdited(true); }}
            clusterId={workspace?.clusterId || createYamlClusterId}
            onClusterIdChange={setCreateYamlClusterId}
            namespace={createYamlNamespace}
            onNamespaceChange={setCreateYamlNamespace}
            clusterOptions={clusterOptions}
            clusterLoading={clustersQuery.isLoading}
            clusterUnavailable={clusterUnavailable}
            kindHint="Workload"
            disabled={submitting}
            formContent={(
              <Alert type="info" showIcon message="表单工作区" description="切换模式不会丢弃另一种模式的草稿。" />
            )}
          />
          {yamlImportNotice ? <Alert type="info" showIcon title={yamlImportNotice} /> : null}
          <div className={`${editorStyles.footer} ${editorStyles.wizardFooter}`} role="group" aria-label="资源编辑操作">
              <Button disabled={submitting} onClick={handleGoBack}>返回</Button>
              <Button type="primary" loading={submitting} onClick={() => void handleYamlSubmit()}>
                校验并预览
              </Button>
          </div>
        </OpsSurface>
      ) : (
      <OpsSurface variant="workbench" padding="md" className="workload-create-workspace__surface">
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            clusterId: workspace?.clusterId,
            kind: initialKind,
            namespace: "default",
            replicas: 1,
            mountPvc: false,
            createService: false,
            createIngress: false,
            networkMode: "ingress",
            service: { type: "ClusterIP", servicePort: 80, containerPort: 80 },
            ingress: { path: "/" },
            pvcMount: { useExistingPvc: true, storageSourceType: "PVC" },
          }}
          onValuesChange={(changedValues) => {
            persistDraft();
            if (typeof changedValues.clusterId === "string") {
              form.setFieldValue("namespace", undefined);
            }
            const values = form.getFieldsValue(true) as Partial<WorkspaceFormValues>;
            setWorkloadManifest((current) => {
              let next = syncWorkloadIdentity(current, values.name?.trim() ?? "", values.namespace?.trim() || "default");
              if (supportsReplicas && typeof values.replicas === "number") {
                next = setManifestValue(next, ["spec", "replicas"], values.replicas);
              }
              return next;
            });
            if (typeof changedValues.name === "string") {
              const previousName = workloadManifest.metadata.name;
              const currentServiceName = form.getFieldValue(["service", "name"]);
              if (!currentServiceName || currentServiceName === previousName) form.setFieldValue(["service", "name"], changedValues.name.trim());
              const currentIngressName = form.getFieldValue(["ingress", "name"]);
              if (!currentIngressName || currentIngressName === `${previousName}-ingress`) form.setFieldValue(["ingress", "name"], `${changedValues.name.trim()}-ingress`);
              const currentRouteName = form.getFieldValue(["ingressRoute", "name"]);
              if (!currentRouteName || currentRouteName === `${previousName}-route`) form.setFieldValue(["ingressRoute", "name"], `${changedValues.name.trim()}-route`);
            }
            if (typeof changedValues.replicas === "number") setWorkloadManifest((current) => setManifestValue(current, ["spec", "replicas"], changedValues.replicas));
            const changedPaths = flattenChangedValuePaths(changedValues);
            if (changedPaths.length === 0) return;
            form.setFields(
              changedPaths.map((name) => ({
                name,
                errors: [],
              })) as never,
            );
          }}
          onFinish={async () => {
            if (!accessToken) {
              message.warning("请先登录");
              return;
            }
            setSubmitting(true);
            try {
              const payload = buildWorkspaceFormPayload(form.getFieldsValue(true) as Partial<WorkspaceFormValues>, workloadManifest, kind);
              const validation = await validateWorkloadWorkspace(payload, accessToken);
              if (!validation.valid) {
                const firstError = validation.errors[0];
                applyWorkspaceIssues(validation.errors);
                message.error(firstError?.message || "工作区校验失败");
                return;
              }
              const rendered = await renderWorkloadWorkspaceYaml(payload, accessToken);
              parseResourceDocuments(rendered.yaml);
              setPrepared({yaml:rendered.yaml,clusterId:payload.clusterId ?? "",namespace:payload.namespace ?? "default",kind:payload.kind ?? kind});
              setIsDirty(false);
            } catch (error) {
              const issues = extractWorkspaceIssuesFromError(error);
              if (issues.length > 0) {
                applyWorkspaceIssues(issues);
              }
              message.error(error instanceof Error ? error.message : "创建失败");
            } finally {
              setSubmitting(false);
            }
          }}
        >
          <Steps
            current={currentStep}
            items={WORKSPACE_STEPS.map((title) => ({ title }))}
            onChange={(targetStep) => void handleStepChange(targetStep)}
            style={{ marginBottom: 24 }}
          />
          {yamlImportNotice ? <Alert type="info" showIcon title={yamlImportNotice} style={{ marginBottom: 16 }} /> : null}

          {currentStep === 0 ? (
            <OpsFormSection title="基础信息" description="资源类型由当前入口确定；集群沿用当前上下文。">
              <Row gutter={[16, 16]}>
                {!workspace ? <Col xs={24} md={8}>
                  <Form.Item name="clusterId" label="集群" rules={[{ required: true, message: "请选择集群" }]}>
                    <ClusterSelect
                      options={clusterOptions}
                      loading={clustersQuery.isLoading}
                      placeholder={clusterUnavailable ? "集群状态不可用" : "选择集群"}
                      disabled={clusterUnavailable || (!clustersQuery.isLoading && clusterOptions.length === 0)}
                      notFoundContent={clusterUnavailable ? "集群状态不可用" : undefined}
                    />
                  </Form.Item>
                </Col> : null}
                <Col xs={24} md={workspace ? 12 : 8}>
                  <Form.Item name="namespace" label="名称空间" rules={[{ required: true, message: "请选择名称空间" }]}>
                    <Select
                      placeholder={namespacesQuery.isLoading ? "正在加载名称空间" : "选择名称空间"}
                      options={namespaceOptions}
                      loading={namespacesQuery.isLoading}
                      disabled={!clusterId || namespacesQuery.isLoading || namespaceOptions.length === 0}
                      showSearch
                      optionFilterProp="label"
                      notFoundContent={namespacesQuery.isLoading ? "正在加载名称空间" : "当前集群没有可用名称空间"}
                    />
                  </Form.Item>
                </Col>
              </Row>
              {namespacesQuery.error ? <Alert type="error" showIcon title="名称空间加载失败" description={namespacesQuery.error.message} /> : null}
              {!namespacesQuery.isLoading && !namespacesQuery.error && clusterId && namespaceOptions.length === 0 ? (
                <Alert type="info" showIcon title="当前集群没有可用名称空间，请先在名称空间管理中创建。" />
              ) : null}

              <Row gutter={[16, 16]}>
                <Col xs={24} md={12}>
                  <Form.Item name="name" label="名称" rules={[{ required: true, message: "请输入名称" }]}>
                    <Input placeholder="example-workload" />
                  </Form.Item>
                </Col>
                {supportsReplicas ? (
                  <Col xs={24} md={12}>
                    <Form.Item name="replicas" label="副本数" rules={[{ required: true, message: "请输入副本数" }]}>
                      <InputNumber min={1} precision={0} style={{ width: "100%" }} />
                    </Form.Item>
                  </Col>
                ) : null}
              </Row>
            </OpsFormSection>
          ) : null}

          {currentStep === 1 ? (
            <OpsFormSection title="容器配置" description="配置运行容器、Init 容器、镜像、环境变量、端口与资源请求。">
              <WorkloadResourceForm
                value={workloadManifest}
                onChange={(next) => {
                  const identity = form.getFieldsValue(["name", "namespace"]) as Partial<WorkspaceFormValues>;
                  setWorkloadManifest(syncWorkloadIdentity(next, identity.name?.trim() ?? "", identity.namespace?.trim() || "default"));
                  persistDraft();
                }}
                mode="create"
                disabled={submitting}
                step={1}
                clusterId={clusterId}
                token={accessToken ?? undefined}
                guidedCreate
              />
            </OpsFormSection>
          ) : null}

          {currentStep === 2 ? (
            <OpsFormSection title="存储配置" description="常用方式为挂载已有 PVC 或新建 PVC；指定已有 PV 可在高级绑定中配置。">
              <Form.Item name="mountPvc" valuePropName="checked">
                <Switch checkedChildren="启用 PVC 挂载" unCheckedChildren="不挂载 PVC" />
              </Form.Item>

              {mountPvc ? (
                <OpsSurface className="workload-create-workspace__subsurface" variant="raised" padding="sm">
                  <Form.Item name={["pvcMount", "useExistingPvc"]} valuePropName="checked">
                    <Switch checkedChildren="使用现有 PVC" unCheckedChildren="新建 PVC" />
                  </Form.Item>

                  {useExistingPvc ? (
                    <>
                      <details className={editorStyles.advanced}>
                        <summary>高级绑定选项</summary>
                        <div className={editorStyles.advancedBody}>
                          <Form.Item name={["pvcMount", "storageSourceType"]} label="绑定方式">
                            <Select options={[
                              { label: "挂载已有 PVC", value: "PVC" },
                              { label: "基于已有 PV 创建 PVC", value: "PV" },
                            ]} />
                          </Form.Item>
                        </div>
                      </details>
                      <Typography.Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
                        {storageSourceType === "PVC"
                          ? (pvcQuery.isLoading ? "正在加载 PVC 列表..." : pvcScopeText)
                          : (pvQuery.isLoading ? "正在加载 PV 列表..." : pvcScopeText)}
                      </Typography.Text>
                      {storageQueryErrorMessage ? (
                        <Alert
                          className="workload-create-state-alert"
                          type="error"
                          showIcon
                          title={storageQueryErrorMessage}
                        />
                      ) : null}
                      {showPvcEmptyScopedState ? (
                        <Alert
                          className="workload-create-state-alert"
                          type="info"
                          showIcon
                            title={storageSourceType === "PVC"
                              ? `在 ${pvcScopeText.replace("当前作用域：", "")} 下未发现 PVC，可改为新建 PVC。`
                              : `在 ${pvcScopeText.replace("当前作用域：", "")} 下未发现 PV。`}
                        />
                      ) : null}
                      {storageSourceType === "PVC" ? (
                        <Form.Item
                          name={["pvcMount", "existingPvcName"]}
                          label="选择 PVC"
                          rules={[{ required: true, message: "请选择 PVC" }]}
                        >
                          <Select
                            placeholder={storageSelectionPlaceholder}
                            options={pvcOptions}
                            disabled={storageSelectionDisabled}
                            loading={pvcQuery.isLoading}
                            showSearch
                            optionFilterProp="label"
                            notFoundContent={pvcQuery.isLoading ? "正在加载..." : `未找到 PVC（${pvcScopeText}）`}
                          />
                        </Form.Item>
                      ) : null}
                      {storageSourceType === "PV" ? (
                        <>
                          <Form.Item
                            name={["pvcMount", "existingPvName"]}
                            label="选择 PV"
                            rules={[{ required: true, message: "请选择 PV" }]}
                          >
                            <Select
                              placeholder={storageSelectionPlaceholder}
                              options={pvOptions}
                              disabled={storageSelectionDisabled}
                              loading={pvQuery.isLoading}
                              showSearch
                              optionFilterProp="label"
                              notFoundContent={pvQuery.isLoading ? "正在加载..." : `未找到 PV（${pvcScopeText}）`}
                            />
                          </Form.Item>
                          <Typography.Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
                            选择 PV 后会自动创建并绑定一个 PVC 再挂载到容器。
                          </Typography.Text>
                        </>
                      ) : null}
                      {storageSourceType === "PV" ? (
                        <Row gutter={[12, 12]}>
                          <Col xs={24} md={12}>
                            <Form.Item name={["pvcMount", "newPvcName"]} label="自动创建 PVC 名称（可选）">
                              <Input placeholder="留空将自动生成" />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={6}>
                            <Form.Item name={["pvcMount", "newPvcCapacity"]} label="容量（可选）">
                              <Input placeholder="5Gi" />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={6}>
                            <Form.Item name={["pvcMount", "newPvcStorageClass"]} label="覆盖 StorageClass（可选）">
                              <Select allowClear placeholder="可选" options={storageClassOptions} />
                            </Form.Item>
                          </Col>
                        </Row>
                      ) : null}
                    </>
                  ) : (
                    <Row gutter={[12, 12]}>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name={["pvcMount", "newPvcName"]}
                          label="新 PVC 名称"
                          rules={[{ required: true, message: "请输入 PVC 名称" }]}
                        >
                          <Input placeholder="my-pvc" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name={["pvcMount", "newPvcCapacity"]} label="容量">
                          <Input placeholder="5Gi" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name={["pvcMount", "newPvcStorageClass"]} label="StorageClass">
                          <Select allowClear placeholder="可选" options={storageClassOptions} />
                        </Form.Item>
                      </Col>
                    </Row>
                  )}

                  <Form.Item
                    name={["pvcMount", "mountPath"]}
                    label="挂载路径"
                    rules={[{ required: true, message: "请输入挂载路径" }]}
                  >
                    <Input placeholder="/data" />
                  </Form.Item>
                </OpsSurface>
              ) : null}
            </OpsFormSection>
          ) : null}

          {currentStep === 2 ? (
            <OpsFormSection title="网络配置" description="可同时创建 Service 与 Kubernetes Ingress。">
              <Form.Item name="createService" valuePropName="checked">
                <Switch checkedChildren="同时创建 Service" unCheckedChildren="不创建 Service" />
              </Form.Item>

              {createService ? (
                <OpsSurface className="workload-create-workspace__subsurface" variant="raised" padding="sm">
                  <Row gutter={[12, 12]}>
                    <Col xs={24} md={8}>
                      <Form.Item name={["service", "name"]} label="Service 名称" rules={[{ required: true, message: "请输入 Service 名称" }]}>
                        <Input placeholder="my-app-svc" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item name={["service", "type"]} label="Service 类型">
                        <Select
                          options={[
                            { label: "ClusterIP", value: "ClusterIP" },
                            { label: "NodePort", value: "NodePort" },
                            { label: "LoadBalancer", value: "LoadBalancer" },
                          ]}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={4}>
                      <Form.Item name={["service", "containerPort"]} label="容器端口" rules={[{ required: true, message: "请输入容器端口" }]}>
                        <InputNumber min={1} max={65535} style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={4}>
                      <Form.Item name={["service", "servicePort"]} label="Service 端口" rules={[{ required: true, message: "请输入 Service 端口" }]}>
                        <InputNumber min={1} max={65535} style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                  </Row>
                </OpsSurface>
              ) : null}

              <Form.Item name="createIngress" valuePropName="checked">
                <Switch checkedChildren="同时创建 Ingress" unCheckedChildren="不创建 Ingress" disabled={!createService} />
              </Form.Item>

              {createIngress ? (
                <OpsSurface className="workload-create-workspace__subsurface" variant="raised" padding="sm">
                  <Form.Item name="networkMode" label="网络模式" rules={[{ required: true, message: "请选择网络模式" }]}>
                    <Select
                      options={[
                        { label: "Ingress", value: "ingress" },
                        { label: "IngressRoute（Traefik）", value: "ingressroute" },
                      ]}
                    />
                  </Form.Item>
                  {networkMode === "ingressroute" ? (
                    <Row gutter={[12, 12]}>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name={["ingressRoute", "name"]}
                          label="IngressRoute 名称"
                          rules={[{ required: true, message: "请输入 IngressRoute 名称" }]}
                        >
                          <Input placeholder="my-app-route" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name={["ingressRoute", "entryPoints"]}
                          label="EntryPoints"
                          rules={[{ required: true, message: "请输入 entryPoints" }]}
                        >
                          <Input placeholder="web,websecure" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name={["ingressRoute", "tlsSecretName"]} label="TLS Secret（可选）">
                          <Input placeholder="my-tls-secret" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name={["ingressRoute", "match"]}
                          label="Match 表达式"
                          rules={[{ required: true, message: "请输入 Match 表达式" }]}
                        >
                          <Input placeholder="Host(`example.internal`) && PathPrefix(`/`)" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={6}>
                        <Form.Item name={["ingressRoute", "serviceName"]} label="后端服务名（可选）">
                          <Input placeholder="默认使用上方 Service 名称" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={6}>
                        <Form.Item name={["ingressRoute", "servicePort"]} label="后端服务端口（可选）">
                          <InputNumber min={1} max={65535} style={{ width: "100%" }} />
                        </Form.Item>
                      </Col>
                      <Col xs={24}>
                        <Form.Item name={["ingressRoute", "middlewares"]} label="Middlewares（可选）">
                          <Input placeholder="auth,ratelimit" />
                        </Form.Item>
                      </Col>
                    </Row>
                  ) : (
                  <Row gutter={[12, 12]}>
                    <Col xs={24} md={8}>
                      <Form.Item name={["ingress", "name"]} label="Ingress 名称" rules={[{ required: true, message: "请输入 Ingress 名称" }]}>
                        <Input placeholder="my-app-ingress" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item name={["ingress", "host"]} label="Host" rules={[{ required: true, message: "请输入访问域名" }]}>
                        <Input placeholder="example.internal" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={4}>
                      <Form.Item name={["ingress", "path"]} label="Path">
                        <Input placeholder="/" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={4}>
                      <Form.Item name={["ingress", "ingressClassName"]} label="IngressClass">
                        <Input placeholder="nginx" />
                      </Form.Item>
                    </Col>
                  </Row>
                  )}
                </OpsSurface>
              ) : null}
            </OpsFormSection>
          ) : null}

          {currentStep === 2 ? (
            <OpsFormSection title="高级配置" description="可选的标签、调度、健康检查和 Pod 级设置集中在此处。">
              <WorkloadResourceForm
                value={workloadManifest}
                onChange={(next) => {
                  const identity = form.getFieldsValue(["name", "namespace"]) as Partial<WorkspaceFormValues>;
                  setWorkloadManifest(syncWorkloadIdentity(next, identity.name?.trim() ?? "", identity.namespace?.trim() || "default"));
                  persistDraft();
                }}
                mode="create"
                disabled={submitting}
                step={2}
                clusterId={clusterId}
                token={accessToken ?? undefined}
                guidedCreate
              />
            </OpsFormSection>
          ) : null}

          {currentStep === 3 ? (
            <OpsFormSection title="预览提交" description="提交前确认资源摘要和渲染后的 YAML。">
              <div className="workload-create-workspace__preview-grid">
                <div className="workload-create-workspace__summary">
                  <span>资源类型</span>
                  <strong>{previewYamlQuery.data?.summary.kind || previewValues?.kind || initialKind}</strong>
                  <span>名称</span>
                  <strong>{previewYamlQuery.data?.summary.name || previewValues?.name || "-"}</strong>
                  <span>名称空间</span>
                  <strong>{previewYamlQuery.data?.summary.namespace || previewValues?.namespace || "-"}</strong>
                  <span>集群</span>
                  <strong>{previewYamlQuery.data?.summary.clusterId || previewValues?.clusterId || "-"}</strong>
                  <span>主容器镜像</span>
                  <strong>{previewYamlQuery.data?.summary.image || previewMainImage || "-"}</strong>
                  <span>PVC 挂载</span>
                  <strong>{previewYamlQuery.data?.summary.createPvc ? "新建" : (previewValues?.mountPvc ? "已启用" : "否")}</strong>
                  <span>创建 Service</span>
                  <strong>{previewYamlQuery.data?.summary.createService ? "是" : "否"}</strong>
                  <span>创建 Ingress</span>
                  <strong>{previewYamlQuery.data?.summary.createIngress ? "是" : "否"}</strong>
                  <span>网络模式</span>
                  <strong>{createIngress ? (networkMode === "ingressroute" ? "IngressRoute" : "Ingress") : "-"}</strong>
                  <span>调度策略</span>
                  <strong>{hasScheduling ? "已配置" : "默认"}</strong>
                  <span>探针配置</span>
                  <strong>{hasProbes ? "已配置" : "默认"}</strong>
                  <span>初始化容器</span>
                  <strong>{previewInitContainers.length}</strong>
                  <span>资源限制</span>
                  <strong>{hasResourceRequirements ? "已配置" : "未配置"}</strong>
                </div>
                <div className="workload-create-workspace__yaml-panel">
                  <div className="workload-create-workspace__yaml-header">
                    <span>YAML</span>
                    {previewYamlQuery.isLoading ? <Typography.Text type="secondary">渲染中</Typography.Text> : null}
                  </div>
                  {previewYamlQuery.isError ? (
                    <Alert
                      className="workload-create-state-alert"
                      type="error"
                      showIcon
                      title={previewYamlQuery.error instanceof Error ? previewYamlQuery.error.message : "YAML 预览生成失败"}
                    />
                  ) : null}
                  <OpsCommandPreview
                    className="workload-create-workspace__yaml"
                    content={previewYamlQuery.data?.yaml || JSON.stringify(previewSpec ?? {}, null, 2)}
                    kind="code"
                    language="YAML"
                    title="YAML"
                    tone="neutral"
                    wrap
                  />
                </div>
              </div>
            </OpsFormSection>
          ) : null}

          <div className={`${editorStyles.footer} ${editorStyles.wizardFooter}`} role="group" aria-label="资源编辑操作">
              <Button disabled={submitting} onClick={handleGoBack}>返回</Button>
              <Button onClick={prevStep} disabled={currentStep === 0 || submitting}>
                上一步
              </Button>
              {currentStep < WORKSPACE_STEPS.length - 1 ? (
                <Button key="next" type="primary" disabled={submitting} onClick={() => void nextStep()}>
                  下一步
                </Button>
              ) : (
                <Button key="preview" type="primary" htmlType="submit" loading={submitting}>
                  校验并预览
                </Button>
              )}
          </div>
        </Form>
      </OpsSurface>
      )}
    </Space>
      <OpsConfirmModal
        open={leaveConfirmOpen}
        title="离开创建工作区？"
        description="当前表单有未提交的配置。草稿仅在当前页面内存中保留，离开后将丢弃。"
        okText="确认离开"
        cancelText="继续编辑"
        impact={
          <Space wrap size={6}>
            <OpsFilterChip tone="warning">未提交</OpsFilterChip>
            <OpsFilterChip tone="neutral">{kind}</OpsFilterChip>
            <OpsFilterChip tone="neutral">步骤 {currentStep + 1} / {WORKSPACE_STEPS.length}</OpsFilterChip>
            <OpsFilterChip tone="neutral">{namespace || "default"}</OpsFilterChip>
          </Space>
        }
        onCancel={() => setLeaveConfirmOpen(false)}
        onOk={() => {
          setLeaveConfirmOpen(false);
          router.back();
        }}
      />
    </>
  );
}
