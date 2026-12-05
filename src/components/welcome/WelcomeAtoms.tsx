// Small presentational atoms shared by the welcome screens (start, first run,
// collection). WelcomeScreen.tsx keeps the route-level state machine.
//
// The screens borrow the canvas's colours: each C4 element type has a colour,
// and icons, chips and tags use the same ones as nodes on the canvas.

import { Search, X } from 'lucide-react'
import type { ElementKind } from './welcomeFormat'

/** The c4hero logo, centred at the top of every welcome screen. With
 *  `onBack` it is also the way back to the start screen. */
export function WelcomeMark({ onBack }: { onBack?: () => void }) {
  const img = <img className="welcome-mark" src="/c4-logo.png" alt="" aria-hidden="true" />
  return (
    <header className="welcome-mark-header">
      {onBack ? (
        <button type="button" className="welcome-mark-button" onClick={onBack} aria-label="Back to start" title="Back to start">
          {img}
        </button>
      ) : img}
    </header>
  )
}

export function WelcomeButton({
  children,
  onClick,
  variant = 'ghost',
  ariaLabel,
  className,
  disabled,
}: {
  children: React.ReactNode
  onClick: () => void
  variant?: 'primary' | 'ghost'
  ariaLabel?: string
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={className ? `welcome-button ${className}` : 'welcome-button'}
      data-variant={variant}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

/** A round icon tinted with an element type's colour. */
export function TypeIcon({ kind, children, size = 'md' }: { kind: ElementKind; children: React.ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className="welcome-type-icon" data-kind={kind} data-size={size} aria-hidden="true">
      {children}
    </span>
  )
}

/** Small uppercase label in an element type's colour, like a node's type chip. */
export function TypeChip({ kind, children }: { kind: ElementKind; children: React.ReactNode }) {
  return <span className="welcome-type-chip" data-kind={kind}>{children}</span>
}

/** Grey tag, like a node's technology tag. */
export function Tag({ children }: { children: React.ReactNode }) {
  return <span className="welcome-tag">{children}</span>
}

export function PageHead({ title, summary, actions }: { title: string; summary: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="welcome-page-head">
      <div className="welcome-page-copy">
        <h1 className="welcome-title">{title}</h1>
        <p className="welcome-summary">{summary}</p>
      </div>
      {actions && <div className="welcome-actions">{actions}</div>}
    </div>
  )
}

export function SearchField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="welcome-search">
      <Search size={15} aria-hidden="true" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange('')}>
          <X size={14} />
        </button>
      )}
    </label>
  )
}

export function WelcomeFooter() {
  return (
    <footer className="welcome-footer">
      <a href="https://github.com/c4hero/c4hero" target="_blank" rel="noopener noreferrer">GitHub</a>
      <a href="https://c4hero.com" target="_blank" rel="noopener noreferrer">c4hero.com</a>
    </footer>
  )
}
