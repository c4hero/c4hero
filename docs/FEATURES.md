# Features

A more detailed reference for what c4hero ships. The README is the elevator pitch; this is the full menu.

## C4 modelling

- Visual editing for **people, software systems, containers, and components** — the full C4 element vocabulary. **Deployment nodes, infrastructure nodes, and container / software-system instances** render on the canvas, round-trip through the DSL, and are authored visually from the add panel on a deployment view: nest nodes, place instances and infrastructure, rename inline, and delete with the subtree cascading.
- All six view types: **system landscape, system context, container, component, dynamic, and deployment**.
- **Dynamic views** render an ordered interaction sequence — each step carries its numbered badge and an optional per-step description on the edge. Steps are edited visually from the add panel: add (including response steps travelling back over an existing relationship), group adjacent steps to run in parallel (round-tripping as Structurizr `{ ... }` parallel blocks), reorder, describe, and delete. **Flow Playback** steps through the sequence right on the canvas (and in presentation mode, and as a bottom sheet on phones) with Play/Pause, Next/Previous, a step track that fills during autoplay, speed and loop options, and lettered parallel branches — highlighting the active interactions, keeping visited steps in colour, and showing upcoming elements as dashed outlines. Response steps are drawn as their own dotted, curved arrow. Dynamic views can also be copied as Mermaid or PlantUML sequence diagrams.
- **Deployment views** render the deployment environment as nested deployment-node boundaries wrapping the container / system instances and infrastructure nodes that run inside them.
- **Build-up** plays a static view's Structurizr `animation` steps (landscape, context, container, component and deployment views). Where Flow Playback traces a dynamic view's interactions across a diagram that is already drawn, a build-up grows the diagram itself, like slide builds: **Build up view** in the tool rail opens the playback bar, tagged **Build-up**, with the same controls, shortcuts and phone sheet; a build-up keeps playing in presentation mode, and starting one from Zoom switches to the Diagram. Elements not reached yet are hidden, not dimmed; each step's new elements pop in ringed in the current step's colour, relationships fade in once both ends are shown, the caption names what the step adds, and Done shows the full diagram again. What each step shows matches Structurizr's export; elements no step names arrive in a final step. The button is on every static view: where a view has no steps it offers **Add starter steps** (people, then the view's subject, then its data stores, then the rest), lists them first, and writes them to the view's DSL as an `animation` block.
- Drill-through navigation between views (zoom into a system → its containers; zoom into a container → its components). View history with back navigation.
- **Zoom** (tool rail, on landscape, context, container and component views): a toggle that lets the camera go inside a card. Zooming in opens a system to show its containers and a container to show its components, with the relationships between them; zooming out folds each level back into its summary. Nested cards are the same cards as everywhere else: select them, edit them in the inspector, connect them, lock them, and drag them within their parent. Their positions are saved per view in the layout file. A double-click, Enter on a selected card, or a search result flies to a card and opens each level on the way; Escape steps out one level and `0` fits the view. Pinch works on touch screens. Dynamic and deployment views keep the ordinary canvas.
- **Boundaries are first-class.** Container and component views auto-render the parent system / container as a labelled boundary around its members; deployment views nest one boundary per deployment node.
- **Groups** for ad-hoc clustering across element types.

## Structurizr DSL

- Parses and serializes the [Structurizr DSL](https://docs.structurizr.com/dsl/language) — the same format used by Structurizr Lite, Studio, and the Java/JSON exporters.
- Round-trips: `parse(serialize(workspace)) === workspace` for everything c4hero models. Substantial round-trip test coverage protects this contract.
- Supports element styles, relationship styles, tags (with cascade), `properties { … }` blocks, owners, technology, status, custom URLs, and `!docs` / `!adrs` references.
- **Smart views.** A view's `include *` and its include expressions (`element==id`, `element.type==`, `element.tag==` / `!=`, `element.technology==` / `!=`, `element.parent==`, `element.properties[name]==`, `->id`, `id->`, `->id->`, and two of them joined by `&&` or `||`) are rules the view keeps, not lists: each is saved as written, and what it selects is worked out from the model the way the Structurizr CLI does, so matching elements join the view as you add or tag them and leave when they stop matching. Exclude expressions are kept and applied too. Elements you add or hide by hand are kept as their own `include` / `exclude` lines. The view switcher marks smart views and lists the active view's rules with live match counts; add a rule, remove one, or **Freeze** the view into a fixed list. Expressions c4hero does not evaluate yet (relationship expressions, `element!=`, rules in deployment views) are kept verbatim and flagged.
- **Preprocessor directives survive.** `!include`, `!const`, `!var`, `!docs`, `!adrs` and any other `!` line are kept verbatim in their block (or element) and re-emitted on save.
- **Multi-file workspaces.** When a folder is open, `!include <relative path>` is resolved (recursively, relative to the including file) and the stitched model is rendered. Declarations remember their file; the inspector shows *Defined in …*. Saves are routed: the root keeps its own content plus the include lines, and plain model fragments included from inside `model { }` are written back to their own file. Files c4hero can't route back yet are shown read-only. Cycles, missing files and oversized graphs are reported, never hung. URLs, absolute paths and `..` escapes are left unresolved. Single-file opens (no folder handle) don't resolve includes; the code pane flags them.
- Sidecar JSON file (`<workspace>.c4hero.json`) holds non-DSL metadata — node positions, view auto-layout direction, viewport state — so layout survives DSL edits.

## File workflows

- **Import C4-PlantUML and Mermaid C4.** Paste or drop a `.puml` file or a Mermaid `C4Context` / `C4Container` / `C4Component` block; the dialog auto-detects the format, previews the counts, lists every skipped line with its number, and loads an editable canvas that saves as Structurizr DSL. Boundaries become nesting or groups; `_Ext` / `Db` / `Queue` variants map to location, tags and shapes. Styling macros, sprites, deployment nodes and dynamic steps are reported and skipped.
- **Folder collections** (Chromium browsers): open a folder of `.dsl` files, pick a workspace, and edit. Saves write back to disk via the File System Access API.
- **Single-file mode** (all browsers): open a `.dsl` file directly. Saves either go back to the source handle (where supported) or trigger a download.
- **Welcome screens and built-in examples.** A first visit offers three ways in: start a collection, explore an example (opened unsaved), or bring a `.dsl`, PlantUML or Mermaid file. The examples are Big Bank, Microservices, Monolith and Event-Driven. Recent collections show how many workspaces they hold and when they were last edited.
- **Example links.** `/?example=<name>` opens a built-in example unsaved (`big-bank`, `microservices`, `monolith`, `event-driven`). Add `&view=<view key>` to open on a view and `&zoom=1` to turn Zoom on. An unknown example falls back to the first run, an unknown view to the example's first view, and Zoom stays off on a view that can't run it. The link leaves the address bar once the example opens. If the browser still holds a diagram that isn't an untouched example, c4hero asks before replacing it.
- **Opening writes nothing.** Loading or reloading a workspace never rewrites its `.dsl` file; only your saves do.
- **Recent collections / files** are remembered in `localStorage` and re-openable from the welcome screen.
- **Crash recovery**: the active workspace is mirrored to `localStorage`. If the tab crashes or you close it mid-edit, the next launch offers to restore.
- **Watch mode**: the open `.dsl` (and its sidecar) is polled while the tab is visible and reloaded when it changes outside c4hero — an external editor, a `git checkout`. Active view, viewport, and selection are kept. If you have unsaved local edits, a conflict bar offers *Reload* or *Keep mine* instead of picking for you; unparseable text is reported and not applied; a deleted file leaves your model in place. c4hero's own saves are recognised and never trigger a reload. Toggle via the *Watch Mode* command (default on when a file or folder is linked).

## Editing UX

- **Inspector** (right panel) for element and relationship properties: name, description, technology, owner (with autocomplete from existing teams), URL, status (on both elements and relationships), tags. Status offers the four built-in lifecycle values (`Live`, `Planned`, `Deprecated`, `Removed`) plus any extras declared under **Custom statuses** in canvas settings and any the open workspace already uses on elements or relationships — c4hero's status axis is its own (neither C4 nor Structurizr has a lifecycle concept), so the vocabulary is not closed.
- **Add Element panel** (left): quick-create new elements or pull existing-but-out-of-view elements onto the canvas. Auto-wires relationships from the model on add.
- **Multi-select** mode (M) for batch operations: group, delete, duplicate.
- **Removal impact** — before you delete anything, see exactly what goes with it:
  the children rolled up, every relationship that loses an endpoint, the elements
  that pointed at it (and what pointed at those, a few hops out), the elements
  left with nothing attached, and the views that disappear because their scope
  element did. Deterministic — counted off the model, never estimated. Open it
  from the inspector or the command palette, select the blast radius on the
  canvas, then delete through the usual confirmation.
- **Style editor** (Manage tags, from the Highlighter's Tag facet): one row per tag on two tabs. *Element styles* edits background, text colour, shape, border, opacity and, under each row's "More", stroke, stroke width, font size and icon (an image URL, or a small image embedded as a data URI, up to 64 KB). *Relationship styles* edits colour, thickness, dashed/solid, label font size and opacity for the built-in `Relationship` tag and every relationship tag. Styles are Structurizr's tag-scoped `styles` blocks, render on the canvas (the HTML export draws relationship styles, node stroke and stroke width, and the style icon), and survive theme switches. A node's icon is its `c4hero.icon` choice, else its tag style icon, else its technology logo; c4hero draws embedded icons only (the app's CSP blocks remote images), and keeps URL icons in the DSL for Structurizr. A relationship line resolves the `Relationship` base style, then its lifecycle status and interaction style, then its own tags.
- **Highlighter panel** (H): tag, status, technology, team, and perspective lens filters that stack across facets to highlight matching elements and relationships without hiding the rest of the diagram. Each facet has Any-of / All-of mode.
- **Search** (⌘F): jump to any element across views.
- **Command palette** (⌘K): every action is reachable from here, with shortcuts shown alongside.

## Layout

- **Auto-arrange** with dagre, with selectable direction (TB / BT / LR / RL).
- **Stable incremental layout**: adding an element never moves what is already
  placed. The new element goes where a fresh layout would put it next to its
  neighbour, or the closest free spot, without pushing into another boundary
  or growing its own boundary over something else.
- **Boundary-aware layout**: system, container and nested deployment-node
  boundaries and groups are laid out as nested boxes, kept apart, with no
  outsider drawn inside one.
- **Snap to 32px grid** so manually-placed nodes land on visible dots.
- **Smart edge routing**: handle slot picker spreads multiple edges across a node's side (a/b/c slots) so they don't overlap.
- **Zoom-to-fit** that respects the floating chrome, so the diagram is centred in the visible canvas, not under the panels.

## Documentation and decisions

- **`!docs` and `!adrs` folders are read, not just preserved.** Point the
  workspace (or an element block) at a folder of markdown and the inspector's
  *Docs* tab shows it for the selected element; *Documentation…* in the menu
  shows the workspace-level set. Elements with docs get a book badge on the
  canvas.
- **Reads what people already have.** Plain Structurizr markdown, adr-tools
  ADRs (`0001-title.md` with `## Status`, supersedes / superseded-by links),
  and [Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md)
  concepts with frontmatter. Superseded decisions show struck through; links
  between records navigate.
- **Writes OKF.** *New doc* / *New decision* create a frontmatter-bearing
  markdown file (ADRs numbered adr-tools style), update the folder's
  `index.md`, and add the `!docs` / `!adrs` line to the DSL when missing.
  The AI *Draft ADR* feature can save straight into the decisions folder.
- **The assistant is grounded in them.** The deep review, Q&A, interview
  and ADR drafter receive the workspace's documents (ranked by relevance to
  the current view, budgeted), and review findings cite the documents they
  rest on or contradict.
- Needs a folder-backed workspace (File System Access API); single-file mode
  explains why. The markdown renderer is a small built-in subset and never
  executes anything from a file.

## Export

- **PNG** and **SVG** export of the current view, with optional padding control.
- **Standalone interactive HTML** — one `.html` file containing every view of the
  workspace (landscape, context, container, component, and dynamic), laid out and
  rendered as inline SVG, plus a small read-only viewer: view tabs, pan and zoom,
  drill-through, search, perspective lens, Flow Playback controls on dynamic
  views and animation build-up on static views with steps, and a details panel for any element. No network, no dependencies, no
  c4hero required. The file carries its own `Content-Security-Policy` forbidding
  outside requests, so it renders the same in a wiki, in a chat attachment, or
  from a build artifact years later. It also renders the first view with scripts
  blocked.
- **DSL** export (Save As) writes a clean `.dsl` plus its sidecar JSON.
- **OKF knowledge bundle** — the workspace as an [Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md)
  bundle: a folder of markdown files with YAML frontmatter, one concept per
  person, system, container, component, deployment node and view, cross-linked
  by bundle-relative path. Built for knowledge bases, search indexes and AI
  assistants rather than for people. Save into a folder (File System Access
  API) or download as a `.zip`. Exporting again into the same folder replaces
  the bundle and removes the concepts that are no longer in the model, so an
  index built from it never serves architecture that has been deleted.
  One-way: the DSL stays the source of truth.
- Exports are deterministic — same workspace, same bytes — so they diff cleanly in pull requests.

## AI assistant (BYOK)

Optional and opt-in. The assistant is inert until you add your own provider key
in AI settings; the key is stored only in this browser and requests go directly
to the provider you choose — c4hero never sees your key or your model data.
Open it from the tool rail, the menu, or the command palette (`AI: …`), or toggle
it with the `I` shortcut.

- **Live model list.** With a key set, the picker shows the models the provider currently offers (filtered to chat-capable ones), cached per key for 24h with a manual refresh. Falls back to curated suggestions without a key or offline; any model id can still be typed. Retired curated defaults resolve to their same-family successor so cheap-draft routing stays valid.
- **Bring your own key** — **Anthropic**, **OpenAI**, or **Google Gemini**, with a
  recommended balanced-tier model per provider (and any model you prefer). The
  provider layer is pluggable for adding more.
- **Model health** — an instant, deterministic readout of how complete the model
  is (missing descriptions, technologies, untyped relationships), with
  click-to-fix gaps and a 100% celebration. No AI call required.
- **Improve my model** — one guided flow that combines three things in a single
  stepper: the instant missing-info fixes, an AI **deep review** (orphans, untyped
  links, naming/boundary issues), and an **interview** that asks about anything the
  model can't reveal on its own. The scope lives inside the Improve button (a split
  caret) and grounds the review and questions on the active view or the whole
  model; review of a view leaves another system's elements shown as external
  context alone. Each review fix offers a couple of distinct approaches to pick
  from — or an **Other** box to describe your own, applied through the same edit
  engine. Every change applies the moment you approve it (model health climbs
  live), and a revert ledger undoes any single change — or all of them.
- **Describe a change** — build a new model or edit the current one from a plain-
  English prompt; replacing an existing model always asks first.
- **From your code (no key needed)** — pick a local repository folder and c4hero
  reads its build and deploy manifests (`package.json` and npm/pnpm workspaces,
  `go.mod` / `go.work`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`,
  `pom.xml`, `build.gradle(.kts)` / `settings.gradle`, `.csproj`, `Dockerfile`,
  `docker-compose` / `compose` files) to propose a container per deployable
  unit, with its technology, inside one software system for the repository.
  Postgres, MySQL, MongoDB, Redis, Elasticsearch, Kafka, RabbitMQ, NATS and
  similar client libraries or compose images become datastore and queue
  containers; Stripe, S3 and other SDKs become external systems.
  Relationships come only from what the manifests state: workspace package
  dependencies, compose `depends_on` / `links`, and client library to
  infrastructure. Each proposal shows the files it came from; libraries and
  developer-tool images are listed but not selected. Tick what you want and
  apply it as one undoable change. Elements already in the model are matched
  by code location, name or technology rather than duplicated, and new
  containers record their folder in a `c4hero.path` property so a later scan
  recognises them. The scan is deterministic and makes no AI call: no source
  code is read, nothing leaves the browser, and no key or tokens are needed.
  It skips dependency, build-output and hidden folders and paths in the root
  `.gitignore`, caps depth, entries and bytes read, and reports what it
  scanned and skipped. Needs folder access (Chromium browsers); elsewhere it
  explains why. Open it from the Chat tab, the BYOK welcome screen, or the
  command palette (*From your code…*).
- **Inspector assist** — per-field auto-suggestions for empty descriptions and
  technologies, plus tag suggestions constrained to your existing vocabulary.
- **Voice dictation** — speak into assistant inputs where the browser supports the
  Web Speech API.

Every AI-proposed change is shown as a reviewable plan and applied through the
same edit pipeline as manual edits, so it's a single undo entry.

## Accessibility

- ARIA labels on every canvas node and panel.
- Focus-trap on every dialog with focus restoration on close.
- Keyboard shortcuts for every common action; full list in the command palette.
- `prefers-reduced-motion` is honoured for canvas animations and the loading skeleton.
- Forced-colors mode is supported.

## Privacy

- No telemetry by default. Hosted deployments can opt in to Cloudflare Web Analytics and Sentry error reporting without sending workspace contents.
- Files stay on your device; nothing is uploaded to a c4hero server. There is no c4hero server.
- See [`PRIVACY.md`](../PRIVACY.md) for the full statement.

## Browser support

Folder collections and the *From your code* repository scan require the [File System Access API](https://developer.mozilla.org/en-US/docs/Web/API/File_System_Access_API) — currently only available in Chromium browsers (Chrome, Edge, Brave, Arc, Opera). On Firefox and Safari, c4hero automatically falls back to single-file mode; everything else (rendering, editing, export) works identically.
