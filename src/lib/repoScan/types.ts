// Shared vocabulary for the repository scan (TEA-165). This module tree has no
// UI, store or AI imports: it runs in the browser (File System Access API) and
// under Node (the CLI, drift watch) against the same small RepoTree interface.

// ─── The file tree the scan reads ────────────────────────────────────

export interface RepoEntry {
  name: string
  kind: 'file' | 'dir'
}

/** A file the walker asked for. `text` is absent when the file is larger than
 *  the byte limit the caller passed — the scan reports it instead of reading. */
export interface RepoFile {
  size: number
  text?: string
}

/** The minimal read-only view of a repository the scan needs. Paths are
 *  repo-relative, `/`-separated, without a leading `./`; `''` is the root. */
export interface RepoTree {
  /** Display name of the root folder (used to name the software system). */
  readonly name: string
  /** Entries of a directory. Order does not matter; the walker sorts. */
  list(dir: string): Promise<RepoEntry[]>
  /** Read a file as UTF-8 text, unless it is bigger than `maxBytes`. */
  read(path: string, maxBytes: number): Promise<RepoFile>
}

// ─── Bounds and the report of what was (and wasn't) read ─────────────

export interface ScanLimits {
  /** Deepest directory level walked (the root is depth 0). */
  maxDepth: number
  /** Directory entries examined before the walk stops. */
  maxEntries: number
  /** Manifests read before the walk stops. */
  maxManifests: number
  /** Largest single manifest read, in bytes. */
  maxFileBytes: number
  /** Total manifest bytes read across the scan. */
  maxTotalBytes: number
}

export const DEFAULT_SCAN_LIMITS: ScanLimits = {
  maxDepth: 6,
  maxEntries: 20_000,
  maxManifests: 300,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 8 * 1024 * 1024,
}

export type SkipReason =
  | 'ignored'      // a built-in ignore (node_modules, .git, dist, …)
  | 'gitignored'   // matched the root .gitignore
  | 'depth'        // below maxDepth
  | 'entry-cap'    // maxEntries reached
  | 'manifest-cap' // maxManifests reached
  | 'too-large'    // over maxFileBytes
  | 'byte-budget'  // maxTotalBytes reached
  | 'unreadable'   // the tree threw while listing or reading
  | 'unparsable'   // a manifest the reader could not make sense of

export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  ignored: 'built-in ignore',
  gitignored: '.gitignore',
  depth: 'too deep',
  'entry-cap': 'entry limit',
  'manifest-cap': 'manifest limit',
  'too-large': 'too large',
  'byte-budget': 'byte budget',
  unreadable: 'unreadable',
  unparsable: 'unparsable',
}

/** Caps that stop the walk early. A skip for any other reason is routine. */
export const CAP_REASONS: readonly SkipReason[] = ['depth', 'entry-cap', 'manifest-cap', 'too-large', 'byte-budget']

export interface SkippedItem { path: string; reason: SkipReason }

export interface ManifestRead { path: string; reader: string; bytes: number }

export interface ScanReport {
  root: string
  dirsVisited: number
  entriesSeen: number
  bytesRead: number
  manifests: ManifestRead[]
  /** Up to MAX_SKIPPED_LISTED items, in walk order; `skippedCounts` has the totals. */
  skipped: SkippedItem[]
  skippedCounts: Partial<Record<SkipReason, number>>
  limits: ScanLimits
  /** True when any cap (not a routine ignore) left something unread. */
  capped: boolean
}

// ─── Facts: what the manifests say, before any modelling decision ────

export type Ecosystem = 'node' | 'go' | 'rust' | 'python' | 'java' | 'dotnet' | 'docker'

/** A buildable package / deployable unit declared by a manifest. */
export interface UnitFact {
  kind: 'unit'
  /** Manifest path the fact came from. */
  source: string
  /** Directory of the unit, repo-relative (`''` for the root). */
  dir: string
  ecosystem: Ecosystem
  /** Name as the manifest declares it (npm scope stripped), if any. */
  name?: string
  /** The identifier other manifests use to depend on this unit (npm name,
   *  Go module path, Maven groupId:artifactId, Gradle project path, …). */
  packageName?: string
  description?: string
  language?: string
  frameworks: string[]
  /** Runtime dependencies, in the ecosystem's own naming. Dev/test-only
   *  dependencies are left out on purpose — they are not architecture. */
  dependencies: string[]
  /** Other manifests this one points at directly (a csproj ProjectReference,
   *  a Go `replace … => ../x`), as repo-relative manifest paths or dirs. */
  localRefs: string[]
  /** true: the manifest says it runs (a start script, a web SDK, a binary
   *  target). false: it says it is a library. undefined: it doesn't say. */
  deployable?: boolean
  /** `deployable` is only a default for a folder with no other manifest of
   *  this ecosystem (a lone requirements.txt); a stronger manifest beside it
   *  decides instead. */
  weak?: boolean
}

/** A manifest that only groups other units (npm/pnpm workspaces, a Cargo or
 *  Go workspace, a Maven aggregator POM, a Gradle settings file). Its
 *  directory is not a unit of its own unless another manifest says so. */
export interface WorkspaceRootFact {
  kind: 'workspaceRoot'
  source: string
  dir: string
  ecosystem: Ecosystem
}

export interface DockerfileFact {
  kind: 'dockerfile'
  source: string
  dir: string
  /** Base image of the final stage (the runtime), tag stripped. */
  baseImage?: string
}

export interface ComposeServiceFact {
  kind: 'composeService'
  source: string
  name: string
  image?: string
  /** Build context, repo-relative. */
  buildDir?: string
  dependsOn: string[]
}

export type ManifestFact = UnitFact | WorkspaceRootFact | DockerfileFact | ComposeServiceFact

/** One reader per manifest kind. Adding a kind = adding one of these to the
 *  registry in readers/index.ts; nothing else changes. Readers are pure: text
 *  in, facts out. They throw (or return []) on text they can't use. */
export interface ManifestReader {
  /** Short id shown in the scan report, e.g. `package.json`. */
  id: string
  matches(fileName: string): boolean
  read(path: string, text: string): ManifestFact[]
}

// ─── Proposals: the container-level model the facts suggest ──────────

export type ProposedKind = 'container' | 'datastore' | 'queue' | 'external'

export interface ProposedElement {
  /** Stable within one scan; used for selection and relationship endpoints. */
  key: string
  kind: ProposedKind
  name: string
  technology?: string
  description?: string
  /** Code location (repo-relative directory, `.` for the root). Recorded as
   *  the `c4hero.path` property so drift watch can find it again. */
  path?: string
  /** Extra tags beyond the structural ones (`Database`, `Queue`). */
  tags: string[]
  /** Manifest paths that produced this element. */
  evidence: string[]
  /** Why the element is not suggested, or other context for the reviewer. */
  note?: string
  /** Pre-selected in the review. Libraries and developer tools are not. */
  suggested: boolean
  /** Other names an existing model element might use for this one. */
  aliases: string[]
}

export interface ProposedRelationship {
  key: string
  sourceKey: string
  destinationKey: string
  description: string
  technology?: string
  evidence: string[]
}

export interface ScanProposal {
  /** Name for the software system that holds the containers (the repo). */
  systemName: string
  elements: ProposedElement[]
  relationships: ProposedRelationship[]
}

export interface ScanResult {
  report: ScanReport
  facts: ManifestFact[]
  proposal: ScanProposal
}
