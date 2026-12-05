// Repo-relative path helpers. Paths are `/`-separated with no leading `./`;
// `''` is the repository root.

export function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i)
}

export function baseName(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? path : path.slice(i + 1)
}

/** Resolve `rel` (which may use `./`, `../`, or `\`) against directory
 *  `from`. Returns null when it would leave the repository or is absolute. */
export function resolvePath(from: string, rel: string): string | null {
  const r = rel.trim().replace(/\\/g, '/')
  if (!r || r.startsWith('/') || /^[A-Za-z]:/.test(r) || /^[a-z]+:\/\//i.test(r)) return null
  const out = from ? from.split('/') : []
  for (const seg of r.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') { if (!out.length) return null; out.pop(); continue }
    out.push(seg)
  }
  return out.join('/')
}

/** How a directory is shown and recorded as a code location: `.` for the root. */
export function displayDir(dir: string): string {
  return dir || '.'
}
