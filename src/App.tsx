import { AppRouter } from './app/AppRouter';
import { ErrorBoundary } from './app/ErrorBoundary';
import { MotionRoot, ToastViewport } from './components';
import { AppStateProvider } from './state';

export default function App() {
  return (
    <ErrorBoundary>
      <MotionRoot>
        <AppStateProvider>
          <AppRouter />
          <ToastViewport />
        </AppStateProvider>
      </MotionRoot>
    </ErrorBoundary>
  );
}
