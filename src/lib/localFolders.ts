// Collections served by the dev or preview server from folders named in
// C4HERO_FOLDER (see plugins/localFolders.ts). Each one is wrapped in objects
// shaped like File System Access handles, so folderIO and everything above it
// treat it exactly like a folder the user picked — and it works in browsers
// without the File System Access API.

const API = '/__c4hero/local'

/** Marks handles made here, so callers can tell them from real ones. */
const LOCAL = Symbol('c4hero.localFolder')

type Kind = 'file' | 'directory'

function encodePath(parts: readonly string[]): string {
  return parts.map(encodeURIComponent).join('/')
}

function notFound(name: string): DOMException {
  return new DOMException(`${name} was not found`, 'NotFoundError')
}

function typeMismatch(name: string): DOMException {
  return new DOMException(`${name} is not the expected kind of entry`, 'TypeMismatchError')
}

async function failure(res: Response, what: string): Promise<Error> {
  let message = `${what} failed (${res.status})`
  try {
    const body: unknown = await res.json()
    if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
      message = `${what} failed: ${body.error}`
    }
  } catch {
    // Not JSON — keep the status message
  }
  if (res.status === 404) return new DOMException(message, 'NotFoundError')
  if (res.status === 409) return new DOMException(message, 'TypeMismatchError')
  if (res.status === 403) return new DOMException(message, 'NotAllowedError')
  return new Error(message)
}

async function call(parts: readonly string[], op: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API}/${encodePath(parts)}?op=${op}`, { cache: 'no-store', ...init })
}

async function stat(parts: readonly string[]): Promise<{ kind: Kind; size: number; mtimeMs: number } | null> {
  const res = await call(parts, 'stat')
  if (res.status === 404) return null
  if (!res.ok) throw await failure(res, 'stat')
  return (await res.json()) as { kind: Kind; size: number; mtimeMs: number }
}

async function writeFile(parts: readonly string[], body: BodyInit): Promise<void> {
  const res = await call(parts, 'write', { method: 'PUT', body })
  if (!res.ok) throw await failure(res, `write ${parts.join('/')}`)
}

abstract class LocalHandle {
  readonly [LOCAL] = true
  abstract readonly kind: Kind
  /** Path from the server root: the collection name, then the path inside it. */
  readonly parts: readonly string[]
  readonly name: string

  constructor(parts: readonly string[]) {
    this.parts = parts
    this.name = parts[parts.length - 1]
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return other instanceof LocalHandle && other.kind === this.kind && other.parts.join('/') === this.parts.join('/')
  }

  // The server already decided what may be read and written.
  async queryPermission(): Promise<PermissionState> {
    return 'granted'
  }

  async requestPermission(): Promise<PermissionState> {
    return 'granted'
  }
}

function isWriteParams(data: BlobPart | { type: 'write'; data: BlobPart }): data is { type: 'write'; data: BlobPart } {
  return typeof data === 'object' && !(data instanceof Blob) && !ArrayBuffer.isView(data) && !(data instanceof ArrayBuffer) && 'type' in data
}

/** Collects what is written and sends it in one request on close(), the way
 *  a File System Access writable only lands on close. */
class LocalWritable {
  private readonly chunks: BlobPart[] = []
  private readonly parts: readonly string[]

  constructor(parts: readonly string[]) {
    this.parts = parts
  }

  async write(data: BlobPart | { type: 'write'; data: BlobPart }): Promise<void> {
    this.chunks.push(isWriteParams(data) ? data.data : data)
  }

  async close(): Promise<void> {
    // Send bytes, not the Blob: the same bytes whatever Blob class made them.
    await writeFile(this.parts, await new Blob(this.chunks).arrayBuffer())
  }

  async abort(): Promise<void> {
    this.chunks.length = 0
  }
}

class LocalFileHandle extends LocalHandle {
  readonly kind = 'file' as const

  async getFile(): Promise<File> {
    const res = await call(this.parts, 'read')
    if (!res.ok) throw await failure(res, `read ${this.parts.join('/')}`)
    const mtime = Number(res.headers.get('X-C4hero-Mtime'))
    return new File([await res.arrayBuffer()], this.name, {
      lastModified: Number.isFinite(mtime) ? mtime : Date.now(),
    })
  }

  async createWritable(): Promise<LocalWritable> {
    return new LocalWritable(this.parts)
  }
}

class LocalDirectoryHandle extends LocalHandle {
  readonly kind = 'directory' as const

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<LocalFileHandle> {
    const parts = [...this.parts, name]
    const st = await stat(parts)
    if (st?.kind === 'directory') throw typeMismatch(name)
    if (!st) {
      if (!options?.create) throw notFound(name)
      await writeFile(parts, '')
    }
    return new LocalFileHandle(parts)
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<LocalDirectoryHandle> {
    const parts = [...this.parts, name]
    const st = await stat(parts)
    if (st?.kind === 'file') throw typeMismatch(name)
    if (!st) {
      if (!options?.create) throw notFound(name)
      const res = await call(parts, 'mkdir', { method: 'POST' })
      if (!res.ok) throw await failure(res, `create folder ${parts.join('/')}`)
    }
    return new LocalDirectoryHandle(parts)
  }

  async removeEntry(name: string): Promise<void> {
    const res = await call([...this.parts, name], 'remove', { method: 'DELETE' })
    if (!res.ok) throw await failure(res, `remove ${name}`)
  }

  async resolve(possibleDescendant: FileSystemHandle): Promise<string[] | null> {
    if (!(possibleDescendant instanceof LocalHandle)) return null
    const own = this.parts.join('/') + '/'
    const theirs = possibleDescendant.parts.join('/')
    return theirs.startsWith(own) ? theirs.slice(own.length).split('/') : null
  }

  async *entries(): AsyncGenerator<[string, LocalFileHandle | LocalDirectoryHandle]> {
    const res = await call(this.parts, 'list')
    if (!res.ok) throw await failure(res, `list ${this.parts.join('/')}`)
    const { entries } = (await res.json()) as { entries: { name: string; kind: Kind }[] }
    for (const e of entries) {
      const parts = [...this.parts, e.name]
      yield [e.name, e.kind === 'directory' ? new LocalDirectoryHandle(parts) : new LocalFileHandle(parts)]
    }
  }

  async *keys(): AsyncGenerator<string> {
    for await (const [name] of this.entries()) yield name
  }

  async *values(): AsyncGenerator<LocalFileHandle | LocalDirectoryHandle> {
    for await (const [, handle] of this.entries()) yield handle
  }

  [Symbol.asyncIterator](): AsyncGenerator<[string, LocalFileHandle | LocalDirectoryHandle]> {
    return this.entries()
  }
}

/** True for a handle that reads and writes through the local folder API. */
export function isLocalFolderHandle(handle: FileSystemHandle | null | undefined): boolean {
  return !!handle && LOCAL in handle
}

let collections: Promise<string[]> | null = null

/** Names of the collections the server was started with; empty when it has
 *  none (always, outside a server started with C4HERO_FOLDER). */
export function listLocalCollections(): Promise<string[]> {
  if (!__C4HERO_LOCAL_FOLDERS__) return Promise.resolve([])
  collections ??= fetch(`${API}/`, { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return []
      const body = (await res.json()) as { collections?: { name: string }[] }
      return (body.collections ?? []).map((c) => c.name)
    })
    .catch(() => [])
  return collections
}

/** A directory handle for the served collection `name`, without asking the
 *  server whether it exists. */
export function createLocalCollectionHandle(name: string): FileSystemDirectoryHandle {
  // Implements the parts of FileSystemDirectoryHandle the app uses; the
  // DOM type also carries members (e.g. getSystemHandle) nothing here calls.
  return new LocalDirectoryHandle([name]) as unknown as FileSystemDirectoryHandle
}

/** A directory handle for a served collection, or null when there is none by that name. */
export async function getLocalCollection(name: string): Promise<FileSystemDirectoryHandle | null> {
  const names = await listLocalCollections()
  return names.includes(name) ? createLocalCollectionHandle(name) : null
}

/** Whether this page load began on the start page; only then is a served
 *  collection opened for the user. */
let autoOpenPending = typeof window !== 'undefined' && window.location.pathname === '/'

/** The collection to open when the page was loaded at the start page: the
 *  first served one, once. Later visits (the user going back home) and page
 *  loads at a deep link get null, so the start page stays reachable. */
export async function takeAutoOpenCollection(): Promise<string | null> {
  if (!autoOpenPending) return null
  autoOpenPending = false
  const names = await listLocalCollections()
  return names[0] ?? null
}

/** Test hook: forget the cached collection list and the auto-open. */
export function resetLocalFoldersForTests(autoOpen = false): void {
  collections = null
  autoOpenPending = autoOpen
}
