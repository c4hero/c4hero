# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Open a built-in example from a link.** `/?example=microservices` opens
  that example unsaved, the same way "Explore an example" does on the first
  run, so a page about a feature can link straight to it. Add
  `&view=Containers` to open on a view (by its key) and `&zoom=1` to turn
  Zoom on. The examples are `big-bank`, `microservices`, `monolith` and
  `event-driven`. An unknown example opens the first run without an error, an
  unknown view opens the example's first view, and Zoom stays off on a view
  it can't run on. The link leaves the address bar once the example opens, so
  Back and reload never reopen it. If this browser still keeps a diagram that
  isn't an untouched example, c4hero asks before replacing it. (TEA-421)

### Fixed

- **Moving things on the canvas can be undone.** Ctrl/Cmd+Z now puts back a
  moved card, group, multi-selection or software-system boundary, and an
  Align, on the ordinary canvas and in Zoom. Each move is one undo step, and a
  click that moves nothing adds none. Undo now keeps 100 steps instead of 25,
  so arranging a diagram no longer pushes your earlier edits out of reach
  (TEA-394, TEA-362).
- **"Unsaved changes" stays right in a long session.** c4hero used to tell
  saved from unsaved by counting undo steps. Once the undo history was full
  the count stopped changing, so an edit made after a save could read as
  saved: the save dot stayed green, and a change to the file on disk could
  then be reloaded over that edit without asking. Undoing and then making a
  different edit had the same effect. c4hero now compares the diagram itself
  with what was last saved, so the save dot, the "changed on disk" prompt, and
  the replace warnings in Import and the AI chat all stay right however long
  you work. Text you are still typing in the Inspector counts as unsaved too,
  and saving with Ctrl/Cmd+S or the command palette now turns the save dot
  green straight away, as the Save button does (TEA-362).
- **Zoom to fit keeps the diagram clear of the code pane.** With the DSL pane
  open, fitting now frames the diagram in the space beside it instead of
  partly underneath it, wherever you have moved the pane (TEA-425).

## [0.11.0] - 2026-12-05

### Added

- **From your code: propose containers from a local repository.** Pick a
  repository folder in the assistant (it works without an AI key, from the
  BYOK welcome screen, the Chat tab or the command palette) and c4hero reads
  its build and deploy manifests — `package.json` and npm/pnpm workspaces,
  `go.mod` / `go.work`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`,
  `pom.xml`, Gradle build and settings files, `.csproj`, Dockerfiles and
  compose files — to propose one container per deployable unit with its
  technology, datastore and queue containers for the Postgres, Redis, Kafka
  and similar infrastructure its client libraries and compose images name,
  external systems for SDKs such as Stripe, and relationships only where the
  manifests state them. Every row shows the files it came from; libraries and
  developer-tool images are listed unselected. Apply what you tick as one
  undoable change; elements already in the model are matched instead of
  duplicated, and new containers record their folder as a `c4hero.path`
  property. The scan is deterministic and local: no source code is read,
  nothing is uploaded, no AI call is made. It skips dependency, build-output,
  hidden and `.gitignore`d folders, caps depth, entries and bytes, and reports
  what it scanned and skipped. Needs folder access (Chromium browsers);
  elsewhere it explains why (TEA-165).
- **Smart views: a view whose include is a rule keeps itself up to date.**
  A Structurizr include expression such as `include element.tag==Database`,
  `include element.technology==Java`, `include element.parent==shop` or
  `include ->api->` is now kept as written instead of being flattened into a
  fixed list of elements on the first save, exactly as `include *` already
  was. The canvas works out what each rule selects (matching the Structurizr
  CLI, implied relationships and `&&`/`||` included), so a container you add
  and tag `Database` appears in every view whose rule selects it with no
  further action, and one that loses the tag leaves again; elements you add
  or hide by hand stay as you left them, and save as their own `include` or
  `exclude` lines. Exclude expressions are kept and applied too. The view
  switcher marks smart views and lists the active view's rules, each with a
  live match count and a warning when it matches nothing; you can add a rule
  (from the active view's row in the switcher, or the rules list)
  with suggestions from the model's tags, technologies and types, and a
  confirmation before one that would pull in more than 150 elements, remove
  one, or **Freeze** the view into the list it shows today. Expressions
  c4hero cannot evaluate yet (relationship expressions, `element!=`, rules in
  deployment views) are kept and saved byte-for-byte and flagged in the list
  rather than dropped; before, an expression the parser did not know was lost
  on save (TEA-326).
- **Style editor for relationships and every element style property.** The
  Manage tags dialog now has two tabs. *Relationship styles* lists the built-in
  `Relationship` tag and every relationship tag, with colour, thickness, a
  dashed/solid line choice, label font size and opacity, and a line sample per
  row. *Element styles* gains a per-row "More" section for stroke colour, stroke
  width, font size and icon (an image URL kept for Structurizr, or a small image
  file up to 64 KB embedded in the DSL). Everything you set renders on the
  canvas: edges take their colour, thickness, dash and opacity and colour their
  label to match; nodes take border style, stroke and stroke width, and an
  embedded style icon sits in the icon slot. The interactive HTML export draws
  the relationship styles, node stroke and stroke width, and the style icon. One
  rule decides which icon a node shows: an element's own `c4hero.icon` choice,
  then its tag style icon, then the technology logo. Relationship lines resolve
  in one order too: the `Relationship` base style, then the relationship's
  lifecycle status and interaction style, then its own tags, so a global
  `dashed false` no longer hides a Planned dash while a style on the
  relationship's own tag still can. Styles stay tag-scoped Structurizr `styles`
  blocks and round-trip unchanged. Relationship opacity is now read as
  Structurizr's 0-100 scale on the canvas (TEA-254).

### Changed

- **The welcome screens are restyled.** The start, first-run and collection
  screens share the canvas's colours: icons, chips and tags use each C4
  element type's colour, lists are flat, and the logo sits at the top. A
  first visit offers three ways to begin: start a collection, explore an
  example (opened unsaved), or bring a .dsl, PlantUML or Mermaid file. Recent
  collections show how many workspaces they hold and when they were last
  edited. An empty collection offers a system or landscape workspace, a
  template or an existing file. Animations are subtle and stop when reduced
  motion is on (TEA-413).

### Fixed

- **Opening a workspace no longer rewrites its DSL file.** Loading a workspace,
  or reloading it after the file changed on disk, used to trigger an autosave
  that wrote the freshly parsed model back over the source, normalising any
  hand-written formatting. Until you edit, the DSL file (and any `!include`d
  fragments) is now left untouched, bytes and modification time. A node drag or
  model edit, even one made within a second of opening, is still saved, and
  crash recovery still updates. Opening also no longer creates a missing
  `.c4hero.json` layout sidecar, or rewrites an existing one: c4hero only writes
  after you change something, and the sidecar appears on your first edit or node
  move (TEA-355).
- **Deployment views with animation steps save as valid Structurizr again.**
  Deleting or hiding the instance a deployment step named could leave a step
  with only a deployment node in it, which the Structurizr CLI rejects. That
  step is now dropped on save, so the file still opens in Structurizr
  (TEA-411).

- **New elements land next to what they connect to, and boundaries stay tidy.**
  When an element joins a view that is already laid out, everything already on
  the canvas stays exactly where it is, and the new element goes where a fresh
  layout would put it beside its neighbour — or the closest free spot if that
  one is taken. It no longer lands far away, on top of another system's
  boundary, or inside a box it does not belong to, and its own boundary grows
  without running into others. Re-arranging around locked elements follows the
  same rule. Deployment views now lay out nested deployment nodes as nested
  boxes, so a region, its tiers and their nodes no longer overlap each other.
  Auto-arrange still lays out the whole view afresh (TEA-66).

## [0.10.0] - 2026-12-04

### Added

- **Interactive Flow Playback and visual parallel-step editing on dynamic views.**
  Step through any dynamic view one interaction at a time directly on the
  canvas (including in presentation mode): launch playback from the tool rail,
  the step editor, or the command palette (`Play Flow`, `Next Flow Step`,
  `Previous Flow Step`, `Exit Flow Playback`). The floating bottom playback bar
  (a swipeable bottom sheet on phones) leads with each step's description, shows
  how many interactions run at once, and has a step track that fills while
  autoplay counts down to the next step, a speed menu, and an option to loop;
  `Space` plays/pauses, `←`/`→` step, and `Esc` or Done returns to the full
  view. Active edges and endpoints stand out, visited steps keep their colour,
  and upcoming elements stay readable as dashed outlines; the camera keeps the
  active step in view. Step numbers now sit inside their edge labels, parallel
  branches are lettered (3a, 3b) during playback, and response steps get their
  own curved, dotted arrow so they no longer sit on top of the request. Edge
  motion honours `prefers-reduced-motion`. In the dynamic step editor, parallel
  steps show as one group you can extend with a new branch or ungroup, row
  actions appear on hover, and new steps run after or with the last step —
  parallel siblings share a sequence number and round-trip faithfully through
  Structurizr `{ ... }` parallel blocks (including nested blocks). Dynamic views can also be
  copied as Mermaid or PlantUML sequence diagrams (with `par` blocks for
  parallel steps), and the standalone offline HTML export now includes dynamic
  views with built-in Flow Playback controls. Every sample template now ships
  a dynamic view to try it on: Big Bank's sign-in (with responses), a
  Microservices order, a Monolith password reset, and an Event-Driven webhook
  pipeline that fans out to three consumers at once (TEA-409).
- **Lifecycle status on relationships.** Relationships now support the same
  open-vocabulary lifecycle status (`Live`, `Planned`, `Deprecated`, `Removed`,
  plus custom statuses from settings or discovered anywhere in the workspace)
  as elements, stored as a `"c4hero.status"` property in the relationship's
  `properties { … }` block so Structurizr CLI round-trips it cleanly. The
  inspector lets you set or clear a relationship's status (locked for read-only
  included files), edges render a themed status dot with subtle lifecycle
  styling (`Planned` dashed, `Deprecated`/`Removed` muted) across static, Zoom,
  dynamic, and deployment views, and the Highlighter bar's Status filter counts
  and highlights matching relationships too. Interactive HTML exports show
  relationship status indicators, inspectable edge details, and status
  filtering; OKF bundles include a `Status` column in relationship tables (TEA-410).
- **Structurizr animations play on static views as a build-up.** A landscape,
  context, container, component or deployment view with `animation` steps gets
  a **Build up view** button in the tool rail and grows one step at a time in
  the playback bar, tagged **Build-up**: each step adds the elements it names,
  which pop in ringed in the current step's colour, the relationships they
  complete fade in once both of their ends are shown, nothing is dimmed, and
  the caption says what the step adds ("Adds API Application, Database"). What
  each step shows matches Structurizr's own export. Elements no step names
  appear in a final step, as Structurizr shows them only once its animation
  ends; a boundary appears with its first member, and a deployment node with
  the first instance it holds. Autoplay, speed, loop, the step track, keyboard
  shortcuts and the phone bottom sheet work as they do for flows, a build-up
  keeps playing when you switch to presentation mode, starting one from Zoom
  switches to the Diagram, Done or `Esc` shows the full diagram again, and the
  offline HTML export plays the steps too. Every static view shows the button: on a view
  without steps it offers starter steps (people, then what the view is about,
  then its data stores, then everything else), lists them, and writes them to
  the view's DSL as an `animation` block you can change. The command palette
  has the same action, and the Microservices template's container view ships
  with steps (TEA-412).

### Fixed

- **Saving no longer deletes a view's `animation` block.** The steps of an
  `animation { ... }` block on a landscape, context, container, component, or
  deployment view are now kept and written back in the same order. An element
  that is deleted or removed from the view drops out of its step, and a step
  left empty is dropped, so the saved file stays valid in Structurizr
  (TEA-411).
- **Escape closes the Auto-arrange menu and nothing else.** With the tool
  rail's Auto-arrange menu open, Escape also went back to the previous view,
  or cleared the selection. It now only closes the menu (TEA-412).

## [0.9.0] - 2026-12-02

### Added

- **Nodes show the logo of their technology.** A container or component whose
  technology names a well-known tool (Kotlin, React, .NET, PostgreSQL, Kafka,
  Redis and about 150 others) shows that tool's logo beside its name, so the
  stack reads at a glance. Nothing needs setting up: the logo comes from the
  technology field, and elements with no match keep their type icon. The new
  Icon field in the inspector picks a different logo, for any element, or
  turns it off. That choice is saved as a `c4hero.icon` property, which other
  Structurizr tools ignore. Logos come from Simple Icons, ship with the app and
  load only when a diagram needs one (TEA-381). PNG and SVG exports include
  the logos, even when started before they finish loading (TEA-385). On
  deployment views, infrastructure nodes and deployment nodes show logos too,
  and their inspector has the same Icon field (TEA-383). The interactive HTML
  export shows the logos too, still as one offline file (TEA-384).
  Technologies with no logo in the set (AWS and Azure services, SQL Server,
  Oracle, Micronaut, gRPC and others) show a matching icon in the vendor's
  colour, such as a function icon for AWS Lambda; a real logo still wins when
  both match (TEA-386).
- **Right-click and drag pans the canvas, and a right click opens a canvas
  menu.** Hold the right mouse button and drag anywhere on the canvas, over
  nodes, edges and boundaries too, to move around the diagram, as in Figma or
  Miro. It works in diagram and Zoom mode, where letting go mid-drag glides
  like a normal pan. A right click that doesn't move opens a menu for what's
  under the pointer: zoom in, duplicate, group, lock, impact, remove from view
  and delete for elements; remove and delete for relationships; and add
  element, select all, zoom to fit and auto-arrange on empty canvas. Each item
  does what its keyboard shortcut does. The Menu key and Shift+F10 open the
  same menu for the focused element. The menu replaces the browser's own one
  on the canvas, so a right click works the same on every platform (TEA-390,
  TEA-393).
- **Perspectives are kept, edited in the inspector and shown on the canvas.**
  A Structurizr `perspectives` block says how an element or relationship looks
  from one viewpoint, such as Security, Cost or Reliability: a name, a
  description and an optional value. c4hero used to skip these blocks, so
  saving a workspace dropped them. Now it keeps them on people, software
  systems, containers, components, relationships, deployment nodes,
  infrastructure nodes and instances. The inspector has a Perspectives section
  to add, edit and remove them, with quick picks for the names the workspace
  already uses and for common viewpoints. Turn on a lens to follow one
  perspective across a view: use the eye beside a perspective, the Lens
  segment of the highlighter bar, or the command palette. Whatever has that
  perspective stands out with its value and description, and the rest fades
  back, so gaps are easy to spot. The interactive HTML export has the same
  Lens selector and lists perspectives in its details panel, and the OKF
  export writes them as a Perspectives section (TEA-406).

### Fixed

- **Zoom into a system or container with many children is readable.** Its
  children keep their diagram layout, but one too small to read as a card now
  shows just its name, set large, and an open card's title shrinks to its top
  left corner to leave the room to its contents. A card whose children would
  still be specks waits to open until it fills most of the screen, rather than
  opening at card size. Children that a saved diagram places too close
  together for their real sizes are spread apart evenly, keeping the diagram's
  shape. Opening a view for the first time with Zoom on no longer saves a
  layout spaced for the narrowest card, which left wider cards touching in that
  view (TEA-392).
- **System and container boundaries can be dragged.** On Container and
  Component views, the label of a software-system or container boundary
  showed a grab cursor, but dragging it panned the canvas instead. Now
  dragging the label moves the boundary with every container or component
  inside it, and any groups nested there, like deployment-node boundaries
  already did. It works in diagram and Zoom mode. A locked view keeps it in
  place, and dragging the empty space inside a boundary still pans
  (TEA-396).
- **Values from an `!include` now survive editing and saving.** An `!include`
  inside the `properties { }` block of a deployment node, infrastructure node
  or instance is now kept on save, as it already was for other elements
  (TEA-350). Deleting a property that an included file sets, or clearing a
  status, owner or location it sets, now persists: the include is replaced by
  the values it still supplies. Setting the location to Unspecified over an
  included location reloads as Unspecified, and an included External location
  is no longer copied into the root file as a tag. A workspace imported from
  JSON without its list of included files keeps an edited included value
  (TEA-351). Exporting a
  multi-file workspace as one DSL file no longer keeps the `!include` of a file
  whose content it writes inline, which declared that content twice and lost
  its edits. An include it keeps from a file in a folder now points at that
  folder's file from the root (TEA-352). Duplicating connected containers or components inside a
  system from an included file now writes the copied relationship to that file
  too, not to the root (TEA-353).
- Styles written for the `External` tag (`element "External" { ... }`) apply
  again to external people and software systems, both in an imported DSL file
  and after setting Location to External in the inspector (TEA-168). An element
  whose location is Internal no longer picks them up from a leftover `External`
  tag.

## [0.8.0] - 2026-11-21

### Added

- **Zoom into a system or a container on the canvas, without leaving the view.**
  Turn on Zoom in the tool rail of a system landscape, system context, container
  or component view, then zoom in: a system opens to show its containers, and a
  container its components. Zoom back out and each level folds back into its
  summary. A relationship between two cards gives way to the relationships
  between what is inside them, and returns when you zoom out. These are the same
  cards as in every other view, so they can be selected, edited, connected,
  locked and dragged in place, and PNG and SVG exports show what is on screen.
  Where a nested card sits is saved per view in the layout file, as
  `zoomLayout`. A double-click, Enter on a selected card, or a search result
  (`mod+f`) flies to a card and opens each level on the way; Escape steps back
  out one level. Pinch works on touch screens, including a pinch that starts on
  a card. Dynamic and deployment views keep the ordinary canvas. (TEA-334)
- **Hide a relationship in one view without deleting it from the model.**
  Removing a relationship from a system landscape, system context, container or
  component view now takes it out of that view only; it stays in the model and
  in every other view. Bring it back from the Add existing panel. The choice is
  saved in the Structurizr DSL as an `exclude` on the view, and survives
  re-adding the elements, reconnecting the relationship and undo. Dynamic steps
  and deployment views are not affected. (TEA-341)
- Element lifecycle status is now an open vocabulary. `Live`, `Planned`,
  `Deprecated` and `Removed` still ship as the built-ins and nothing changes for
  workspaces that only use them, but a status c4hero does not know is no longer
  inert: a `"c4hero.status"` property with any value now becomes a first-class
  status on load — it gets a status dot, a filter in the highlighter bar, and an
  entry in the inspector. Extra values can also be declared up front under
  **Custom statuses** in canvas settings, so they can be chosen before any
  element has one. Custom statuses take a colour derived from their own name;
  the built-ins keep their themeable `--color-status-*` custom properties.

### Fixed

- Switching to another view straight after an edit or an undo no longer snaps
  back to the view you left. The address bar could replay the old view over the
  new one before the switch had finished. (TEA-334)
- A menu with a scrolling list of options, such as the theme picker, no longer
  closes when you scroll inside it. Scrolling the page or resizing the window
  still dismisses it. (TEA-334)
- `include *` in a view is no longer rewritten as a list of elements on save,
  so elements added to the model later still appear in Structurizr. The
  view's own `include` and `exclude` lines are kept and applied in order, as
  Structurizr does, and an element hidden from or added to the view on the
  canvas is saved as its own `exclude` or `include` line. An element that a
  relationship drawn in another view brings into the wildcard now appears in
  the view, instead of being saved as hidden. System context, container and
  component views show what Structurizr's `include *` shows: a relationship
  with anything inside another software system brings in that system, never
  its containers, and excluding a deployment node also hides what runs on it.
  Every `include *` view other than a deployment view also draws
  Structurizr's implied relationships between the boxes it shows: a
  relationship declared further down the hierarchy, between containers or
  components, appears as an arrow between the elements the view shows,
  labelled like the first relationship that implies it. A relationship
  `exclude` such as `"* -> *"`, `"user -> *"` or `"a -> b"` hides those
  arrows too, as in Structurizr, and is saved as written rather than as one
  line per relationship it matched (#230).
- Saved layouts now record view identity, keeping positions and locks with
  distinguishable unnamed views when siblings are deleted or reordered
  (TEA-345). Ambiguous layouts remain saved for recovery. Older sidecars still
  load by key and gain identity on save; identical unnamed views still need
  explicit keys to distinguish their layouts.
- Workspace- and model-level `properties { }` blocks are no longer discarded
  on save (#219). Each line is written back to its own file and position, so a
  value set in an `!include`d file is not copied into the root and an override
  keeps its meaning. Unquoted keys and values are accepted, as in Structurizr,
  and a property that cannot be saved as written is reported like any other.
- **Property blocks now keep their includes and overrides on save.** An
  `!include` inside the `properties { }` block of a person, software system,
  container, component or relationship was dropped on save, and the included
  values were copied into the root file. The include is now kept, and each line
  stays in its place around it. A custom
  `structurizr.groupSeparator` is no longer replaced with `/` when groups are
  nested, so `Group:` style tags keep matching. Editing a property whose value
  came from a read-only include now writes the new value into the root file
  instead of losing it (TEA-349).
- Workspace saves now leave a DSL or layout file untouched when its existing
  UTF-8 bytes exactly match the saved output. Repeated saves preserve file
  modification times and reduce disk watcher activity, while model edits and
  node drags still reach disk. Autosave now gives idle callbacks a one-second
  deadline so busy canvas or editor activity cannot leave disk writes waiting
  indefinitely (#222, TEA-356).
- Saving no longer strips relationships from deployment views in Structurizr.
  Relationships between people, software systems, containers and components
  were written below every `deploymentEnvironment` block, and Structurizr only
  copies a relationship onto the container and software system instances
  created after it, so deployment views lost arrows such as `web -> db`
  between the deployed containers. They are now written above the
  environments, also when an environment comes from an `!include`d file,
  while relationships to deployment nodes and instances stay below. A
  relationship the file had placed after an environment now reaches its
  instances in Structurizr too, as c4hero's canvas already showed. The old
  order is kept when a `!` line at or after the environment is anything but
  an `!include` of a file c4hero writes back, and for a relationship that uses
  an element such an `!include` declares, or that connects the same elements
  or their parents as a relationship in that file (#231).
- Exported PNG and SVG images now include relationship arrowheads (#207).
- Relationship arrowheads and start dots take the relationship's own color
  instead of always using the theme edge color.
- A view key that is also a DSL word, such as `deployment`, `component` or
  `container`, no longer splits the view in two. The key was read as missing,
  so the rest of the header started a second view, the first lost its body,
  and saving wrote DSL Structurizr rejects. The key is now kept as written. A
  view header c4hero cannot read up to its `{` is reported as an error instead
  of being split silently. A dynamic view's scope may now be quoted, as in the
  other views, and a view scope that names no element and is not a plain
  identifier is saved in quotes so it reads back unchanged (#232).
- Orphaned view layout retained after deleting a view in the DSL code pane can
  now be reviewed and permanently removed with **Clean Up Orphaned View
  Layout** in the command palette. Cleanup lists the affected view keys, is
  undoable, and leaves current-view layout untouched. (TEA-343)
- Saving no longer adds a `title` to a view that only has a description in its
  header, such as `container a "Containers" "The containers inside A"`. The
  copied title replaced the default title Structurizr shows. The description
  now stays in the header, and c4hero still uses it as the view's label. A name
  you give the view in c4hero is still saved as its title (#233).
- Preserve saved layout for temporarily missing views and elements through model
  edits and repeated saves/reopens (#201). Existing sidecars need no migration.
  Explicit view/element deletion and layout reset still remove the affected
  layout, including when the last saved position is cleared. Duplicated
  generated views now have their own persistent key. Bringing hidden elements
  back through view membership, dynamic steps, context relationships, or deployment
  edits restores their layout; exact retained IDs take precedence over name
  matching, and ID changes cannot overwrite retained entries. Failed or cancelled
  DSL saves leave the layout file untouched.
  This is a preservation fix: keyless views can still exchange layout when
  reordered, and generated views remain hidden while explicit views exist.
  Their saved positions are retained for recovery; use explicit, unique view
  keys when stable layout ownership is needed.
- A view created without a name no longer gets the same label as every other
  unnamed view of its type ("New systemLandscape view" twice). It is named
  after what it shows, such as "System Landscape" or "API — Containers", and
  numbered when that name is taken ("System Landscape 2"). Duplicating a view
  twice now gives "… copy" and "… copy 2". A name you type is kept as typed.

## [0.7.0] - 2026-09-18

### Added

- **Turn a review finding into a decision record.** A deep-review finding that
  carries no model edit — a boundary question, a missing contract, a
  scalability concern — used to offer only *Mark done*, which cleared the row
  without recording anything. It now leads with **Draft an ADR about this**:
  the ADR drafter opens with the finding's title as the topic and the finding's
  own detail, suggestion, affected elements and severity handed to the model as
  the problem to decide on — explicitly as a question to weigh, not a verdict
  to write up. The draft goes through the existing *Save to decisions* flow
  into the workspace's `!adrs` folder. Editing the topic yourself drops the
  finding's context, and a draft now survives switching tabs. (TEA-43)
- **The code pane says when saving will change one of your values.** Structurizr
  DSL cannot represent a backslash before `n` or at the end of a value, a comma
  inside a tag, or a carriage return, so c4hero drops them rather than writing
  something the parser would misread — `Shared Folder X:\` became
  `Shared Folder X:` and the tag `v1,beta` became `v1beta`, silently. Those
  changes are now listed before they happen, including the ones that lose data
  outright: two tags that collapse into the same name, two property keys that
  encode to the same key, and a style selector that stops matching the tag it
  was written for. It also covers the one case that was never lossy-only: a
  deployment or infrastructure node's *owner* and *status* have no DSL keyword
  and no properties block to fall back on, so they were dropped on every save,
  not just an awkward one. Nothing is blocked and the drop policy is unchanged
  — the alternative is corrupting the value — you just find out first.
  (TEA-169)
- **The code pane warns when a model other Structurizr tools would reject.**
  c4hero happily holds states the real Structurizr parser refuses to load — an
  element whose name encodes to nothing, a `url` field that isn't a URL, two
  containers of one system (or two deployment nodes of one environment) sharing
  a name, two views sharing a key, a relationship between an element and its
  own parent, or one that duplicates a relationship Structurizr already derives
  from its children. Each one is fine on the canvas and then fails at the point
  the file reaches a colleague. A new validation pass checks all of them
  against the rules of the real parser and reports a count in the code pane's
  footer, with the details on hover. They are warnings only: nothing is
  blocked, nothing is rewritten. (TEA-331)
- **The AI assistant reads your documentation.** When a workspace has
  `!docs` / `!adrs` folders, the deep review, the Q&A chat, the interview
  and the ADR drafter all see them — ranked by closeness to the current
  view and clipped to a budget, so a large bundle never crowds out the
  model. Review findings that rest on, or contradict, a document carry it
  as a citation chip (a model that no longer honours an accepted decision
  is now a high-severity finding), the interviewer stops asking what is
  already written down and probes where the diagram and the docs disagree,
  and a drafted ADR references the decisions it builds on. Citations only
  ever name documents the assistant was actually shown. Still BYOK, still
  local: nothing new is fetched. (TEA-337)
- **Documentation and decision records, read and written from the DSL's
  `!docs` and `!adrs` folders.** c4hero used to carry those Structurizr
  directives through untouched; now it reads the folders they name. The
  inspector gains a *Docs* tab showing the documents and architecture
  decision records attached to the selected element, elements with docs get
  a small book badge on the canvas, and *Documentation…* in the menu (or the
  palette) opens the workspace-level set. Existing folders read as-is —
  plain Structurizr markdown, adr-tools style ADRs with `## Status`,
  supersedes and superseded-by links — and files with Open Knowledge Format
  frontmatter carry their type, tags and status too. Superseded decisions
  show struck through; links between records navigate. *New doc* and *New
  decision* write an OKF-shaped markdown file (numbered adr-tools style for
  decisions), keep the folder's `index.md` in step, and add the `!docs` /
  `!adrs` line to the DSL when the scope had none, as an undoable edit. The
  AI assistant's *Draft ADR* gets *Save to decisions* so a drafted record
  lands in the workspace instead of a download. Needs a folder-backed
  workspace; single-file mode says so. Rendering is a small built-in
  markdown subset, and it never executes anything from a file. (TEA-336)
- **Export the model as an OKF knowledge bundle.** The interactive HTML export
  is the architecture for humans; this is the architecture for agents and
  docs tools. *Export → OKF knowledge bundle* writes the workspace as an
  [Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md)
  bundle: a folder of markdown files with YAML frontmatter, one per person,
  system, container, component, deployment node and view, cross-linked by
  path. Each concept carries its description, tags, technology, owner,
  status, URL and properties, a table of every relationship touching it, its
  children, where it is deployed, and the views it appears in. Save it
  straight into a folder (Chromium) or download it as a `.zip` (everywhere),
  then point a knowledge base, a search index or an AI assistant at it.
  Exporting again into the same folder also removes the concepts that have
  since left the model, so an index built from the bundle never serves
  architecture that no longer exists. The output is deterministic — no
  timestamps — so a re-export diffs cleanly in review. The DSL stays the
  source of truth; the bundle is a one-way projection. (TEA-335)
- **Import C4-PlantUML and Mermaid C4 files.** The largest population of
  existing C4 diagrams lives in `.puml` files and Mermaid `C4Context` /
  `C4Container` / `C4Component` blocks. Paste or drop one into the new
  *Import PlantUML / Mermaid* dialog (welcome screen, app menu, or command
  palette) and get a live, editable canvas plus clean Structurizr DSL. The
  dialog auto-detects the format, previews what it found (people, systems,
  containers, components, relationships) and lists every skipped line with
  its line number, so nothing is dropped silently. People, systems,
  containers and components map with their `_Ext`, `Db` and `Queue`
  variants (external location, Cylinder and Pipe shapes); `System_Boundary`
  / `Container_Boundary` become nesting; `Boundary` / `Enterprise_Boundary`
  become groups; `Rel` in every direction variant and `BiRel` (split in two)
  become relationships; `$named` arguments work. Every import is pushed
  through the Structurizr DSL round trip before it loads, so what you get can
  always be saved. Nothing is fetched: `!include` lines are reported, not
  followed. Out of scope for now: sprites and styling macros, deployment
  nodes, dynamic steps, exporting back. (TEA-255)
- **Multi-file workspaces: `!include` is resolved when you open a folder.**
  A root `workspace.dsl` that pulls in `teams/payments.dsl` and
  `teams/identity.dsl` now renders the whole stitched model, so an
  organisation can keep one landscape over models that each team owns in its
  own file. Every element, relationship, group and view remembers which file
  declared it — the inspector shows *Defined in teams/payments.dsl* — and
  parse errors in an included file name that file and line. Saving never
  flattens: the root file keeps its own content plus the `!include` lines,
  and a plain model fragment included from inside `model { }` is written back
  to its own file with just the content it declared. Anything c4hero can't
  route back yet (a file included inside an element or the views block, a
  file with its own `!` directives, or one wrapped in `model { }`) is shown
  read-only and its edits are refused rather than dropped. Cycles, missing
  files and oversized include graphs fail with a clear message instead of a
  hang or a half-loaded model. Includes are relative to the including file;
  URLs, absolute paths and paths that escape the folder are left as-is.
  (TEA-325, phase B)

### Fixed

- **View keys from an imported file no longer break the export.** Structurizr
  allows only letters, digits, `_` and `-` in a view key, and a file carrying
  one with a space in it — as IcePanel's exporter writes — produced DSL no
  other Structurizr tool would load. Keys are now normalised as the file is
  read, so what c4hero stores and what it writes back stay identical and the
  export loads anywhere; the code pane says which key was rewritten and to
  what, rather than doing it silently. A key written to be read — `"Billing
  Context"` — was also the view's label, so the original text is kept as the
  view's title and nothing is renamed on screen. Keys c4hero generates itself
  were already safe and now stay that way by construction. (TEA-166)
- **Save wrote a copy instead of the file you had open.** In a folder
  collection, the top-bar Save button and Ctrl/Cmd+S went through the
  "save as" flow rather than the file the workspace was opened from — on
  Android, where the browser can only download, that produced
  `Workspace (1).dsl` next to the original. Save, Ctrl+S and autosave now
  share one rule: a workspace linked to a file (single file, or folder plus
  filename) is written in place; only an unlinked one asks where to go.
  (TEA-339)
- **A property with an empty value no longer makes the saved file invalid.**
  Structurizr rejects `"key" ""` ("A property value must be specified"), so
  an element or relationship carrying an empty property produced DSL the
  real parser refused. Such entries are now left out on save, the same way
  a trailing backslash is, and an element whose only properties were empty
  no longer gets an empty block. Found by the new generated conformance
  corpus. (TEA-63)
- **Files saved by an older c4hero no longer load with drifted strings.**
  Before v0.3 c4hero wrote JSON-style escapes (`\\` for a backslash, `\t`
  for a tab); since the lexer started mirroring Structurizr, where only `\"`
  and `\n` are escapes, those files read back with doubled backslashes and a
  literal `\t`, and the next autosave could write the misread values back.
  Old files are now recognised by the keyword lines only that serializer
  produced (`status`, `owner`, `location`, `lineStyle`, `interactionStyle`),
  decoded with the old rule, and migrated to Structurizr's format on the
  next save, with a note in the code pane. A file that has `\\` or `\t` in
  a string but no such marker is read by Structurizr's rule and flagged with
  a warning instead of being changed silently. (TEA-167)
- **Saving no longer deletes `!include`, `!const`, `!var`, `!docs` or `!adrs`
  lines.** The parser used to consume every `!` preprocessor directive and
  drop it, so opening a real Structurizr workspace whose model is split across
  files and saving it silently removed the include lines — the same
  data-loss family as the escape-sequence drift. Directives are now kept
  verbatim, in their original block and order, and written back on save.
  Included content is not loaded yet; the code pane says so with a
  "preserved, not resolved" note rather than pretending the model is
  complete. (TEA-325, phase A)
- **The import dialog is readable again on the welcome screen.** Opening
  *Import PlantUML / Mermaid* from the welcome screen drew the dialog with no
  background of its own, so the page behind it — the heading, the recent
  collection rows — showed straight through the panel and its own text. The
  same dialog opened from the app menu was fine, because that variant takes
  its surface from the slide-down panel style. The centred variant now
  carries the same panel background, border and shadow as every other centred
  dialog. (TEA-332)

## [0.6.0] - 2026-09-10

### Added

- **Watch mode: the canvas follows the file on disk.** Disk sync used to be
  one-way — c4hero wrote, nothing read back — so editing the `.dsl` in another
  editor or switching git branches left a stale diagram that the next autosave
  would silently overwrite. Now the open workspace (and its sidecar) is watched
  and reloaded within a couple of seconds of changing, keeping your active
  view, viewport and selection. Check out the PR branch and the diagram is just
  there. Unsaved local edits are never discarded: a conflict bar offers
  *Reload (discard my changes)* or *Keep mine*. Text that doesn't parse, or
  parses to an empty model, is reported and left unapplied; a deleted file
  leaves your work on the canvas with a hint to save. Only visible tabs poll,
  c4hero's own saves never count as changes, and the collection list refreshes
  when the tab regains focus. Toggle it with the *Watch Mode* command;
  default on wherever a file or folder is linked. (TEA-323)
- **The AI model picker now lists what your key can actually use.** With a
  key present, c4hero asks the provider for its current models (Anthropic
  `/v1/models`, OpenAI `/v1/models`, Gemini `/v1beta/models`), keeps the
  chat-capable ones, and shows them — so new releases such as the Claude 5
  family appear without a code change. The list is cached for a day per key
  so settings open instantly and work offline; a *Refresh* control forces a
  re-fetch. No key, a failed fetch, or a cold cache falls back to the curated
  suggestions, never an empty picker, and you can still type any model id.
  Curated default and cheap-draft ids that a provider has retired resolve to
  their same-family successor, so per-task routing keeps working. The fetch
  never blocks chat. (TEA-249)

## [0.5.0] - 2026-09-05

### Added

- **Edit the DSL next to the canvas, live in both directions.** A dockable
  code pane on the right holds the workspace as Structurizr DSL: edit the model
  on the canvas and the text follows, type in the text and the canvas follows.
  A clean parse applies as a single undo entry and carries element positions,
  pins and locks across, so nothing you laid out is lost round-tripping through
  text. Parse errors surface as gutter diagnostics and simply don't apply —
  a half-typed document can never empty your model. Open it with `mod+e`, the
  tool rail, or the command palette. (TEA-252)
- **See what breaks before you delete it.** The inspector and the command
  palette can now answer "what happens if I remove this?" for any element or
  selection: the children that go with it, every relationship that loses an
  endpoint, the elements that depended on it (and what depended on those, a few
  hops out), anything left with nothing attached, and the views that disappear
  because their scope element did. It's a plain graph walk over the model using
  the same cascade rules as the real delete — nothing is estimated, and no AI is
  involved. Select the blast radius on the canvas from there, or go ahead and
  delete through the usual confirmation. (TEA-72)
- **Export the whole workspace as one interactive HTML file.** Every view, laid
  out and rendered as inline SVG, wrapped in a small read-only viewer: view
  tabs, pan and zoom, drill-through, search and an element details panel. The
  file has no dependencies and makes no network requests — its own
  `Content-Security-Policy` forbids them — so it works from disk, in a wiki, as
  a chat attachment or from a years-old build artifact, with or without c4hero.
  Exports are deterministic, so they diff cleanly in review. Find it in the
  Export dialog or the command palette ("Export as interactive HTML"). (TEA-88)
- **Readable, editable element IDs.** Elements used to carry random eight-letter
  ids, which then became the identifiers in exported DSL. New elements now
  derive a `camelCase` id from their name and keep re-deriving it as you rename,
  so the DSL keeps tracking what things are called. Edit the id yourself in the
  inspector and it pins — renames stop touching it — with a sync button to go
  back to deriving. Identifiers that came from imported DSL are pinned from the
  start, because whoever wrote `paymentService = container ...` chose that name.
  Changing an id cascades through every relationship, view, group and deployment
  instance that references it, as a single undo step. Existing workspaces need
  no migration. (TEA-242)

### Fixed

- **The what's-new pill now reaches returning users.** The 0.4.0 announcement
  went out to nobody: no existing user had a dismissed-id stored yet, so every
  one of them looked like a brand-new visitor and was silently seeded instead of
  shown the release. Prior use is now detected from any other `c4hero*` browser
  storage key, and genuinely new visitors are still seeded in silence.
  (TEA-248)

## [0.4.0] - 2026-08-30

### Added

- **Dynamic and deployment views — c4hero now covers the complete C4 view
  set.** Workspaces using `dynamic` views (ordered interaction steps,
  including response messages and repeated steps) and `deployment` views
  (`deploymentEnvironment`, nested `deploymentNode`s, `containerInstance` /
  `softwareSystemInstance`, `infrastructureNode`) parse, render, and
  re-serialize losslessly, verified against the real Structurizr parser in
  CI. Dynamic views number every interaction step on its edge; deployment
  views draw the environment as nested deployment-node boundaries around the
  instances and infrastructure running inside them. Rendering, layout, drag,
  and export are fully wired, and topology can be authored visually (see
  below).
- **Lock a whole view's layout.** One switch in the Auto-arrange menu freezes
  the active view: Auto-arrange and layout-direction changes become no-ops and
  nothing can be dragged — not even by accident. Element locks keep working
  independently underneath, so unlocking the view brings back exactly the
  mixed state you had. The lock shows as a badge on the Auto-arrange button,
  is undoable, and survives reload via the sidecar.
- **Lock a node in place.** Auto-arrange used to be all or nothing: hand-place
  two elements and re-running it threw that work away. Locked nodes now hold
  their exact position through Auto-arrange and layout-direction changes while
  everything else reflows around them, and they can't be dragged by accident.
  Lock from the element panel or the multi-select bar; locked nodes carry a
  small lock marker, and **Unlock all** sits in the Auto-arrange menu. Lock
  state is saved alongside positions and survives a reload. Requested in
  [#108](https://github.com/c4hero/c4hero/issues/108).

- **Author deployment topology visually.** The add panel on a deployment view
  edits the environment's topology: add deployment nodes (top-level or
  nested), infrastructure nodes, and container / software-system instances;
  rename nodes inline; delete anything with its subtree cascading through
  relationships and view membership. Scoped views pick up only instances of
  their system, positions survive topology edits, everything is undoable, and
  the result serializes to DSL the real Structurizr parser accepts.
- **Scoped deployment views say what they hide.** A deployment view scoped to
  a software system only draws subtrees deploying that system — which used to
  make topology edits look like silent no-ops. The topology editor now shows a
  "scoped to …" chip, badges elements the scope filters out, annotates
  out-of-scope options in the instance picker, warns before an add that won't
  appear, and offers a one-click jump to (or creation of) the unscoped view of
  the same environment.
- **What's new in c4hero, in c4hero.** A subtle release-notes pill appears for
  returning users when a build ships announced features; clicking it opens the
  highlights with a link to the full changelog, and dismissing it keeps it
  gone until the next announcement. Off by default for self-hosted and fork
  builds — enable with `VITE_WHATS_NEW=1`.
- **Edit dynamic view steps visually.** The add panel on a dynamic view is now
  a step editor: add interactions between in-scope elements (picking the
  reverse of an existing relationship authors a response step; a brand-new
  pair creates the model relationship too), reorder with the sequence
  renumbering automatically, override per-step descriptions inline, and
  delete steps — membership follows the steps, edits are undoable, and the
  result serializes losslessly.

### Fixed

- **Parallel interaction sequences now number exactly like Structurizr.**
  Brace groups in a dynamic view used to be flattened into one running
  sequence (1, 2, 3, 4); the real parser clones the counter at `{` and
  reverts it at `}`, so branches share a base number and the step after the
  groups reuses it too. c4hero now matches that numbering — verified against
  the Structurizr CLI — and re-serializes the brace groups so the orders
  survive a round-trip instead of silently renumbering.
- **Clicking a numbered step in a dynamic view now highlights it.** Step
  edges carry step-scoped ids, and selection synced by edge id, so the
  emphasis never applied; it now matches on the backing relationship, which
  also highlights every step of that relationship at once.
- The Add Element panel on dynamic and deployment views now explains that
  steps and topology are authored in the DSL, instead of opening as an empty
  dead end.
- **Crowded nodes no longer stack their connections.** Each side of a node now
  offers seven connection points instead of three, so a system with several
  integrations fans them out along its edge rather than routing the fourth
  relationship onto the same pixels as the first. Diagrams with one, two or
  three connections on a side are unchanged. Reported in
  [#108](https://github.com/c4hero/c4hero/issues/108).
- Corrected the documented AI feature set. The 0.3.0 notes and the README both
  described a **From your code** repo scan that proposes elements from a local
  repository. That feature was never shipped — no implementation exists — so the
  claim has been removed from both. It remains a candidate for a future release
  rather than something you can use today.

## [0.3.0] - 2026-07-07

Adds an optional, bring-your-own-key AI assistant. It stays inert until you enter
your own provider key; the key never leaves your browser and requests go directly
to the provider you choose — c4hero never sees your key or your model data.

### Highlights

- **AI assistant (BYOK)** — opt-in, runs entirely against your own key for
  **Anthropic**, **OpenAI**, or **Google Gemini**. Keys are stored only in this
  browser and sent only to the chosen provider. See [PRIVACY.md](PRIVACY.md).

### Added

- **Model health** — an instant, deterministic readout of how complete your model
  is (descriptions, technologies, untyped relationships), with click-to-fix gaps
  and a 100% celebration.
- **Improve my model** — one guided flow that fixes the instant missing-info gaps,
  runs an AI **deep review** (orphans, untyped links, naming/boundary issues), and
  folds in an **interview** that asks about anything it can't infer. The scope lives
  in the Improve button (a split caret), grounding the review/questions on the
  active view or the whole model. Each review fix offers a couple of distinct
  options to pick from — or write your own — and every change applies as you
  approve it (model health climbs live), with a revert ledger to undo any single
  change or all of them.
- **Describe a change** — build or edit the model from a plain-English prompt.
- **Inspector AI** — per-field auto-suggestions for empty descriptions and
  technologies, plus vocabulary-constrained tag suggestions.
- Provider/model settings with sensible balanced-tier defaults and a recommended
  model per provider; optional voice dictation for assistant inputs where the
  browser supports the Web Speech API.

### Changed

- The element inspector and the assistant share one screen slot and never overlap
  — selecting a node closes the assistant, and opening the assistant closes the
  inspector.
- The minimap is now off by default.
- Fit-to-screen now frames group and scope boundaries, not just content.

### Security

- AI is inert until a key is entered; keys live only in `localStorage` and are
  sent only to the chosen provider's API. The hosted CSP restricts `connect-src`
  to those three provider domains, and `Permissions-Policy` allows the microphone
  for the app's own origin only (for dictation).

## [0.2.2] - 2026-07-05

### Fixed

- Overlapping/nested groups: selecting a group fully contained within another group now selects the smaller inner group instead of always selecting the outer one. ([#84](https://github.com/c4hero/c4hero/issues/84))
- Design-system consistency: unified close/delete button sizing across element, relationship, and group inspector panels; aligned technology and tag chip styling in relationship tooltips; replaced a handful of hardcoded colors and blur values that had drifted from their design tokens.

## [0.2.1] - 2026-06-13

### Fixed

- PNG export now uses html-to-image's `toBlob` directly instead of a data-URL fetch, so it's no longer blocked by CSP.
- SVG export inlines computed styles property-by-property so downloaded SVGs render correctly outside the app.

## [0.2.0] - 2026-05-19

Initial public release. c4hero is a local-first browser-based visual editor for C4 architecture diagrams that reads and writes Structurizr DSL. Workspaces stay on your device; nothing is uploaded to a c4hero server.

### Highlights

- **Visual C4 modelling** — design people, software systems, containers, and components across system landscape, system context, container, and component views, with drill-through navigation between view levels.
- **Structurizr DSL round-trip** — parse and serialize the same DSL used by the official Structurizr tools.
- **File workflows** — folder-based collections in Chromium browsers via the File System Access API; single-file open/save fallback in every other browser. Sidecar JSON keeps node positions and viewport state alongside the `.dsl`.
- **Editing UX** — Inspector, Add Element panel, multi-select, search, command palette (`Cmd/Ctrl+K`), and a Highlighter panel that filters by tag, status, technology, or team.
- **Layout** — auto-arrange with dagre, snap-to-grid, smart edge routing, and manual alignment/distribution tools.
- **Export** — deterministic PNG, SVG, and DSL export.
- **Accessibility** — focus-trap dialogs, ARIA-labelled canvas, keyboard shortcuts for common actions, and `prefers-reduced-motion` support.
- **Privacy** — hosted observability is disabled by default in the open source build; the hosted app can enable aggregate Cloudflare Web Analytics and scrubbed Sentry error reports without sending workspace contents.

### Added

- Multi-system container view support, including include-expression parsing for `element.type==...` and `element.parent==...` filters.
- First-class scoped boundaries in deeper C4 views, with per-system boundaries in container views and per-container boundaries in component views.
- Highlighter improvements, including a persistent bottom bar, tag-management dialog polish, and one-click filter restore after view switches.
- Touch/mobile parity for removing elements from views and opening bottom-rail flyouts.

### Changed

- Backspace semantics now separate removing an element from the current view from destructive model deletion, with clearer hints and impact-aware confirmation.
- Multi-select and group workflows now preserve layout more reliably across alignment, dragging, undo, redo, and repeated mutations.
- Test infrastructure now runs against Vitest 4 and updated coverage baselines.

### Fixed

- System context `include *` now follows container relationships correctly.
- Create View is guarded when no valid scope exists.
- Canvas interactions no longer trigger browser-back navigation on Backspace in non-text contexts.
- Boundary-node E2E selectors now match the per-scope ID format.

[0.10.0]: https://github.com/c4hero/c4hero/releases/tag/v0.10.0
[0.9.0]: https://github.com/c4hero/c4hero/releases/tag/v0.9.0
[0.8.0]: https://github.com/c4hero/c4hero/releases/tag/v0.8.0
[0.7.0]: https://github.com/c4hero/c4hero/releases/tag/v0.7.0
[0.6.0]: https://github.com/c4hero/c4hero/releases/tag/v0.6.0
[0.5.0]: https://github.com/c4hero/c4hero/releases/tag/v0.5.0
[0.4.0]: https://github.com/c4hero/c4hero/releases/tag/v0.4.0
[0.3.0]: https://github.com/c4hero/c4hero/releases/tag/v0.3.0
[0.2.2]: https://github.com/c4hero/c4hero/releases/tag/v0.2.2
[0.2.1]: https://github.com/c4hero/c4hero/releases/tag/v0.2.1
[0.2.0]: https://github.com/c4hero/c4hero/releases/tag/v0.2.0
