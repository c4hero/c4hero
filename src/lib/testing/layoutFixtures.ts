/**
 * Fixture workspaces for the layout-quality checks (TEA-66): the sample
 * templates plus synthetic DSL that stresses nested deployment boundaries,
 * groups inside and across system boundaries, and an unstructured graph.
 */
import type { Workspace } from '@/types/model'
import { parseDSL } from '@/lib/dsl'
import hierarchicalLandscapeDsl from '@/lib/dsl/__fixtures__/hierarchical-landscape.dsl?raw'
import {
  createBigBankSample,
  createEventDrivenTemplate,
  createMicroservicesTemplate,
  createMonolithTemplate,
} from '@/lib/templates'

export const DEPLOYMENT_DSL = `
workspace "Shop" {
  model {
    user = person "Shopper"
    shop = softwareSystem "Shop" {
      web = container "Web"
      api = container "API"
      worker = container "Worker"
      db = container "Database"
      cache = container "Cache"
      queue = container "Queue"
    }
    pay = softwareSystem "Payments"
    user -> web "Uses"
    web -> api "Calls"
    api -> db "Reads"
    api -> cache "Caches"
    api -> queue "Publishes"
    worker -> queue "Consumes"
    worker -> db "Writes"
    api -> pay "Charges"
    deploymentEnvironment "Live" {
      deploymentNode "AWS" {
        deploymentNode "us-east-1" {
          deploymentNode "Edge" {
            cdn = infrastructureNode "CDN"
            liveWeb = containerInstance web
          }
          deploymentNode "App tier" {
            deploymentNode "EKS" {
              liveApi = containerInstance api
              liveWorker = containerInstance worker
            }
          }
          deploymentNode "Data tier" {
            deploymentNode "RDS" {
              liveDb = containerInstance db
            }
            deploymentNode "ElastiCache" {
              liveCache = containerInstance cache
            }
            deploymentNode "SQS" {
              liveQueue = containerInstance queue
            }
          }
        }
        deploymentNode "us-west-2" {
          deploymentNode "RDS replica" {
            replicaDb = containerInstance db
          }
        }
      }
      deploymentNode "Payments provider" {
        livePay = softwareSystemInstance pay
      }
      cdn -> liveWeb "Serves"
    }
  }
  views {
    deployment * "Live" "LiveDeployment" {
      include *
      autoLayout lr
    }
  }
}
`

export const GROUPS_DSL = `
workspace "Groups" {
  model {
    user = person "User"
    a = softwareSystem "Alpha" {
      group "Frontend" {
        a1 = container "A1"
        a2 = container "A2"
      }
      group "Backend" {
        a3 = container "A3"
        a4 = container "A4"
        a5 = container "A5"
      }
      a6 = container "A6"
    }
    b = softwareSystem "Beta" {
      b1 = container "B1"
      b2 = container "B2"
      b3 = container "B3"
    }
    c = softwareSystem "Gamma" {
      c1 = container "C1"
      c2 = container "C2"
    }
    group "Partners" {
      p1 = softwareSystem "Partner 1"
      p2 = softwareSystem "Partner 2"
    }
    user -> a1 "Uses"
    a1 -> a3 "Calls"
    a2 -> a4 "Calls"
    a3 -> a5 "Calls"
    a4 -> b1 "Calls"
    a5 -> c1 "Calls"
    a6 -> b2 "Calls"
    b1 -> b3 "Calls"
    c1 -> c2 "Calls"
    b2 -> p1 "Calls"
    c2 -> p2 "Calls"
    a3 -> a6 "Calls"
    p1 -> b3 "Calls"
  }
  views {
    container a "Alpha" {
      include user a1 a2 a3 a4 a5 a6 b1 b2 b3 c1 c2 p1 p2
      autoLayout tb
    }
    systemLandscape "Landscape" {
      include *
      autoLayout lr
    }
  }
}
`

/** A seeded, unstructured system landscape: no boundaries, cross-links. */
export function randomLandscapeDsl(nodes: number, edges: number, seed = 7): string {
  let state = seed
  const next = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state }
  const lines: string[] = []
  for (let i = 0; i < nodes; i++) lines.push(`    s${i} = softwareSystem "System ${i}"`)
  const seen = new Set<string>()
  for (let e = 0; e < edges; e++) {
    const a = next() % nodes
    const b = next() % nodes
    if (a === b || seen.has(`${a}-${b}`)) continue
    seen.add(`${a}-${b}`)
    lines.push(`    s${a} -> s${b} "Uses"`)
  }
  return `workspace "Random" {\n  model {\n${lines.join('\n')}\n  }\n  views {\n    systemLandscape "Random" {\n      include *\n      autoLayout tb\n    }\n  }\n}\n`
}

/** A container view with `systems` boundaries of `perSystem` containers each,
 *  a group in every system and chains of calls across systems. */
export function bigContainerDsl(systems: number, perSystem: number): string {
  const lines: string[] = []
  const ids: string[] = []
  for (let s = 0; s < systems; s++) {
    lines.push(`    sys${s} = softwareSystem "System ${s}" {`)
    lines.push(`      group "Core ${s}" {`)
    for (let c = 0; c < 3; c++) { lines.push(`        c${s}_${c} = container "C ${s}.${c}"`); ids.push(`c${s}_${c}`) }
    lines.push('      }')
    for (let c = 3; c < perSystem; c++) { lines.push(`      c${s}_${c} = container "C ${s}.${c}"`); ids.push(`c${s}_${c}`) }
    lines.push('    }')
  }
  for (let s = 0; s < systems; s++) {
    for (let c = 1; c < perSystem; c++) lines.push(`    c${s}_${Math.floor((c - 1) / 2)} -> c${s}_${c} "Calls"`)
    if (s + 1 < systems) lines.push(`    c${s}_${perSystem - 1} -> c${s + 1}_0 "Calls"`)
  }
  return `workspace "Big" {\n  model {\n${lines.join('\n')}\n  }\n  views {\n    container sys0 "Big" {\n      include ${ids.join(' ')}\n      autoLayout tb\n    }\n  }\n}\n`
}

function parsed(dsl: string): Workspace {
  const { workspace, errors } = parseDSL(dsl)
  if (errors.length > 0) throw new Error(errors.map((e) => e.message).join('\n'))
  return workspace
}

export type LayoutFixture = { name: string; make: () => Workspace }

export const LAYOUT_FIXTURES: LayoutFixture[] = [
  { name: 'bigBank', make: createBigBankSample },
  { name: 'microservices', make: createMicroservicesTemplate },
  { name: 'monolith', make: createMonolithTemplate },
  { name: 'eventDriven', make: createEventDrivenTemplate },
  { name: 'deployment', make: () => parsed(DEPLOYMENT_DSL) },
  { name: 'groups', make: () => parsed(GROUPS_DSL) },
  { name: 'random', make: () => parsed(randomLandscapeDsl(18, 30)) },
  { name: 'hierarchical', make: () => parsed(hierarchicalLandscapeDsl) },
]
