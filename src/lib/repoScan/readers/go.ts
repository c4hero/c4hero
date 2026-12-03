import type { ManifestReader } from '../types'
import { dirOf, resolvePath } from '../paths'
import { detectFrameworks } from '../catalog'

function stripComment(line: string): { text: string; indirect: boolean } {
  const i = line.indexOf('//')
  return i < 0 ? { text: line.trim(), indirect: false } : { text: line.slice(0, i).trim(), indirect: /\bindirect\b/.test(line.slice(i)) }
}

export const goModReader: ManifestReader = {
  id: 'go.mod',
  matches: (f) => f === 'go.mod',
  read(path, text) {
    const dir = dirOf(path)
    let module: string | undefined
    const deps: string[] = []
    const localRefs: string[] = []
    let block: 'require' | 'replace' | null = null
    for (const raw of text.split(/\r?\n/)) {
      const { text: line, indirect } = stripComment(raw)
      if (!line) continue
      if (block) {
        if (line === ')') { block = null; continue }
        handle(block, line, indirect)
        continue
      }
      const m = /^(module|require|replace)\s*(.*)$/.exec(line)
      if (!m) continue
      if (m[1] === 'module') { module = m[2].replace(/^"|"$/g, '').trim(); continue }
      if (m[2] === '(') { block = m[1] as 'require' | 'replace'; continue }
      handle(m[1] as 'require' | 'replace', m[2], indirect)
    }
    function handle(kind: 'require' | 'replace', line: string, indirect: boolean) {
      if (kind === 'require') {
        // Indirect requirements are transitive — not this module's own choice.
        const mod = line.split(/\s+/)[0]
        if (mod && !indirect) deps.push(mod)
        return
      }
      // `example.com/x => ../x` points at a sibling module in this repo.
      const target = line.split('=>')[1]?.trim().split(/\s+/)[0]
      if (target && (target.startsWith('./') || target.startsWith('../'))) {
        const resolved = resolvePath(dir, target)
        if (resolved !== null) localRefs.push(resolved)
      }
    }
    if (!module) return []
    return [{
      kind: 'unit', source: path, dir, ecosystem: 'go',
      name: module.split('/').filter((s) => !/^v\d+$/.test(s)).pop(),
      packageName: module,
      language: 'Go',
      frameworks: detectFrameworks('go', deps),
      dependencies: deps,
      localRefs,
      // Whether it builds a binary lives in the source (`package main`).
      deployable: undefined,
    }]
  },
}

export const goWorkReader: ManifestReader = {
  id: 'go.work',
  matches: (f) => f === 'go.work',
  read: (path) => [{ kind: 'workspaceRoot', source: path, dir: dirOf(path), ecosystem: 'go' }],
}
