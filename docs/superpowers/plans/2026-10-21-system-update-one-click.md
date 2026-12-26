# System Update One-Click Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Extend system update management into a deployment-aware, administrator-controlled one-click update, startup, preflight, and application rollback workflow for Docker Compose, Ubuntu systemd, and Kubernetes deployments.

**Architecture:** Keep the existing release catalog and host executors, add a durable server-side update configuration and preflight contract, and select an executor from detected deployment mode. Preflight creates a verified database backup, runs migrations against an isolated target, and binds its result to the selected release/configuration for 30 minutes. Compose/systemd continue using private host executors; Kubernetes uses a namespace-scoped ServiceAccount and ordered Deployment image updates with rollout checks. Database restore remains a separate disaster-recovery workflow.

**Tech Stack:** NestJS, Prisma, TypeScript, Next.js/React, Ant Design, Node.js executors, Docker Compose, systemd, Kubernetes/Kustomize, Jest/Vitest project tests.

**Spec:** User-approved update workflow discussion in the current thread (2026-10-21).

## Global Constraints

- Only super administrators can configure update targets, run preflight, install, or rollback.
- Ordinary administrators may inspect status/history only.
- Application rollback never automatically restores or rolls back PostgreSQL.
- Preflight failure, migration-test failure, test-database cleanup failure, or unavailable executor blocks update; no skip button.
- Preflight binds release, backup target, image mapping, and backup to a 30-minute expiry.
- Retain at least the latest 3 upgrade backups and every backup younger than 30 days; delete only entries satisfying both expiry conditions.
- Compose, systemd, and Kubernetes are supported; macOS source/launchd only reports version state.
- GitOps-managed Kubernetes workloads are detected and blocked from direct web updates.
- README must be updated with feature/config/deployment changes in the same commit.

### Task 1: Define update configuration and preflight API contracts

**Files:**
- Modify: `backend/control-api/src/system-update/dto/system-update.dto.ts`
- Modify: `backend/control-api/src/system-update/system-update.controller.ts`
- Modify: `backend/control-api/src/system-update/system-update.service.ts`
- Test: `backend/control-api/src/system-update/system-update.service.spec.ts`

**Deliverable:** Typed status fields and super-admin endpoints for configuration, preflight, and preflight-bound install requests. Preserve existing install/rollback compatibility.

### Task 2: Persist encrypted update settings

**Files:**
- Create: `backend/control-api/src/system-update/update-settings.crypto.ts`
- Create: `backend/control-api/src/system-update/update-settings.service.ts`
- Modify: `backend/control-api/prisma/schema.prisma`
- Modify: `backend/control-api/src/system-update/system-update.module.ts`
- Test: `backend/control-api/src/system-update/update-settings.crypto.spec.ts`
- Test: `backend/control-api/src/system-update/update-settings.service.spec.ts`

**Deliverable:** Encrypted local/S3-compatible backup targets, migration-test targets, image mappings, and Kubernetes imagePullSecret references with validation and super-admin access.

### Task 3: Implement deployment-aware preflight orchestration

**Files:**
- Create: `backend/control-api/src/system-update/update-preflight.service.ts`
- Modify: `backend/control-api/src/system-update/system-update.service.ts`
- Modify: `backend/control-api/src/system-update/system-update.module.ts`
- Test: `backend/control-api/src/system-update/update-preflight.service.spec.ts`

**Deliverable:** Detect Compose/systemd/Kubernetes/source mode, run bounded preflight checks, generate a bound token, and reject stale or changed inputs. Executor calls remain behind explicit adapters.

### Task 4: Add backup target and migration rehearsal adapters

**Files:**
- Create: `scripts/update-preflight.mjs`
- Create: `scripts/update-preflight.test.mjs`
- Modify: `scripts/update-executor.mjs`
- Modify: `scripts/systemd-update-executor.mjs`
- Modify: `deploy/docs/upgrade-rollback.md`

**Deliverable:** Local temporary database rehearsal and external test target protocol, cleanup/retry semantics, backup retention, and maintenance-mode task states for Compose/systemd.

### Task 5: Add Kubernetes updater permissions and ordered rollout adapter

**Files:**
- Create: `deploy/k8s/update-executor-rbac.yaml`
- Create: `backend/control-api/src/system-update/kubernetes-update.adapter.ts`
- Modify: `deploy/k8s/kustomization.yaml`
- Modify: `backend/control-api/src/system-update/system-update.module.ts`
- Test: `backend/control-api/src/system-update/kubernetes-update.adapter.spec.ts`
- Modify: `deploy/k8s/README.md`

**Deliverable:** Namespace-scoped permissions, ordered control-api/runtime-gateway/frontend rollout, image digest and imagePullSecret checks, rollback of changed Deployments, and GitOps detection.

### Task 6: Rebuild the update page around preflight and deployment context

**Files:**
- Modify: `frontend/src/app/system/update/page.tsx`
- Modify: `frontend/src/app/system/update/release-center.module.css`
- Modify: `frontend/src/lib/api/system-update.ts`
- Test: existing frontend update route tests plus a focused component test where available

**Deliverable:** Current/latest version summary, deployment badge, update and rollback sections, settings drawer, preflight result panel, expiry warning, maintenance state, and clear non-supported mode messaging.

### Task 7: Documentation and verification

**Files:**
- Modify: `README.md`
- Modify: `deploy/docs/docker-compose.md`
- Modify: `deploy/docs/binary-systemd.md`
- Modify: `deploy/docs/k8s-kustomize.md`
- Modify: `scripts/release-check.sh`

**Deliverable:** Deployment-specific setup/first-adoption guidance, verification checks, and regression coverage for preflight/update/rollback contracts.

## Verification Gates

- Backend unit tests for DTO/service/preflight/settings/adapters.
- Node executor syntax and isolated tests.
- Frontend typecheck/build and update-route browser regression.
- `bash scripts/service.sh test readme-sync`.
- `bash scripts/release-check.sh`.
- No claim of real Docker, systemd, or Kubernetes rollout without the corresponding runtime available; report those as unverified.
