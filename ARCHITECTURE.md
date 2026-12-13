# Architecture

How c4hero is put together — the shape of the code, where things live, and the
conventions that keep it consistent. Pairs with [CONTRIBUTING.md](CONTRIBUTING.md)
and the user-facing [docs/FEATURES.md](docs/FEATURES.md).

## What it is

c4hero is a **local-first** C4 architecture modeling tool. It runs entirely in
the browser — there is **no backend**. Diagrams are authored as
[Structurizr DSL](https://docs.structurizr.com/dsl), held in memory as a typed
model, rendered on an interactive canvas, and saved to the user's own files or
`localStorage`. The optional AI assistant is **BYOK** (bring-your-own-key): the
user's provider key lives only in their browser and requests go directly to the
provider.

### Stack

| Concern | Choice |
|---|---|
| UI | React 19, TypeScript (strict) |
| Build/dev | Vite |
| State | Zustand + immer (sliced store) |
| Canvas | `@xyflow/react` (React Flow) |
| Routing | React Router 7 (`BrowserRouter`) |
| Model format | Structurizr DSL (custom lexer/parser/serializer) |
| Persistence | File System Access API + `localStorage` |
| Code pane | CodeMirror 6 |
| Auto-layout | `@dagrejs/dagre` |
| AI | BYOK — Anthropic / OpenAI / Gemini, called direct from the browser |
| Tests | Vitest (unit) + Playwright (e2e) |
| Hosting | Static deploy (Vercel) |

## Directory map

```
src/
  main.tsx                 # entry: Router + ErrorBoundary, observability init
  App.tsx                  # route shell; mounts canvas chrome on /collection/:c/:w[/:view]
  types/model.ts           # the core domain types (Workspace, Model, View, …)

  store/                   # Zustand stores
    workspace*.ts          #   the workspace store: composition, types, helpers, selectors
    slices/                #   13 slices (see "State")
    settings.ts, ai-*.ts   #   app and AI settings, live model lists (persisted)
    docs.ts                #   the `!docs` / `!adrs` bundles, kept apart from the workspace

  lib/
    dsl/                   # Structurizr DSL pipeline (lexer → parser → model; serializer;
                           #   !include resolver; include-expression "view rules")
    ai/                    # the BYOK AI engine (pure logic + provider adapters)
    repoScan/              # From your code: file tree → manifest facts → proposal
    zoom/                  # Zoom renderer: layout, camera, relationship reveal
    docs/                  # OKF/ADR bundle parsing + writing (frontmatter, markdown)
    import/                # PlantUML / Mermaid C4 importers
    templates/             # starter models (blank, bigBank, microservices, …)
    techIcons/             # technology logo catalog + loader
    observability/         # Sentry, Cloudflare analytics, privacy signals
    *.ts                   # loose modules: file I/O and saving, the sidecar,
                           #   auto-layout, exports, impact analysis, playback

  hooks/                   # cross-cutting React hooks: useAutoSave, useDiskWatch,
                           #   useRouteSync, useKeyboardShortcuts, useDocsLoader, …

  components/
    canvas/                # React Flow canvas, node/edge renderers, builders, Zoom hook
    layout/                # floating chrome: top pill, tool rail, inspector, views panel, …
    code-pane/             # the DSL editor (CodeMirror) and its two-way sync engine
    ai/                    # the BYOK assistant panel + helpers
    docs/                  # documentation dialog / pane (`!docs`, `!adrs`)
    impact/                # removal-impact dialog
    command-palette/ search/ dialogs/ settings/ views/ welcome/ shared/ whatsnew/
```

## The domain model

`src/types/model.ts` defines the whole domain. A **`Workspace`** is the unit of
work:

```
Workspace
  ├─ model:  people, softwareSystems(→ containers(→ components)), relationships, groups,
  │          deploymentEnvironments
  ├─ views:  systemLandscape | systemContext | container | component | dynamic | deployment
  │          (+ styles config)
  └─ savedLayout: layout retained from the sidecar, whether or not its view is visible
```

This mirrors the C4 hierarchy. Views are *projections* of the model: each holds a
list of element/relationship ids plus per-node layout. The same element can
appear in several views; the model is the source of truth.

Diagrams are authored as **Structurizr DSL** and round-trip through
`lib/dsl/`: `lexer` → `parser*` (model/relationship/styles/views/deployment) → `Workspace`,
and `serializer` back to DSL. `auto-views.ts` synthesizes default views when the
DSL omits them so the canvas is never empty. A static view's `include` can be a
rule (`include element.tag==Database`) that the canvas re-evaluates as the
model changes (`dsl/viewRules.ts`).

## State

All model + UI state lives in one Zustand store (`store/workspace.ts`), built
with the **immer** middleware and split into 13 cohesive slices:

| Slice | Owns |
|---|---|
| `element-slice` | add/update/delete people, systems, containers, components |
| `relationship-slice` | relationships |
| `group-slice` | element groups |
| `deployment-slice` | deployment environments, nodes, infrastructure nodes, instances |
| `dynamic-step-slice` | dynamic-view steps (add, reorder, parallel groups) |
| `view-slice` | create/populate/delete views, view rules, node positions, locks |
| `navigation-slice` | active view, drill-in, breadcrumb history, focus |
| `selection-slice` | selected element/relationship/group |
| `filter-slice` | the highlighter (tag/status/tech/team facets) |
| `tag-style-slice` | per-tag styling |
| `ui-slice` | panel/dialog flags, code-pane and disk-watch flags, AI-panel state, Flow Playback |
| `undo-slice` | undo/redo snapshot stack |
| `lifecycle-slice` | load/close/reload workspace, apply DSL text from the code pane |

`rendererMode` (`'diagram'` or `'zoom'`) is transient UI state on the store, not
workspace data or undo history. Subscriptions at the bottom of `workspace.ts`
switch Zoom, the Perspective Lens and Flow Playback off when the active view
or workspace can no longer support them.

Conventions:

- **`WorkspaceState`** (`workspace-types.ts`) is the one interface; each slice is
  typed as a `Pick<WorkspaceState, …>` so the store stays cohesive and there's a
  single place to find any action's signature.
- **Mutations go through immer drafts** (`set((s) => { … })`). Shared draft logic
  lives in `workspace-helpers.ts` (e.g. `addToCurrentView`, `selectCreated`,
  `clearSelectionDraft`, `buildInitialViewContent`).
- **Undo** is snapshot-based: model-mutating actions call `pushUndoSnapshot(s)`
  before changing state. Live typing and node drags don't push a snapshot per
  change, and an AI batch apply is one entry. Loading or reloading a workspace
  clears the history.
- **Unsaved state** is derived from the store, never kept as a separate flag,
  and drives the save dot, the disk-watch prompt and the replace warnings.
- **Derived data** (breadcrumbs, which element types are creatable in the active
  view, lookups) lives in `workspace-selectors.ts`, not in components.

## Persistence

Nothing leaves the device.

- **Local files**: `fileIO.ts` / `folderIO.ts` wrap the File System Access API.
  A workspace with a file or folder handle is *linked*, and
  `workspaceSave.ts` is the one write path for it, shared by autosave, the
  Save button and the shortcut: the root DSL, the sidecar and any writable
  `!include`d fragments.
- **The sidecar**: `<name>.c4hero.json` holds what DSL can't, such as pinned
  positions, view locks and Zoom layouts. The rules are in
  [docs/layout-persistence.md](docs/layout-persistence.md).
- **`localStorage`**: crash recovery, recent files and folders, and per-view
  camera, through `safeStorage.ts`, which guards quota and malformed JSON.
- **Settings**: `store/settings.ts` and `store/ai-settings.ts` persist
  separately and migrate old shapes on load.

**Disk watch.** `useDiskWatch` polls the linked file. c4hero remembers what it
wrote itself (`saveCoordinator.ts`) so its own saves don't look like external
edits. An outside change is reloaded when there are no unsaved edits;
otherwise c4hero asks first.

**Docs and ADRs** are files the DSL points at (`!docs`, `!adrs`), loaded into
`store/docs.ts`. They are never serialized, undone or diffed with the model.

## Rendering & canvas chrome

The canvas is `@xyflow/react`. `components/canvas/canvasBuilders.ts` projects the
active view's elements/relationships into React Flow nodes/edges; node renderers
live under `components/canvas/nodes/`.

**Zoom** is a second renderer (`rendererMode === 'zoom'`) for static C4 views:
`lib/zoom/` lays out systems and containers as nested cards,
`components/canvas/useSemanticZoom.ts` drives a semantic camera, and scrolling
in reveals children and their relationships. The cards stay editable. It is off
for dynamic and deployment views.

The **code pane** (`components/code-pane/`) is a CodeMirror editor showing the
workspace as DSL, kept in step both ways by `dslSyncEngine.ts`. Applying typed
text is strict: text with a parse or integrity error never touches the store.
A successful apply is one undo entry and keeps the layout.

Floating UI (top pill, tool rail, inspector, views panel, code pane, AI panel,
highlighter, zoom HUD) sits over the canvas and follows two attribute conventions:

- **`data-canvas-chrome`** — marks a floating surface for shared CSS (e.g. the
  fade-while-dragging effect).
- **`data-canvas-fit-chrome="top|right|bottom|left"`** — the *only* attribute
  `fitViewport.ts` reads to reserve space, so "fit to screen" never tucks content
  behind a bar.

## The AI engine (BYOK)

`lib/ai/` is a self-contained, **mostly pure** engine; the panel UI is the only
React part. Layering:

```
AiPanel.tsx (UI, flows, components/ai/sessionCache)
      │  calls features with a provider instance
      ▼
features.ts  ── one function per feature: generate, review, describe, plan an
                 edit, answer, interview, suggest, draft an ADR
      │  uses prompts.ts + schema.ts + context.ts
      ▼
providers/   ── createProvider(id, {apiKey, model}) → AiProvider
   index.ts, anthropic.ts, openai.ts, gemini.ts, http.ts (shared fetch/parse)
```

Key seams and pure modules:

- **`AiProvider`** (`types.ts`) — `complete` / `completeJson(schema, validate)`.
  Providers differ only in request/response shape; `http.postJson` +
  `parseAndValidate` are shared. Errors map to a small `AiError` taxonomy.
- **`createProvider`** is the single id→implementation map (`providers/index.ts`);
  `providerMeta.ts` holds per-provider defaults and key help, and
  `modelCatalog.ts` fetches the provider's live model list.
- **Applying edits** — every feature ultimately produces an `EditPlan`
  (operations). `operations.ts#applyEditPlan` applies it through the
  **`EditActions`** interface (a fake in tests, the store in production), sorting
  ops parents-before-children and validating each before it touches the model.
- **Pure helpers** (sweep, context, schema, review, and so on) are unit-tested
  in isolation.
- **From your code** — the `scan` panel mode runs `lib/repoScan` (no AI call, works
  without a key) and `scanPlan.ts` turns the reviewed proposal into an `EditPlan`,
  so it applies through the same `applyEditPlan` seam as everything else.
- **`components/ai/sessionCache.ts`** keeps an in-progress assistant flow alive
  across closing and reopening the panel, for the session only.

Because the engine talks to the store through `EditActions` and to the network
through `AiProvider`, the bulk of it is testable without React or real HTTP.

## Entry & routing

`main.tsx` mounts the router and error boundary and starts observability (all
privacy-gated). `App.tsx` is the route shell. `/` and `/collection/:slug` are
the welcome screens; the canvas and its chrome render only on a diagram route,
`/collection/:slug/:workspace[/:view]` (`lib/routes.ts`), which several
features also use to scope themselves. `useRouteSync` keeps the URL and the
active view in step.

## Testing

- **Unit**: Vitest. The pure layers (`lib/*`, `store/*`) are heavily covered,
  and the `EditActions`/`AiProvider` seams let the AI engine and store be
  tested with fakes. Coverage thresholds are in `vite.config.ts`.
- **E2e**: Playwright, under `e2e/`. `playwright.preview.config.ts` runs the
  preview-only specs against the production build.
- **DSL conformance**: `npm run test:conformance` checks emitted DSL against
  the real Structurizr CLI.
- CI runs all of these plus the security checks; the jobs are in
  `.github/workflows/ci.yml`, and CodeQL runs through GitHub's default
  code-scanning setup.

## Data-flow sketches

**A user edits the model**
```
component event → store action (immer draft, pushUndoSnapshot)
  → model + active-view mutated → React re-renders → canvasBuilders → React Flow
```

**Saving**
```
workspace changes → useAutoSave → crash-recovery copy in localStorage
  → idle: workspaceSave writes DSL + sidecar (+ include fragments)
  → saveCoordinator records what was written, for the disk watch
```

**The AI applies a plan**
```
prompt → features.* (provider.completeJson) → EditPlan
  → applyEditPlan(plan, storeActions, ws)  [sorted, validated, batch mode]
  → store mutates → focusViewForElements navigates once → canvas reflects it
```

**Opening a file**
```
fileIO / folderIO read DSL + sidecar → loadWorkspaceDocument()
  (parseDSL, resolve !includes, applySidecar) → Workspace
  → lifecycle-slice.loadWorkspace({ fromDisk }) → navigation picks the first view
```

## Conventions worth knowing

- **One store, typed via `WorkspaceState`**; slices are `Pick`s of it.
- **Mutations are immer drafts**; share logic via `workspace-helpers.ts`, not
  copy-paste.
- **Undo before mutate** (`pushUndoSnapshot`); drags and live typing are the
  deliberate exceptions.
- **A save never deletes saved layout by omission** — see
  [docs/layout-persistence.md](docs/layout-persistence.md).
- **The AI panel docks bottom-left**, so opening it no longer clears the selection
  or closes the inspector.
- **`data-canvas-fit-chrome`** is the contract for fit-to-screen insets.
- **AI engine stays pure** — keep network behind `AiProvider` and store writes
  behind `EditActions` so it remains testable.
