/** Top-level React error boundary displaying an SNES-styled recovery screen. */

import React from 'react';
import { strings } from '../locales';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || strings.errorBoundary.fallbackMessage,
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#111018] text-[#F3EFE6] flex items-center justify-center p-6">
          <div className="snes-window max-w-lg w-full p-6 space-y-4">
            <h1 className="font-display text-lg text-[#F59E0B]">{strings.errorBoundary.heading}</h1>
            <p className="text-sm text-[#A39EC2] leading-relaxed">
              {strings.errorBoundary.subtitle}
            </p>
            <div className="snes-inset p-3 text-xs font-mono text-rose-300 break-words">
              {this.state.errorMessage}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="snes-btn snes-btn-primary px-4 py-2 text-sm"
            >
              {strings.errorBoundary.reloadButton}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
