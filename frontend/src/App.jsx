import { lazy, Suspense } from "react";
import ErrorBoundary from "./components/common/ErrorBoundary";
import { isDesktopRuntime } from "./utils/desktopDownload";

const AppRouter = lazy(() => import("./routes/AppRouter"));

function WebBrandOnly() {
  return (
    <main className="web-brand-only" aria-label="Cogniclash">
      <img src="/favicon.svg" alt="" aria-hidden="true" />
      <span>Cogniclash</span>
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
