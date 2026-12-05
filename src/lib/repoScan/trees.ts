import type { RepoEntry, RepoFile, RepoTree } from './types'

// RepoTree adapters: in-memory (tests, fixtures), the browser's File System
// Access API directory handle, and Node's fs/promises (the CLI and drift
// watch). The Node adapter takes the fs module as an argument, so this file
// has no Node import and stays safe to bundle for the browser.

/** Split a repo-relative path into segments, refusing anything that could
 *  escape the root. */
export function pathSegments(path: string): string[] {
  const parts = path.split('/').filter((p) => p !== '' && p !== '.')
  if (parts.some((p) => p === '..')) throw new Error(`path escapes the repository: ${path}`)
  return parts
}

/** A tree from a `{ 'apps/web/package.json': '…' }` map. Directories are
 *  implied by the paths. */
export function memoryTree(name: string, files: Record<string, string>): RepoTree {
  const normalized = new Map<string, string>()
  for (const [p, text] of Object.entries(files)) normalized.set(pathSegments(p).join('/'), text)
  return {
    name,
    async list(dir) {
      const prefix = pathSegments(dir).join('/')
      const out = new Map<string, RepoEntry>()
      for (const p of normalized.keys()) {
        if (prefix && !p.startsWith(`${prefix}/`)) continue
        const rest = prefix ? p.slice(prefix.length + 1) : p
        const [head, ...tail] = rest.split('/')
        if (!out.has(head)) out.set(head, { name: head, kind: tail.length ? 'dir' : 'file' })
      }
      return [...out.values()]
    },
    async read(path, maxBytes) {
      const text = normalized.get(pathSegments(path).join('/'))
      if (text === undefined) throw new Error(`no such file: ${path}`)
      const size = new TextEncoder().encode(text).length
      return size > maxBytes ? { size } : { size, text }
    },
  }
}

/** A tree over a directory the user picked with `showDirectoryPicker`. Only
 *  reads: nothing is ever written through this adapter. */
export function directoryHandleTree(root: FileSystemDirectoryHandle): RepoTree {
  const dirs = new Map<string, FileSystemDirectoryHandle>([['', root]])
  async function dirHandle(path: string): Promise<FileSystemDirectoryHandle> {
    const parts = pathSegments(path)
    const key = parts.join('/')
    const cached = dirs.get(key)
    if (cached) return cached
    const parent = await dirHandle(parts.slice(0, -1).join('/'))
    const h = await parent.getDirectoryHandle(parts[parts.length - 1])
    dirs.set(key, h)
    return h
  }
  return {
    name: root.name,
    async list(dir) {
      const h = await dirHandle(dir)
      const out: RepoEntry[] = []
      for await (const entry of (h as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        out.push({ name: entry.name, kind: entry.kind === 'directory' ? 'dir' : 'file' })
      }
      return out
    },
    async read(path, maxBytes): Promise<RepoFile> {
      const parts = pathSegments(path)
      const parent = await dirHandle(parts.slice(0, -1).join('/'))
      const file = await (await parent.getFileHandle(parts[parts.length - 1])).getFile()
      if (file.size > maxBytes) return { size: file.size }
      return { size: file.size, text: await file.text() }
    },
  }
}

/** The subset of `node:fs/promises` the Node adapter uses. */
export interface NodeFsLike {
  readdir(path: string, options: { withFileTypes: true }): Promise<{ name: string; isDirectory(): boolean; isFile(): boolean }[]>
  stat(path: string): Promise<{ size: number }>
  readFile(path: string, encoding: 'utf8'): Promise<string>
}

/** A tree over a local directory under Node: `nodeFsTree(fs, '/abs/repo', 'repo')`
 *  with `fs` from `node:fs/promises`. Symlinks are neither followed nor read. */
export function nodeFsTree(fs: NodeFsLike, rootDir: string, name: string): RepoTree {
  const abs = (path: string) => [rootDir.replace(/\/+$/, ''), ...pathSegments(path)].join('/')
  return {
    name,
    async list(dir) {
      const entries = await fs.readdir(abs(dir), { withFileTypes: true })
      return entries
        .filter((e) => e.isDirectory() || e.isFile())
        .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' as const : 'file' as const }))
    },
    async read(path, maxBytes) {
      const { size } = await fs.stat(abs(path))
      if (size > maxBytes) return { size }
      // Drop a byte-order mark, as the browser's File.text() does.
      return { size, text: (await fs.readFile(abs(path), 'utf8')).replace(/^\uFEFF/, '') }
    },
  }
}
