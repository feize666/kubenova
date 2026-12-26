# Resource Create and Edit Experience Implementation Plan

> **For agentic workers:** Use isolated worktrees for each feature slice. Keep changes within the file scope below and report exact verification results before integration.

**Goal:** Deliver consistent, useful, and safe form/YAML create and edit workflows for supported Kubernetes resources, with resource-aware validation and verified browser behavior.

**Architecture:** Keep `ResourceAddButton` and `EditorDocument` as the shared entry and submission shell. Use native resource forms for common Kubernetes kinds, CRD-discovered Schema forms where usable, and YAML as the complete escape hatch. Resource-specific helpers own field mapping and validation; all writes still pass through the existing server dry-run and submit APIs.

**Tech Stack:** Next.js 16, React 19, Ant Design 6, TypeScript, NestJS 11, Prisma, Node test runner/tsx, Playwright.

**Spec:** User-approved goal in the current conversation; related existing implementation in `frontend/src/components/resource-editor/` and `frontend/src/app/workloads/create/page.tsx`.

## Global Constraints

- Do not create or mutate real Kubernetes resources during verification; use unit tests, API dry-run, or mocked browser flows.
- Preserve all existing user changes and untracked build artifacts; do not reset, clean, stash, or commit unrelated changes.
- Maintain YAML as a supported path for every resource and preserve unknown Kubernetes fields on form edits.
- Keep writes behind current authorization, server-side validation, dry-run preview, and resource-version conflict handling.
- Do not mark the project complete until resource route contracts, types, targeted tests, build, and browser workflows have been checked; report unavailable runtime checks as unverified.

---

## File Map

- `frontend/src/components/resource-add-button.tsx`: shared create/form/YAML entry navigation and permission gate.
- `frontend/src/components/resource-editor/resource-editor-page.tsx`: shared create/edit shell, dirty-state guard, dry-run preview, submit, and validation orchestration.
- `frontend/src/components/resource-editor/native-model.ts`: supported-kind schemas, field paths, defaults, and native-field behavior.
- `frontend/src/components/resource-editor/native-resource-form.tsx`: native form rendering and resource-specific context.
- `frontend/src/components/resource-editor/secret-resource-form.tsx`: Secret type-specific fields and file/TLS handling.
- `frontend/src/components/resource-editor/workload-resource-form.tsx`: workload containers, init containers, volumes, metadata, and resource requirements.
- `frontend/src/app/workloads/create/page.tsx`: guided workload creation steps, scope selection, preview generation, and navigation.
- `backend/control-api/src/workloads/workloads.service.ts`: workload wizard validation, manifest rendering, and submission payload normalization.
- `frontend/src/app/**/page.tsx`: resource list create/edit entry contracts; route-local legacy editors must not shadow the shared entry.
- `frontend/src/components/resource-editor/*.test.ts`: pure model and validation tests; browser tests live beside existing editor browser tests.

## Task 1: Baseline and Resource Coverage Matrix

**Worktree:** `resource-create-audit`

**Scope:** Read-only audit plus a new coverage report/test only; do not modify implementation files.

**Deliverable:** Enumerate every registered `RESOURCE_EDITOR_TYPES` kind and determine whether it has a native form, discovered Schema form, or YAML-only fallback; identify create/edit controls, cluster/namespace scope, and validation gaps. Add a test/contract that keeps the inventory synchronized with registered kinds.

**Verify:** `node --import tsx --test src/lib/resource-editor.test.ts src/components/resource-editor/native-model.test.ts`; report the coverage table and exact unsupported form fields.

## Task 2: Workload Wizard and Backend Contract

**Worktree:** `resource-workload-form`

**Scope:** Workload-specific wizard/model/backend files and their focused tests only.

**Deliverable:** Verify basic/container/advanced step boundaries; keep regular and init containers together; validate step fields before forward navigation and validate all resource quantities, selectors, metadata, and container identities before dry-run. Ensure rendering preserves all supported native workload fields and workload identity edits update selectors safely.

**Files:** `frontend/src/app/workloads/create/page.tsx`, `frontend/src/components/resource-editor/workload-resource-form.tsx`, `frontend/src/components/resource-editor/workload-create-model.ts`, `frontend/src/components/resource-editor/workload-step-validation.ts`, `backend/control-api/src/workloads/workloads.service.ts`, and matching tests.

**Verify:** Frontend workload model/step tests; backend workload workspace specs; TypeScript checks for touched packages. No cluster submit.

## Task 3: Native Resource Forms and Secret Handling

**Worktree:** `resource-native-forms`

**Scope:** Native model/form components and tests, excluding workload wizard and shared entry shell.

**Deliverable:** Complete forms for the commonly used built-in kinds (network, storage, config, namespace, quota/limits, RBAC where registered); use conditional fields for resource variants; preserve unknown fields; keep unsupported/complex fields editable in YAML. Verify Secret Opaque, TLS, Docker registry, and basic-auth modes, file import handling, and masking without leaking values.

**Files:** `frontend/src/components/resource-editor/native-model.ts`, `native-resource-form.tsx`, `native-controls.tsx`, `secret-resource-form.tsx`, and matching model/form tests.

**Verify:** Native model, Secret model, control-state, schema model, and resource editor tests; no secret fixtures containing real credentials.

## Task 4: Shared Metadata and Resource Requirement Controls

**Worktree:** `resource-editor-controls`

**Scope:** Shared Key/Value and quantity controls plus focused tests; do not edit workload page orchestration.

**Deliverable:** Make Key/Value fields identify Key versus Value, add/remove rows, validate duplicate/invalid keys and label values before submit, preserve drafts while the parent manifest updates, and provide requests/limits controls with unit and `limits >= requests` validation. Invalid controls must expose the pending marker consumed by the editor shell.

**Files:** `frontend/src/components/resource-editor/metadata-key-value-editor.tsx`, `resource-requirements-editor.tsx`, `native-controls.tsx`, and their tests.

**Verify:** Node tests for metadata, requirements, and native control reconciliation; focused ESLint and `tsc --noEmit`.

## Task 5: Unified Entry and Legacy Path Contracts

**Worktree:** `resource-create-entry-contracts`

**Scope:** New contract tests and narrowly scoped list-page entry fixes only; do not rewrite native form internals.

**Deliverable:** Confirm every resource create action passes the expected kind/API version/resource and that edit opens the existing resource in the shared editor where supported. Remove only proven-unreachable legacy create branches; retain still-used dedicated edit flows until shared parity is proven.

**Files:** `frontend/src/components/resource-add-button.tsx`, resource list `page.tsx` files, and new route contract tests.

**Verify:** Existing workload-entry test plus new all-resource create/edit entry contract; `check-network-storage-config` and `check-workload-routes`.

## Task 6: Browser Workflow and Responsive Verification

**Worktree:** `resource-editor-browser-qa`

**Scope:** Browser tests and test fixtures only; do not modify production UI unless a failing test is handed back to the owner of its implementation slice.

**Deliverable:** Exercise form/YAML switching, create prefill/scope inheritance, validation blocking, Secret file selection, edit identity locking, unknown-field preservation, dry-run preview, cancel/return behavior, and desktop/mobile layout using mocked API responses. Assert no non-dry-run write request is made.

**Verify:** Focused Playwright editor browser suite and screenshot/layout assertions at desktop and mobile sizes.

## Task 7: Integration, Warning Triage, Build, and Acceptance

**Owner:** Primary agent in the main worktree.

**Deliverable:** Integrate only reviewed slices; resolve overlaps against the current dirty worktree without reverting existing user changes. Run route contracts, targeted tests, backend tests, `tsc --noEmit`, full source lint (separating repository-wide baseline failures from introduced issues), production build, then browser workflows. Update README only if the completed user-visible create/edit workflow changes what it documents; preserve existing notes otherwise.

**Acceptance Gate:** Supported resource inventory reconciles with routes; all create entries open the shared editor; common kinds have useful forms and YAML fallback; invalid state cannot pass dry-run; browser tests prove scope, draft preservation, preview, and responsive operation; no cluster object is created.

## Parallel Schedule

- Tasks 1, 3, 4, 5, and 6 may proceed in separate worktrees after their owners confirm file boundaries.
- Task 2 proceeds in parallel only within workload/backend files; it must not edit shared controls owned by Task 4.
- Task 7 is serial after initial results arrive; integrate one slice at a time and run its minimum relevant verification before closing its agent/worktree.

## Risks and Recovery

- Current main worktree already contains uncommitted work in several files listed above; a new worktree does not inherit those edits. Do not overwrite main changes or claim a worktree test covers them. Integrate by reviewing patch overlap and reconciling against the live main worktree.
- Kubernetes resource schemas differ by server version and installed CRDs; use API discovery/schema and YAML fallback rather than assuming a universal fixed form.
- Secret values must stay masked and must never enter snapshots, logs, test artifacts, or error output.
- If a change fails its focused gate, keep the slice isolated, return it to its owner for correction, and do not merge dependent slices until it passes.
- Browser/network or cluster access unavailable means that specific check remains unverified; do not substitute a successful compile for runtime acceptance.

## Supplemental Acceptance: Namespace Policy Linkage

The user-approved scope also includes linking workload resource requirements with namespace `LimitRange` and `ResourceQuota` policies. The current implementation has standalone forms for those policy objects, but workload forms do not yet surface the live namespace policy context.

- Load policy context read-only for the active cluster and namespace; loading/permission failures must not be presented as an empty policy.
- Show `LimitRange` defaults, minima, maxima, and max limit/request ratios when available; treat defaults as server-applied values unless the user explicitly chooses to materialize them in the draft.
- Compare workload per-Pod requests/limits against quota `hard` and observed `used`, accounting for replica count where it is determinable. Show uncertainty and avoid promising admission success.
- Preserve the server-side dry-run as the final authority. Context requests and all tests must be read-only or mocked; never create a live Kubernetes object during verification.
- Verify CPU, memory, ephemeral storage, extended resources, init containers, multiple regular containers, quota exhaustion, missing status, namespace switching, and denied/failed policy reads.
