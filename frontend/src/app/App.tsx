import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "@/shared/auth/AuthProvider";
import { ApiError } from "@/shared/api/client";
import { FeedbackProvider } from "@/shared/ui/feedback";
import { AuthScreen } from "@/features/auth/AuthScreen";
import { ProcessProvider } from "@/features/jobs/ProcessProvider";
import { AppRoutes } from "./routes";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Jangan ulangi permintaan yang ditolak (401/403/404) — ulangi sekali bila jaringan/server bermasalah.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 1,
    },
  },
});

function Gate() {
  const { status } = useAuth();
  // Tautan aktivasi akun (#activate=…) selalu membuka layar aktivasi, meski ada sesi lain di tab ini.
  const activating = window.location.hash.startsWith("#activate=");
  if (status === "loading") {
    return (
      <div className="boot-screen" aria-busy="true">
        <span className="brand-mark">
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
          </svg>
        </span>
        Memuat Monitoring Center…
      </div>
    );
  }
  if (status === "anonymous" || activating) return <AuthScreen />;
  return <AppRoutes />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <FeedbackProvider>
          <AuthProvider>
            <ProcessProvider>
              <Gate />
            </ProcessProvider>
          </AuthProvider>
        </FeedbackProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
