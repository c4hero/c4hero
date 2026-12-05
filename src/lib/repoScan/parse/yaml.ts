// A YAML subset parser — enough for docker-compose files and
// pnpm-workspace.yaml: block mappings and sequences by indentation, plain and
// quoted scalars, flow sequences / mappings on one line (`[a, b]`,
// `{ context: ., dockerfile: x }`), comments. Block scalars (`|`, `>`) are
// skipped; anchors are stripped and aliases kept as plain strings; merge keys
// are ignored. Never throws: malformed input yields a best-effort value.

export type YamlValue = string | YamlValue[] | { [key: string]: YamlValue } | null
export type YamlMap = { [key: string]: YamlValue }

interface Line { indent: number; text: string }

function stripComment(s: string): string {
  let q: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === q) q = null; continue }
    if (c === '"' || c === "'") q = c
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i)
  }
  return s
}

function unquote(s: string): string {
  const t = s.trim()
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1)
  return t
}

/** Split a flow collection body on top-level commas. */
function splitFlow(body: string): string[] {
  const out: string[] = []
  let depth = 0, q: string | null = null, cur = ''
  for (const c of body) {
    if (q) { cur += c; if (c === q) q = null; continue }
    if (c === '"' || c === "'") q = c
    if (c === '[' || c === '{') depth++
    if (c === ']' || c === '}') depth--
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += c
  }
  if (cur.trim()) out.push(cur)
  return out.map((p) => p.trim()).filter(Boolean)
}

/** Index of the `:` that separates a mapping key from its value, or -1. */
function keyColon(s: string): number {
  let q: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === q) q = null; continue }
    if ((c === '"' || c === "'") && i === 0) { q = c; continue }
    if (c === '[' || c === '{') return -1
    if (c === ':' && (i === s.length - 1 || s[i + 1] === ' ' || s[i + 1] === '\t')) return i
  }
  return -1
}

function scalar(raw: string): YamlValue {
  let s = raw.trim().replace(/^&\S+\s*/, '') // drop an anchor
  if (s === '' || s === '~' || s === 'null') return null
  if (s.startsWith('[') && s.endsWith(']')) return splitFlow(s.slice(1, -1)).map(scalar)
  if (s.startsWith('{') && s.endsWith('}')) {
    const m: YamlMap = {}
    for (const part of splitFlow(s.slice(1, -1))) {
      const i = keyColon(part)
      if (i < 0) m[unquote(part)] = null
      else m[unquote(part.slice(0, i))] = scalar(part.slice(i + 1))
    }
    return m
  }
  s = unquote(s)
  return s
}

function parseBlock(lines: Line[], start: number, indent: number): [YamlValue, number] {
  if (start >= lines.length) return [null, start]
  const first = lines[start]
  if (first.text.startsWith('- ') || first.text === '-') {
    const arr: YamlValue[] = []
    let i = start
    while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith('- ') || lines[i].text === '-')) {
      const rest = lines[i].text.slice(1).trimStart()
      const itemIndent = indent + (lines[i].text.length - rest.length)
      if (!rest) {
        const [v, next] = i + 1 < lines.length && lines[i + 1].indent > indent ? parseBlock(lines, i + 1, lines[i + 1].indent) : [null, i + 1]
        arr.push(v); i = next; continue
      }
      if (keyColon(rest) >= 0) {
        // `- key: value` starts a mapping whose other keys sit at itemIndent.
        const sub: Line[] = [{ indent: itemIndent, text: rest }]
        let j = i + 1
        while (j < lines.length && lines[j].indent >= itemIndent) sub.push(lines[j++])
        arr.push(parseBlock(sub, 0, itemIndent)[0])
        i = j
        continue
      }
      arr.push(scalar(rest))
      i++
    }
    return [arr, i]
  }
  const map: YamlMap = {}
  let i = start
  while (i < lines.length && lines[i].indent >= indent) {
    const text = lines[i].text
    // A stray deeper line (a wrapped plain scalar) belongs to nothing we read.
    if (lines[i].indent > indent) { i++; continue }
    const ci = keyColon(text)
    if (ci < 0) { i++; continue }
    const key = unquote(text.slice(0, ci))
    const rest = text.slice(ci + 1).trim()
    i++
    if (rest && !/^[|>][-+]?\d*$/.test(rest) && !/^&\S+$/.test(rest)) {
      map[key] = scalar(rest)
      continue
    }
    if (/^[|>]/.test(rest)) {
      // Block scalar: skip its more-indented lines.
      while (i < lines.length && lines[i].indent > indent) i++
      map[key] = ''
      continue
    }
    // Nested block: more-indented lines, or a sequence at the same indent.
    if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && lines[i].text.startsWith('-')))) {
      const [v, next] = parseBlock(lines, i, lines[i].indent)
      map[key] = v
      i = next
    } else {
      map[key] = null
    }
  }
  return [map, i]
}

export function parseYaml(text: string): YamlValue {
  const lines: Line[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (/^(---|\.\.\.)\s*$/.test(raw)) continue
    const noComment = stripComment(raw).replace(/\s+$/, '')
    if (!noComment.trim()) continue
    const indent = noComment.length - noComment.replace(/^[ \t]+/, '').length
    lines.push({ indent, text: noComment.trim() })
  }
  if (!lines.length) return null
  return parseBlock(lines, 0, lines[0].indent)[0]
}

export function yamlMap(v: YamlValue | undefined): YamlMap | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined
}

export function yamlString(v: YamlValue | undefined): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** A list of strings from a sequence, or the keys of a mapping (compose's
 *  long-form `depends_on`). */
export function yamlNames(v: YamlValue | undefined): string[] {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : '')).filter(Boolean)
  const m = yamlMap(v)
  return m ? Object.keys(m) : []
}
