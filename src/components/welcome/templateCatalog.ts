// The starter templates, shared by the template dialog and the welcome
// screen's template cards.

import { Building2, Network, Box, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  createBigBankSample,
  createMicroservicesTemplate,
  createMonolithTemplate,
  createEventDrivenTemplate,
} from '@/lib/templates'
import type { Workspace } from '@/types/model'

export type TemplateCard = {
  label: string
  name: string
  fn: () => Workspace
  tagline: string
  icon: LucideIcon
  accent: string
  glow: string
}

export const TEMPLATES: TemplateCard[] = [
  {
    label: 'Big Bank',
    name: 'big-bank.dsl',
    fn: createBigBankSample,
    tagline: 'Enterprise landscape with customers, staff, and core systems.',
    icon: Building2,
    accent: '#7aa2f7',
    glow: 'rgba(122, 162, 247, 0.18)',
  },
  {
    label: 'Microservices',
    name: 'microservices.dsl',
    fn: createMicroservicesTemplate,
    tagline: 'Distributed services behind an API gateway with shared infra.',
    icon: Network,
    accent: '#9ece6a',
    glow: 'rgba(158, 206, 106, 0.18)',
  },
  {
    label: 'Monolith',
    name: 'monolith.dsl',
    fn: createMonolithTemplate,
    tagline: 'Classic three-tier app, single deployable, one database.',
    icon: Box,
    accent: '#e0af68',
    glow: 'rgba(224, 175, 104, 0.18)',
  },
  {
    label: 'Event-Driven',
    name: 'event-driven.dsl',
    fn: createEventDrivenTemplate,
    tagline: 'Async services communicating over a message broker.',
    icon: Zap,
    accent: '#bb9af7',
    glow: 'rgba(187, 154, 247, 0.18)',
  },
]
