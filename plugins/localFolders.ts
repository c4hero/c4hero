// Serves folders on this machine to the app as collections, so a project can
// start c4hero pointed at its own folder of .dsl files and have it open with
// no picker: `C4HERO_FOLDER=./docs/c4 npm run dev`.
//
// The browser cannot open a local folder without the user picking it, so the
// dev (and preview) server reads and writes the folder for it over a small
// HTTP API under /__c4hero/local/. The app wraps that API in objects shaped
// like File System Access handles (src/lib/localFolders.ts), so every folder
// feature works the same as on a picked folder, in every browser.
//
// Only the folders named in C4HERO_FOLDER are reachable: paths are confined to
// them (no `..`, no symlinks out), and requests from another origin are
// refused, so a page on another site cannot read or write them.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'

export const LOCAL_API_PREFIX = '/__c4hero/local'

/** Largest file the API reads or writes; matches the app's own limit. */
const MAX_BYTES = 10 * 1024 * 1024

/** Temporary files written beside a target and renamed over it. */
const TMP_MARKER = '.c4hero-tmp-'

export interface LocalFolder {
  /** Collection slug: the folder's own name. Unique across the list. */
  name: string
  /** Absolute, symlink-free path of the folder. */
  root: string
}

/** Parse C4HERO_FOLDER: one or more folders separated by the platform's path
 *  delimiter (`:` on macOS and Linux, `;` on Windows), relative paths resolved
 *  against `cwd`. Throws on a missing folder or two folders with one name. */
export function parseLocalFolders(value: string | undefined, cwd: string): LocalFolder[] {
  if (!value?.trim()) return []
  const folders: LocalFolder[] = []
  for (const raw of value.split(path.delimiter).map((s) => s.trim()).filter(Boolean)) {
    const abs = path.resolve(cwd, raw)
    let root: string
    try {
      root = fs.realpathSync(abs)
    } catch {
      throw new Error(`C4HERO_FOLDER: ${abs} does not exist`)
    }
    if (!fs.statSync(root).isDirectory()) throw new Error(`C4HERO_FOLDER: ${abs} is not a folder`)
    const name = path.basename(root)
    if (folders.some((f) => f.name === name)) {
      throw new Error(`C4HERO_FOLDER: two folders are named "${name}"; collections are addressed by folder name, so rename one`)
    }
    folders.push({ name, root })
  }
  return folders
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Path segments of a request path, refusing anything that could leave the folder. */
function safeSegments(rel: string): string[] {
  const parts = rel.split('/').filter((p) => p !== '' && p !== '.')
  for (const p of parts) {
    if (p === '..' || p.includes('\\') || p.includes('\0')) throw new HttpError(400, 'invalid path')
  }
  return parts
}

/** True when `target` is `root` or inside it. */
function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** Resolve a request path to an absolute path inside the folder. The deepest
 *  part that exists is resolved through symlinks and must stay inside. */
async function resolveInside(folder: LocalFolder, parts: string[]): Promise<string> {
  const target = path.join(folder.root, ...parts)
  let probe = target
  for (;;) {
    try {
      const real = await fsp.realpath(probe)
      if (!inside(folder.root, real)) throw new HttpError(403, 'path leaves the folder')
      return target
    } catch (err) {
      if (err instanceof HttpError) throw err
      const parent = path.dirname(probe)
      if (parent === probe || !inside(folder.root, parent)) throw new HttpError(403, 'path leaves the folder')
      probe = parent
    }
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BYTES) {
        reject(new HttpError(413, 'file too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** Refuse requests made by a page on another origin. Browsers send
 *  Sec-Fetch-Site on every request, and Origin on cross-origin requests and
 *  on every non-GET request; either one is enough to tell. */
function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

async function statOrNull(p: string): Promise<fs.Stats | null> {
  try {
    return await fsp.stat(p)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

async function handle(folders: LocalFolder[], req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!sameOrigin(req)) throw new HttpError(403, 'cross-origin request refused')
  const url = new URL(req.url ?? '/', 'http://localhost')
  const rest = url.pathname.slice(LOCAL_API_PREFIX.length)

  if (rest === '' || rest === '/') {
    if (req.method !== 'GET') throw new HttpError(405, 'method not allowed')
    sendJson(res, 200, { collections: folders.map((f) => ({ name: f.name })) })
    return
  }

  const segments = safeSegments(decodeURIComponent(rest))
  const folder = folders.find((f) => f.name === segments[0])
  if (!folder) throw new HttpError(404, 'no such collection')
  const parts = segments.slice(1)
  const target = await resolveInside(folder, parts)
  const op = url.searchParams.get('op')
  const leafName = parts.at(-1) ?? folder.name

  if (req.method === 'GET' && op === 'stat') {
    const st = await statOrNull(target)
    if (!st) throw new HttpError(404, 'not found')
    sendJson(res, 200, { kind: st.isDirectory() ? 'directory' : 'file', size: st.size, mtimeMs: st.mtimeMs })
    return
  }

  if (req.method === 'GET' && op === 'list') {
    const st = await statOrNull(target)
    if (!st) throw new HttpError(404, 'not found')
    if (!st.isDirectory()) throw new HttpError(409, 'not a folder')
    const dirents = await fsp.readdir(target, { withFileTypes: true })
    const entries: { name: string; kind: 'file' | 'directory' }[] = []
    for (const d of dirents) {
      if (d.name.includes(TMP_MARKER)) continue
      let kind: 'file' | 'directory' | null = d.isDirectory() ? 'directory' : d.isFile() ? 'file' : null
      if (d.isSymbolicLink()) {
        // Listed only when it points inside the folder, as reads would refuse it.
        try {
          const real = await fsp.realpath(path.join(target, d.name))
          if (inside(folder.root, real)) {
            const st2 = await fsp.stat(real)
            kind = st2.isDirectory() ? 'directory' : st2.isFile() ? 'file' : null
          }
        } catch {
          kind = null
        }
      }
      if (kind) entries.push({ name: d.name, kind })
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    sendJson(res, 200, { entries })
    return
  }

  if (req.method === 'GET' && op === 'read') {
    const st = await statOrNull(target)
    if (!st) throw new HttpError(404, 'not found')
    if (!st.isFile()) throw new HttpError(409, 'not a file')
    if (st.size > MAX_BYTES) throw new HttpError(413, 'file too large')
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-C4hero-Mtime', String(Math.floor(st.mtimeMs)))
    res.end(await fsp.readFile(target))
    return
  }

  if (req.method === 'PUT' && op === 'write') {
    if (parts.length === 0) throw new HttpError(400, 'cannot write the collection folder')
    const st = await statOrNull(target)
    if (st?.isDirectory()) throw new HttpError(409, 'a folder has that name')
    const parent = path.dirname(target)
    const parentSt = await statOrNull(parent)
    if (!parentSt?.isDirectory()) throw new HttpError(404, 'parent folder not found')
    const body = await readBody(req)
    // Write beside the target, then rename over it, so a reader (or a crash)
    // never sees half a file.
    const tmp = path.join(parent, `.${leafName}${TMP_MARKER}${process.pid}-${Date.now()}`)
    try {
      await fsp.writeFile(tmp, body)
      await fsp.rename(tmp, target)
    } finally {
      await fsp.rm(tmp, { force: true })
    }
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && op === 'mkdir') {
    if (parts.length === 0) throw new HttpError(400, 'cannot create the collection folder')
    const st = await statOrNull(target)
    if (st && !st.isDirectory()) throw new HttpError(409, 'a file has that name')
    const parentSt = await statOrNull(path.dirname(target))
    if (!parentSt?.isDirectory()) throw new HttpError(404, 'parent folder not found')
    if (!st) await fsp.mkdir(target)
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'DELETE' && op === 'remove') {
    if (parts.length === 0) throw new HttpError(400, 'cannot remove the collection folder')
    const st = await statOrNull(target)
    if (!st) throw new HttpError(404, 'not found')
    // Like FileSystemDirectoryHandle.removeEntry without `recursive`: files
    // and empty folders only.
    if (st.isDirectory()) await fsp.rmdir(target)
    else await fsp.unlink(target)
    sendJson(res, 200, { ok: true })
    return
  }

  throw new HttpError(400, 'unknown operation')
}

export function localFoldersMiddleware(folders: LocalFolder[]): Connect.NextHandleFunction {
  return (req, res, next) => {
    const pathname = (req.url ?? '').split('?')[0]
    if (pathname !== LOCAL_API_PREFIX && !pathname.startsWith(`${LOCAL_API_PREFIX}/`)) return next()
    handle(folders, req, res).catch((err: unknown) => {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message })
      } else {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'ENOENT') sendJson(res, 404, { error: 'not found' })
        else if (code === 'ENOTEMPTY') sendJson(res, 409, { error: 'folder is not empty' })
        else sendJson(res, 500, { error: 'local folder request failed' })
      }
    })
  }
}

/** True for a listen address only this machine can reach (Vite's default
 *  `localhost` included). */
export function isLoopbackHost(host: string | boolean | undefined): boolean {
  if (host === undefined || host === false) return true
  if (host === true) return false
  return host === 'localhost' || host === '::1' || host.startsWith('127.')
}

function refuseRemote(host: string | boolean | undefined): void {
  if (isLoopbackHost(host)) return
  throw new Error(
    'C4HERO_FOLDER: refusing to serve local folders on a network address (--host). ' +
    'Anyone who can reach the server could read and write them. Unset --host, or unset C4HERO_FOLDER.',
  )
}

/** Vite plugin: serves the C4HERO_FOLDER folders in `vite` and `vite preview`. */
export function localFoldersPlugin(folders: LocalFolder[]): Plugin {
  return {
    name: 'c4hero-local-folders',
    configureServer(server) {
      if (folders.length === 0) return
      refuseRemote(server.config.server.host)
      server.middlewares.use(localFoldersMiddleware(folders))
      const list = folders.map((f) => `${f.name} (${f.root})`).join(', ')
      server.config.logger.info(`  c4hero: serving ${list}`)
    },
    configurePreviewServer(server) {
      if (folders.length === 0) return
      refuseRemote(server.config.preview.host)
      server.middlewares.use(localFoldersMiddleware(folders))
    },
  }
}
