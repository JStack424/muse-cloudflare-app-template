// EXCERPT — update badge UI, from app-template client/src/App.tsx (2026-08-14).

// ---- Part 1: state wiring + wake-from-sleep version refresh (was lines 420-434) ----
  const [hasUpdate, setHasUpdate] = useState<boolean>(() => updateAvailable());
  useEffect(() => onUpdateAvailable(u => setHasUpdate(u)), []);

  // Wake-from-sleep: a cheap authenticated health call reliably refreshes the
  // version header. Nothing else polls when the app is idle.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && getAppKey()) {
        qc.invalidateQueries({ queryKey: ["health"] });
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [qc]);


// ---- Part 2: logo with red badge dot (header button; was lines 451-475) ----
            style={{ touchAction: "manipulation" }}
          >
            <div className="relative size-8 shrink-0">
              <img
                src="/icons/icon-192.png"
                alt=""
                width={32}
                height={32}
                className="size-8 rounded-[9px] object-cover shadow-[0_1px_2px_rgb(0_0_0/.08)]"
                style={{ display: "block" }}
                onError={e => {
                  // Fallback to initials if image fails (keeps header legible)
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                  const fb = document.getElementById("cb-header-fallback");
                  if (fb) fb.style.display = "grid";
                }}
              />
              <div id="cb-header-fallback" className="size-8 rounded-[9px] bg-[var(--text)] text-[var(--bg)] hidden place-items-center font-extrabold text-[12px] absolute inset-0">
                {initials}
              </div>
              {hasUpdate && (
                <span aria-hidden="true" className="absolute -top-1 -right-1 size-[10px] rounded-full ring-2 ring-[var(--bg)]" style={{ backgroundColor: "#ef4444" }} title="A newer version is available — open menu to reload" />
              )}
            </div>
            <div className="min-w-0 flex items-center gap-1.5">

// ---- Part 3: menu offers Reload + red dot + version line (was lines 496-511) ----
                <span>See history</span>
              </button>
              <button
                role="menuitem"
                type="button"
                onClick={() => { setTitleMenuOpen(false); window.location.reload(); }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-left text-[13.5px] font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
                style={{ touchAction: "manipulation" }}
              >
                <span aria-hidden="true" className="text-[14px]">↻</span>
                <span>Reload app</span>
                {hasUpdate && <span className="ml-auto size-2 rounded-full bg-[#ef4444]" aria-hidden="true" />}
              </button>
              <div className="mt-1 pt-1 border-t border-[var(--border)] px-3 py-1.5 text-[10.5px] leading-snug text-[var(--dim-2)]">
                v{APP_VERSION.slice(0,7)}{hasUpdate ? " • update available" : ""}
              </div>
