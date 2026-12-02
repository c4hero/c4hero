import { describe, expect, it } from 'vitest'
import { parseDSL } from '@/lib/dsl'
import {
  buildFlowFrames,
  compareStepOrder,
  computePlaybackVisuals,
  nextPlaybackSpeedMs,
  laneLetter,
  playbackSpeedLabel,
} from './flowPlayback'

const PARALLEL_FLOW_DSL = `
workspace "Checkout" {
  model {
    user = person "Customer"
    shop = softwareSystem "Shop" {
      spa = container "Web App"
      api = container "Order API"
      db = container "Orders DB"
      mailer = container "Mailer"
      user -> spa "Submits checkout"
      spa -> api "POST /orders" "HTTPS"
      api -> db "Persists order" "SQL"
      api -> mailer "Sends confirmation" "AMQP" {
        properties {
          "c4hero.interactionStyle" "Asynchronous"
        }
      }
    }
  }
  views {
    systemContext shop "Context" { include * }
    dynamic shop "CheckoutFlow" "Order checkout" {
      user -> spa "Submits checkout"
      spa -> api "Creates order"
      {
        api -> db "Writes order row"
      }
      api -> mailer "Queues receipt email"
      api -> spa "Returns 201 Created"
      autoLayout lr
    }
  }
}
`

describe('compareStepOrder', () => {
  it('sorts numeric orders numerically rather than lexicographically', () => {
    expect(['10', '2', '1', '2b', '2a'].sort(compareStepOrder)).toEqual(['1', '2', '2a', '2b', '10'])
  })
})

describe('buildFlowFrames', () => {
  it('returns empty for non-dynamic views or empty dynamic views', () => {
    const { workspace } = parseDSL(PARALLEL_FLOW_DSL)
    expect(buildFlowFrames(workspace, workspace.views.systemContextViews[0])).toEqual([])
    expect(buildFlowFrames(workspace, undefined)).toEqual([])
    expect(buildFlowFrames(null, workspace.views.dynamicViews[0])).toEqual([])

    const emptyDynamic = { ...workspace.views.dynamicViews[0], relationships: [] }
    expect(buildFlowFrames(workspace, emptyDynamic)).toEqual([])
  })

  it('groups parallel steps sharing an order into one frame and preserves response metadata', () => {
    const { workspace, errors } = parseDSL(PARALLEL_FLOW_DSL)
    expect(errors).toEqual([])
    const view = workspace.views.dynamicViews[0]
    const frames = buildFlowFrames(workspace, view)

    expect(frames).toHaveLength(4)
    expect(frames.map((f) => f.order)).toEqual(['1', '2', '3', '4'])
    expect(frames.map((f) => f.isParallel)).toEqual([false, false, true, false])

    // Frame 2 (step 3) has both parallel fanout steps
    expect(frames[2].steps).toHaveLength(2)
    expect(frames[2].steps.map((s) => s.description)).toEqual(['Writes order row', 'Queues receipt email'])
    expect(frames[2].steps[0].technology).toBe('SQL')
    expect(frames[2].steps[1].interactionStyle).toBe('Asynchronous')
    expect(frames[2].activeEdgeIds.size).toBe(2)

    // Frame 3 (step 4) is the response step travelling api -> spa
    expect(frames[3].steps).toHaveLength(1)
    expect(frames[3].steps[0].response).toBe(true)
    expect(frames[3].steps[0].sourceName).toBe('Order API')
    expect(frames[3].steps[0].destinationName).toBe('Web App')
  })

  it('aligns multi-step parallel branches into concurrent frames by order', () => {
    const dsl = `workspace {
      model {
        a = softwareSystem "A"
        b = softwareSystem "B"
        c = softwareSystem "C"
        d = softwareSystem "D"
        a -> b "start"
        b -> c "b1"
        c -> d "b2"
        b -> d "alt"
      }
      views {
        dynamic * "Branch" {
          a -> b "start"
          {
            b -> c "branch 1 step 1"
            c -> d "branch 1 step 2"
          }
          b -> d "branch 2 step 1"
        }
      }
    }`
    const { workspace } = parseDSL(dsl)
    const frames = buildFlowFrames(workspace, workspace.views.dynamicViews[0])
    expect(frames.map((f) => ({ order: f.order, count: f.steps.length }))).toEqual([
      { order: '1', count: 1 },
      { order: '2', count: 2 },
      { order: '3', count: 1 },
    ])
  })
})

describe('computePlaybackVisuals', () => {
  it('returns null for empty frames', () => {
    expect(computePlaybackVisuals([], 0)).toBeNull()
  })

  it('classifies active, visited, and inactive nodes and edges across frames', () => {
    const { workspace } = parseDSL(PARALLEL_FLOW_DSL)
    const frames = buildFlowFrames(workspace, workspace.views.dynamicViews[0])

    // Frame 0: user -> spa
    const f0 = computePlaybackVisuals(frames, 0)!
    expect(f0.nodeState('user')).toBe('active')
    expect(f0.nodeState('spa')).toBe('active')
    expect(f0.nodeState('api')).toBe('inactive')
    expect(f0.edgeState(frames[0].steps[0].edgeId)).toBe('active')
    expect(f0.edgeState(frames[1].steps[0].edgeId)).toBe('inactive')

    // Frame 2 (parallel): api -> db AND api -> mailer
    const f2 = computePlaybackVisuals(frames, 2)!
    expect(f2.nodeState('api')).toBe('active')
    expect(f2.nodeState('db')).toBe('active')
    expect(f2.nodeState('mailer')).toBe('active')
    expect(f2.nodeState('user')).toBe('visited')
    expect(f2.nodeState('spa')).toBe('visited')
    expect(f2.edgeState(frames[0].steps[0].edgeId)).toBe('visited')
    expect(f2.edgeState(frames[1].steps[0].edgeId)).toBe('visited')
    expect(f2.edgeState(frames[2].steps[0].edgeId)).toBe('active')
    expect(f2.edgeState(frames[2].steps[1].edgeId)).toBe('active')
    expect(f2.edgeState(frames[3].steps[0].edgeId)).toBe('inactive')

    // Frame 3 (response): api -> spa promotes spa back from visited to active
    const f3 = computePlaybackVisuals(frames, 99)! // clamps to last frame
    expect(f3.frameIndex).toBe(3)
    expect(f3.nodeState('api')).toBe('active')
    expect(f3.nodeState('spa')).toBe('active')
    expect(f3.nodeState('db')).toBe('visited')
    expect(f3.nodeState('mailer')).toBe('visited')
  })
})

describe('playback speed helpers', () => {
  it('cycles through speeds and formats labels', () => {
    expect(playbackSpeedLabel(2500)).toBe('1×')
    expect(nextPlaybackSpeedMs(2500)).toBe(1500)
    expect(playbackSpeedLabel(1500)).toBe('1.5×')
    expect(nextPlaybackSpeedMs(1500)).toBe(1000)
    expect(playbackSpeedLabel(1000)).toBe('2×')
    expect(nextPlaybackSpeedMs(1000)).toBe(4000)
    expect(playbackSpeedLabel(4000)).toBe('0.5×')
    expect(nextPlaybackSpeedMs(4000)).toBe(2500)
    expect(nextPlaybackSpeedMs(9999)).toBe(2500)
    expect(playbackSpeedLabel(9999)).toBe('1×')
  })
})

describe('laneLetter', () => {
  it('labels parallel branches a, b, c … and keeps going past z', () => {
    expect(laneLetter(0)).toBe('a')
    expect(laneLetter(2)).toBe('c')
    expect(laneLetter(25)).toBe('z')
    expect(laneLetter(26)).toBe('aa')
  })
})
