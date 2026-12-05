import type { ManifestReader } from '../types'
import { baseName, dirOf } from '../paths'
import { detectFrameworks } from '../catalog'
import { stripXmlComments } from './xml'

// Maven and Gradle readers. Both are regex readers over the few elements the
// scan needs — not XML / Groovy / Kotlin parsers.

/** Remove every `<tag>…</tag>` block (non-greedy, may repeat). */
function dropBlocks(s: string, tag: string): string {
  return s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'g'), '')
}

function tagText(s: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(s)
  return m && m[1] && !m[1].includes('${') ? m[1] : undefined
}

export const pomReader: ManifestReader = {
  id: 'pom.xml',
  matches: (f) => f === 'pom.xml',
  read(path, text) {
    const dir = dirOf(path)
    let xml = stripXmlComments(text)
    const parent = /<parent>([\s\S]*?)<\/parent>/.exec(xml)?.[1] ?? ''
    // Keep only the project's own declarations: drop the parent, managed
    // versions, build plugins and profiles, each of which repeats artifactIds, and the
    // licence / developer / organisation blocks, whose <name> is not the project's.
    for (const tag of ['parent', 'dependencyManagement', 'build', 'profiles', 'reporting', 'pluginRepositories', 'repositories', 'distributionManagement', 'licenses', 'developers', 'contributors', 'organization', 'scm', 'issueManagement', 'ciManagement', 'mailingLists']) xml = dropBlocks(xml, tag)
    const deps: string[] = []
    const depsBlock = /<dependencies>([\s\S]*?)<\/dependencies>/.exec(xml)?.[1] ?? ''
    for (const m of depsBlock.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
      const scope = tagText(m[1], 'scope')
      if (scope === 'test' || scope === 'provided') continue
      const g = tagText(m[1], 'groupId'), a = tagText(m[1], 'artifactId')
      if (g && a) deps.push(`${g}:${a}`)
    }
    const withoutDeps = dropBlocks(xml, 'dependencies').replace(/<modules>[\s\S]*?<\/modules>/g, '')
    const artifactId = tagText(withoutDeps, 'artifactId')
    const groupId = tagText(withoutDeps, 'groupId') ?? tagText(parent, 'groupId')
    const packaging = tagText(withoutDeps, 'packaging') ?? 'jar'
    if (packaging === 'pom') return [{ kind: 'workspaceRoot', source: path, dir, ecosystem: 'java' }]
    if (!artifactId) return []
    const parentIsBoot = /<groupId>\s*org\.springframework\.boot\s*<\/groupId>/.test(parent)
    const frameworks = detectFrameworks('java', parentIsBoot ? [...deps, 'org.springframework.boot:spring-boot'] : deps)
    return [{
      kind: 'unit', source: path, dir, ecosystem: 'java',
      name: tagText(withoutDeps, 'name') ?? artifactId,
      packageName: groupId ? `${groupId}:${artifactId}` : artifactId,
      description: tagText(withoutDeps, 'description'),
      language: /org\.jetbrains\.kotlin/.test(text) ? 'Kotlin' : 'Java',
      frameworks,
      dependencies: deps,
      localRefs: [],
      deployable: packaging === 'war' || frameworks.length > 0 ? true : undefined,
    }]
  },
}

const GRADLE_CONFIGS = 'implementation|api|compile|runtimeOnly|runtime|compileOnly'

export const gradleReader: ManifestReader = {
  id: 'build.gradle',
  matches: (f) => f === 'build.gradle' || f === 'build.gradle.kts',
  read(path, text) {
    const dir = dirOf(path)
    const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const deps: string[] = []
    const localRefs: string[] = []
    // implementation("g:a:v") · implementation 'g:a:v' · api(libs.x) is skipped
    const coord = new RegExp(`\\b(?:${GRADLE_CONFIGS})\\s*\\(?\\s*["']([^"':\\s]+):([^"':\\s]+)(?::[^"']*)?["']`, 'g')
    for (const m of src.matchAll(coord)) deps.push(`${m[1]}:${m[2]}`)
    const proj = new RegExp(`\\b(?:${GRADLE_CONFIGS})\\s*\\(?\\s*project\\s*\\(\\s*(?:path\\s*[:=]\\s*)?["'](:[^"']+)["']`, 'g')
    for (const m of src.matchAll(proj)) localRefs.push(m[1].slice(1).split(':').join('/'))
    const plugins = src.match(/(?:id\s*\(?\s*["'][^"']+["']|kotlin\s*\(\s*["'][^"']+["']\s*\)|apply\s+plugin\s*:\s*["'][^"']+["'])/g) ?? []
    const pluginText = plugins.join(' ')
    const boot = /org\.springframework\.boot/.test(pluginText)
    const frameworks = detectFrameworks('java', boot ? [...deps, 'org.springframework.boot:spring-boot'] : deps)
    const kotlin = /kotlin|org\.jetbrains\.kotlin/.test(pluginText) || path.endsWith('.kts') && /kotlin\(/.test(src)
    const app = /["']application["']|\bapplication\b\s*\{/.test(src) || /["']war["']/.test(pluginText)
    return [{
      kind: 'unit', source: path, dir, ecosystem: 'java',
      name: dir ? baseName(dir) : undefined,
      packageName: `:${dir.split('/').filter(Boolean).join(':')}`,
      language: kotlin ? 'Kotlin' : 'Java',
      frameworks,
      dependencies: deps,
      localRefs,
      deployable: app || frameworks.length > 0 ? true : undefined,
    }]
  },
}

export const gradleSettingsReader: ManifestReader = {
  id: 'settings.gradle',
  matches: (f) => f === 'settings.gradle' || f === 'settings.gradle.kts',
  read(path, text) {
    // Only a multi-project build makes the root an aggregator.
    return /\binclude\s*\(?\s*["']/.test(text) ? [{ kind: 'workspaceRoot', source: path, dir: dirOf(path), ecosystem: 'java' }] : []
  },
}
