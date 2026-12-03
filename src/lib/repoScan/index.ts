import type { ManifestFact, RepoTree, ScanLimits, ScanResult } from './types'
import { DEFAULT_SCAN_LIMITS } from './types'
import { collectManifests } from './walk'
import { MANIFEST_READERS } from './readers'
import { proposeFromFacts } from './propose'

// Repository scan (TEA-165): file tree → manifest facts → a container-level
// proposal. No AI, no network, no store: the same code runs in the browser
// (directoryHandleTree) and under Node (nodeFsTree). The UI turns a proposal
// into an EditPlan; drift watch and the CLI read the facts.

export * from './types'
export { CODE_PATH_PROPERTY } from './codePath'
export { memoryTree, directoryHandleTree, nodeFsTree, type NodeFsLike } from './trees'
export { compileGitignore, IGNORED_DIRS } from './walk'
export { MANIFEST_READERS } from './readers'
export { proposeFromFacts } from './propose'
export { matchProposal, systemCandidates, normalizeName, type MatchedProposal, type MatchedElement, type MatchedRelationship, type SystemTarget, type ExistingRef } from './match'

export async function scanRepository(tree: RepoTree, limits: Partial<ScanLimits> = {}): Promise<ScanResult> {
  const { manifests, report } = await collectManifests(tree, MANIFEST_READERS, { ...DEFAULT_SCAN_LIMITS, ...limits })
  const facts: ManifestFact[] = []
  for (const m of manifests) {
    try {
      facts.push(...m.reader.read(m.path, m.text))
    } catch {
      report.skippedCounts.unparsable = (report.skippedCounts.unparsable ?? 0) + 1
      report.skipped.push({ path: m.path, reason: 'unparsable' })
    }
  }
  return { report, facts, proposal: proposeFromFacts(facts, tree.name) }
}
