import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from '@/store/workspace'
import { parseDSL } from '@/lib/dsl'
import BottomHighlighterBar from './BottomHighlighterBar'

describe('BottomHighlighterBar — relationship statuses', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().closeWorkspace()
    useWorkspaceStore.getState().setHighlighterOpenFacet(null)
  })

  it('counts relationship statuses alongside element statuses and surfaces relationship-only custom statuses', async () => {
    const user = userEvent.setup()
    const { workspace, errors } = parseDSL(`
      workspace "Status Bar" {
        model {
          a = softwareSystem "A" {
            properties {
              "c4hero.status" "Live"
            }
          }
          b = softwareSystem "B"
          c = softwareSystem "C"
          a -> b "Primary call" {
            properties {
              "c4hero.status" "Live"
            }
          }
          b -> c "Experimental bridge" {
            properties {
              "c4hero.status" "Shadow"
            }
          }
        }
        views {
          systemLandscape "Land" { include * }
        }
      }
    `)
    expect(errors).toEqual([])
    useWorkspaceStore.getState().loadWorkspace(workspace)
    render(<BottomHighlighterBar />)

    await user.click(screen.getByTestId('highlighter-segment-status'))

    const dialog = screen.getByRole('dialog', { name: /Highlight by Status/ })
    // Live appears on 1 element + 1 relationship = 2 matches.
    const liveChip = dialog.querySelector('button[title="Live (2 matches)"]')
    expect(liveChip).not.toBeNull()
    // Shadow only appears on a relationship = 1 match.
    const shadowChip = dialog.querySelector('button[title="Shadow (1 match)"]')
    expect(shadowChip).not.toBeNull()

    await user.click(shadowChip!)
    expect(useWorkspaceStore.getState().activeStatusFilter).toEqual(['Shadow'])
  })

  it('counts derived deployment relationship statuses on deployment views', async () => {
    const user = userEvent.setup()
    const { workspace, errors } = parseDSL(`
      workspace "Deploy Status" {
        model {
          sys = softwareSystem "App" {
            web = container "Web"
            db = container "DB"
            web -> db "Reads" {
              properties {
                "c4hero.status" "Deprecated"
              }
            }
          }
          deploymentEnvironment "Prod" {
            deploymentNode "Host" {
              w = containerInstance web
              d = containerInstance db
            }
          }
        }
        views {
          deployment sys "Prod" "ProdDeploy" { include * }
        }
      }
    `)
    expect(errors).toEqual([])
    useWorkspaceStore.getState().loadWorkspace(workspace)
    render(<BottomHighlighterBar />)

    await user.click(screen.getByTestId('highlighter-segment-status'))
    const dialog = screen.getByRole('dialog', { name: /Highlight by Status/ })
    expect(dialog.querySelector('button[title="Deprecated (1 match)"]')).not.toBeNull()
  })
})
