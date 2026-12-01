import { useEffect, useRef, useState } from "react";

export const VERSION_UPDATE_QUERY_KEY = "__app_update";

/** Build a new document URL while preserving the app's path, query, and hash. */
export function cacheBustedVersionUrl(href: string, stamp = Date.now()): string {
  const url = new URL(href);
  url.searchParams.set(VERSION_UPDATE_QUERY_KEY, String(stamp));
  return url.toString();
}

/** Remove only our temporary cache marker; returns null when no cleanup is needed. */
export function cleanVersionMarkerUrl(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has(VERSION_UPDATE_QUERY_KEY)) return null;
  url.searchParams.delete(VERSION_UPDATE_QUERY_KEY);
  return url.toString();
}

export interface VersionUpdateToastProps {
  visible: boolean;
  appTitle?: string;
  message?: string;
  refreshLabel?: string;
  refreshingLabel?: string;
  refreshing?: boolean;
  onRefresh: () => void;
  onDismiss: () => void;
  placement?: "top" | "bottom";
}

/** Controlled, service-worker-agnostic presentation. Detection and navigation stay outside. */
export function VersionUpdateToast({
  visible,
  appTitle = "this app",
  message,
  refreshLabel = "Refresh",
  refreshingLabel = "Refreshing…",
  refreshing: controlledRefreshing,
  onRefresh,
  onDismiss,
  placement = "bottom",
}: VersionUpdateToastProps) {
  const [localRefreshing, setLocalRefreshing] = useState(false);
  const committedRef = useRef(false);
  const refreshing = controlledRefreshing ?? localRefreshing;

  useEffect(() => {
    if (!visible) {
      committedRef.current = false;
      setLocalRefreshing(false);
    }
  }, [visible]);

  if (!visible) return null;
  const refresh = () => {
    if (refreshing || committedRef.current) return;
    committedRef.current = true;
    if (controlledRefreshing === undefined) setLocalRefreshing(true);
    const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (callback: FrameRequestCallback) => setTimeout(callback, 0) as unknown as number;
    frame(() => setTimeout(onRefresh, 120));
  };

  return (
    <aside
      data-version-update-toast
      aria-label={`${appTitle} update available`}
      aria-live="polite"
      aria-atomic="true"
      className={`version-update-toast fixed left-[max(0.75rem,env(safe-area-inset-left,0px))] right-[max(0.75rem,env(safe-area-inset-right,0px))] z-[70] mx-auto flex max-w-[520px] items-center gap-2 rounded-[14px] border border-[var(--border-strong)] bg-[var(--surface)] p-2 pl-3 text-[var(--text)] shadow-[var(--shadow-float)] ${placement === "top" ? "top-[max(0.75rem,env(safe-area-inset-top,0px))]" : "bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))]"}`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-extrabold leading-snug">Update available</div>
        <div className="mt-0.5 text-[12px] leading-snug text-[var(--dim)]">{message ?? `A fresh version of ${appTitle} is ready.`}</div>
      </div>
      <button
        type="button"
        onClick={refresh}
        disabled={refreshing}
        aria-busy={refreshing}
        className="inline-flex min-h-11 min-w-[88px] shrink-0 items-center justify-center gap-2 rounded-[11px] bg-[var(--text)] px-3 text-[12.5px] font-extrabold text-[var(--bg)] disabled:cursor-wait disabled:opacity-75 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2"
      >
        {refreshing && <span aria-hidden="true" className="version-update-spinner size-4 rounded-full border-2 border-current border-r-transparent" />}
        <span>{refreshing ? refreshingLabel : refreshLabel}</span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        disabled={refreshing}
        aria-label="Dismiss update notification"
        className="grid size-11 shrink-0 place-items-center rounded-full text-[18px] text-[var(--dim)] disabled:opacity-40 hover:bg-[var(--surface-2)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >×</button>
      <span className="sr-only" role="status">{refreshing ? "Loading the newest version" : ""}</span>
    </aside>
  );
}

