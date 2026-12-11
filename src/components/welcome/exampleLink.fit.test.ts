import { describe, it, expect, vi, afterEach } from 'vitest'
import { registerActiveCamera, type ActiveCamera } from '@/lib/activeCamera'
import { useWorkspaceStore } from '@/store/workspace'
import { createBigBankSample } from '@/lib/templates'
import { fitZoomWhenReady } from './exampleLink'

/** Zoom on a view it can run on; the store turns it off anywhere else. */
function zoomOn() {
  useWorkspaceStore.getState().loadWorkspace(createBigBankSample())
  useWorkspaceStore.getState().setRendererMode('zoom')
  expect(useWorkspaceStore.getState().rendererMode).toBe('zoom')
}

function camera(): ActiveCamera {
  return { zoomBy: vi.fn(), fit: vi.fn(), focus: vi.fn(), pan: vi.fn(), escape: vi.fn() }
}

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  useWorkspaceStore.getState().closeWorkspace()
})

describe('fitZoomWhenReady (TEA-421)', () => {
  it('fits once the Zoom camera and a node are up, and only once', () => {
    vi.useFakeTimers()
    zoomOn()
    fitZoomWhenReady()
    vi.advanceTimersByTime(300)

    const cam = camera()
    const unregister = registerActiveCamera(cam)
    vi.advanceTimersByTime(300)
    expect(cam.fit).not.toHaveBeenCalled()

    document.body.innerHTML = '<div class="react-flow__node"></div>'
    vi.advanceTimersByTime(1000)
    expect(cam.fit).toHaveBeenCalledTimes(1)
    unregister()
  })

  it('stops when Zoom is turned off first', () => {
    vi.useFakeTimers()
    zoomOn()
    fitZoomWhenReady()
    useWorkspaceStore.getState().setRendererMode('diagram')
    const cam = camera()
    const unregister = registerActiveCamera(cam)
    document.body.innerHTML = '<div class="react-flow__node"></div>'
    vi.advanceTimersByTime(1000)
    expect(cam.fit).not.toHaveBeenCalled()
    unregister()
  })

  it('gives up after about five seconds', () => {
    vi.useFakeTimers()
    zoomOn()
    fitZoomWhenReady()
    vi.advanceTimersByTime(6000)
    const cam = camera()
    const unregister = registerActiveCamera(cam)
    document.body.innerHTML = '<div class="react-flow__node"></div>'
    vi.advanceTimersByTime(1000)
    expect(cam.fit).not.toHaveBeenCalled()
    unregister()
  })
})
