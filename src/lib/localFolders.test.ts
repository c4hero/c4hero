import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { isLoopbackHost, localFoldersMiddleware, parseLocalFolders } from '../../plugins/localFolders'
import { createLocalCollectionHandle, isLocalFolderHandle } from './localFolders'

let tmp: string
let root: string
let server: http.Server
let base: string

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c4hero-local-')))
  root = path.join(tmp, 'models')
  fs.mkdirSync(path.join(root, 'shared'), { recursive: true })
  fs.writeFileSync(path.join(root, 'shop.dsl'), 'workspace "Shop" {}\n')
  fs.writeFileSync(path.join(root, 'shop.c4hero.json'), '{}')
  fs.writeFileSync(path.join(root, 'shared', 'people.dsl'), 'u = person "User"\n')
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'outside')
  fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(root, 'link.txt'))

  const middleware = localFoldersMiddleware(parseLocalFolders(root, tmp))
  server = http.createServer((req, res) => middleware(req, res, () => {
    res.statusCode = 418
    res.end()
  }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  fs.rmSync(tmp, { recursive: true, force: true })
})

beforeEach(() => {
  // The app fetches same-origin relative URLs; point them at the test server.
  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => realFetch(`${base}${input}`, init))
  return () => vi.unstubAllGlobals()
})

describe('parseLocalFolders', () => {
  it('names each collection after its folder', () => {
    expect(parseLocalFolders('models', tmp)).toEqual([{ name: 'models', root }])
    expect(parseLocalFolders(undefined, tmp)).toEqual([])
  })

  it('only counts this machine as safe to serve on', () => {
    expect([undefined, false, 'localhost', '127.0.0.1', '::1'].every(isLoopbackHost)).toBe(true)
    expect([true, '0.0.0.0', '192.168.1.5'].some(isLoopbackHost)).toBe(false)
  })

  it('rejects a missing folder', () => {
    expect(() => parseLocalFolders('nope', tmp)).toThrow(/does not exist/)
  })
})

describe('local folder server', () => {
  it('lists the collections', async () => {
    const res = await fetch('/__c4hero/local/')
    expect(await res.json()).toEqual({ collections: [{ name: 'models' }] })
  })

  it('refuses paths that leave the folder', async () => {
    expect((await fetch('/__c4hero/local/models/shared%2F..%2F..%2Fsecret.txt?op=read')).status).toBe(400)
    expect((await fetch('/__c4hero/local/models/link.txt?op=read')).status).toBe(403)
  })

  it('refuses requests from another origin', async () => {
    const res = await fetch('/__c4hero/local/models/shop.dsl?op=read', { headers: { Origin: 'https://evil.example' } })
    expect(res.status).toBe(403)
  })

  it('passes other requests on', async () => {
    expect((await fetch('/index.html')).status).toBe(418)
  })
})

describe('local folder handles', () => {
  const dir = () => createLocalCollectionHandle('models')

  it('looks like a picked folder', async () => {
    const handle = dir()
    expect(isLocalFolderHandle(handle)).toBe(true)
    expect(handle.name).toBe('models')
    expect(handle.kind).toBe('directory')
    const names: string[] = []
    for await (const [name, entry] of handle.entries()) names.push(`${name}:${entry.kind}`)
    // link.txt points outside the folder, so it is not listed.
    expect(names).toEqual(['shared:directory', 'shop.c4hero.json:file', 'shop.dsl:file'])
  })

  it('reads files, including nested ones', async () => {
    const file = await (await dir().getFileHandle('shop.dsl')).getFile()
    expect(await file.text()).toBe('workspace "Shop" {}\n')
    expect(file.lastModified).toBeGreaterThan(0)
    const nested = await (await dir().getDirectoryHandle('shared')).getFileHandle('people.dsl')
    expect(await (await nested.getFile()).text()).toBe('u = person "User"\n')
  })

  it('writes on close, and creates files and folders on request', async () => {
    const handle = await dir().getFileHandle('shop.dsl')
    const writable = await handle.createWritable()
    await writable.write('workspace "Shop 2" {}\n')
    expect(fs.readFileSync(path.join(root, 'shop.dsl'), 'utf8')).toBe('workspace "Shop" {}\n')
    await writable.close()
    expect(fs.readFileSync(path.join(root, 'shop.dsl'), 'utf8')).toBe('workspace "Shop 2" {}\n')

    const settings = await (await dir().getDirectoryHandle('.c4hero', { create: true })).getFileHandle('settings.json', { create: true })
    const w = await settings.createWritable()
    await w.write('{"name":"Models"}')
    await w.close()
    expect(fs.readFileSync(path.join(root, '.c4hero', 'settings.json'), 'utf8')).toBe('{"name":"Models"}')
    expect(fs.readdirSync(root).some((n) => n.includes('c4hero-tmp'))).toBe(false)
  })

  it('throws NotFoundError and TypeMismatchError like the real API', async () => {
    await expect(dir().getFileHandle('missing.dsl')).rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(dir().getDirectoryHandle('missing')).rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(dir().getFileHandle('shared')).rejects.toMatchObject({ name: 'TypeMismatchError' })
  })

  it('removes entries', async () => {
    fs.writeFileSync(path.join(root, 'old.md'), 'x')
    await dir().removeEntry('old.md')
    expect(fs.existsSync(path.join(root, 'old.md'))).toBe(false)
  })
})
