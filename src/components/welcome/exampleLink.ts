// "Try it" links from the landing site (TEA-421): `/?example=<name>` opens a
// built-in example unsaved, the same way "Explore an example" does on the
// first run. `&view=<view key>` opens it on that view and `&zoom=1` turns Zoom
// on. Names are the catalog filenames without `.dsl`: big-bank, microservices,
// monolith, event-driven.

import { TEMPLATES, type TemplateCard } from './templateCatalog'
import { allViewsOf, useWorkspaceStore } from '@/store/workspace'
import { getActiveCamera } from '@/lib/activeCamera'
import type { Workspace } from '@/types/model'

export type ExampleLink = {
  /** The catalog filename, as `onOpenTemplate` takes it. */
  template: string
  view: string | null
  zoom: boolean
}

/** The name a link uses for a template: its filename without `.dsl`. */
export function exampleLinkName(t: Pick<TemplateCard, 'name'>): string {
  return t.name.replace(/\.dsl$/, '')
}

/** True when the query string asks for an example at all, known or not. */
export function hasExampleLink(search: string): boolean {
  return new URLSearchParams(search).has('example')
}

/** Reads an example link from a query string. Null when there is none, or
 *  when the name is not a built-in example (the caller falls back to the first
 *  run without an error). */
export function parseExampleLink(search: string): ExampleLink | null {
  const params = new URLSearchParams(search)
  const name = params.get('example')?.trim().toLowerCase()
  if (!name) return null
  const template = TEMPLATES.find((t) => exampleLinkName(t) === name)
  if (!template) return null
  const view = params.get('view')?.trim() || null
  return { template: template.name, view, zoom: params.get('zoom') === '1' }
}

/** The key of the view a link names: an exact key first, then the same key in
 *  any case. Null when the workspace has no such view, so it keeps its default. */
export function resolveExampleView(ws: Workspace, view: string | null): string | null {
  if (!view) return null
  const keys = allViewsOf(ws).map((v) => v.key)
  return keys.find((k) => k === view) ?? keys.find((k) => k.toLowerCase() === view.toLowerCase()) ?? null
}

/** True when a workspace's model is exactly a built-in example's, untouched.
 *  Layout and view changes don't count: only the elements and relationships. */
export function isUntouchedExample(ws: Workspace): boolean {
  const model = canonicalModel(ws)
  return TEMPLATES.some((t) => canonicalModel(t.fn()) === model)
}

/** The model as JSON with sorted keys, so a copy that went through the store
 *  and localStorage compares equal to a freshly built one. */
function canonicalModel(ws: Workspace): string {
  const model = { ...ws.model, deploymentEnvironments: ws.model.deploymentEnvironments ?? [] }
  return JSON.stringify(model, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
  })
}

/** Zoom reveals from the viewport the diagram left, and a link turns it on
 *  before the diagram ever drew, so nothing has framed the model. Fit it once
 *  the Zoom camera is up. Gives up after about five seconds, or if Zoom is
 *  turned off first. */
export function fitZoomWhenReady(): void {
  let tries = 50
  const timer = setInterval(() => {
    if (--tries < 0 || useWorkspaceStore.getState().rendererMode !== 'zoom') {
      clearInterval(timer)
      return
    }
    const camera = getActiveCamera()
    if (!camera || !globalThis.document?.querySelector('.react-flow__node')) return
    clearInterval(timer)
    camera.fit()
  }, 100)
}
