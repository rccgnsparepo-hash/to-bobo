import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";

interface Props {
  children: ReactNode;
  resetKey?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Catches route-level runtime or lazy-chunk loading errors so a single page hiccup
 * never crashes the entire Flick shell inside AI Studio, web, or Android APK.
 */
export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Something went wrong while loading this view.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn("[RouteErrorBoundary] Caught route error:", error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: "" });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    const isChunkOrImportError =
      this.state.message.includes("dynamically imported module") ||
      this.state.message.includes("Failed to fetch") ||
      this.state.message.includes("Loading chunk") ||
      this.state.message.includes("Importing a module script");

    return (
      <div className="min-h-[60vh] w-full flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 grid place-items-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-foreground">
              {isChunkOrImportError ? "Update Available" : "This page hit a snag"}
            </h2>
            <p className="text-xs text-muted-foreground break-words">
              {isChunkOrImportError
                ? "A fresh version of Flick was deployed. Please refresh to load the latest screen."
                : this.state.message}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
            {isChunkOrImportError ? (
              <button
                type="button"
                onClick={() => {
                  try {
                    sessionStorage.clear();
                  } catch {
                    /* ignore */
                  }
                  window.location.reload();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:brightness-105 transition cursor-pointer shadow-md"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reload Application
              </button>
            ) : (
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: "" })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:brightness-105 transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Try again
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
                window.location.href = "/";
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-secondary border border-border text-foreground text-xs font-semibold hover:bg-secondary/80 transition cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              Go Home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
