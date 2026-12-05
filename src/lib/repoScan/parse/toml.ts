// A TOML subset parser — enough for Cargo.toml and pyproject.toml manifests:
// [tables], [[arrays of tables]], dotted and quoted keys, basic and literal
// strings, multi-line arrays, inline tables, numbers and booleans. Multi-line
// strings are skipped (kept as ''), dates are kept as raw strings. Not a
// validator: malformed input yields a best-effort object, never a throw.

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable
export interface TomlTable { [key: string]: TomlValue }

class Cursor {
  i = 0
  readonly s: string
  constructor(s: string) { this.s = s }
  peek(n = 0) { return this.s[this.i + n] }
  eof() { return this.i >= this.s.length }
  /** Skip spaces/tabs, and also newlines and comments when `lines`. */
  ws(lines = false) {
    while (!this.eof()) {
      const c = this.peek()
      if (c === ' ' || c === '\t' || c === '\r') this.i++
      else if (lines && c === '\n') this.i++
      else if (c === '#') { while (!this.eof() && this.peek() !== '\n') this.i++ }
      else break
    }
  }
  skipLine() { while (!this.eof() && this.peek() !== '\n') this.i++; if (!this.eof()) this.i++ }
}

function readString(c: Cursor): string {
  const q = c.peek()
  if (c.s.startsWith(q.repeat(3), c.i)) {
    // Multi-line string: skip to the closing triple quote.
    const end = c.s.indexOf(q.repeat(3), c.i + 3)
    c.i = end < 0 ? c.s.length : end + 3
    return ''
  }
  c.i++
  let out = ''
  while (!c.eof() && c.peek() !== q && c.peek() !== '\n') {
    if (q === '"' && c.peek() === '\\') {
      const n = c.peek(1)
      out += n === 'n' ? '\n' : n === 't' ? '\t' : n ?? ''
      c.i += 2
      continue
    }
    out += c.peek()
    c.i++
  }
  if (c.peek() === q) c.i++
  return out
}

function readKey(c: Cursor): string[] {
  const parts: string[] = []
  for (;;) {
    c.ws()
    const ch = c.peek()
    if (ch === '"' || ch === "'") parts.push(readString(c))
    else {
      let k = ''
      while (!c.eof() && /[A-Za-z0-9_-]/.test(c.peek())) { k += c.peek(); c.i++ }
      if (!k) break
      parts.push(k)
    }
    c.ws()
    if (c.peek() === '.') { c.i++; continue }
    break
  }
  return parts
}

function readValue(c: Cursor): TomlValue {
  c.ws()
  const ch = c.peek()
  if (ch === '"' || ch === "'") return readString(c)
  if (ch === '[') {
    c.i++
    const arr: TomlValue[] = []
    for (;;) {
      c.ws(true)
      if (c.eof() || c.peek() === ']') { c.i++; break }
      arr.push(readValue(c))
      c.ws(true)
      if (c.peek() === ',') c.i++
      else if (c.peek() !== ']') { c.i++ } // tolerate junk
    }
    return arr
  }
  if (ch === '{') {
    c.i++
    const t: TomlTable = {}
    for (;;) {
      c.ws()
      if (c.eof() || c.peek() === '}' || c.peek() === '\n') { if (c.peek() === '}') c.i++; break }
      const key = readKey(c)
      c.ws()
      if (c.peek() !== '=' || !key.length) { c.i++; continue }
      c.i++
      setPath(t, key, readValue(c))
      c.ws()
      if (c.peek() === ',') c.i++
    }
    return t
  }
  let raw = ''
  while (!c.eof() && !/[,\]}\n#]/.test(c.peek())) { raw += c.peek(); c.i++ }
  raw = raw.trim()
  if (raw === 'true') return true
  if (raw === 'false') return false
  const n = Number(raw.replace(/_/g, ''))
  return raw !== '' && Number.isFinite(n) ? n : raw
}

function isTable(v: TomlValue | undefined): v is TomlTable {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

// Keys come from untrusted manifests: read only own properties and write with
// defineProperty, so `[__proto__]` or `a.__proto__.b = 1` can never reach
// Object.prototype.
function own(t: TomlTable, k: string): TomlValue | undefined {
  return Object.prototype.hasOwnProperty.call(t, k) ? t[k] : undefined
}

function put(t: TomlTable, k: string, v: TomlValue) {
  Object.defineProperty(t, k, { value: v, enumerable: true, writable: true, configurable: true })
}

function tableAt(root: TomlTable, path: string[]): TomlTable {
  let t = root
  for (const k of path) {
    let next = own(t, k)
    // `[[x]]` arrays: dotted headers below them address the last element.
    if (Array.isArray(next)) next = next[next.length - 1]
    if (!isTable(next)) { next = {}; put(t, k, next) }
    t = next
  }
  return t
}

function setPath(root: TomlTable, path: string[], value: TomlValue) {
  const t = tableAt(root, path.slice(0, -1))
  put(t, path[path.length - 1], value)
}

export function parseToml(text: string): TomlTable {
  const root: TomlTable = {}
  const c = new Cursor(text)
  let current = root
  while (!c.eof()) {
    c.ws(true)
    if (c.eof()) break
    if (c.peek() === '[') {
      const isArray = c.peek(1) === '['
      c.i += isArray ? 2 : 1
      const key = readKey(c)
      c.skipLine()
      if (!key.length) continue
      if (isArray) {
        const parent = tableAt(root, key.slice(0, -1))
        const last = key[key.length - 1]
        const prev = own(parent, last)
        let arr: TomlValue[]
        if (Array.isArray(prev)) arr = prev
        else { arr = []; put(parent, last, arr) }
        const t: TomlTable = {}
        arr.push(t)
        current = t
      } else {
        current = tableAt(root, key)
      }
      continue
    }
    const key = readKey(c)
    c.ws()
    if (!key.length || c.peek() !== '=') { c.skipLine(); continue }
    c.i++
    setPath(current, key, readValue(c))
    c.ws()
    if (!c.eof() && c.peek() !== '\n') c.skipLine()
  }
  return root
}

/** `t.a.b` as a table, or undefined. */
export function tomlTable(t: TomlTable | undefined, ...path: string[]): TomlTable | undefined {
  let cur: TomlValue | undefined = t
  for (const k of path) cur = isTable(cur) ? own(cur, k) : undefined
  return isTable(cur) ? cur : undefined
}

export function tomlString(v: TomlValue | undefined): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}
