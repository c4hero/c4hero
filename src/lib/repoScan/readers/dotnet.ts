import type { ManifestReader } from '../types'
import { baseName, dirOf, resolvePath } from '../paths'
import { stripXmlComments } from './xml'

const TEST_PACKAGES = /^(Microsoft\.NET\.Test\.Sdk|xunit|xunit\.core|NUnit|MSTest\.TestFramework|MSTest)$/i

export const csprojReader: ManifestReader = {
  id: '.csproj',
  matches: (f) => f.endsWith('.csproj'),
  read(path, text) {
    const xml = stripXmlComments(text)
    const dir = dirOf(path)
    const sdk = /<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/.exec(xml)?.[1] ?? ''
    const deps = [...xml.matchAll(/<PackageReference\b[^>]*\bInclude\s*=\s*"([^"]+)"/g)].map((m) => m[1])
    // Test projects are not architecture.
    if (deps.some((d) => TEST_PACKAGES.test(d)) || /<IsTestProject>\s*true\s*<\/IsTestProject>/i.test(xml)) return []
    const localRefs: string[] = []
    for (const m of xml.matchAll(/<ProjectReference\b[^>]*\bInclude\s*=\s*"([^"]+)"/g)) {
      const r = resolvePath(dir, m[1])
      if (r !== null) localRefs.push(r)
    }
    const outputType = /<OutputType>\s*([^<\s]+)\s*<\/OutputType>/i.exec(xml)?.[1]?.toLowerCase()
    const frameworks: string[] = []
    if (/Microsoft\.NET\.Sdk\.Web/i.test(sdk)) frameworks.push('ASP.NET Core')
    else if (/Microsoft\.NET\.Sdk\.Worker/i.test(sdk)) frameworks.push('Worker Service')
    else if (/BlazorWebAssembly/i.test(sdk)) frameworks.push('Blazor')
    const assembly = /<AssemblyName>\s*([^<\s]+)\s*<\/AssemblyName>/.exec(xml)?.[1]
    const name = assembly ?? baseName(path).replace(/\.csproj$/, '')
    return [{
      kind: 'unit', source: path, dir, ecosystem: 'dotnet',
      name, packageName: name,
      language: 'C#',
      frameworks,
      dependencies: deps,
      localRefs,
      // The SDK default OutputType is a class library.
      deployable: frameworks.length > 0 || outputType === 'exe' || outputType === 'winexe',
    }]
  },
}
