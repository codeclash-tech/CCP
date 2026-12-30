import { lazy, Suspense } from "react";
import ErrorBoundary from "./components/common/ErrorBoundary";
import { isDesktopRuntime } from "./utils/desktopDownload";

const AppRouter = lazy(() => import("./routes/AppRouter"));

function WebBrandOnly() {
  return (
    <main className="web-brand-only" aria-label="CogniClash">
      <img src="/favicon.svg" alt="" aria-hidden="true" />
      <span>CogniClash</span>
    </main>
  );
}

function App() {
  if (!isDesktopRuntime()) {
    return <WebBrandOnly />;
  }

  return (
    <ErrorBoundary>
      <Suspense fallback={<WebBrandOnly />}>
        <AppRouter />
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;
