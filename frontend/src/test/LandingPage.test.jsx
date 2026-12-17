import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { LandingPage } from '../pages/LandingPage'
import { AuthProvider } from '../context/AuthContext'
import { ToastProvider } from '../context/ToastContext'

describe('LandingPage Hero Section & Brutalist Auth Integration', () => {
  it('renders brutalist hero headline, nav, and floating pill search bar without requiring authentication', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    )

    // Requirement 1: Top Nav with monospaced link & solid black SIGN UP button
    expect(screen.getByRole('button', { name: /SIGN UP/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^INDEX$/i })).toBeInTheDocument()

    // Requirement 2: Massive ultra-bold headline
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1).toHaveTextContent(/Search/i)
    expect(h1).toHaveTextContent(/Beautifully/i)
    expect(h1).toHaveTextContent(/Purposefully/i)

    // Requirement 3: Right panel titled "DYSTOPIAN FUTURES"
    expect(screen.getByText(/DYSTOPIAN FUTURES/i)).toBeInTheDocument()

    // Requirement 4: Floating geometric elements
    expect(screen.getByText(/15K\+/i)).toBeInTheDocument()
    expect(screen.getByText(/AI EMBEDDINGS/i)).toBeInTheDocument()
    expect(screen.getByText(/REAL-TIME QDRANT/i)).toBeInTheDocument()

    // Requirement 5: Floating pill search bar
    expect(screen.getByPlaceholderText(/SEARCH ANYTHING/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /SEARCH ⌘ \//i })).toBeInTheDocument()
  })

  it('opens auth modal and accepts actual account credentials without demo autofill', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    )

    // Click SIGN UP button in header
    const signUpBtn = screen.getAllByRole('button', { name: /SIGN UP/i })[0]
    fireEvent.click(signUpBtn)

    // Modal should be open with auth portal
    expect(screen.getByText(/SCENESEARCH \/\/ AUTH PORTAL/i)).toBeInTheDocument()
    expect(screen.getByText(/\[02 \/\/ CREATE ACCOUNT\]/i)).toBeInTheDocument()

    // Switch to SIGN IN tab
    const signInTab = screen.getByRole('button', { name: /\[01 \/\/ SIGN IN\]/i })
    fireEvent.click(signInTab)

    expect(screen.queryByText(/1-CLICK DEMO AUTOFILL:/i)).not.toBeInTheDocument()
    const emailInput = screen.getByPlaceholderText(/name@scenesearch.ai/i)
    expect(emailInput.value).toBe('')
    fireEvent.change(emailInput, { target: { value: 'admin@example.com' } })
    expect(emailInput.value).toBe('admin@example.com')
  })

  it('renders dataset provenance without hard-coded corpus or query-set counts', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    )

    // Dataset section header
    expect(screen.getByText(/AUTONOMOUS DRIVING DATASET CORPUS/i)).toBeInTheDocument()
    expect(screen.getByText(/CONFIGURED VIDEO CORPUS · INDEPENDENT MOT EVALUATION/i)).toBeInTheDocument()

    // BDD-100K & Kaggle links
    const bddLink = screen.getByRole('link', { name: /BDD-100K SITE/i })
    expect(bddLink).toHaveAttribute('href', 'http://bdd-data.berkeley.edu/')

    const kaggleLink = screen.getAllByRole('link', { name: /KAGGLE DATASET/i })
      .find((link) => link.getAttribute('href') === 'https://www.kaggle.com/datasets/robikscube/driving-video-with-object-tracking')
    expect(kaggleLink).toBeTruthy()
    expect(kaggleLink).toHaveAttribute('href', 'https://www.kaggle.com/datasets/robikscube/driving-video-with-object-tracking')

    expect(screen.getByText(/INDEPENDENT MOT EVALUATION LABELS/i)).toBeInTheDocument()
  })

  it('renders the current search modes and evaluation protocol', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    )

    expect(screen.getByRole('heading', { name: /RETRIEVAL MODES & EVALUATION/i })).toBeInTheDocument()
    expect(screen.getByText('siglip', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('qwen', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('caption', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('siglip_qwen_rrf', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('qwen_caption_rrf', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText(/Ground truth used by the evaluation harness/i)).toBeInTheDocument()
    expect(screen.getByText(/Metrics reported per run/i)).toBeInTheDocument()
    expect(screen.queryByText('89.77%')).not.toBeInTheDocument()
    expect(screen.queryByText(/RERANKER EXPERIMENT/i)).not.toBeInTheDocument()
  })

  it('shows the thesis Multi-Mode tables on the main page at localhost', () => {
    render(
      <MemoryRouter initialEntries={['/#benchmarks-section']}>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    )

    const quality = screen.getByRole('table', { name: 'Multi-Mode retrieval quality' })
    expect(within(quality.tBodies[0]).getAllByRole('row')).toHaveLength(5)
    expect(screen.getByText('4,760')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Label set' })).not.toBeInTheDocument()
    const qualityRow = within(quality).getByRole('row', { name: /^Qwen \+ Caption \(RRF\)/ })
    expect(within(qualityRow).getAllByRole('cell').map(cell => cell.textContent)).toEqual([
      '18.55%', '34.27%', '64.83%', '85.13%', '83.73%', '84.52%', '97/100', '92.13%'
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Recall', exact: true }))
    expect(within(quality).getByRole('columnheader', { name: 'Recall@20' })).toBeInTheDocument()
    expect(within(quality).queryByRole('columnheader', { name: 'nDCG@10', exact: true })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'All metrics' }))
    expect(within(quality).getByRole('columnheader', { name: 'nDCG@10', exact: true })).toBeInTheDocument()

    const latency = screen.getByRole('table', { name: 'Multi-Mode latency' })
    expect(within(latency).getAllByRole('row')).toHaveLength(6)
    const latencyRow = within(latency).getByRole('row', { name: /^Qwen \+ Caption \(RRF\)/ })
    expect(within(latencyRow).getAllByRole('cell').map(cell => cell.textContent)).toEqual([
      '100', '100', '0', '0', '0', '880.00', '1,390.00'
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Recorded baseline' }))
    const baseline = screen.getByRole('table', { name: 'Scene retrieval quality by baseline mode and label set' })
    expect(within(baseline.tBodies[0]).getAllByRole('row')).toHaveLength(3)
    fireEvent.change(screen.getByRole('combobox', { name: 'Label set' }), { target: { value: 'B' } })
    expect(within(baseline).getByRole('row', { name: /^Hybrid/ })).toHaveTextContent('89.74%')
  })

  it('shows the recorded baseline on hosted deployments', () => {
    vi.stubGlobal('location', new URL('https://scenesearch.example/#benchmarks-section'))
    try {
      render(
        <MemoryRouter>
          <ToastProvider>
            <AuthProvider>
              <LandingPage />
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      )

      const baseline = screen.getByRole('table', { name: 'Scene retrieval quality by baseline mode and label set' })
      expect(within(baseline.tBodies[0]).getAllByRole('row')).toHaveLength(3)
      expect(screen.queryByRole('table', { name: 'Multi-Mode retrieval quality' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Multi-Mode report' }))
      expect(screen.getByRole('table', { name: 'Multi-Mode retrieval quality' })).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opens brutalist auth modal when submitting search while unauthenticated', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LandingPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    )

    const searchInput = screen.getByPlaceholderText(/SEARCH ANYTHING/i)
    fireEvent.change(searchInput, { target: { value: 'snowy night' } })
    const searchBtn = screen.getByRole('button', { name: /SEARCH ⌘ \//i })
    fireEvent.click(searchBtn)

    expect(screen.getByText(/SCENESEARCH \/\/ AUTH PORTAL/i)).toBeInTheDocument()
  })
})
