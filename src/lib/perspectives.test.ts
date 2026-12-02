import { describe, it, expect } from 'vitest'
import {
  findPerspective,
  normalizePerspectives,
  perspectiveBadgeText,
  perspectiveColor,
  perspectivesEqual,
  upsertPerspective,
  workspacePerspectiveNames,
} from './perspectives'
import { parseDSL } from '@/lib/dsl'

describe('perspectives helpers', () => {
  it('returns curated colours for well-known perspectives and deterministic HSL for custom ones', () => {
    expect(perspectiveColor('Security')).toBe(perspectiveColor('security'))
    expect(perspectiveColor('Security')).toMatch(/^#/)
    const custom = perspectiveColor('Data Residency')
    expect(custom).toMatch(/^hsl\(\d+, 68%, 62%\)$/)
    expect(perspectiveColor('data residency')).toBe(custom)
  })

  it('gives a colour to names that match built-in object properties', () => {
    for (const name of ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty']) {
      expect(perspectiveColor(name), name).toMatch(/^hsl\(\d+, 68%, 62%\)$/)
    }
  })

  it('finds perspectives case-insensitively', () => {
    const list = [{ name: 'Security', description: 'mTLS', value: 'High' }]
    expect(findPerspective(list, 'security')).toEqual(list[0])
    expect(findPerspective(list, 'Cost')).toBeUndefined()
    expect(findPerspective(list, null)).toBeUndefined()
  })

  it('normalizes whitespace, drops blank names/descriptions, and deduplicates case-insensitively (last wins)', () => {
    const normalized = normalizePerspectives([
      { name: ' Security ', description: 'Old desc' },
      { name: '   ', description: 'Ignored' },
      { name: 'Empty', description: '   ', value: '' },
      { name: 'security', description: 'OAuth2 + mTLS', value: ' High ' },
      { name: 'Cost', description: '  ', value: '$500/mo' },
    ])
    expect(normalized).toEqual([
      { name: 'security', description: 'OAuth2 + mTLS', value: 'High' },
    ])
    expect(normalizePerspectives([])).toBeUndefined()
  })

  it('upserts by case-insensitive name while preserving declaration order', () => {
    const initial = [
      { name: 'Security', description: 'TLS' },
      { name: 'Cost', description: '$100/mo' },
    ]
    const updated = upsertPerspective(initial, { name: 'security', description: 'mTLS', value: 'High' })
    expect(updated).toEqual([
      { name: 'security', description: 'mTLS', value: 'High' },
      { name: 'Cost', description: '$100/mo' },
    ])
    const appended = upsertPerspective(updated, { name: 'Reliability', description: '99.9%' })
    expect(appended).toHaveLength(3)
  })

  it('compares perspective lists accurately', () => {
    expect(perspectivesEqual(undefined, [])).toBe(true)
    expect(
      perspectivesEqual(
        [{ name: 'Security', description: 'TLS', value: 'High' }],
        [{ name: 'Security', description: 'TLS', value: 'High' }],
      ),
    ).toBe(true)
    expect(
      perspectivesEqual(
        [{ name: 'Security', description: 'TLS' }],
        [{ name: 'Security', description: 'TLS', value: 'High' }],
      ),
    ).toBe(false)
  })

  it('collects distinct sorted perspective names across model, deployment, and relationships', () => {
    const { workspace } = parseDSL(`
      workspace "Test" {
        model {
          u = person "User" {
            perspectives {
              Security "OIDC"
            }
          }
          s = softwareSystem "Sys" {
            c = container "API" {
              perspectives {
                security "JWT"
                Cost "Cluster" "$1k/mo"
              }
            }
          }
          u -> s "Calls" {
            perspectives {
              Latency "p99 < 50ms"
            }
          }
          deploymentEnvironment "Prod" {
            dn = deploymentNode "AWS" {
              perspectives {
                Compliance "SOC2"
              }
              ci = containerInstance c {
                perspectives {
                  Availability "3 replicas"
                }
              }
            }
          }
        }
        views {}
      }
    `)
    expect(workspacePerspectiveNames(workspace)).toEqual([
      'Availability',
      'Compliance',
      'Cost',
      'Latency',
      'Security',
    ])
  })

  it('formats concise badge text preferring value over description', () => {
    expect(perspectiveBadgeText({ name: 'Cost', description: 'Main cluster', value: '$2k/mo' })).toBe('$2k/mo')
    expect(perspectiveBadgeText({ name: 'Security', description: 'Short note' })).toBe('Short note')
    expect(perspectiveBadgeText({ name: 'Security', description: 'A'.repeat(40) }, 10)).toBe('AAAAAAAAA…')
  })
})
