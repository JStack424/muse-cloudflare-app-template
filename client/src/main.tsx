import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { initializeThemePreference } from "./theme-preference";
import "./styles/index.css";

// Apply the saved palette before React mounts so the default theme never flashes.
initializeThemePreference();

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        if (error && typeof error === "object" && "status" in error && (error.status === 401 || error.status === 403)) return false;
        return failureCount < 2;
      },
      staleTime: 5_000,
      refetchOnWindowFocus: false,
    },
  },
});

const rootEl = document.getElementById("root")!;
rootEl.setAttribute("data-generated-space-root", "");

createRoot(rootEl).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);
