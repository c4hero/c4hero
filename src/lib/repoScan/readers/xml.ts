/** Remove `<!-- … -->` comments from manifest XML, so a commented-out
 *  dependency is never read. An unterminated comment drops the rest of the
 *  text. Repeats until no `<!--` is left, since removing one comment can join
 *  the text around it into a new opener (`<!<!---->--`). */
export function stripXmlComments(s: string): string {
  let text = s
  while (text.includes('<!--')) text = stripOnce(text)
  return text
}

function stripOnce(s: string): string {
  let out = ''
  let i = 0
  for (;;) {
    const start = s.indexOf('<!--', i)
    if (start < 0) return out + s.slice(i)
    out += s.slice(i, start)
    const end = s.indexOf('-->', start + 4)
    if (end < 0) return out
    i = end + 3
  }
}
