import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ScreenErrorBoundaryProps {
  /** Changing this key clears the error state (e.g. when navigating to another screen or retrying). */
  resetKey: string;
  /** Called when the user clicks "Try again" so the caller can recreate a rejected lazy import. */
  onRetry: () => void;
  /** Optional escape action to return to a safe screen. */
  onBack?: () => void;
  backLabel?: string;
  title?: string;
  children: ReactNode;
}

interface ScreenErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

function describeLoadError(error: Error): string {
  const raw = error.message ?? '';
  if (
    /dynamically imported module|loading chunk|failed to fetch|networkerror/i.test(
      raw
    )
  ) {
    return 'This screen could not be loaded right now. If you are offline and have not opened it before, reconnect and try again.';
  }
  return 'This screen ran into an unexpected error while loading. You can try loading it again.';
}

/**
 * Error boundary for lazy-loaded screens.
 * Does NOT cache or display raw message text or stack traces.
 */
export class ScreenErrorBoundary extends Component<
  ScreenErrorBoundaryProps,
  ScreenErrorBoundaryState
> {
  state: ScreenErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): ScreenErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: describeLoadError(error),
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Intentionally omit stack/payload logging so private screen state is never leaked.
  }

  componentDidUpdate(prevProps: ScreenErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: null });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onRetry();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="state-panel state-panel-error mt-6" role="alert">
        <h2 className="mb-2">
          {this.props.title ?? 'Could not load this screen'}
        </h2>
        <p className="thread-subline mb-4">
          {this.state.errorMessage ??
            'This screen could not be loaded right now. Please try again.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={this.handleRetry}
          >
            Try again
          </button>
          {this.props.onBack && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={this.props.onBack}
            >
              {this.props.backLabel ?? 'Back to inbox'}
            </button>
          )}
        </div>
      </div>
    );
  }
}
