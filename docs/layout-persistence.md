# Layout persistence

The `.c4hero.json` sidecar is a saved record of layout, not just a projection
of the diagrams currently visible in the editor. A model edit, unresolved
include, or change to generated views can temporarily hide saved content.
Absence alone must not delete that content on the next save.

## Rules

- `applySidecar` retains the loaded layout in `Workspace.savedLayout` and
  matches entries by their recorded view identity. Authored keys identify
  named views; unnamed views use their type and scope (including deployment
  environment). The parser's original, pre-normalization key is an alias.
  Each identity records the complete saved view membership, including nodes
  with no pinned position. Within a shared identity, element overlap must pick a unique best match
  from both sides. Unmatched entries are parked outside live view keys so
  the next save cannot overwrite or merge them into another view's layout.
- `extractSidecar` merges current layout into that record at element granularity.
  Live elements and view locks are authoritative; absent elements and views
  retain their saved entries. Extraction does not mutate either input.
- Code-pane reparsing uses the same extract/apply boundary. Undo snapshots and
  crash recovery carry the retained record with the workspace. Exact retained
  element IDs take precedence over the in-session name fallback.
- Reintroducing a hidden element through the UI restores its retained position
  and locks, including dynamic steps, context relationship creation/reconnection,
  and deployment topology refresh. Explicit removal clears that record so it
  is not resurrected.
- Retained element IDs remain reserved. Manual renames that collide are rejected;
  generated IDs choose an unused suffix. Scope renames also check live and
  retained view keys before changing anything.
- Explicit UI deletion removes the affected saved entries. ID renaming updates
  retained entries as well as live view references. Resetting layout clears live
  unlocked positions, while locks and unrelated retained entries survive.
- Save paths write an empty layout when necessary. Skipping a write after a
  reset would leave old positions on disk and restore them at the next open.
  A workspace with no layout may therefore have an empty sidecar. A failed or
  cancelled DSL save must stop before writing its sidecar or included files.
  Each destination stands alone: a failed root write suppresses that
  destination's sidecar and fragments, not the other destination's writes.
- Authoring a view in a workspace that has none makes the generated views
  explicit first (`materializeAutoViews`). `generateDefaultViews` only runs on
  a workspace with no views at all, so writing a single authored view into a
  view-less DSL would delete every generated diagram at the next parse.
  Structurizr's implicit-views convention is all-or-nothing.

The sidecar's `views` map also carries each view's Zoom layout (`zoomLayout`:
direction, hidden ids and card positions Zoom places inside a view) and its
view-level `locked` flag. The `elements` and `relationships` maps (`status`,
`owner`, `lineStyle`) are read only to migrate files written before those
fields moved into the DSL; `extractSidecar` no longer writes them.

The sidecar stays at version 1. Each saved view entry gains an optional `view`
object containing `type`, scope fields, the complete `elementIds` membership
and `key` for named views or a generated key written before a header description.
Existing files need no migration: entries without identity use exact key or
the parser's original-key alias and gain identity on the next save. Identities
saved without membership still use positioned elements as their evidence.
Saving adds full membership so sparse positions and lock-only entries can
follow distinguishable siblings. Malformed
identity is treated as absent without rejecting the layout. This change does
not rewrite DSL view keys.

## Placing elements without a position

`applyAutoLayout` (`src/lib/canvasLayout.ts`) treats every element with a
saved x/y as fixed. Positions computed when a view is first shown are written
back by `syncAutoLayoutPositions` (a derivation, not an edit), so in a session
every element on screen is fixed and only elements that arrive later are
placed. One rule places them: a new element goes where a fresh dagre layout
puts it relative to its nearest placed neighbour (or nearest placed element,
if no neighbour is placed), shifted to the closest free spot when that one is
taken. A spot is free when the card clears every other card and every
boundary or group it is not in, and the boxes it is in, grown to hold it,
clear every other box and card. Elements are placed nearest-first, so a batch
of new ones (a rule adding members, a re-arrange around locked elements)
grows outward from what is already there. Giving elements no position is the
whole API for placing them. Auto-arrange clears unlocked positions, so it lays
the view out afresh. Fixture checks live in `src/lib/layoutQuality.test.ts`.

## Boundary of this fix

Keyless views still derive their keys from scope and declaration order, but
recorded identity lets distinguishable layouts follow their views when those
keys change. A tie declines rather than selecting an owner by key or order.
For an unchanged number of indistinguishable views and entries, existing keys
remain the only correspondence: reordering two views of the same type, scope
and elements can still swap their layouts. Explicit, unique DSL view keys
resolve this limitation. Legacy entries cannot recover identity from a key
that was already renumbered before their first save with this version.

Generated diagrams are still hidden when a DSL authored elsewhere declares
explicit views. Their retained layout remains in the sidecar, including
element entries that the current diagram cannot display.

Entries removed through DSL edits are retained because the application cannot
distinguish intentional removal from temporary absence. When that recovery
window is no longer useful, **Clean Up Orphaned View Layout** in the command
palette lists every retained view key that is not currently in the DSL and,
after confirmation, permanently removes those entries. Cleanup is undoable and
does not touch layout belonging to a current view.

## Regression coverage

`src/lib/layout-preservation.test.ts` exercises the store, DSL parser/serializer,
and sidecar together through repeated save/reopen cycles. It covers all three
reported failure modes, missing elements, recovery, intentional deletion/reset,
ID renaming, duplication, locks, undo/redo, and workspace isolation.
`src/lib/layoutIdentity.test.ts` covers two-sided ambiguity, authored identities,
scope separation, normalized-key aliases and legacy fallback. The explicitly
indistinguishable reorder remains asserted as a known limitation.
Restoration regressions also cover dynamic/context/deployment UI paths and
same-name elements with distinct retained IDs through undo/redo and save/reopen.
`src/lib/workspaceSave.test.ts` checks the actual JSON passed to file/folder
writers, including clearing the last layout without reopening first.

For browser validation against the production build, run `npm run build`, then
`npx playwright test --config playwright.preview.config.ts`. The preview
checks cover dynamic/context/deployment restoration, keyless view identity, same-name collisions,
reset, undo/redo, and saves/reopens. They use native Chromium file handles in
its origin-private filesystem, with only the directory chooser substituted.
Reopening clears application state and crash recovery before reading the saved
DSL and sidecar again. Native OS picker dialogs are not exercised.
