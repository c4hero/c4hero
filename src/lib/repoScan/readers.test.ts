// One reader per manifest kind, and the two small parsers behind them.

import { describe, it, expect } from 'vitest'
import { parseToml } from './parse/toml'
import { parseYaml, yamlNames } from './parse/yaml'
import { packageJsonReader, pnpmWorkspaceReader, stripScope } from './readers/node'
import { goModReader } from './readers/go'
import { cargoReader } from './readers/rust'
import { pyprojectReader, requirementsReader, requirementName } from './readers/python'
import { pomReader, gradleReader, gradleSettingsReader } from './readers/java'
import { csprojReader } from './readers/dotnet'
import { stripXmlComments } from './readers/xml'
import { dockerfileReader, composeReader } from './readers/docker'
import { MANIFEST_READERS } from './readers'
import { infraForDependency, infraForImage, normalizeImage, runtimeForImage, detectFrameworks } from './catalog'
import { resolvePath } from './paths'

describe('parseToml', () => {
  it('reads tables, dotted keys, arrays, inline tables and arrays of tables', () => {
    const t = parseToml([
      'title = "x" # comment',
      "lit = 'C:\\path'",
      'n = 1_000',
      'flag = true',
      'date = 2024-01-01',
      '[a.b]',
      'c = ["one", "two",',
      '  "three", # trailing comment',
      ']',
      '"quoted key" = { path = "../x", features = ["f"] }',
      'site.url = "https://e.x"',
      '[[bin]]',
      'name = "one"',
      '[[bin]]',
      'name = "two"',
      '[bin.extra]',
      'k = "v"',
      'desc = """',
      'multi',
      '"""',
      'esc = "a\\"b\\n"',
    ].join('\n'))
    expect(t).toEqual({
      title: 'x', lit: 'C:\\path', n: 1000, flag: true, date: '2024-01-01',
      a: { b: { c: ['one', 'two', 'three'], 'quoted key': { path: '../x', features: ['f'] }, site: { url: 'https://e.x' } } },
      bin: [{ name: 'one' }, { name: 'two', extra: { k: 'v', desc: '', esc: 'a"b\n' } }],
    })
  })

  it('never throws on junk', () => {
    expect(() => parseToml('[\n= =\nkey\n[x\n"unterminated\n{')).not.toThrow()
  })
})

describe('parseToml with hostile keys', () => {
  it('never writes through __proto__ into Object.prototype', () => {
    parseToml('[__proto__]\npolluted = "yes"\n[a.__proto__]\nalso = 1\nb.__proto__.c = 2\n')
    const probe = {} as Record<string, unknown>
    expect(probe.polluted).toBeUndefined()
    expect(probe.also).toBeUndefined()
    expect(probe.c).toBeUndefined()
  })
})

describe('parseYaml', () => {
  it('reads block maps, sequences, flow collections and quoted scalars', () => {
    const v = parseYaml([
      '---',
      'services:',
      '  api: # inline comment',
      '    image: "ghcr.io/acme/api:1.0"',
      "    command: ['node', 'server.js']",
      '    build: { context: ./api, dockerfile: Dockerfile }',
      '    environment:',
      '      - A=1',
      '      - B=#notacomment',
      '    depends_on:',
      '    - db',
      '    labels: &labels',
      '      x: y',
      '    healthcheck:',
      '      test: |',
      '        curl -f http://localhost',
      '        exit 0',
      '      interval: 10s',
      '  db:',
      '    image: postgres',
      '    volumes:',
      '      - type: volume',
      '        source: data',
      '      -',
      '        nested: yes',
      '    empty:',
      'x-anchor: *labels',
    ].join('\n'))
    expect(v).toEqual({
      services: {
        api: {
          image: 'ghcr.io/acme/api:1.0',
          command: ['node', 'server.js'],
          build: { context: './api', dockerfile: 'Dockerfile' },
          environment: ['A=1', 'B=#notacomment'],
          depends_on: ['db'],
          labels: { x: 'y' },
          healthcheck: { test: '', interval: '10s' },
        },
        db: { image: 'postgres', volumes: [{ type: 'volume', source: 'data' }, { nested: 'yes' }], empty: null },
      },
      'x-anchor': '*labels',
    })
  })

  it('handles empty documents and stray indentation', () => {
    expect(parseYaml('# only a comment\n')).toBeNull()
    expect(parseYaml('a: 1\n    wrapped line\nb: 2\n')).toEqual({ a: '1', b: '2' })
    expect(yamlNames({ a: null, b: null })).toEqual(['a', 'b'])
    expect(yamlNames('x')).toEqual([])
  })
})

describe('readers', () => {
  it('registers one reader per manifest kind, each claiming only its files', () => {
    const claims = (f: string) => MANIFEST_READERS.filter((r) => r.matches(f)).map((r) => r.id)
    expect(claims('package.json')).toEqual(['package.json'])
    expect(claims('docker-compose.override.yml')).toEqual(['docker-compose'])
    expect(claims('compose.yaml')).toEqual(['docker-compose'])
    expect(claims('Dockerfile.worker')).toEqual(['Dockerfile'])
    expect(claims('api.dockerfile')).toEqual(['Dockerfile'])
    expect(claims('build.gradle.kts')).toEqual(['build.gradle'])
    expect(claims('settings.gradle.kts')).toEqual(['settings.gradle'])
    expect(claims('Api.csproj')).toEqual(['.csproj'])
    expect(claims('requirements-dev.txt')).toEqual([])
    expect(claims('package-lock.json')).toEqual([])
    expect(claims('README.md')).toEqual([])
  })

  it('package.json: runtime deps only, language, deployable signals', () => {
    const [f] = packageJsonReader.read('svc/package.json', JSON.stringify({
      name: '@acme/svc', bin: { svc: 'cli.js' }, dependencies: { express: '4', ioredis: '5' }, devDependencies: { jest: '29' },
    }))
    expect(f).toMatchObject({ kind: 'unit', dir: 'svc', name: 'svc', packageName: '@acme/svc', language: 'JavaScript', frameworks: ['Express'], dependencies: ['express', 'ioredis'], deployable: true })
    expect(packageJsonReader.read('package.json', JSON.stringify({ workspaces: { packages: ['a'] } }))).toEqual([{ kind: 'workspaceRoot', source: 'package.json', dir: '', ecosystem: 'node' }])
    expect(packageJsonReader.read('package.json', '[]')).toEqual([])
    expect(pnpmWorkspaceReader.read('x/pnpm-workspace.yaml', '')).toEqual([{ kind: 'workspaceRoot', source: 'x/pnpm-workspace.yaml', dir: 'x', ecosystem: 'node' }])
    expect(stripScope('@a/b')).toBe('b')
  })

  it('go.mod: single-line and block requires, indirect deps dropped, local replaces kept', () => {
    const [f] = goModReader.read('svc/go.mod', [
      'module "example.com/acme/svc/v2"',
      'require github.com/labstack/echo/v4 v4.11.0',
      'require (',
      '  github.com/lib/pq v1.10.9',
      '  golang.org/x/sys v0.1.0 // indirect',
      ')',
      'replace example.com/acme/lib => ../lib',
      'replace (',
      '  example.com/other => example.com/fork v1.0.0',
      ')',
    ].join('\n'))
    expect(f).toMatchObject({ name: 'svc', packageName: 'example.com/acme/svc/v2', frameworks: ['Echo'], dependencies: ['github.com/labstack/echo/v4', 'github.com/lib/pq'], localRefs: ['lib'] })
    expect(goModReader.read('go.mod', '// no module line')).toEqual([])
  })

  it('Cargo.toml: renamed and path dependencies, bin vs lib', () => {
    const [f] = cargoReader.read('a/Cargo.toml', '[package]\nname = "a"\ndescription = "d"\n[dependencies]\npg = { package = "tokio-postgres", version = "0.7" }\nshared = { path = "../shared" }\n[[bin]]\nname = "a"\n')
    expect(f).toMatchObject({ name: 'a', description: 'd', dependencies: ['tokio-postgres', 'shared'], localRefs: ['shared'], deployable: true })
    const [lib] = cargoReader.read('l/Cargo.toml', '[package]\nname = "l"\n[lib]\n')
    expect(lib).toMatchObject({ deployable: false })
    const [plain] = cargoReader.read('p/Cargo.toml', '[package]\nname = "p"\n')
    expect(plain).toMatchObject({ deployable: undefined })
    expect(cargoReader.read('Cargo.toml', 'x = 1\n')).toEqual([])
  })

  it('pyproject.toml: PEP 621 and Poetry; requirements.txt with options and comments', () => {
    const [pep] = pyprojectReader.read('pyproject.toml', '[project]\nname = "My_App"\ndependencies = ["Django>=5", "redis[hiredis]"]\n[project.scripts]\nserve = "x:main"\n')
    expect(pep).toMatchObject({ name: 'My_App', packageName: 'my-app', frameworks: ['Django'], dependencies: ['django', 'redis'], deployable: true })
    const [poetry] = pyprojectReader.read('p/pyproject.toml', '[tool.poetry]\nname = "lib"\ndescription = "A lib"\n[tool.poetry.dependencies]\npython = "^3.12"\nrequests = "*"\n')
    expect(poetry).toMatchObject({ name: 'lib', description: 'A lib', dependencies: ['requests'], deployable: undefined })
    expect(pyprojectReader.read('pyproject.toml', '[tool.black]\nline-length = 88\n')).toEqual([])
    const [req] = requirementsReader.read('requirements.txt', '# pinned\n-r base.txt\n-e .\nFlask==3.0 # web\ngit+https://x/y.git\npika\n\n')
    expect(req).toMatchObject({ dependencies: ['flask', 'pika'], frameworks: ['Flask'], deployable: true })
    // On its own a requirements.txt only says "deployable" when it names a web framework.
    const [docs] = requirementsReader.read('docs/requirements.txt', 'sphinx\nfuro\n')
    expect(docs).toMatchObject({ dependencies: ['sphinx', 'furo'], frameworks: [], deployable: false, weak: true })
    expect(req).toMatchObject({ weak: true })
    expect(requirementName('  ')).toBeUndefined()
  })

  it('pom.xml: own coordinates, not the parent’s or the plugins’; test scope dropped', () => {
    const [f] = pomReader.read('svc/pom.xml', [
      '<project>',
      '  <!-- <artifactId>commented</artifactId> -->',
      '  <parent><groupId>com.acme</groupId><artifactId>acme-parent</artifactId></parent>',
      '  <artifactId>svc</artifactId>',
      '  <name>Order Service</name>',
      '  <dependencyManagement><dependencies><dependency><groupId>x</groupId><artifactId>managed</artifactId></dependency></dependencies></dependencyManagement>',
      '  <dependencies>',
      '    <dependency><groupId>com.rabbitmq</groupId><artifactId>amqp-client</artifactId></dependency>',
      '    <dependency><groupId>jakarta.servlet</groupId><artifactId>api</artifactId><scope>provided</scope></dependency>',
      '    <dependency><groupId>${project.groupId}</groupId><artifactId>x</artifactId></dependency>',
      '  </dependencies>',
      '  <build><plugins><plugin><artifactId>maven-surefire-plugin</artifactId></plugin></plugins></build>',
      '</project>',
    ].join('\n'))
    expect(f).toMatchObject({ name: 'Order Service', packageName: 'com.acme:svc', language: 'Java', dependencies: ['com.rabbitmq:amqp-client'], deployable: undefined })
    expect(pomReader.read('pom.xml', '<project></project>')).toEqual([])
  })

  it('build.gradle(.kts): configurations, project() refs, plugins', () => {
    const [kts] = gradleReader.read('svc/build.gradle.kts', [
      'plugins {',
      '  kotlin("jvm") version "2.0.0"',
      '  id("org.springframework.boot") version "3.3.0"',
      '}',
      'dependencies {',
      '  implementation("org.springframework.kafka:spring-kafka:3.2.0")',
      '  runtimeOnly("org.postgresql:postgresql")',
      '  implementation(project(":libs:core"))',
      '  testImplementation("org.testcontainers:postgresql:1.19.0")',
      '  // implementation("commented:out:1")',
      '}',
    ].join('\n'))
    expect(kts).toMatchObject({ name: 'svc', packageName: ':svc', language: 'Kotlin', frameworks: ['Spring Boot'], dependencies: ['org.springframework.kafka:spring-kafka', 'org.postgresql:postgresql'], localRefs: ['libs/core'], deployable: true })
    const [groovy] = gradleReader.read('build.gradle', "apply plugin: 'java'\ndependencies {\n  implementation 'redis.clients:jedis:5.1.0'\n  api project(path: ':shared')\n}\n")
    expect(groovy).toMatchObject({ name: undefined, packageName: ':', language: 'Java', dependencies: ['redis.clients:jedis'], localRefs: ['shared'], deployable: undefined })
    expect(gradleSettingsReader.read('settings.gradle', "rootProject.name = 'x'\n")).toEqual([])
    expect(gradleSettingsReader.read('settings.gradle.kts', 'include("a", "b")\n')).toHaveLength(1)
  })

  it('.csproj: SDK, packages, project references, test projects', () => {
    const [worker] = csprojReader.read('src/W/W.csproj', '<Project Sdk="Microsoft.NET.Sdk.Worker"><PropertyGroup><AssemblyName>Acme.Worker</AssemblyName></PropertyGroup><ItemGroup><PackageReference Include="Confluent.Kafka" /><ProjectReference Include="../Core/Core.csproj" /></ItemGroup></Project>')
    expect(worker).toMatchObject({ name: 'Acme.Worker', frameworks: ['Worker Service'], dependencies: ['Confluent.Kafka'], localRefs: ['src/Core/Core.csproj'], deployable: true })
    const [exe] = csprojReader.read('C.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup></Project>')
    expect(exe).toMatchObject({ name: 'C', deployable: true })
    const [blazor] = csprojReader.read('B.csproj', '<Project Sdk="Microsoft.NET.Sdk.BlazorWebAssembly"></Project>')
    expect(blazor).toMatchObject({ frameworks: ['Blazor'] })
    expect(csprojReader.read('T.csproj', '<Project><PropertyGroup><IsTestProject>true</IsTestProject></PropertyGroup></Project>')).toEqual([])
  })

  it('Dockerfile: the final stage’s base image, following stage names', () => {
    expect(dockerfileReader.read('a/Dockerfile', 'FROM --platform=$BUILDPLATFORM node:20 AS deps\nFROM deps AS runtime\nCMD ["node"]\n'))
      .toEqual([{ kind: 'dockerfile', source: 'a/Dockerfile', dir: 'a', baseImage: 'node:20' }])
    expect(dockerfileReader.read('Dockerfile', 'FROM golang AS b\nFROM scratch\n')[0]).toMatchObject({ baseImage: undefined })
  })

  it('compose: build contexts resolved against the compose file, long-form depends_on, links', () => {
    const facts = composeReader.read('deploy/docker-compose.yml', [
      'services:',
      '  api:',
      '    build: ../api',
      '    depends_on: { db: { condition: service_healthy } }',
      '    links: ["cache:redis"]',
      '  db: { image: postgres }',
      '  outside:',
      '    build: ../../escape',
    ].join('\n'))
    expect(facts).toEqual([
      { kind: 'composeService', source: 'deploy/docker-compose.yml', name: 'api', image: undefined, buildDir: 'api', dependsOn: ['db', 'cache'] },
      { kind: 'composeService', source: 'deploy/docker-compose.yml', name: 'db', image: 'postgres', buildDir: undefined, dependsOn: [] },
      { kind: 'composeService', source: 'deploy/docker-compose.yml', name: 'outside', image: undefined, buildDir: undefined, dependsOn: [] },
    ])
    expect(composeReader.read('compose.yml', 'version: "3"\n')).toEqual([])
  })
})

describe('catalog', () => {
  it('matches client libraries per ecosystem', () => {
    expect(infraForDependency('go', 'github.com/jackc/pgx/v5')?.id).toBe('postgres')
    expect(infraForDependency('go', 'github.com/jackc/pgxpool')).toBeUndefined()
    expect(infraForDependency('java', 'org.mongodb:mongodb-driver-sync')?.id).toBe('mongodb')
    expect(infraForDependency('python', 'Confluent_Kafka')?.id).toBe('kafka')
    expect(infraForDependency('dotnet', 'stackexchange.redis')?.id).toBe('redis')
    expect(infraForDependency('node', 'left-pad')).toBeUndefined()
  })

  it('normalizes image references', () => {
    expect(normalizeImage('ghcr.io/acme/app:1.2@sha256:abc123')).toBe('acme/app')
    expect(normalizeImage('localhost:5000/app')).toBe('app')
    expect(normalizeImage('docker.io/library/postgres:16')).toBe('postgres')
    expect(normalizeImage('${REGISTRY}/api:latest')).toBe('api')
    expect(infraForImage('bitnami/kafka:3')?.id).toBe('kafka')
    expect(infraForImage('nginx')).toBeUndefined()
  })

  it('names runtimes from base images', () => {
    expect(runtimeForImage('mcr.microsoft.com/dotnet/aspnet:8.0')).toBe('.NET')
    expect(runtimeForImage('python:3.12-slim')).toBe('Python')
    expect(runtimeForImage('oven/bun:1')).toBe('Bun')
    expect(runtimeForImage('eclipse-temurin:21-jre')).toBe('Java')
    expect(runtimeForImage('busybox')).toBeUndefined()
    // Whole image names only: these merely start with a runtime's name.
    expect(runtimeForImage('phpmyadmin')).toBeUndefined()
    expect(runtimeForImage('prom/node-exporter:v1')).toBeUndefined()
    expect(runtimeForImage('nodered/node-red')).toBeUndefined()
    expect(runtimeForImage('bitnami/php-fpm:8')).toBe('PHP')
  })

  it('lets a meta-framework imply its UI library', () => {
    expect(detectFrameworks('node', ['react', 'next'])).toEqual(['Next.js'])
    expect(detectFrameworks('node', ['express', 'react'])).toEqual(['Express', 'React'])
  })

  it('resolves relative paths inside the repository only', () => {
    expect(resolvePath('a/b', '../c')).toBe('a/c')
    expect(resolvePath('a', '..\\x\\y.csproj')).toBe('x/y.csproj')
    expect(resolvePath('', '../out')).toBeNull()
    expect(resolvePath('a', '/abs')).toBeNull()
    expect(resolvePath('a', 'https://x')).toBeNull()
  })
})

describe('pomReader project name', () => {
  it('ignores the <name> of licenses, developers and the organization', () => {
    const [u] = pomReader.read('pom.xml', '<project><artifactId>svc</artifactId><organization><name>Acme Inc</name></organization><licenses><license><name>Apache-2.0</name></license></licenses><developers><developer><name>Ann</name></developer></developers></project>')
    expect(u).toMatchObject({ kind: 'unit', name: 'svc' })
  })
})

describe('stripXmlComments', () => {
  it('drops comments, including nested openers and an unterminated tail', () => {
    expect(stripXmlComments('a<!-- x -->b<!-- y -->c')).toBe('abc')
    expect(stripXmlComments('a<!--<!-- x -->-->b')).toBe('a-->b')
    expect(stripXmlComments('a<!-- never closed <dep/>')).toBe('a')
    expect(stripXmlComments('<!<!---->--')).not.toContain('<!--')
  })
})
