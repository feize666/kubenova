"use client";

import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Alert, Button, Input, Space, Typography } from "antd";
import { useMemo, useState } from "react";

export type KeyValueMap = Record<string, string>;

type MetadataKeyValueEditorProps = {
  label: string;
  value?: KeyValueMap;
  onChange?: (value: KeyValueMap) => void;
  disabled?: boolean;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  valueMode?: "label" | "free";
};

type Row = { id: number; key: string; value: string };
type KeyValueEntry = { key: string; value: string };

const KEY_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9._-]{0,61}[A-Za-z0-9])?\/)?[A-Za-z0-9](?:[A-Za-z0-9._-]{0,61}[A-Za-z0-9])?$/;

export function validateKeyValueEntries(entries: KeyValueEntry[], label = "键值", valueMode: "label" | "free" = "free") {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = entry.key.trim();
    const entryValue = entry.value;
    if (!key) errors.push(`${label}的 Key 不能为空`);
    else if (!KEY_PATTERN.test(key)) errors.push(`${label}的 Key「${entry.key}」不符合 Kubernetes 命名规则`);
    if (valueMode === "label" && entryValue !== "" && !/^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,61}[A-Za-z0-9])?$/.test(entryValue)) errors.push(`${label}的 Value「${entryValue}」不符合 Kubernetes 标签值规则`);
    if (key && seen.has(key)) errors.push(`${label}存在重复 Key「${key}」`);
    if (key) seen.add(key);
  }
  return errors;
}

export function validateKeyValueMap(value: KeyValueMap | undefined, label = "键值", valueMode: "label" | "free" = "free") {
  return validateKeyValueEntries(
    Object.entries(value ?? {}).map(([key, entryValue]) => ({ key, value: entryValue })),
    label,
    valueMode,
  );
}

export function MetadataKeyValueEditor({
  label,
  value,
  onChange,
  disabled = false,
  keyPlaceholder = "例如 app.kubernetes.io/name",
  valuePlaceholder = "例如 web",
  valueMode = "free",
}: MetadataKeyValueEditorProps) {
  const [state, setState] = useState(() => ({
    source: value,
    rows: Object.entries(value ?? {}).map(([key, next], id) => ({ id, key, value: next })),
  }));
  const [nextId, setNextId] = useState(state.rows.length);
  if (state.source !== value) {
    const previousMap = Object.entries(state.source ?? {});
    const nextMap = Object.fromEntries(Object.entries(value ?? {}));
    if (JSON.stringify(previousMap) !== JSON.stringify(Object.entries(nextMap))) {
      setState({ source: value, rows: Object.entries(value ?? {}).map(([key, next], id) => ({ id, key, value: next })) });
    } else {
      setState((current) => ({ ...current, source: value }));
    }
  }
  const rows = state.rows;

  const errors = useMemo(
    () => validateKeyValueEntries(rows, label, valueMode),
    [label, rows, valueMode],
  );

  const publish = (nextRows: Row[]) => {
    setState({ source: value, rows: nextRows });
    if (validateKeyValueEntries(nextRows, label, valueMode).length) return;
    onChange?.(Object.fromEntries(nextRows.map((row) => [row.key.trim(), row.value])));
  };

  return (
    <Space
      orientation="vertical"
      size={10}
      style={{ width: "100%" }}
      data-resource-editor-pending={errors.length ? "true" : undefined}
    >
      <Typography.Text type="secondary">Key 是元数据名称，Value 是对应值；每行一组，可随时添加或删除。</Typography.Text>
      {rows.map((row) => (
        <Space.Compact key={row.id} style={{ width: "100%" }}>
          <Input
            aria-label={`${label} Key`}
            value={row.key}
            disabled={disabled}
            placeholder={keyPlaceholder}
            onChange={(event) => publish(rows.map((item) => item.id === row.id ? { ...item, key: event.target.value } : item))}
            style={{ flex: 1.1 }}
          />
          <Input
            aria-label={`${label} Value`}
            value={row.value}
            disabled={disabled}
            placeholder={valuePlaceholder}
            onChange={(event) => publish(rows.map((item) => item.id === row.id ? { ...item, value: event.target.value } : item))}
            style={{ flex: 1 }}
          />
          <Button
            aria-label={`删除${label} ${row.key || "空行"}`}
            danger
            disabled={disabled}
            icon={<DeleteOutlined />}
            onClick={() => publish(rows.filter((item) => item.id !== row.id))}
          />
        </Space.Compact>
      ))}
      <Button
        icon={<PlusOutlined />}
        disabled={disabled}
        onClick={() => {
          setNextId((current) => current + 1);
          setState((current) => ({ ...current, rows: [...current.rows, { id: nextId, key: "", value: "" }] }));
        }}
      >
        添加{label}
      </Button>
      {errors.length > 0 ? <Alert type="warning" showIcon title={errors[0]} /> : null}
    </Space>
  );
}

export default MetadataKeyValueEditor;
