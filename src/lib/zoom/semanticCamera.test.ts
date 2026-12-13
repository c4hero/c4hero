import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactFlowInstance } from '@xyflow/react'
import { createBigBankSample } from '@/lib/templates'
import { parseDSL } from '@/lib/dsl'
import { useWorkspaceStore } from '@/store/workspace'
import { registerActiveCamera } from '@/lib/activeCamera'
import { buildLayout } from './layout'
import { SemanticCamera } from './semanticCamera'

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })

function setup() {
  const workspace = createBigBankSample()
  useWorkspaceStore.getState().loadWorkspace(workspace)
  const host = document.createElement('div')
  document.body.append(host)
  host.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800)
  let viewport = { x: 0, y: 0, zoom: 1 }
  const setViewport = vi.fn((next: typeof viewport) => { viewport = next; return Promise.resolve(true) })
  const rf = { getViewport: () => viewport, getZoom: () => viewport.zoom, setViewport } as unknown as ReactFlowInstance
  const changed = vi.fn()
  const camera = new SemanticCamera(host, rf, buildLayout(workspace), changed)
  return { camera, host, changed, workspace, setViewport }
}

it('keeps a focused child centered after late native measurements refit its layout', () => {
  const { camera, workspace } = setup()
  try {
    camera.focus('apiApp')
    vi.advanceTimersByTime(2500)
    const next = buildLayout(workspace)
    const child = next.byId.get('apiApp')!
    child.x += 100
    child.y += 70
    child.width *= 2
    child.height *= 2
    camera.update(next)
    vi.advanceTimersByTime(2500)
    const viewport = camera.getViewport()
    expect((child.x + child.width / 2) * viewport.zoom + viewport.x).toBeCloseTo(200, 1)
    expect((child.y + child.height / 2) * viewport.zoom + viewport.y).toBeCloseTo(400, 1)
    expect(child.width * viewport.zoom).toBeLessThanOrEqual(281)
  } finally { camera.dispose() }
})

it('disposal cancels pending focus, motion, hints and wheel interception', () => {
  const { camera, host, setViewport, changed } = setup()
  camera.focus('apiApp')
  camera.zoomBy(1.2)
  const wheel = new WheelEvent('wheel', { deltaY: -100, cancelable: true })
  host.dispatchEvent(wheel)
  expect(wheel.defaultPrevented).toBe(true)
  camera.dispose()
  setViewport.mockClear(); changed.mockClear()
  vi.advanceTimersByTime(5000)
  expect(setViewport).not.toHaveBeenCalled()
  expect(changed).not.toHaveBeenCalled()
  expect(host.hasAttribute('data-zoom-active')).toBe(false)
  const after = new WheelEvent('wheel', { deltaY: -100, cancelable: true })
  host.dispatchEvent(after)
  expect(after.defaultPrevented).toBe(false)
})

it('uses gesture timestamps for inertia even when the release callback is delayed', () => {
  const { camera } = setup()
  const eventAt = (type: string, timeStamp: number) => {
    const event = new MouseEvent(type)
    Object.defineProperty(event, 'timeStamp', { value: timeStamp })
    return event
  }
  try {
    camera.onMove(eventAt('mousemove', 10), { x: 10, y: 0, zoom: 1 })
    camera.onMove(eventAt('mousemove', 26), { x: 30, y: 0, zoom: 1 })
    vi.advanceTimersByTime(200)
    camera.onMoveEnd(eventAt('mouseup', 27))
    vi.advanceTimersByTime(32)
    expect(camera.getViewport().x).toBeGreaterThan(1)
    camera.interrupt()
    const stopped = camera.getViewport().x
    camera.onMove(eventAt('mousemove', 300), { x: 40, y: 0, zoom: 1 })
    camera.onMove(eventAt('mousemove', 316), { x: 60, y: 0, zoom: 1 })
    camera.onMoveEnd(eventAt('mouseup', 500))
    vi.advanceTimersByTime(200)
    expect(camera.getViewport().x).toBe(stopped)
  } finally { camera.dispose() }
})

it('reveals a focused card even when a queued frame runs before the flight starts', () => {
  const { camera, workspace } = setup()
  try {
    camera.zoomBy(.3)
    vi.advanceTimersByTime(1000)
    expect(camera.reveal.get('internetBanking') ?? 0).toBe(0)
    // A double click wakes the camera before focus is requested.
    camera.zoomBy(1)
    camera.focus('internetBanking')
    vi.advanceTimersByTime(2500)
    expect(camera.reveal.get('internetBanking')).toBe(1)
    expect(useWorkspaceStore.getState().selectedElementIds).toEqual(['internetBanking'])
    const node = buildLayout(workspace).byId.get('internetBanking')!, viewport = camera.getViewport()
    expect((node.x + node.width / 2) * viewport.zoom + viewport.x).toBeCloseTo(200, 1)
  } finally { camera.dispose() }
})

it('steps out one level at a time with Escape once nothing is selected', () => {
  const { camera } = setup()
  try {
    camera.focus('signinController')
    vi.advanceTimersByTime(2500)
    const zoom = () => camera.getViewport().zoom, frames = [zoom()]
    camera.escape()
    expect(useWorkspaceStore.getState().selectedElementIds).toEqual([])
    vi.advanceTimersByTime(2500)
    expect(zoom()).toBe(frames[0])
    for (let i = 0; i < 3; i++) { camera.escape(); vi.advanceTimersByTime(2500); frames.push(zoom()) }
    // Component, its container, its system, then the whole map.
    expect(frames[1]).toBeLessThan(frames[0])
    expect(frames[2]).toBeLessThan(frames[1])
    expect(frames[3]).toBeLessThan(frames[2])
    expect(camera.reveal.get('apiApp')).toBe(0)
    expect(camera.reveal.get('internetBanking')).toBe(0)
  } finally { camera.dispose() }
})

it('a move of top-level and nested cards together is one undo step (TEA-394)', () => {
  const { camera } = setup()
  const unregister = registerActiveCamera(camera)
  try {
    const view = () => {
      const s = useWorkspaceStore.getState()
      return s.workspace!.views.systemLandscapeViews.find(v => v.key === s.activeViewKey)!
    }
    const root = camera.layoutState.nodes.find(n => !n.parent && view().elements.some(e => e.id === n.id && !e.locked))!
    const nested = camera.layoutState.byId.get('signinController')!
    const rootBefore = { ...view().elements.find(e => e.id === root.id)! }
    const depth = useWorkspaceStore.getState().undoStack.length

    // What an align of a mixed selection hands the camera.
    camera.moveNodes([
      { id: root.id, x: root.x + 40, y: root.y + 25 },
      { id: nested.id, x: nested.x + 1, y: nested.y + 1 },
    ])
    expect(view().elements.find(e => e.id === root.id)).toMatchObject({ x: root.x + 40, y: root.y + 25 })
    expect(view().zoomLayout?.elements?.[nested.id]).toBeDefined()
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(depth + 1)

    useWorkspaceStore.getState().undo()
    expect(view().elements.find(e => e.id === root.id)).toEqual(rootBefore)
    expect(view().zoomLayout?.elements?.[nested.id]).toBeUndefined()
  } finally { unregister(); camera.dispose() }
})

it('arranging inside one card pins that card\'s contents and nothing else', () => {
  const { camera, workspace } = setup()
  const unregister = registerActiveCamera(camera)
  try {
    const saved = () => {
      const s = useWorkspaceStore.getState()
      return Object.keys(s.workspace!.views.systemLandscapeViews.find(v => v.key === s.activeViewKey)!.zoomLayout?.elements ?? {}).sort()
    }
    const api = workspace.model.softwareSystems.flatMap(s => s.containers).find(c => c.id === 'apiApp')!
    const component = camera.layoutState.byId.get('signinController')!
    camera.moveNodes([{ id: component.id, x: component.x + 1, y: component.y + 1 }])
    // The components beside the moved one are fixed; the containers around
    // them, and every other card, still follow their own layout.
    expect(saved()).toEqual(api.components.map(c => c.id).sort())

    // Locking a card fixes its own level the same way; locking the view pins nothing more.
    const system = workspace.model.softwareSystems.find(s => s.containers.includes(api))!
    const view = useWorkspaceStore.getState().activeViewKey!
    useWorkspaceStore.getState().setRendererMode('zoom')
    useWorkspaceStore.getState().setElementsLocked(view, [system.containers.find(c => c !== api)!.id], true)
    const pinned = [...api.components, ...system.containers].map(e => e.id).sort()
    expect(saved()).toEqual(pinned)
    useWorkspaceStore.getState().setViewLocked(view, true)
    expect(saved()).toEqual(pinned)
  } finally { unregister(); camera.dispose() }
})

it('opens the cards a fast zoom brings into range a few per frame, nearest first', () => {
  const systems = Array.from({ length: 6 }, (_, i) => `s${i} = softwareSystem "System ${i}" {\n${Array.from({ length: 4 }, (_, j) => `      container "Service ${i}.${j}"`).join('\n')}\n    }`).join('\n    ')
  const { workspace } = parseDSL(`workspace "Many" {\n  model {\n    ${systems}\n  }\n  views { systemLandscape "Landscape" { include * } }\n}`)
  const host = document.createElement('div')
  document.body.append(host)
  host.getBoundingClientRect = () => new DOMRect(0, 0, 4000, 3000)
  const layout = buildLayout(workspace)
  const centre = layout.roots[3]
  // Zoomed far enough in that every system should show its containers at once.
  const zoom = 2
  const viewport = { x: 2000 - (centre.x + centre.width / 2) * zoom, y: 1500 - (centre.y + centre.height / 2) * zoom, zoom }
  const rf = { getViewport: () => viewport, getZoom: () => viewport.zoom, setViewport: vi.fn(() => Promise.resolve(true)) } as unknown as ReactFlowInstance
  const camera = new SemanticCamera(host, rf, layout, vi.fn())
  try {
    vi.advanceTimersByTime(17)
    // Eight cards may mount per frame: two systems of four containers, starting
    // with the one in the middle of the canvas.
    expect(camera.near.size).toBe(2)
    expect(camera.near.has(centre.id)).toBe(true)
    vi.advanceTimersByTime(17)
    expect(camera.near.size).toBe(4)
    vi.advanceTimersByTime(1000)
    expect(camera.near.size).toBe(6)
    expect([...camera.near].every(id => camera.reveal.get(id) === 1)).toBe(true)
  } finally { camera.dispose() }
})

