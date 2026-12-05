/** Test double: a read-only, nested FileSystemDirectoryHandle over a
 *  `{ 'a/b.txt': '…' }` map — what `showDirectoryPicker` resolves to. */
export function fakeDirectoryHandle(name: string, files: Record<string, string>): FileSystemDirectoryHandle {
  interface Dir { dirs: Map<string, Dir>; files: Map<string, string> }
  const root: Dir = { dirs: new Map(), files: new Map() }
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/')
    let d = root
    for (const seg of parts.slice(0, -1)) {
      let next = d.dirs.get(seg)
      if (!next) { next = { dirs: new Map(), files: new Map() }; d.dirs.set(seg, next) }
      d = next
    }
    d.files.set(parts[parts.length - 1], text)
  }
  const notFound = () => new DOMException('Not found', 'NotFoundError')
  const fileHandle = (n: string, text: string) => ({ kind: 'file', name: n, getFile: async () => new File([text], n) })
  const dirHandle = (n: string, d: Dir): unknown => ({
    kind: 'directory',
    name: n,
    async *values() {
      for (const [k, v] of d.dirs) yield dirHandle(k, v)
      for (const [k, v] of d.files) yield fileHandle(k, v)
    },
    getDirectoryHandle: async (k: string) => { const v = d.dirs.get(k); if (!v) throw notFound(); return dirHandle(k, v) },
    getFileHandle: async (k: string) => { const v = d.files.get(k); if (v === undefined) throw notFound(); return fileHandle(k, v) },
  })
  return dirHandle(name, root) as FileSystemDirectoryHandle
}
