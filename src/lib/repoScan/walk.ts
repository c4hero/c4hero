import type { ManifestReader, RepoTree, ScanLimits, ScanReport, SkipReason } from './types'
import { CAP_REASONS } from './types'

// The bounded walk: breadth-first from the root, skipping folders that never
// hold architecture (dependencies, build output, VCS metadata), honouring the
// root .gitignore, and bounded by the depth / entry / manifest / byte caps.
// Only manifests a reader claims are opened; nothing else is read.
//
// The report counts as skipped only what the walk actually passed over: a
// folder it did not enter or a manifest it did not read. Files no reader
// claims are never counted, whatever stopped the walk.

/** Folder names skipped wherever they appear. Hidden folders (`.git`,
 *  `.github`, `.venv`, …) are skipped too, by the leading dot. `env` is not
 *  here: it is also an ordinary package name (`packages/env`), so a Python
 *  virtualenv is recognised by its marker file instead (VENV_MARKER). */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([
  'node_modules', 'bower_components', 'jspm_packages', 'vendor',
  'dist', 'build', 'out', 'target', 'bin', 'obj', 'coverage', 'tmp', 'temp',
  'venv', '__pycache__', 'site-packages',
  '__fixtures__', 'fixtures', 'testdata', '__mocks__', '__snapshots__',
])

/** The file every Python virtualenv has at its top, whatever the folder is called. */
export const VENV_MARKER = 'pyvenv.cfg'

/** Most skipped paths kept for the report (totals are always exact). */
export const MAX_SKIPPED_LISTED = 200

export interface ReadManifest { path: string; reader: ManifestReader; text: string }

/** A gitignore subset good enough for the root `.gitignore`: comments, blank
 *  lines, `*` / `**` / `?` globs, a trailing `/` for directories, a leading
 *  or inner `/` to anchor at the root. Negations (`!x`) are not supported and
 *  are ignored — the scan errs on the side of reading less. */
export function compileGitignore(text: string): (path: string, isDir: boolean) => boolean {
  const rules: { re: RegExp; dirOnly: boolean }[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('!')) continue
    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.replace(/\/+$/, '')
    const anchored = line.includes('/')
    line = line.replace(/^\//, '')
    if (!line) continue
    let src = ''
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '*' && line[i + 1] === '*') {
        // `**/` = any number of leading dirs; a trailing `**` = everything inside.
        if (line[i + 2] === '/') { src += '(?:.*/)?'; i += 2 } else { src += '.*'; i += 1 }
      } else if (ch === '*') src += '[^/]*'
      else if (ch === '?') src += '[^/]'
      else src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
    rules.push({ re: new RegExp(anchored ? `^${src}$` : `(?:^|/)${src}$`), dirOnly })
  }
  return (path, isDir) => rules.some((r) => (!r.dirOnly || isDir) && r.re.test(path))
}

/** Walk the tree and read every manifest some reader claims, within limits.
 *  Deterministic: entries are visited in sorted order. */
export async function collectManifests(
  tree: RepoTree,
  readers: readonly ManifestReader[],
  limits: ScanLimits,
): Promise<{ manifests: ReadManifest[]; report: ScanReport }> {
  const report: ScanReport = {
    root: tree.name, dirsVisited: 0, entriesSeen: 0, bytesRead: 0,
    manifests: [], skipped: [], skippedCounts: {}, limits, capped: false,
  }
  const skip = (path: string, reason: SkipReason) => {
    report.skippedCounts[reason] = (report.skippedCounts[reason] ?? 0) + 1
    if (report.skipped.length < MAX_SKIPPED_LISTED) report.skipped.push({ path, reason })
    if (CAP_REASONS.includes(reason)) report.capped = true
  }
  const manifests: ReadManifest[] = []

  let ignoredByGit: (path: string, isDir: boolean) => boolean = () => false
  try {
    const gi = await tree.read('.gitignore', limits.maxFileBytes)
    if (gi.text !== undefined) ignoredByGit = compileGitignore(gi.text)
  } catch { /* no .gitignore */ }

  const queue: { dir: string; depth: number }[] = [{ dir: '', depth: 0 }]
  // Only the entry cap ends the walk. Past the manifest cap or the byte budget
  // it carries on listing (cheap, and bounded by the entry cap) so it can still
  // read a manifest that fits and report exactly the ones it could not.
  let stopped: 'entry-cap' | null = null
  while (queue.length) {
    const { dir, depth } = queue.shift()!
    if (stopped) { skip(dir || '.', stopped); continue }
    let entries
    try {
      entries = await tree.list(dir)
    } catch {
      skip(dir || '.', 'unreadable')
      continue
    }
    if (dir && entries.some((e) => e.kind === 'file' && e.name === VENV_MARKER)) { skip(dir, 'ignored'); continue }
    report.dirsVisited++
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (!stopped && report.entriesSeen >= limits.maxEntries) stopped = 'entry-cap'
      if (!stopped) report.entriesSeen++
      if (entry.kind === 'dir') {
        const why: SkipReason | null = entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name) ? 'ignored'
          : ignoredByGit(path, true) ? 'gitignored'
          : depth + 1 > limits.maxDepth ? 'depth'
          : null
        // Past the entry cap, a folder counts only if it would have been walked.
        if (stopped) { if (!why) skip(path, stopped); continue }
        if (why) { skip(path, why); continue }
        queue.push({ dir: path, depth: depth + 1 })
        continue
      }
      const reader = readers.find((r) => r.matches(entry.name))
      if (!reader) continue
      if (ignoredByGit(path, false)) { if (!stopped) skip(path, 'gitignored'); continue }
      if (stopped) { skip(path, stopped); continue }
      if (manifests.length >= limits.maxManifests) { skip(path, 'manifest-cap'); continue }
      let file
      try {
        file = await tree.read(path, limits.maxFileBytes)
      } catch {
        skip(path, 'unreadable')
        continue
      }
      if (file.text === undefined) { skip(path, 'too-large'); continue }
      // Over the budget: pass this one over; a smaller manifest may still fit.
      if (report.bytesRead + file.size > limits.maxTotalBytes) { skip(path, 'byte-budget'); continue }
      report.bytesRead += file.size
      report.manifests.push({ path, reader: reader.id, bytes: file.size })
      manifests.push({ path, reader, text: file.text })
    }
  }
  return { manifests, report }
}
