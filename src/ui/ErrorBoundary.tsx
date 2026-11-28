import { Component, type ReactNode } from 'react';
import { Button, Sheet } from './primitives';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  message: string | null;
}

/**
 * Keeps a failure inside one section from blanking the whole lab.
 * Navigation stays usable, and the section can be retried.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { message: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  override render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <Sheet title="Unable to render this section">
        <p className="max-w-[60ch] text-[14.5px] text-chalk-soft">Error: {this.state.message}</p>
        <Button
          tone="ink"
          className="mt-5"
          onClick={() => {
            this.setState({ message: null });
          }}
        >
          Try again
        </Button>
      </Sheet>
    );
  }
}
