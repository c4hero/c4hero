import type { Ecosystem } from './types'

// What the scan recognises: client libraries and container images of
// well-known infrastructure (→ datastore / queue containers or external
// systems), and the frameworks that name a unit's technology. Pure data plus
// lookups; extend a list to teach the scan a new library.

export type InfraKind = 'datastore' | 'queue' | 'external'

export interface InfraDef {
  id: string
  label: string
  kind: InfraKind
  /** Client libraries per ecosystem. Go entries match as module-path
   *  prefixes (so `/v5` major versions match); Java entries are
   *  `groupId:artifactId`, or `groupId:` for a whole group. */
  libs: Partial<Record<Ecosystem, string[]>>
  /** Container image names, registry and tag stripped. */
  images?: string[]
  /** The `id` of the entry whose client libraries also talk to this one (a
   *  wire-compatible product): a Kafka client in a repo that runs Redpanda
   *  uses Redpanda, not a second, separate Kafka. */
  speaks?: string
}

export const INFRA: readonly InfraDef[] = [
  {
    id: 'postgres', label: 'PostgreSQL', kind: 'datastore',
    libs: {
      node: ['pg', 'postgres', 'pg-promise', '@neondatabase/serverless', '@vercel/postgres'],
      python: ['psycopg', 'psycopg2', 'psycopg2-binary', 'asyncpg', 'pg8000'],
      go: ['github.com/lib/pq', 'github.com/jackc/pgx'],
      rust: ['tokio-postgres', 'postgres'],
      java: ['org.postgresql:postgresql'],
      dotnet: ['Npgsql', 'Npgsql.EntityFrameworkCore.PostgreSQL'],
    },
    images: ['postgres', 'postgis/postgis', 'timescale/timescaledb', 'bitnami/postgresql'],
  },
  {
    id: 'mysql', label: 'MySQL', kind: 'datastore',
    libs: {
      node: ['mysql', 'mysql2'],
      python: ['mysqlclient', 'pymysql', 'aiomysql', 'mysql-connector-python'],
      go: ['github.com/go-sql-driver/mysql'],
      rust: ['mysql', 'mysql_async'],
      java: ['mysql:mysql-connector-java', 'com.mysql:mysql-connector-j', 'org.mariadb.jdbc:mariadb-java-client'],
      dotnet: ['MySql.Data', 'MySqlConnector', 'Pomelo.EntityFrameworkCore.MySql'],
    },
    images: ['mysql', 'mariadb', 'bitnami/mysql', 'bitnami/mariadb'],
  },
  {
    id: 'mongodb', label: 'MongoDB', kind: 'datastore',
    libs: {
      node: ['mongodb', 'mongoose'],
      python: ['pymongo', 'motor', 'mongoengine'],
      go: ['go.mongodb.org/mongo-driver'],
      rust: ['mongodb'],
      java: ['org.mongodb:', 'org.springframework.boot:spring-boot-starter-data-mongodb'],
      dotnet: ['MongoDB.Driver'],
    },
    images: ['mongo', 'bitnami/mongodb'],
  },
  {
    id: 'redis', label: 'Redis', kind: 'datastore',
    libs: {
      node: ['redis', 'ioredis', '@upstash/redis', '@redis/client'],
      python: ['redis', 'aioredis'],
      go: ['github.com/redis/go-redis', 'github.com/go-redis/redis', 'github.com/gomodule/redigo'],
      rust: ['redis'],
      java: ['redis.clients:jedis', 'io.lettuce:lettuce-core', 'org.springframework.boot:spring-boot-starter-data-redis'],
      dotnet: ['StackExchange.Redis'],
    },
    images: ['redis', 'valkey/valkey', 'bitnami/redis', 'redis/redis-stack', 'redis/redis-stack-server'],
  },
  {
    id: 'elasticsearch', label: 'Elasticsearch', kind: 'datastore',
    libs: {
      node: ['@elastic/elasticsearch'],
      python: ['elasticsearch'],
      go: ['github.com/elastic/go-elasticsearch'],
      rust: ['elasticsearch'],
      java: ['co.elastic.clients:elasticsearch-java', 'org.springframework.boot:spring-boot-starter-data-elasticsearch'],
      dotnet: ['Elastic.Clients.Elasticsearch', 'NEST'],
    },
    images: ['elasticsearch', 'elasticsearch/elasticsearch'],
  },
  {
    id: 'opensearch', label: 'OpenSearch', kind: 'datastore', speaks: 'elasticsearch',
    libs: {
      node: ['@opensearch-project/opensearch'],
      python: ['opensearch-py'],
      go: ['github.com/opensearch-project/opensearch-go'],
      rust: ['opensearch'],
      java: ['org.opensearch.client:'],
      dotnet: ['OpenSearch.Client', 'OpenSearch.Net'],
    },
    images: ['opensearchproject/opensearch', 'bitnami/opensearch'],
  },
  {
    id: 'memcached', label: 'Memcached', kind: 'datastore',
    libs: { node: ['memcached', 'memjs'], python: ['pymemcache', 'python-memcached'], go: ['github.com/bradfitz/gomemcache'] },
    images: ['memcached', 'bitnami/memcached'],
  },
  {
    id: 'kafka', label: 'Apache Kafka', kind: 'queue',
    libs: {
      node: ['kafkajs', 'node-rdkafka', '@confluentinc/kafka-javascript'],
      python: ['kafka-python', 'confluent-kafka', 'aiokafka'],
      go: ['github.com/segmentio/kafka-go', 'github.com/confluentinc/confluent-kafka-go', 'github.com/IBM/sarama', 'github.com/Shopify/sarama', 'github.com/twmb/franz-go'],
      rust: ['rdkafka'],
      java: ['org.apache.kafka:kafka-clients', 'org.springframework.kafka:spring-kafka'],
      dotnet: ['Confluent.Kafka'],
    },
    images: ['confluentinc/cp-kafka', 'bitnami/kafka', 'apache/kafka'],
  },
  {
    // Kafka-API compatible and used through Kafka clients, so it has no
    // client libraries of its own.
    id: 'redpanda', label: 'Redpanda', kind: 'queue', speaks: 'kafka',
    libs: {},
    images: ['redpandadata/redpanda', 'vectorized/redpanda'],
  },
  {
    id: 'rabbitmq', label: 'RabbitMQ', kind: 'queue',
    libs: {
      node: ['amqplib', 'amqp-connection-manager'],
      python: ['pika', 'aio-pika'],
      go: ['github.com/rabbitmq/amqp091-go', 'github.com/streadway/amqp'],
      rust: ['lapin'],
      java: ['com.rabbitmq:amqp-client', 'org.springframework.boot:spring-boot-starter-amqp'],
      dotnet: ['RabbitMQ.Client', 'MassTransit.RabbitMQ'],
    },
    images: ['rabbitmq', 'bitnami/rabbitmq'],
  },
  {
    id: 'nats', label: 'NATS', kind: 'queue',
    libs: { node: ['nats'], python: ['nats-py'], go: ['github.com/nats-io/nats.go'], rust: ['async-nats', 'nats'], java: ['io.nats:jnats'], dotnet: ['NATS.Client', 'NATS.Net'] },
    images: ['nats'],
  },
  {
    id: 's3', label: 'Amazon S3', kind: 'external',
    libs: {
      node: ['@aws-sdk/client-s3'],
      go: ['github.com/aws/aws-sdk-go-v2/service/s3'],
      rust: ['aws-sdk-s3'],
      java: ['software.amazon.awssdk:s3', 'com.amazonaws:aws-java-sdk-s3'],
      dotnet: ['AWSSDK.S3'],
    },
  },
  {
    id: 'stripe', label: 'Stripe', kind: 'external',
    libs: { node: ['stripe'], python: ['stripe'], go: ['github.com/stripe/stripe-go'], rust: ['async-stripe'], java: ['com.stripe:stripe-java'], dotnet: ['Stripe.net'] },
  },
  {
    id: 'sendgrid', label: 'SendGrid', kind: 'external',
    libs: { node: ['@sendgrid/mail'], python: ['sendgrid'], go: ['github.com/sendgrid/sendgrid-go'], java: ['com.sendgrid:sendgrid-java'], dotnet: ['SendGrid'] },
  },
  {
    id: 'twilio', label: 'Twilio', kind: 'external',
    libs: { node: ['twilio'], python: ['twilio'], go: ['github.com/twilio/twilio-go'], java: ['com.twilio.sdk:twilio'], dotnet: ['Twilio'] },
  },
  {
    id: 'openai', label: 'OpenAI API', kind: 'external',
    libs: { node: ['openai'], python: ['openai'], go: ['github.com/openai/openai-go', 'github.com/sashabaranov/go-openai'], rust: ['async-openai'], java: ['com.openai:openai-java'], dotnet: ['OpenAI'] },
  },
  {
    id: 'anthropic', label: 'Anthropic API', kind: 'external',
    libs: { node: ['@anthropic-ai/sdk'], python: ['anthropic'], go: ['github.com/anthropics/anthropic-sdk-go'], java: ['com.anthropic:anthropic-java'], dotnet: ['Anthropic'] },
  },
]

/** Images of local developer tooling: proposed, but not selected by default. */
export const DEV_TOOL_IMAGES: ReadonlySet<string> = new Set([
  'adminer', 'dpage/pgadmin4', 'mailhog/mailhog', 'axllent/mailpit', 'rediscommander/redis-commander',
  'provectuslabs/kafka-ui', 'localstack/localstack', 'mongo-express', 'phpmyadmin', 'phpmyadmin/phpmyadmin',
  'confluentinc/cp-zookeeper', 'zookeeper', 'bitnami/zookeeper', 'portainer/portainer-ce', 'maildev/maildev',
])

function libMatches(eco: Ecosystem, pattern: string, dep: string): boolean {
  if (eco === 'go') return dep === pattern || dep.startsWith(`${pattern}/`)
  if (eco === 'java' && pattern.endsWith(':')) return dep.startsWith(pattern)
  if (eco === 'python') return normalizePyName(dep) === normalizePyName(pattern)
  if (eco === 'dotnet') return dep.toLowerCase() === pattern.toLowerCase()
  return dep === pattern
}

/** The infrastructure a runtime dependency is a client for, if any. */
export function infraForDependency(eco: Ecosystem, dep: string): InfraDef | undefined {
  return INFRA.find((d) => (d.libs[eco] ?? []).some((p) => libMatches(eco, p, dep)))
}

/** `ghcr.io/org/app:1.2@sha256:…` → `org/app`; `library/postgres` → `postgres`. */
export function normalizeImage(image: string): string {
  let s = image.trim().toLowerCase().replace(/@sha256:[0-9a-f]+$/, '')
  // Variables (`${REGISTRY}/app`) can't be resolved; drop them.
  s = s.replace(/\$\{[^}]*\}\/?/g, '')
  const parts = s.split('/')
  if (parts.length > 1 && (/[.:]/.test(parts[0]) || parts[0] === 'localhost')) parts.shift()
  s = parts.join('/')
  s = s.replace(/:[^/]*$/, '')
  return s.replace(/^library\//, '')
}

/** Ids of the entries a client library of `id` can be talking to: itself,
 *  then the wire-compatible ones (`speaks`). */
export function infraIdsServing(id: string): string[] {
  return [id, ...INFRA.filter((d) => d.speaks === id).map((d) => d.id)]
}

export function infraForImage(image: string): InfraDef | undefined {
  const name = normalizeImage(image)
  return INFRA.find((d) => (d.images ?? []).includes(name))
}

/** PEP 503 normalisation: case-insensitive, `-` `_` `.` equivalent. */
export function normalizePyName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

// ─── Frameworks ──────────────────────────────────────────────────────
//
// In priority order per ecosystem: the first match names the technology.
// `frontend` marks a browser UI framework (the unit is a web app).

interface FrameworkDef { label: string; deps: string[] }

const FRAMEWORKS: Partial<Record<Ecosystem, FrameworkDef[]>> = {
  node: [
    { label: 'Next.js', deps: ['next'] },
    { label: 'Nuxt', deps: ['nuxt'] },
    { label: 'Remix', deps: ['@remix-run/node', '@remix-run/react', '@react-router/node'] },
    { label: 'SvelteKit', deps: ['@sveltejs/kit'] },
    { label: 'Astro', deps: ['astro'] },
    { label: 'Angular', deps: ['@angular/core'] },
    { label: 'React Native', deps: ['react-native'] },
    { label: 'Electron', deps: ['electron'] },
    { label: 'NestJS', deps: ['@nestjs/core'] },
    { label: 'Express', deps: ['express'] },
    { label: 'Fastify', deps: ['fastify'] },
    { label: 'Hono', deps: ['hono'] },
    { label: 'Koa', deps: ['koa'] },
    { label: 'React', deps: ['react'] },
    { label: 'Vue', deps: ['vue'] },
    { label: 'Svelte', deps: ['svelte'] },
    { label: 'Solid', deps: ['solid-js'] },
  ],
  go: [
    { label: 'Gin', deps: ['github.com/gin-gonic/gin'] },
    { label: 'Echo', deps: ['github.com/labstack/echo'] },
    { label: 'Fiber', deps: ['github.com/gofiber/fiber'] },
    { label: 'chi', deps: ['github.com/go-chi/chi'] },
    { label: 'gorilla/mux', deps: ['github.com/gorilla/mux'] },
    { label: 'gRPC', deps: ['google.golang.org/grpc'] },
  ],
  rust: [
    { label: 'Axum', deps: ['axum'] },
    { label: 'Actix Web', deps: ['actix-web'] },
    { label: 'Rocket', deps: ['rocket'] },
    { label: 'warp', deps: ['warp'] },
    { label: 'Tauri', deps: ['tauri'] },
    { label: 'tonic', deps: ['tonic'] },
  ],
  python: [
    { label: 'Django', deps: ['django'] },
    { label: 'FastAPI', deps: ['fastapi'] },
    { label: 'Flask', deps: ['flask'] },
    { label: 'Starlette', deps: ['starlette'] },
    { label: 'Streamlit', deps: ['streamlit'] },
    { label: 'Celery', deps: ['celery'] },
  ],
  java: [
    { label: 'Spring Boot', deps: ['org.springframework.boot:'] },
    { label: 'Quarkus', deps: ['io.quarkus:'] },
    { label: 'Micronaut', deps: ['io.micronaut:'] },
  ],
}

/** Frameworks a unit's dependencies name, in priority order (at most two). */
export function detectFrameworks(eco: Ecosystem, deps: readonly string[]): string[] {
  const out: string[] = []
  for (const fw of FRAMEWORKS[eco] ?? []) {
    if (fw.deps.some((p) => deps.some((d) => libMatches(eco, p, d)))) out.push(fw.label)
  }
  // A meta-framework already implies its UI library (Next.js ⇒ React).
  const implied: Record<string, string[]> = {
    'Next.js': ['React'], Remix: ['React'], 'React Native': ['React'], Nuxt: ['Vue'], SvelteKit: ['Svelte'],
  }
  const drop = new Set(out.flatMap((f) => implied[f] ?? []))
  return out.filter((f) => !drop.has(f)).slice(0, 2)
}

/** The runtime a Docker base image names, for a container known only from
 *  its Dockerfile or compose service. */
export function runtimeForImage(image: string): string | undefined {
  const name = normalizeImage(image)
  const last = name.split('/').pop() ?? name
  const table: [RegExp, string][] = [
    [/^(node|bun|deno)$/, last.startsWith('bun') ? 'Bun' : last.startsWith('deno') ? 'Deno' : 'Node.js'],
    [/^python$/, 'Python'],
    [/^(golang|go)$/, 'Go'],
    [/^rust$/, 'Rust'],
    [/^(openjdk|eclipse-temurin|amazoncorretto|maven|gradle|java)/, 'Java'],
    [/^(aspnet|runtime|sdk)$/, '.NET'],
    [/^ruby$/, 'Ruby'],
    [/^php(-fpm)?$/, 'PHP'],
    [/^nginx/, 'Nginx'],
    [/^caddy/, 'Caddy'],
    [/^traefik/, 'Traefik'],
    [/^httpd/, 'Apache HTTP Server'],
  ]
  if (name.startsWith('mcr.microsoft.com/dotnet') || name.startsWith('dotnet/')) return '.NET'
  for (const [re, label] of table) if (re.test(last)) return label
  return undefined
}
