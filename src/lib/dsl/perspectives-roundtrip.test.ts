import { describe, it, expect } from 'vitest'
import { parseDSL, serializeDSL } from '@/lib/dsl'

describe('Structurizr perspectives DSL round-trip', () => {
  it('parses and round-trips perspectives across all element, deployment, and relationship types', () => {
    const source = `
workspace "Perspectives Full" {
    model {
        user = person "User" {
            perspectives {
                Security "Authenticates via OIDC" "High"
                "Data Privacy" "Owns PII"
            }
        }
        sys = softwareSystem "Platform" {
            perspectives {
                Cost "Core platform spend" "$2,400/mo"
            }
            api = container "API" "REST API" "Go" {
                perspectives {
                    Reliability "Multi-AZ deployment" "99.95%"
                }
                auth = component "Auth" "Validates JWTs" "Go" {
                    perspectives {
                        Security "Zero-trust verifier"
                    }
                }
            }
        }
        user -> api "Calls" "HTTPS" {
            perspectives {
                Security "TLS 1.3 + WAF"
                Latency "p99 under 80ms" "80ms"
            }
        }
        deploymentEnvironment "Production" {
            aws = deploymentNode "AWS" {
                perspectives {
                    Cost "Production AWS account" "$5k/mo"
                }
                alb = infrastructureNode "ALB" "Load balancer" "AWS ALB" {
                    perspectives {
                        Security "Managed WAF rules" "Enabled"
                    }
                }
                apiInst = containerInstance api {
                    perspectives {
                        Availability "Active-active replicas" "3x"
                    }
                }
                sysInst = softwareSystemInstance sys {
                    perspectives {
                        Tier "Mission critical" "T0"
                    }
                }
            }
        }
    }
    views {
        systemLandscape "Landscape" {
            include *
        }
    }
}
`
    const first = parseDSL(source)
    expect(first.errors).toEqual([])

    const person = first.workspace.model.people[0]
    expect(person.perspectives).toEqual([
      { name: 'Security', description: 'Authenticates via OIDC', value: 'High' },
      { name: 'Data Privacy', description: 'Owns PII' },
    ])

    const sys = first.workspace.model.softwareSystems[0]
    expect(sys.perspectives).toEqual([{ name: 'Cost', description: 'Core platform spend', value: '$2,400/mo' }])
    expect(sys.containers[0].perspectives).toEqual([{ name: 'Reliability', description: 'Multi-AZ deployment', value: '99.95%' }])
    expect(sys.containers[0].components[0].perspectives).toEqual([{ name: 'Security', description: 'Zero-trust verifier' }])

    const rel = first.workspace.model.relationships[0]
    expect(rel.perspectives).toEqual([
      { name: 'Security', description: 'TLS 1.3 + WAF' },
      { name: 'Latency', description: 'p99 under 80ms', value: '80ms' },
    ])

    const dn = first.workspace.model.deploymentEnvironments[0].deploymentNodes[0]
    expect(dn.perspectives).toEqual([{ name: 'Cost', description: 'Production AWS account', value: '$5k/mo' }])
    expect(dn.infrastructureNodes[0].perspectives).toEqual([{ name: 'Security', description: 'Managed WAF rules', value: 'Enabled' }])
    expect(dn.containerInstances[0].perspectives).toEqual([{ name: 'Availability', description: 'Active-active replicas', value: '3x' }])
    expect(dn.softwareSystemInstances[0].perspectives).toEqual([{ name: 'Tier', description: 'Mission critical', value: 'T0' }])

    const serialized = serializeDSL(first.workspace)
    expect(serialized).toContain('perspectives {')

    const second = parseDSL(serialized)
    expect(second.errors).toEqual([])
    expect(second.workspace.model.people[0].perspectives).toEqual(person.perspectives)
    expect(second.workspace.model.softwareSystems[0].perspectives).toEqual(sys.perspectives)
    expect(second.workspace.model.softwareSystems[0].containers[0].perspectives).toEqual(sys.containers[0].perspectives)
    expect(second.workspace.model.softwareSystems[0].containers[0].components[0].perspectives).toEqual(sys.containers[0].components[0].perspectives)
    expect(second.workspace.model.relationships[0].perspectives).toEqual(rel.perspectives)

    const dn2 = second.workspace.model.deploymentEnvironments[0].deploymentNodes[0]
    expect(dn2.perspectives).toEqual(dn.perspectives)
    expect(dn2.infrastructureNodes[0].perspectives).toEqual(dn.infrastructureNodes[0].perspectives)
    expect(dn2.containerInstances[0].perspectives).toEqual(dn.containerInstances[0].perspectives)
    expect(dn2.softwareSystemInstances[0].perspectives).toEqual(dn.softwareSystemInstances[0].perspectives)

    // Idempotent second serialization
    expect(serializeDSL(second.workspace)).toBe(serialized)
  })

  it('escapes quotes inside perspective strings without double-escaping', () => {
    const { workspace, errors } = parseDSL(`
      workspace "Quotes" {
        model {
          s = softwareSystem "API" {
            perspectives {
              Security "Enforces \\"strict\\" CORS" "Tier \\"A\\""
            }
          }
        }
        views {}
      }
    `)
    expect(errors).toEqual([])
    expect(workspace.model.softwareSystems[0].perspectives).toEqual([
      { name: 'Security', description: 'Enforces "strict" CORS', value: 'Tier "A"' },
    ])
    const dsl = serializeDSL(workspace)
    const reparsed = parseDSL(dsl)
    expect(reparsed.errors).toEqual([])
    expect(reparsed.workspace.model.softwareSystems[0].perspectives).toEqual([
      { name: 'Security', description: 'Enforces "strict" CORS', value: 'Tier "A"' },
    ])
  })

  it('overwrites duplicate perspective names case-insensitively (last wins)', () => {
    const { workspace, errors } = parseDSL(`
      workspace "Dedup" {
        model {
          s = softwareSystem "API" {
            perspectives {
              Security "First note"
              security "Updated note" "High"
            }
          }
        }
        views {}
      }
    `)
    expect(errors).toEqual([])
    expect(workspace.model.softwareSystems[0].perspectives).toEqual([
      { name: 'security', description: 'Updated note', value: 'High' },
    ])
  })
})
