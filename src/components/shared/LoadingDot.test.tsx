import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import LoadingDot from './LoadingDot'

describe('LoadingDot', () => {
  it('renders with accessible "Loading" label', () => {
    render(<LoadingDot />)
    expect(screen.getByLabelText('Loading')).toBeTruthy()
  })

})
