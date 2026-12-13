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
    workspace.ts           #   composes all slices into useWorkspaceStore
    workspace-types.ts     #   WorkspaceState: the full store interface
    workspace-helpers.ts   #   pure draft mutators / view helpers
    workspace-selectors.ts #   derived reads (breadcrumb, creatable types, …)
    internals.ts           #   nanoid, pushUndoSnapshot
    slices/                #   13 slices (see "State")
    settings.ts            #   canvas/app settings (persisted)
    ai-settings.ts         #   BYOK provider/key/model settings (persisted)
    ai-models.ts           #   live model lists per provider
    docs.ts                #   the `!docs` / `!adrs` bundles (useDocsStore), kept
                           #   apart from the workspace

  lib/
    dsl/                   # Structurizr DSL pipeline (lexer → parser → model; serializer;
                           #   !include resolver; include-expression "view rules")
    ai/                    # the BYOK AI engine (pure logic + provider adapters)
    repoScan/              # repository scan: file tree → manifest facts → proposal
                           #   (imports only types; browser + Node adapters)
    zoom/                  # Zoom renderer: layout, camera, relationship reveal
    docs/                  # OKF/ADR bundle parsing + writing (frontmatter, markdown)
    import/                # PlantUML / Mermaid C4 importers
    templates/             # starter models (blank, bigBank, microservices, …)
    techIcons/             # technology logo catalog + loader
    observability/         # Sentry, Cloudflare analytics, privacy signals
    sidecar.ts, layoutIdentity.ts   # the .c4hero.json layout file (see docs/layout-persistence.md)
    workspaceDocument.ts   # parse a document + sidecar, resolve `!include`s
    workspaceSave.ts       # write a linked workspace back (DSL, sidecar, fragments)
    saveCoordinator.ts, fileWatch.ts  # self-write tracking + polling for the disk watcher
    includeWriteback.ts    # route a save across `!include`d files
    fileIO.ts / folderIO.ts# File System Access wrappers
    safeStorage.ts         # localStorage with quota/parse guards
    viewportStorage.ts     # per-view camera persistence
    fitViewport.ts         # fit-to-screen geometry (chrome-aware)
    canvasLayout.ts        # dagre auto-layout, boundaries, placing new elements
    exportUtils.ts, htmlExport.ts, okfExport.ts, sequenceExport.ts, zip.ts  # exports
    impactAnalysis.ts      # what a delete would take with it
    flowPlayback.ts, buildUpPlayback.ts  # step playback for dynamic / animated views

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
  before changing state. The stack holds at most `MAX_UNDO` (25) workspaces.
  Live-typing updates (`updateElementLive`) and node drags
  (`updateNodePosition`) push nothing. During an AI batch apply
  (`batchApplying`) per-op snapshots are suppressed and the batch is one entry.
  Loading, closing or reloading a workspace clears both stacks.
- **Unsaved state** is derived, not stored: `SaveIndicator` and the disk watcher
  compare `undoStack.length` to `lastSavedUndoLength` (set after each
  successful write); the watcher also counts `codePaneDirty`.
  `loadedWorkspaceRef` holds the object most recently loaded from disk; while
  `workspace` is still that exact reference, autosave writes nothing.
- **Derived data** (breadcrumbs, which element types are creatable in the active
  view, lookups) lives in `workspace-selectors.ts`, not in components.

## Persistence

Nothing leaves the device. Four layers:

- **Local files** — `fileIO.ts` / `folderIO.ts` wrap the File System Access API
  (open/save DSL, scan a folder). A workspace is "linked" when it has a file
  handle, or a folder handle plus an active filename (`isWorkspaceLinked`).
  `workspaceSave.writeLinkedWorkspace` is the one write path, shared by
  autosave, the Save button and Ctrl+S: root DSL (`serializeRoot`), the
  `.c4hero.json` sidecar, and any writable `!include`d fragments.
- **The sidecar** — `<name>.c4hero.json` (`lib/sidecar.ts`, version 1) holds
  what DSL can't: pinned/locked element positions per view, view locks, and
  Zoom layouts. Entries record which view they belong to (`layoutIdentity.ts`)
  and are retained when their view or element is temporarily absent. The
  rules are in [docs/layout-persistence.md](docs/layout-persistence.md).
- **`localStorage`** — crash recovery, recent files/folders and per-view
  camera, via `safeStorage.ts` (guards quota and malformed JSON) and
  `viewportStorage.ts`. `useAutoSave` writes the crash-recovery copy 1 s after
  a change, then (in idle time) the linked files.
- **Settings** — `store/settings.ts` (canvas/app prefs) and
  `store/ai-settings.ts` (BYOK provider/key/model) persist separately and have
  `normalize*` migrations for backward compatibility.

**Disk watch.** `useDiskWatch` polls the linked file every 2 s
(`lib/fileWatch.ts`). `saveCoordinator.ts` remembers the hashes of what c4hero
itself wrote so its own saves don't look like external edits. An external
change with no unsaved edits is swapped in by `reloadWorkspaceFromDisk`
(keeps the active view, clears undo). With unsaved edits, or text that doesn't
parse or parses to nothing, it raises a `diskConflict` for `DiskConflictBar`.

**Docs and ADRs** are files the DSL points at (`!docs`, `!adrs`), read as OKF
bundles into `store/docs.ts` by `useDocsLoader` (needs an open folder). They
are never serialized, undone or diffed with the model.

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
workspace as DSL. `dslSyncEngine.ts` (free of CodeMirror and zustand) decides
who owns the text: typing suspends store-to-editor sync and applies after a
500 ms debounce through `replaceWorkspaceFromDSL`, which is strict (any parse or
integrity error leaves the store untouched, and text that parses to an empty
model never replaces a populated one). A successful apply is one undo entry and
carries layout over via the sidecar extract/apply boundary.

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
features.ts  ── generateDiagramStream, reviewArchitecture(Stream), autoDescribe,
                 planEdit, answerQuestionStream, interviewAskStream/BuildPlan,
                 suggestTags, suggestFieldValue, draftAdr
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
  `providerMeta.ts` holds the per-provider model list, defaults, and key help;
  `modelCatalog.ts` fetches and caches (24 h) the provider's live model list.
- **Applying edits** — every feature ultimately produces an `EditPlan`
  (operations). `operations.ts#applyEditPlan` applies it through the
  **`EditActions`** interface (a fake in tests, the store in production), sorting
  ops parents-before-children and validating each before it touches the model.
- **Pure helpers (unit-tested in isolation):** `sweep.ts` (instant missing-info
  gaps + model-health %), `context.ts` (model flattening/serialization),
  `schema.ts` (tolerant `to*()` sanitizers), `dsl.ts` (extract DSL from model
  prose), `composeMode.ts` (new-vs-change intent), `review.ts`, `planScope.ts`,
  `docsContext.ts` (feeds `!docs`/ADR text to review), `usage.ts` (session call
  and token counts).
- **From your code** — the `scan` panel mode runs `lib/repoScan` (no AI call, works
  without a key) and `scanPlan.ts` turns the reviewed proposal into an `EditPlan`,
  so it applies through the same `applyEditPlan` seam as everything else.
- **`components/ai/sessionCache.ts`** keeps an in-progress assistant flow (sweep/interview)
  alive across close→reopen, keyed on the diagram route, session-only.

Because the engine talks to the store through `EditActions` and to the network
through `AiProvider`, the bulk of it is testable without React or real HTTP.

## Entry & routing

`main.tsx` mounts `<BrowserRouter>` + `<ErrorBoundary>` and initializes
observability (Sentry, Cloudflare analytics, logger transports — all
privacy-gated). `App.tsx` is the route shell; the canvas + floating chrome render
only on a diagram route (`/collection/:collectionSlug/:workspaceSlug[/:viewKey]`,
tested by `isCanvasRoute` in `lib/routes.ts`), which is also the signal several
features use to scope themselves (e.g. the AI panel and the resume cache).
`/` is the startup screen and `/collection/:slug` the collection home, both
`WelcomeScreen`; `hooks/useRouteSync.ts` keeps the URL and the store's active
view in step. `App.tsx` also mounts `useAutoSave`, `useDiskWatch` and
`useKeyboardShortcuts`.

## Testing

- **Unit** — Vitest, over 3,000 tests. The pure layers (`lib/*`, `store/*`) are
  heavily covered; the `EditActions`/`AiProvider` seams let the AI engine and
  store be tested with fakes. Coverage thresholds are enforced in
  `vite.config.ts`.
- **E2e** — Playwright suites under `e2e/` (canvas, file-io, highlighter,
  journeys, keyboard, panels, scenarios, search, tags, toolbar, views, welcome,
  zoom). `playwright.preview.config.ts` runs the layout-persistence spec
  against the production build.
- **DSL conformance** — `npm run test:conformance` checks emitted DSL against the
  real Structurizr CLI (its own CI job).
- `npm run check` runs lint, typecheck, unit tests and build locally.
- CI (`.github/workflows/ci.yml`) runs lint + typecheck, unit with coverage,
  DSL conformance, e2e (dev server, then the preview suite), build,
  `npm run audit`, gitleaks secret-scan, and dependency-review on PRs. CodeQL runs separately,
  through GitHub's default code-scanning setup.

## Data-flow sketches

**A user edits the model**
```
component event → store action (immer draft, pushUndoSnapshot)
  → model + active-view mutated → React re-renders → canvasBuilders → React Flow
```

**Saving**
```
workspace changes → useAutoSave (1 s) → crash-recovery copy in localStorage
  → idle: writeLinkedWorkspace → serializeRoot + extractSidecar (+ include fragments)
  → saveCoordinator records the hashes → setLastSavedUndoLength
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
