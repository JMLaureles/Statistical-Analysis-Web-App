import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps { children: ReactNode }
interface ErrorBoundaryState { error: Error | null }

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }
  static getDerivedStateFromError(error: Error): ErrorBoundaryState { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('ScatterLab render error', error, info) }
  render() {
    if (!this.state.error) return this.props.children
    return <main className="app-crash" role="alert"><div className="app-crash-card"><p className="eyebrow">ScatterLab could not render this view</p><h1>Something went wrong</h1><p>The app recovered from a rendering error instead of leaving a blank screen. Reload the workspace and try again.</p><button className="button primary" onClick={() => window.location.reload()}>Reload ScatterLab</button><details><summary>Technical details</summary><code>{this.state.error.message}</code></details></div></main>
  }
}
