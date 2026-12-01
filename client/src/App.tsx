import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PullToRefreshOverlay } from "./pull-to-refresh";
import { ModalShell } from "./modal-shell";
import { SafeAreaTopScrim } from "./safe-area";
import { api, currentWho, downloadFeedbackAttachment, getAppKey, isAuthError, setAppKey, uploadFeedbackAttachment, type FeedbackAttachment, type FeedbackStatusRow, type ChangelogRow, type QueueServerRow, type QueueSectionCounts } from "./api";
import { browserDurableOutboxStore, appendDurableOutboxItem, flushDurableOutboxOnce, readDurableOutbox, removeDurableOutboxItem, updateDurableOutboxItem, type DurableOutboxItem as OutboxItem } from "./durable-outbox";
import { detectA2hsPlatform, envFromWindow, shouldShowA2hs } from "./a2hs";
import { APP_ACCESS_MODE, SHOW_INSTALL_PROMPT, type AppAccessMode } from "./app-mode";
import { AddToHomeScreenModal } from "./a2hs-modal";
import { APP_VERSION } from "./version";
import { getFeedbackContext, splitViewContext, withContextBullets, withViewContext } from "./view-context";
import { clampDrawerDrag, closedDrawerTravel, draggedPastThreshold, FEEDBACK_DRAWER_NUB_WIDTH, shouldToggleDrawer } from "./draggable-wand";
import { subscribeToFeedbackStatus } from "./status-events";
import { QUEUE_SECTION_ORDER, queueSection, sortQueueLanes, type QueueSection } from "./feedback-order";
import { canCancelServerFeedback } from "./feedback-controls";
import { openFeedbackComposerSynchronously, StableFeedbackTextarea, useInitialFeedbackFocus } from "./feedback-focus";
import { filesFromClipboard } from "./feedback-paste";
import { formatQueueSubmittedTime } from "./queue-submitted-time";
import { formatStatusAge } from "./status-age";
import { VersionUpdateToast } from "./version-update-toast";
import { AppVersionUpdateToast } from "./version-update-toast-integration";
import { ThemePicker } from "./theme-picker";
import { saveThemePreference, subscribeToThemePreference } from "./theme-preference";
import { resolveAppTheme, type AppThemeId } from "./theme-registry";

type QueueCard =
  | { kind: "outbox"; status: "outbox"; createdAt: number; stableKey: string; row: OutboxItem }
  | { kind: "feedback"; status: FeedbackStatusRow["status"]; createdAt: number; stableKey: string; row: FeedbackStatusRow }
  ;

type QueueDisplayCard = QueueCard | { kind: "section"; status: "section"; createdAt: number; stableKey: string; count: number; section: QueueSection };

// __APP_TITLE__ is rewritten by ./scripts/bootstrap.sh when a new app is cloned.
export const APP_TITLE = "Muse Cloudflare App Template";

const MAX_FEEDBACK_FILES = 8;
const MAX_FEEDBACK_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FEEDBACK_TOTAL_BYTES = 90 * 1024 * 1024;
const HISTORY_PAGE_SIZE = 10;
const QUEUE_PAGE_SIZE = 10;
const EMPTY_QUEUE_SECTION_COUNTS: QueueSectionCounts = { attention: 0, progress: 0, up_next: 0, later: 0 };

function QueueRequestText({ text, label }: { text: string; label: string }) {
  const textRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const node = textRef.current;
    if (!node) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight) || 18;
      setOverflows(node.scrollHeight > lineHeight * 4 + 1);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [text]);
  const toggle = () => { if (overflows) setExpanded(value => !value); };
  return <div className="min-w-0">
    <button
      ref={textRef}
      type="button"
      disabled={!overflows}
      aria-expanded={overflows ? expanded : undefined}
      aria-label={overflows ? `${expanded ? "Collapse" : "Expand"} ${label}` : undefined}
      onClick={toggle}
      className="block w-full text-left text-[13.5px] leading-snug whitespace-pre-wrap text-[var(--text)] disabled:cursor-text"
      style={expanded ? undefined : { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 4, overflow: "hidden" }}
    >{text}</button>
    {overflows && <button type="button" aria-expanded={expanded} onClick={toggle} className="mt-1 min-h-8 rounded-[7px] px-1 text-[11.5px] font-bold text-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{expanded ? "Show less" : "Show more"}</button>}
  </div>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

function attachmentContext(ref: FeedbackAttachment): string {
  return `attachment: ${ref.name} (${ref.type || "file"}, ${ref.size} bytes) — ${ref.uri}`;
}

/** Render context safely; private attachment references download through auth. */
function FeedbackContextItem({ item }: { item: string }) {
  const match = item.match(/^attachment: (.+?) \((.+?), (\d+) bytes\) — r2:\/\/[^/]+\/(.+)$/);
  if (!match) return <>• {item}</>;
  const [, name, type, bytes, key] = match;
  return <><span aria-hidden="true">• 📎 </span><button type="button" onClick={event => { event.stopPropagation(); void downloadFeedbackAttachment(key!, name!).catch(() => window.alert("Couldn't download that attachment.")); }} className="min-h-11 text-left font-bold text-[var(--accent)] underline underline-offset-2">{name}</button><span> · {type} · {formatFileSize(Number(bytes))}</span></>;
}

function fmtTime(ms: number | null): string {
  if (!ms) return "";
  try {
    const d = new Date(ms);
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  } catch { return ""; }
}

function QueueStatusAge({ value, now }: { value: number | null; now: number }) {
  const age = formatStatusAge(value, now);
  if (!age) return null;
  const exact = new Date(value!).toLocaleString();
  return <time dateTime={new Date(value!).toISOString()} title={`Status changed ${exact}`} aria-label={`Status changed ${exact}; ${age} ago`} className="font-semibold tabular-nums opacity-75"> · {age}</time>;
}

function QueueSubmittedAt({ value }: { value: number | null }) {
  const formatted = formatQueueSubmittedTime(value);
  if (!formatted) return null;
  return <time
    dateTime={formatted.dateTime}
    title={`Submitted ${formatted.title}`}
    aria-label={`Submitted ${formatted.title}`}
    className="shrink-0 text-right text-[10.5px] font-medium leading-tight tabular-nums text-[var(--dim-2)]"
  >{formatted.label}</time>;
}

export default function App() {
  const qc = useQueryClient();
  const hasKey = !!getAppKey();
  const [fbStatusOpen, setFbStatusOpen] = useState(false);

  const healthQ = useQuery({
    queryKey: ["health"],
    queryFn: () => api.health(),
    enabled: hasKey,
    retry: (count, err) => !isAuthError(err as any) && count < 2,
  });

  // Initial snapshot comes from HTTP; subsequent feedback changes arrive over
  // the authenticated WebSocket below, so there is no status polling loop.
  const fbStatusQ = useQuery({
    queryKey: ["feedbackStatus"],
    queryFn: () => api.getFeedbackStatus({ limit: QUEUE_PAGE_SIZE }),
    enabled: hasKey,
    retry: (count, err) => !isAuthError(err as any) && count < 2,
  });
  const [queueRows, setQueueRows] = useState<QueueServerRow[]>([]);
  const [queueCursor, setQueueCursor] = useState<string | null>(null);
  const [queueHasMore, setQueueHasMore] = useState(false);
  const [queueLoadingMore, setQueueLoadingMore] = useState(false);
  const [queueLoadMoreError, setQueueLoadMoreError] = useState<string | null>(null);
  const queueGenerationRef = useRef(0);
  const queueScrollRef = useRef<HTMLDivElement>(null);
  const queueSentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fbStatusQ.data) return;
    queueGenerationRef.current += 1;
    setQueueRows(fbStatusQ.data.results);
    setQueueCursor(fbStatusQ.data.next_cursor);
    setQueueHasMore(fbStatusQ.data.has_more);
    setQueueLoadMoreError(null);
  }, [fbStatusQ.data]);
  const loadMoreQueue = useCallback(async () => {
    if (!queueHasMore || !queueCursor || queueLoadingMore) return;
    const generation = queueGenerationRef.current;
    setQueueLoadingMore(true);
    setQueueLoadMoreError(null);
    try {
      const page = await api.getFeedbackStatus({ limit: QUEUE_PAGE_SIZE, cursor: queueCursor });
      if (generation !== queueGenerationRef.current) return;
      setQueueRows(current => {
        const seen = new Set(current.map(row => `${row.kind}:${row.id}`));
        return [...current, ...page.results.filter(row => !seen.has(`${row.kind}:${row.id}`))];
      });
      setQueueCursor(page.next_cursor);
      setQueueHasMore(page.has_more);
    } catch {
      if (generation === queueGenerationRef.current) setQueueLoadMoreError("Couldn't load the next requests.");
    } finally {
      if (generation === queueGenerationRef.current) setQueueLoadingMore(false);
    }
  }, [queueCursor, queueHasMore, queueLoadingMore]);
  useEffect(() => {
    const sentinel = queueSentinelRef.current;
    if (!fbStatusOpen || !sentinel || !queueHasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadMoreQueue();
    }, { root: queueScrollRef.current, rootMargin: "0px 0px 240px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fbStatusOpen, queueHasMore, loadMoreQueue]);

  const eventKey = getAppKey();
  useEffect(() => {
    if (!eventKey) return;
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
      // Prefix invalidation refreshes an already-open History view immediately
      // when a release moves a request out of Queue.
      void qc.invalidateQueries({ queryKey: ["changelog"] });
    };
    const unsubscribe = subscribeToFeedbackStatus(eventKey, refresh, {
      // A reconnect refreshes the snapshot once, covering any change made
      // while the browser or network had suspended the socket.
      onConnected: refresh,
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
  }, [eventKey, qc]);

  const authProblem = [healthQ.error, fbStatusQ.error].some(isAuthError);
  // Public clones open straight into their content; the quiet Owner login
  // unlocks the same authenticated feedback/admin surface. Shared/private
  // clones stay passphrase-first.
  const [keyPromptOpen, setKeyPromptOpen] = useState<boolean>(() => APP_ACCESS_MODE !== "public" && !getAppKey());
  const [keyInput, setKeyInput] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);

  // Mandatory Save-to-Home-Screen gate (feedback #7 + #9 + #94): ordinary
  // browser tabs cannot dismiss it. Exact `skipInstall=1` suppresses only this
  // gate for manual verification; authentication and all other gates remain.
  const [a2hsPlatform] = useState(() => {
    try {
      return detectA2hsPlatform(envFromWindow(window));
    } catch {
      return "other" as const;
    }
  });
  const [a2hsOpen] = useState<boolean>(() => {
    if (!SHOW_INSTALL_PROMPT) return false;
    try {
      return shouldShowA2hs(envFromWindow(window), window.location.search);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!authProblem) return;
    setKeyError("That passphrase didn't work — check it and try again.");
    // Pre-fill only on a closed → open transition so typing is never wiped.
    setKeyPromptOpen(prev => {
      if (!prev) setKeyInput(getAppKey() ?? "");
      return true;
    });
  }, [authProblem]);

  const saveKey = () => {
    if (!keyInput.trim()) return;
    setAppKey(keyInput.trim());
    setKeyPromptOpen(false);
    setKeyError(null);
    qc.invalidateQueries({ queryKey: ["health"] });
    qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
  };

  const [fbOpen, setFbOpen] = useState(false);
  // Every signed-in collaborator can edit/delete any pre-implementation row.
  // Planning/Plan-ready changes use scoped salvage; server compare-and-swap
  // keeps Working/Handoff immutable when an action races a builder claim.
  const [fbEditId, setFbEditId] = useState<number | null>(null);
  const [fbEditText, setFbEditText] = useState("");
  const [fbEditContext, setFbEditContext] = useState<string[] | null>(null);
  const [fbEditBusy, setFbEditBusy] = useState(false);
  const [fbEditErr, setFbEditErr] = useState<string | null>(null);
  const startFbEdit = (r: FeedbackStatusRow) => {
    setObEditId(null); // one edit at a time, server or outbox
    setFbEditId(r.id);
    const { body, context } = splitViewContext(r.text);
    setFbEditText(body);
    setFbEditContext(context);
    setFbEditErr(null);
  };
  const saveFbEdit = async () => {
    if (fbEditId == null || fbEditBusy) return;
    if (!fbEditText.trim()) { setFbEditErr("Write something first."); return; }
    setFbEditBusy(true);
    setFbEditErr(null);
    try {
      await api.editFeedback({ id: fbEditId, text: withContextBullets(fbEditText, fbEditContext ?? []) });
      setFbEditId(null);
      setFbEditContext(null);
    } catch (e: any) {
      setFbEditErr(e?.message && e.message !== "Failed to fetch" ? String(e.message) : "Couldn't save that edit.");
    }
    setFbEditBusy(false);
    qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
  };
  const cancelFbItem = async (id: number) => {
    if (fbEditBusy) return;
    if (!window.confirm("Cancel this feedback request? It'll leave everyone's queue.")) return;
    setFbEditBusy(true);
    setFbEditErr(null);
    try {
      await api.cancelFeedback({ id });
    } catch (e: any) {
      setFbEditErr(e?.message && e.message !== "Failed to fetch" ? String(e.message) : "Couldn't cancel it.");
    }
    setFbEditBusy(false);
    qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
  };

  const [fbText, setFbText] = useState("");
  const [fbBusy, setFbBusy] = useState(false);
  const [fbError, setFbError] = useState<string | null>(null);
  const [fbFiles, setFbFiles] = useState<File[]>([]);
  const [fbUploadProgress, setFbUploadProgress] = useState<string | null>(null);
  const feedbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  useInitialFeedbackFocus(fbOpen, feedbackTextareaRef);

  const addFeedbackFiles = (incoming: FileList | File[]) => {
    const candidates = Array.from(incoming);
    setFbError(null);
    setFbFiles(current => {
      const unique = [...current];
      for (const file of candidates) {
        if (unique.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) continue;
        if (unique.length >= MAX_FEEDBACK_FILES) {
          setFbError(`You can attach up to ${MAX_FEEDBACK_FILES} files per request.`);
          break;
        }
        if (file.size === 0) { setFbError(`${file.name || "That file"} is empty.`); continue; }
        if (file.size > MAX_FEEDBACK_FILE_BYTES) { setFbError(`${file.name} is larger than 50 MB.`); continue; }
        if (unique.reduce((sum, item) => sum + item.size, 0) + file.size > MAX_FEEDBACK_TOTAL_BYTES) {
          setFbError("Attachments can total up to 90 MB per request.");
          break;
        }
        unique.push(file);
      }
      return unique;
    });
  };

  const closeFeedbackComposer = () => {
    if (fbBusy) return;
    setFbOpen(false);
    setFbError(null);
    setFbFiles([]);
    setFbUploadProgress(null);
  };

  // Offline outbox (subway case): requests that can't reach the server wait
  // on this device, surface beside the wand and retry in the background
  // until they land. Persists across reloads — restored on load, unchanged
  // across deploys. See client/src/outbox.ts for the pure logic.
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);
  const durableOutbox = useMemo(() => browserDurableOutboxStore(), []);
  const outboxFlushBusy = useRef(false);
  useEffect(() => {
    let current = true;
    void readDurableOutbox(durableOutbox, window.localStorage)
      .then(items => { if (current) setOutboxItems(items); })
      .catch(() => { /* composer reports persistence failures when saving */ });
    return () => { current = false; };
  }, [durableOutbox]);
  const flushOutbox = useCallback(async (onlyId?: string) => {
    if (outboxFlushBusy.current || outboxItems.length === 0) return;
    if (!getAppKey()) return; // no passphrase → keep queued, retry later
    outboxFlushBusy.current = true;
    try {
      const res = await flushDurableOutboxOnce(
        durableOutbox,
        uploadFeedbackAttachment,
        (item, uploaded) => {
          const { body, context } = splitViewContext(item.text);
          return api.submitFeedback({ text: withContextBullets(body, [...uploaded.map(attachmentContext), ...(context ?? [])]) });
        },
        onlyId ? { onlyId } : {},
      );
      setOutboxItems(res.remaining);
      if (res.sent.length > 0) qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
    } catch {
      /* Durable rows remain intact for a later pass. */
    } finally {
      outboxFlushBusy.current = false;
    }
  }, [durableOutbox, outboxItems.length, qc]);

  // Retry machinery exists only while this device has real queued work.
  useEffect(() => {
    if (outboxItems.length === 0) return;
    void flushOutbox();
    const onOnline = () => void flushOutbox();
    window.addEventListener("online", onOnline);
    const t = window.setInterval(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      void flushOutbox();
    }, 30_000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(t);
    };
  }, [flushOutbox, outboxItems.length]);

  // Edit/delete/retry for on-device queued items (same modal spot as the
  // server queue's pending-row edit/cancel).
  const [obEditId, setObEditId] = useState<string | null>(null);
  const [obEditText, setObEditText] = useState("");
  const [obEditContext, setObEditContext] = useState<string[] | null>(null);
  const startObEdit = (r: OutboxItem) => {
    setFbEditId(null); // one edit at a time, server or outbox
    setObEditId(r.id);
    const { body, context } = splitViewContext(r.text);
    setObEditText(body);
    setObEditContext(context);
    setFbEditErr(null);
  };
  const saveObEdit = async () => {
    if (!obEditId) return;
    if (!obEditText.trim()) { setFbEditErr("Write something first."); return; }
    try {
      setOutboxItems(await updateDurableOutboxItem(durableOutbox, obEditId, withContextBullets(obEditText, obEditContext ?? [])));
      setObEditId(null);
      setObEditContext(null);
      setFbEditErr(null);
    } catch { setFbEditErr("Couldn't save that edit on this device."); }
  };
  const deleteObItem = async (id: string) => {
    if (!window.confirm("Discard this queued request and its saved files?")) return;
    try {
      setOutboxItems(await removeDurableOutboxItem(durableOutbox, id));
      if (obEditId === id) setObEditId(null);
    } catch { setFbEditErr("Couldn't delete that saved request."); }
  };
  const retryObItem = (id: string) => {
    void flushOutbox(id);
  };

  const [queueRefreshSpinning, setQueueRefreshSpinning] = useState(false);
  const refreshFeedbackQueue = async () => {
    if (queueRefreshSpinning) return;
    setQueueRefreshSpinning(true);
    setFbEditErr(null);
    void flushOutbox();
    const refreshes: Promise<unknown>[] = [fbStatusQ.refetch()];
    try {
      // Keep the confirmation visible even when cached data returns instantly.
      await Promise.all([
        Promise.all(refreshes),
        new Promise(resolve => window.setTimeout(resolve, 650)),
      ]);
    } finally {
      setQueueRefreshSpinning(false);
    }
  };

  // Feedback history (template standard)
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [expandedLogIds, setExpandedLogIds] = useState<Set<number>>(() => new Set());
  const [historySearchInput, setHistorySearchInput] = useState("");
  const [historySearch, setHistorySearch] = useState("");

  // Keep typing immediate while waiting briefly before each server-backed
  // search. The server searches the full history, not only loaded pages.
  useEffect(() => {
    const timer = window.setTimeout(() => setHistorySearch(historySearchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [historySearchInput]);

  const changelogQ = useQuery({
    queryKey: ["changelog", historySearch],
    queryFn: () => api.listChangelog({ limit: HISTORY_PAGE_SIZE, search: historySearch || undefined }),
    enabled: changelogOpen && hasKey,
    retry: (count, err) => !isAuthError(err as any) && count < 2,
  });
  const [historyRefreshSpinning, setHistoryRefreshSpinning] = useState(false);
  const refreshHistory = async () => {
    if (historyRefreshSpinning) return;
    setHistoryRefreshSpinning(true);
    try {
      // A full turn confirms the tap even when the refresh is nearly instant.
      await Promise.all([
        changelogQ.refetch(),
        new Promise(resolve => window.setTimeout(resolve, 650)),
      ]);
    } finally {
      setHistoryRefreshSpinning(false);
    }
  };

  // Infinite scroll (feedback #5): older history pages load automatically
  // when the list is scrolled to the bottom — no "load more" button. Pages are
  // keyed on (updated_at, id) so they never overlap or skip rows between loads.
  const [logOlder, setLogOlder] = useState<ChangelogRow[]>([]);
  const [logOlderBusy, setLogOlderBusy] = useState(false);
  const [logOlderDone, setLogOlderDone] = useState(false);
  const [logOlderErr, setLogOlderErr] = useState<string | null>(null);
  const logLoadTokenRef = useRef(0);
  const logOlderInFlightRef = useRef(false);
  const canAutoLoadHistory = typeof IntersectionObserver !== "undefined";
  useEffect(() => {
    // Invalidate an older page request so it cannot append stale rows after a
    // new search has started.
    logLoadTokenRef.current += 1;
    logOlderInFlightRef.current = false;
    if (changelogOpen) {
      setLogOlder([]);
      setLogOlderBusy(false);
      setLogOlderDone(false);
      setLogOlderErr(null);
    }
  }, [changelogOpen, historySearch, changelogQ.dataUpdatedAt]);
  const logHasMore = !logOlderDone && (!!(changelogQ.data as any)?.has_more || logOlder.length > 0);
  const loadOlderChangelog = useCallback(async () => {
    const headRows = (changelogQ.data as any)?.results as ChangelogRow[] | undefined;
    const seenIds = new Set((headRows ?? []).map(r => r.id));
    const allRows = [...(headRows ?? []), ...logOlder.filter(r => !seenIds.has(r.id))];
    const anchor = allRows[allRows.length - 1];
    if (!anchor || logOlderInFlightRef.current) return;
    logOlderInFlightRef.current = true;
    const loadToken = ++logLoadTokenRef.current;
    setLogOlderBusy(true);
    setLogOlderErr(null);
    try {
      const res = await api.listChangelog({ limit: HISTORY_PAGE_SIZE, before: { ts: anchor.updated_at ?? anchor.created_at ?? 0, id: anchor.id }, search: historySearch || undefined });
      if (loadToken !== logLoadTokenRef.current) return;
      const fresh = (res.results ?? []).filter(r => !allRows.some(x => x.id === r.id));
      setLogOlder(prev => [...prev, ...fresh]);
      if (!res.has_more) setLogOlderDone(true);
    } catch (e: any) {
      if (loadToken === logLoadTokenRef.current) {
        setLogOlderErr(e?.message ? String(e.message) : "Couldn't load older history — try again.");
      }
    } finally {
      if (loadToken === logLoadTokenRef.current) {
        logOlderInFlightRef.current = false;
        setLogOlderBusy(false);
      }
    }
  }, [changelogQ.data, historySearch, logOlder, logOlderBusy]);
  const changelogSentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!canAutoLoadHistory) return;
    const el = changelogSentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      entries => {
        if (!entries.some(en => en.isIntersecting)) return;
        if (logHasMore && !logOlderBusy && !logOlderErr) void loadOlderChangelog();
      },
      // Start modestly before the bottom so the next page arrives smoothly.
      { root: el.parentElement, rootMargin: "0px 0px 280px 0px", threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [changelogOpen, canAutoLoadHistory, logHasMore, logOlderBusy, logOlderErr, loadOlderChangelog]);

  const toggleChangelogRow = (id: number) => {
    setExpandedLogIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const sendFeedback = async () => {
    if (!fbText.trim() || fbBusy) return;
    setFbBusy(true);
    setFbError(null);
    setFbUploadProgress(fbFiles.length ? "Saving files on this device…" : "Saving request on this device…");
    try {
      // Persist the complete request before any network work. IndexedDB keeps
      // Blob bytes durable across reloads; the retry pass checkpoints each
      // uploaded reference before moving to the next file.
      const saved = await appendDurableOutboxItem(
        durableOutbox,
        withViewContext(fbText),
        currentWho(),
        fbFiles,
      );
      setOutboxItems(saved);
      setFbText("");
      setFbFiles([]);
      setFbOpen(false);
      setFbStatusOpen(true);
    } catch (e: any) {
      // Never clear the composer when durable storage is blocked or full.
      setFbError(e?.message ? `Couldn't save this request: ${String(e.message)}` : "Couldn't save this request on this device.");
    } finally {
      setFbUploadProgress(null);
      setFbBusy(false);
    }
  };

  const [statusAgeNow, setStatusAgeNow] = useState(() => Date.now());
  useEffect(() => {
    if (!fbStatusOpen) return;
    setStatusAgeNow(Date.now());
    const timer = window.setInterval(() => setStatusAgeNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [fbStatusOpen]);

  const openFbItems = useMemo<FeedbackStatusRow[]>(() => queueRows.filter(row => row.kind === "feedback"), [queueRows]);
  // Blank build fallback: no new-app items
  const blankOpenNewAppItems: any[] = [];
  // @ts-ignore typeof for possibly undeclared launcher variable
  const effectiveNewAppItems = typeof openNewAppItems !== 'undefined' ? openNewAppItems : blankOpenNewAppItems;
  const serverSectionCounts = fbStatusQ.data?.section_counts ?? EMPTY_QUEUE_SECTION_COUNTS;
  const queueCards = useMemo<QueueDisplayCard[]>(() => {
    const cards: QueueCard[] = [
      ...outboxItems.map(row => ({ kind: "outbox" as const, status: "outbox" as const, createdAt: row.createdAt, stableKey: `outbox:${row.id}`, row })),
      ...openFbItems.map(row => ({ kind: "feedback" as const, status: row.status, createdAt: row.created_at ?? row.updated_at ?? row.id, stableKey: `feedback:${row.id}`, row })),
    ];
    const sorted = sortQueueLanes(cards);
    return QUEUE_SECTION_ORDER.flatMap(section => {
      const rows = sorted.filter(card => queueSection(card.status) === section);
      const count = serverSectionCounts[section] + (section === "later" ? outboxItems.length : 0);
      return count > 0
        ? [{ kind: "section" as const, status: "section" as const, createdAt: 0, stableKey: `section:${section}`, count, section }, ...rows]
        : [];
    });
  }, [outboxItems, openFbItems, effectiveNewAppItems, serverSectionCounts]);
  // The wand pill and queue show EVERYONE'S in-flight requests (standard
  // template behavior), so collaborators see each other's work in progress.
  const meNow = currentWho();
  const allFbItems = openFbItems;
  const queueHydrating = hasKey && fbStatusQ.data === undefined;
  const fbPillState: "loading" | "planning" | "plan_ready" | "batching" | "blocked" | "needs_permission" | "handoff" | "updating" | "submitted" | "will_send" | null = useMemo(() => {
    if (queueHydrating) return "loading";
    const all = [...allFbItems, ...effectiveNewAppItems];
    // Preserve the launcher's attention-first precedence, then surface active
    // work, sorting, this device's offline outbox, and submitted requests.
    if (all.some(r => r.status === "blocked")) return "blocked";
    if (all.some(r => r.status === "needs_permission")) return "needs_permission";
    if (all.some(r => r.status === "handoff")) return "handoff";
    if (all.some(r => r.status === "in_progress")) return "updating";
    if (all.some(r => "plan_ready" === r.status)) return "plan_ready";
    if (all.some(r => "planning" === r.status)) return "planning";
    if (all.some(r => "batching" === r.status)) return "batching";
    if (outboxItems.length) return "will_send";
    if (all.length) return "submitted";
    return null;
  }, [allFbItems, effectiveNewAppItems, outboxItems.length, queueHydrating]);
  const combinedCount = fbStatusQ.data?.total_count ?? 0;
  const queueCount = combinedCount + outboxItems.length;
  const queueIcon = fbPillState === "loading" ? "↻" : fbPillState === "blocked" ? "⚠️" : fbPillState === "planning" ? "🧭" : fbPillState === "plan_ready" ? "🗺️" : fbPillState === "batching" ? "🧺" : fbPillState === "needs_permission" ? "🔑" : fbPillState === "handoff" ? "↪" : fbPillState === "updating" ? "↻" : fbPillState === "will_send" ? "📮" : fbPillState === "submitted" ? "⌛" : "📭";
  const queueLabel = fbPillState === "loading" ? "Loading queue" : fbPillState === "blocked" ? "Held" : fbPillState === "planning" ? "Planning" : fbPillState === "plan_ready" ? "Plan ready" : fbPillState === "batching" ? "Creating app plan" : fbPillState === "needs_permission" ? "Needs permission" : fbPillState === "handoff" ? "Handed off" : fbPillState === "updating" ? "Working" : fbPillState === "will_send" ? "Will send" : fbPillState === "submitted" ? "Submitted" : "Queue empty";
  const queueColor = fbPillState === "blocked" ? "var(--crit)" : fbPillState === "planning" || fbPillState === "plan_ready" || fbPillState === "batching" ? "var(--status-planning)" : fbPillState === "needs_permission" || fbPillState === "handoff" || fbPillState === "will_send" ? "var(--warning)" : fbPillState === "updating" ? "var(--text)" : "var(--dim)";
  const feedbackContextPreview = [
    ...getFeedbackContext(),
    ...fbFiles.map(file => `attachment selected: ${file.name} (${formatFileSize(file.size)})`),
  ];

  // Wake-from-sleep: refresh authenticated health without reintroducing an
  // idle polling loop or header chrome.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && getAppKey()) {
        qc.invalidateQueries({ queryKey: ["health"] });
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [qc]);

  // Visit-local edge drawer: closed by default, with only its slim chevron nub
  // on-screen. Horizontal drags open or close it while vertical page scrolling
  // remains owned by the browser.
  const feedbackDrawerRef = useRef<HTMLDivElement | null>(null);
  const feedbackDrawerNubRef = useRef<HTMLButtonElement | null>(null);
  const [feedbackDrawerOpen, setFeedbackDrawerOpen] = useState(false);
  const [feedbackDrawerDrag, setFeedbackDrawerDrag] = useState(0);
  const [feedbackDrawerDragging, setFeedbackDrawerDragging] = useState(false);
  const feedbackDrawerGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastAt: number;
    velocityX: number;
    startedOpen: boolean;
    moved: boolean;
  } | null>(null);
  const suppressDrawerClickRef = useRef(false);

  const closeFeedbackDrawer = useCallback((restoreFocus = false) => {
    setFeedbackDrawerOpen(false);
    setFeedbackDrawerDrag(0);
    setFeedbackDrawerDragging(false);
    if (restoreFocus) window.requestAnimationFrame(() => feedbackDrawerNubRef.current?.focus());
  }, []);

  const beginFeedbackDrawerSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    feedbackDrawerGestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastAt: performance.now(),
      velocityX: 0,
      startedOpen: feedbackDrawerOpen,
      moved: false,
    };
  };

  const moveFeedbackDrawerSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    const gesture = feedbackDrawerGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    const dx = e.clientX - gesture.startX;
    const dy = e.clientY - gesture.startY;
    if (!gesture.moved) {
      if (!draggedPastThreshold(gesture.startX, gesture.startY, e.clientX, e.clientY)) return;
      const movingTowardOtherState = gesture.startedOpen ? dx > 0 : dx < 0;
      if (Math.abs(dx) <= Math.abs(dy) || !movingTowardOtherState) {
        feedbackDrawerGestureRef.current = null;
        return;
      }
      gesture.moved = true;
      setFeedbackDrawerDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    e.preventDefault();
    const now = performance.now();
    const elapsed = Math.max(1, now - gesture.lastAt);
    gesture.velocityX = (e.clientX - gesture.lastX) / elapsed;
    gesture.lastX = e.clientX;
    gesture.lastAt = now;
    const width = feedbackDrawerRef.current?.getBoundingClientRect().width ?? 0;
    const travel = closedDrawerTravel(width);
    const startOffset = gesture.startedOpen ? 0 : travel;
    setFeedbackDrawerDrag(clampDrawerDrag(startOffset + dx, travel));
  };

  const finishFeedbackDrawerSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    const gesture = feedbackDrawerGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    const travel = closedDrawerTravel(feedbackDrawerRef.current?.getBoundingClientRect().width ?? 0);
    const startOffset = gesture.startedOpen ? 0 : travel;
    const position = clampDrawerDrag(startOffset + e.clientX - gesture.startX, travel);
    suppressDrawerClickRef.current = gesture.moved;
    feedbackDrawerGestureRef.current = null;
    setFeedbackDrawerDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (gesture.moved && shouldToggleDrawer(position, gesture.velocityX, travel, gesture.startedOpen)) {
      setFeedbackDrawerOpen(!gesture.startedOpen);
    }
    setFeedbackDrawerDrag(0);
  };

  const cancelFeedbackDrawerSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    const gesture = feedbackDrawerGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    suppressDrawerClickRef.current = gesture.moved;
    feedbackDrawerGestureRef.current = null;
    setFeedbackDrawerDragging(false);
    setFeedbackDrawerDrag(0);
  };

  useEffect(() => {
    if (!feedbackDrawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || fbOpen || fbStatusOpen || changelogOpen) return;
      event.preventDefault();
      closeFeedbackDrawer(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [changelogOpen, closeFeedbackDrawer, fbOpen, fbStatusOpen, feedbackDrawerOpen]);

  return (
    <div className="flex flex-col h-[100dvh] bg-[var(--bg)] text-[var(--text)] antialiased selection:bg-[var(--accent-soft)] overflow-hidden" style={{ overscrollBehavior: "none" as any }}>
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <AppVersionUpdateToast appTitle={APP_TITLE} />

      {APP_ACCESS_MODE === "public" && !hasKey && (
        <button
          type="button"
          onClick={() => { setKeyError(null); setKeyInput(""); setKeyPromptOpen(true); }}
          className="fixed right-[max(0.75rem,env(safe-area-inset-right,0px))] top-[max(0.75rem,env(safe-area-inset-top,0px))] z-30 min-h-11 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] font-bold text-[var(--dim)] shadow-sm focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          Owner login
        </button>
      )}

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
        <PullToRefreshOverlay
          activeKey="main"
          getScroller={() => {
            try {
              return document.querySelector(".app-scroll-panel") as HTMLElement | null;
            } catch {
              return null;
            }
          }}
          disabled={keyPromptOpen || a2hsOpen}
        />
        <main className="flex-1 min-h-0 overflow-y-auto app-scroll-panel grid place-items-center p-6" style={{ WebkitOverflowScrolling: "touch" as any, overscrollBehavior: "contain" as any, touchAction: "pan-y" as any }}>
          <div className="w-full max-w-[420px] flex flex-col items-center gap-6 text-center">
          </div>
        </main>
      </div>

      {/* Feedback lives in a quiet edge drawer, never in page chrome. Public visitors see content only; Owner login unlocks controls. */}
      {(APP_ACCESS_MODE !== "public" || hasKey) && (
        <div
          ref={feedbackDrawerRef}
          data-feedback-drawer
          data-open={feedbackDrawerOpen ? "true" : "false"}
          data-dragging={feedbackDrawerDragging ? "true" : "false"}
          role="toolbar"
          aria-label="App controls"
          className="feedback-edge-drawer fixed z-[90] max-w-[calc(100vw-8px)]"
          style={{
            right: "env(safe-area-inset-right, 0px)",
            bottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)",
            transform: feedbackDrawerDragging
              ? `translate3d(${feedbackDrawerDrag}px, 0, 0)`
              : feedbackDrawerOpen
                ? "translate3d(0, 0, 0)"
                : `translate3d(calc(100% - ${FEEDBACK_DRAWER_NUB_WIDTH}px), 0, 0)`,
            touchAction: "pan-y",
          }}
          onPointerDown={beginFeedbackDrawerSwipe}
          onPointerMove={moveFeedbackDrawerSwipe}
          onPointerUp={finishFeedbackDrawerSwipe}
          onPointerCancel={cancelFeedbackDrawerSwipe}
          onClickCapture={event => {
            if (!suppressDrawerClickRef.current) return;
            suppressDrawerClickRef.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <button
            ref={feedbackDrawerNubRef}
            type="button"
            aria-expanded={feedbackDrawerOpen}
            aria-controls="feedback-edge-drawer-controls"
            aria-label={feedbackDrawerOpen ? "Hide app controls" : "Show app controls"}
            title={feedbackDrawerOpen ? "Hide controls" : "Show controls"}
            onClick={() => feedbackDrawerOpen ? closeFeedbackDrawer() : setFeedbackDrawerOpen(true)}
            className="feedback-drawer-nub absolute inset-y-0 -left-[22px] z-10 grid w-11 place-items-center bg-transparent text-[16px] font-black text-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            style={{ touchAction: "manipulation" }}
          >
            <span aria-hidden="true" className="pointer-events-none translate-x-[11px]">{feedbackDrawerOpen ? "›" : "‹"}</span>
          </button>
          <div className="feedback-drawer-surface flex items-center gap-0 overflow-hidden rounded-l-2xl border border-r-0 border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_94%,transparent)] p-0 shadow-[0_8px_28px_rgba(0,0,0,0.24)] backdrop-blur-md">
            <span aria-hidden="true" className="w-[22px] shrink-0 self-stretch" />
            <div id="feedback-edge-drawer-controls" className="flex items-center gap-2 py-1 pl-1 pr-[4px]">
              <button
                type="button"
                tabIndex={feedbackDrawerOpen ? 0 : -1}
                aria-label="Modify the app"
                title="Modify the app"
                onClick={() => openFeedbackComposerSynchronously(() => {
                  setFbError(null);
                  setFbOpen(true);
                }, feedbackTextareaRef)}
                className="grid size-[52px] shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[20px] text-[var(--text)] shadow-sm active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{ touchAction: "manipulation" }}
              >
                <span aria-hidden="true">🪄</span>
              </button>
              <div data-feedback-shortcuts className="contents">
                <button
                  type="button"
                  tabIndex={feedbackDrawerOpen ? 0 : -1}
                  onClick={() => { setFbOpen(false); setChangelogOpen(false); setFbStatusOpen(true); }}
                  aria-label={queueCount > 0 ? `${queueLabel}, ${queueCount} ${queueCount === 1 ? "request" : "requests"}` : queueLabel}
                  title={queueLabel}
                  className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 text-[12px] font-extrabold tabular-nums shadow-sm active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  style={{ color: queueColor, touchAction: "manipulation" }}
                >
                  <span className={fbPillState === "updating" || fbPillState === "loading" ? "inline-block animate-spin" : undefined} aria-hidden="true">{queueIcon}</span>
                  {queueCount > 0 && <span aria-hidden="true">{queueCount}</span>}
                </button>
                <button
                  type="button"
                  tabIndex={feedbackDrawerOpen ? 0 : -1}
                  onClick={() => { setFbOpen(false); setFbStatusOpen(false); setChangelogOpen(true); }}
                  aria-label="Open History"
                  title="History"
                  className="grid size-11 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[15px] shadow-sm active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  style={{ touchAction: "manipulation" }}
                >
                  <span aria-hidden="true">📜</span>
                </button>
              </div>
            </div>
          </div>
          <span className="sr-only">Swipe left to open, swipe right to hide, or use the chevron.</span>
        </div>
      )}

      {fbOpen && (
        <ModalShell z={100} maxWidth={400} onClose={closeFeedbackComposer} labelledBy="feedback-composer-title" initialFocusRef={feedbackTextareaRef}>
          <div data-composer-modal className="w-full max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-24px)] rounded-[16px] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-card)] flex flex-col overflow-hidden">
            <div data-modal-header className="shrink-0 flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
              <div id="feedback-composer-title" className="text-[15px] font-extrabold leading-snug">Modify the app</div>
              <button type="button" onClick={closeFeedbackComposer} aria-label="Close composer" className="grid size-11 shrink-0 place-items-center rounded-full border border-[var(--border)] text-[var(--dim)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">✕</button>
            </div>
            <div data-modal-scroll-body className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-4 py-3" style={{ WebkitOverflowScrolling: "touch" as any }}>
              <StableFeedbackTextarea ref={feedbackTextareaRef}
                autoFocus value={fbText}
                onChange={e => { setFbText(e.target.value); setFbError(null); }}
                onPaste={event => {
                  const files = filesFromClipboard(event.clipboardData?.items);
                  if (!files.length) return;
                  event.preventDefault();
                  addFeedbackFiles(files);
                }}
                placeholder="The thing I want changed is…"
                rows={4} className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[16px] text-[var(--text)] placeholder:text-[var(--dim-2)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-none"
              />
              <div className="mt-2.5">
                <input ref={fileInputRef} type="file" multiple className="sr-only" onChange={e => { if (e.currentTarget.files) addFeedbackFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
                <button type="button" disabled={fbBusy} onClick={() => fileInputRef.current?.click()} className="inline-flex min-h-11 items-center rounded-[9px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] font-bold text-[var(--text)] active:scale-[0.98] disabled:opacity-50">📎 Add files</button>
                {fbFiles.length > 0 && <div className="mt-2 space-y-1.5" aria-label="Selected attachments">{fbFiles.map((file, index) => <div key={`${file.name}-${file.size}-${file.lastModified}`} className="flex items-center gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2"><div className="min-w-0 flex-1"><div className="truncate text-[11.5px] font-bold">{file.name}</div><div className="text-[10.5px] text-[var(--dim-2)]">{formatFileSize(file.size)}</div></div><button type="button" disabled={fbBusy} onClick={() => setFbFiles(current => current.filter((_, i) => i !== index))} aria-label={`Remove ${file.name}`} className="grid size-11 shrink-0 place-items-center rounded-full text-[12px] font-bold text-[var(--dim)] active:bg-[var(--surface-2)] disabled:opacity-40">✕</button></div>)}</div>}
                <div className="mt-1.5 text-[10.5px] leading-snug text-[var(--dim-2)]">Choose or paste files here · up to 8 files · 50 MB each · 90 MB total · text-only offline.</div>
              </div>
              <details className="group mt-3 rounded-[9px] border border-dashed border-[var(--border)] bg-[var(--bg)]">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-[11px] font-extrabold text-[var(--dim)]"><span aria-hidden="true">📎</span><span>Context that will be sent</span><span className="ml-auto text-[var(--dim-2)]">{feedbackContextPreview.length}</span></summary>
                <ul className="border-t border-dashed border-[var(--border)] px-3 py-2 space-y-1">{feedbackContextPreview.map((item, index) => <li key={index} className="text-[11.5px] leading-snug text-[var(--dim)]"><FeedbackContextItem item={item} /></li>)}</ul>
              </details>
              {fbUploadProgress && <div className="mt-2 text-[12px] text-[var(--dim)] font-semibold">{fbUploadProgress}</div>}
              {fbError && <div className="mt-2 text-[12px] text-[var(--crit)] font-semibold">{fbError}</div>}
            </div>
            <div data-modal-footer className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] grid grid-cols-3 gap-2">
              <button type="button" onClick={() => setChangelogOpen(true)} className="min-h-11 rounded-[10px] border border-[var(--border)] font-bold text-[13px] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">History</button>
              <button type="button" onClick={() => setFbStatusOpen(true)} className="min-h-11 rounded-[10px] border border-[var(--border)] font-bold text-[13px] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Queue{outboxItems.length + combinedCount > 0 ? ` · ${outboxItems.length + combinedCount}` : ""}</button>
              <button onClick={sendFeedback} disabled={!fbText.trim() || fbBusy} className="min-h-11 rounded-[10px] bg-[var(--text)] text-[var(--bg)] font-bold text-[13px] disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{fbBusy ? "Sending…" : "Send"}</button>
            </div>
          </div>
        </ModalShell>
      )}

      {fbStatusOpen && (
        <ModalShell z={110} maxWidth={400} onClose={() => setFbStatusOpen(false)} labelledBy="feedback-queue-title">
          <div data-queue-modal className="w-full max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-24px)] rounded-[16px] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-card)] flex flex-col overflow-hidden">
            <div data-modal-header className="sticky top-0 z-10 shrink-0 flex items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-4">
              <div>
                <div id="feedback-queue-title" className="text-[15px] font-extrabold leading-snug">The queue</div>
                <div className="text-[12px] text-[var(--dim)] mt-1 leading-snug">Track requests and live progress in build order.</div>
              </div>
              <button
                type="button"
                onClick={() => void refreshFeedbackQueue()}
                disabled={queueRefreshSpinning || fbStatusQ.isFetching}
                className="size-11 shrink-0 grid place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[13px] active:scale-[0.97] disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                aria-label="Refresh queue"
                title="Refresh queue"
              >
                <span aria-hidden="true" className={queueRefreshSpinning ? "refresh-icon-spin" : "inline-block"}>↻</span>
              </button>
            </div>
            <div ref={queueScrollRef} data-modal-scroll-body className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-5 py-4" style={{ WebkitOverflowScrolling: "touch" as any }}>
            {fbEditErr && <div className="mb-3 text-[12.5px] font-semibold text-[var(--crit)]">{fbEditErr}</div>}
            <div className="flex flex-col gap-3">
              {outboxItems.length === 0 && openFbItems.length === 0 && effectiveNewAppItems.length === 0 && <div className="text-[13px] text-[var(--dim)]">No open requests.</div>}
              {queueCards.map(card => {
                if (card.kind === "section") {
                  const label = card.section === "attention" ? "Needs attention" : card.section === "progress" ? "In progress" : card.section === "up_next" ? "Up next" : "Later";
                  const icon = card.section === "attention" ? "⚠️" : card.section === "progress" ? "↻" : card.section === "up_next" ? "🗺️" : "⌛";
                  return <div key={card.stableKey} role="heading" aria-level={2} className={`flex items-center gap-2 pt-1 text-[11px] font-extrabold uppercase tracking-wide ${card.section === "attention" ? "text-[var(--crit)]" : "text-[var(--dim)]"}`}><span aria-hidden="true">{icon}</span><span>{label}</span><span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[10px] tabular-nums">{card.count}</span></div>;
                }
                if (card.kind === "outbox") {
                const r = card.row;
                const { body, context } = splitViewContext(r.text);
                return (
                <div key={card.stableKey} className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                  {obEditId === r.id ? (
                    <div>
                      <textarea value={obEditText} onChange={e => { setObEditText(e.target.value); setFbEditErr(null); }} rows={4} autoFocus className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13.5px] leading-snug text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-none" />
                      <div className="mt-2 flex gap-2">
                        <button onClick={saveObEdit} className="flex-1 rounded-[9px] bg-[var(--text)] text-[var(--bg)] text-[12.5px] font-bold py-2 active:scale-[0.98]">Save</button>
                        <button onClick={() => { setObEditId(null); setFbEditErr(null); }} className="flex-1 rounded-[9px] border border-[var(--border)] text-[var(--text)] text-[12.5px] font-bold py-2 active:scale-[0.98]">Keep as is</button>
                      </div>
                    </div>
                  ) : (
                    <QueueRequestText text={body} label="queued request" />
                  )}
                  {r.attachments.length > 0 && (
                    <div className="mt-2 rounded-[8px] border border-dashed border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-[11.5px] text-[var(--dim)]">
                      <div className="font-bold text-[var(--text)]">📎 {r.attachments.length} saved {r.attachments.length === 1 ? "file" : "files"}</div>
                      <div className="mt-0.5 break-words">{r.attachments.map(file => file.name).join(", ")}</div>
                    </div>
                  )}
                  {context && context.length > 0 && (
                    <details className="group mt-2 rounded-[8px] border border-dashed border-[var(--border)] bg-[var(--surface)]">
                      <summary
                        aria-label={`Context, ${context.length} ${context.length === 1 ? "item" : "items"}. Expand or collapse`}
                        className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[10.5px] font-bold tracking-wide uppercase text-[var(--dim-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <span aria-hidden="true">📎</span>
                        <span>Context</span>
                        <span className="normal-case tracking-normal text-[var(--dim)]">({context.length})</span>
                        <span aria-hidden="true" className="ml-auto transition-transform group-open:rotate-180">⌄</span>
                      </summary>
                      <ul className="space-y-0.5 border-t border-dashed border-[var(--border)] px-2.5 py-2">
                        {context.map((item, index) => <li key={index} className="text-[11.5px] leading-snug text-[var(--dim)]"><FeedbackContextItem item={item} /></li>)}
                      </ul>
                    </details>
                  )}
                  <div className="mt-2 flex items-center gap-1.5 text-[11.5px] font-extrabold" style={{ color: "var(--warning)" }}>
                    <span aria-hidden="true">📮</span>
                    <span>Waiting for signal{r.attempts > 0 ? ` — tried ${r.attempts}×, will keep going` : ""}</span>
                    {!!r.who && <span className="ml-auto font-bold" style={{ color: "var(--dim)" }}>{r.who === meNow ? "you" : r.who}</span>}
                  </div>
                  {obEditId !== r.id && (
                    <div className="mt-2 flex gap-2">
                      <button onClick={() => startObEdit(r)} className="rounded-[8px] border border-[var(--border)] text-[var(--dim)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">✏️ Edit</button>
                      <button onClick={() => deleteObItem(r.id)} className="rounded-[8px] border border-[var(--border)] text-[var(--crit)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">✕ Delete</button>
                      <button onClick={() => retryObItem(r.id)} className="rounded-[8px] border border-[var(--border)] text-[var(--accent)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">↻ Retry now</button>
                    </div>
                  )}
                </div>
                );
                }
                const r = card.row;
                const { body, context } = splitViewContext(r.text);
                const latestProgress = r.progress?.at(-1) ?? null;
                const canEdit = r.status === "submitted" || r.status === "planning" || r.status === "plan_ready" || r.status === "blocked" || r.status === "needs_permission";
                const canCancel = canCancelServerFeedback(r.status);
                return (
                <div key={card.stableKey} className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                  <div className="mb-1 flex justify-end"><QueueSubmittedAt value={r.created_at} /></div>
                  {fbEditId === r.id ? (
                    <div>
                      <textarea value={fbEditText} onChange={e => { setFbEditText(e.target.value); setFbEditErr(null); }} rows={4} autoFocus className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13.5px] leading-snug text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-none" />
                      <div className="mt-2 flex gap-2">
                        <button disabled={fbEditBusy} onClick={saveFbEdit} className="flex-1 rounded-[9px] bg-[var(--text)] text-[var(--bg)] text-[12.5px] font-bold py-2 disabled:opacity-40 active:scale-[0.98]">{fbEditBusy ? "Saving…" : "Save"}</button>
                        <button disabled={fbEditBusy} onClick={() => { setFbEditId(null); setFbEditErr(null); }} className="flex-1 rounded-[9px] border border-[var(--border)] text-[var(--text)] text-[12.5px] font-bold py-2 disabled:opacity-40 active:scale-[0.98]">Keep as is</button>
                      </div>
                    </div>
                  ) : (
                    <QueueRequestText text={body} label={`request ${r.id}`} />
                  )}
                  {context && context.length > 0 && (
                    <details className="group mt-2 rounded-[8px] border border-dashed border-[var(--border)] bg-[var(--surface)]">
                      <summary
                        aria-label={`Context, ${context.length} ${context.length === 1 ? "item" : "items"}. Expand or collapse`}
                        className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[10.5px] font-bold tracking-wide uppercase text-[var(--dim-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        <span aria-hidden="true">📎</span>
                        <span>Context</span>
                        <span className="normal-case tracking-normal text-[var(--dim)]">({context.length})</span>
                        <span aria-hidden="true" className="ml-auto transition-transform group-open:rotate-180">⌄</span>
                      </summary>
                      <ul className="space-y-0.5 border-t border-dashed border-[var(--border)] px-2.5 py-2">
                        {context.map((item, index) => <li key={index} className="text-[11.5px] leading-snug text-[var(--dim)]"><FeedbackContextItem item={item} /></li>)}
                      </ul>
                    </details>
                  )}
                  <div className="mt-2 flex items-center gap-1.5 text-[11.5px] font-extrabold" style={{ color: r.status === "blocked" ? "var(--crit)" : r.status === "planning" || r.status === "plan_ready" ? "var(--status-planning)" : r.status === "needs_permission" ? "var(--warning)" : r.status === "handoff" ? "var(--status-handoff)" : r.status === "in_progress" ? "var(--warning)" : "var(--dim)" }}>
                    {r.status === "blocked" ? <span aria-hidden="true">⚠️</span> : r.status === "planning" ? <span aria-hidden="true">🧭</span> : r.status === "plan_ready" ? <span aria-hidden="true">🗺️</span> : r.status === "needs_permission" ? <span aria-hidden="true">🔑</span> : r.status === "handoff" ? <span aria-hidden="true">↪</span> : r.status === "in_progress" ? <span aria-hidden="true" className="inline-block animate-spin">↻</span> : <span aria-hidden="true">⌛</span>}
                    <span>{r.status === "blocked" ? "Held — needs review" : r.status === "planning" ? "Planning…" : r.status === "plan_ready" ? "Plan ready" : r.status === "needs_permission" ? "Needs permission" : r.status === "handoff" ? "Handed off — awaiting continuation" : r.status === "in_progress" ? "Working…" : "Submitted — queued"}<QueueStatusAge value={r.status_changed_at} now={statusAgeNow} /></span>
                    {!!r.who && <span className="ml-auto font-bold" style={{ color: "var(--dim)" }}>{r.who === meNow ? "you" : r.who}</span>}
                  </div>
                  {r.status === "in_progress" && latestProgress && <div className="mt-1.5 ml-5 text-[11.5px] leading-snug text-[var(--dim)]"><time dateTime={new Date(latestProgress[0]).toISOString()}>{fmtTime(latestProgress[0])}</time><span aria-hidden="true"> · </span><span>{latestProgress[1]}</span></div>}
                  {(r.plan_summary || r.plan_text) && (
                    <details className="group mt-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
                      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-[8px] px-2.5 py-2 text-[11.5px] font-bold text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                        <span aria-hidden="true">🗺️</span><span className="min-w-0 flex-1 leading-snug">{r.plan_summary || "Implementation plan"}</span><span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span>
                      </summary>
                      {r.plan_text && <div className="border-t border-[var(--border)] px-2.5 py-2 text-[12px] leading-relaxed whitespace-pre-wrap text-[var(--dim)]">{r.plan_text}</div>}
                    </details>
                  )}
                  {(canEdit || canCancel) && fbEditId !== r.id && (
                    <div className="mt-2 flex gap-2">
                      {canEdit && (
                        <button onClick={() => startFbEdit(r)} className="rounded-[8px] border border-[var(--border)] text-[var(--dim)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">✏️ {r.status === "submitted" ? "Edit" : "Edit & resubmit"}</button>
                      )}
                      {canCancel && (
                        <button onClick={() => cancelFbItem(r.id)} className="rounded-[8px] border border-[var(--border)] text-[var(--crit)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">✕ Cancel</button>
                      )}
                    </div>
                  )}
                  {(r.status === "blocked" || r.status === "needs_permission") && !!r.reason && <div className="mt-1.5 ml-5 text-[12px] leading-snug text-[var(--dim)] whitespace-pre-wrap">{r.reason}</div>}
                </div>
                );
              })}
              <div ref={queueSentinelRef} aria-hidden="true" className="h-px" />
              {queueLoadingMore && <div role="status" className="py-2 text-center text-[12px] font-semibold text-[var(--dim)]">Loading more…</div>}
              {queueLoadMoreError && <div className="rounded-[9px] border border-[var(--border)] bg-[var(--surface)] p-2 text-center"><div role="alert" className="text-[12px] text-[var(--crit)]">{queueLoadMoreError}</div><button type="button" onClick={() => void loadMoreQueue()} className="mt-1 min-h-9 rounded-[8px] px-3 text-[12px] font-bold text-[var(--accent)]">Retry</button></div>}
              {queueHasMore && typeof IntersectionObserver === "undefined" && !queueLoadingMore && !queueLoadMoreError && <button type="button" onClick={() => void loadMoreQueue()} className="min-h-11 rounded-[9px] border border-[var(--border)] text-[12px] font-bold text-[var(--accent)]">Load more</button>}
            </div>
            </div>
            <div data-modal-footer className="sticky bottom-0 z-10 shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
              <button onClick={() => setFbStatusOpen(false)} className="w-full rounded-[10px] border border-[var(--border)] text-[var(--text)] font-bold text-[14px] py-2.5 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Close</button>
            </div>
          </div>
        </ModalShell>
      )}

      {changelogOpen && (
        <ModalShell z={115} maxWidth={520} onClose={() => setChangelogOpen(false)} labelledBy="feedback-history-title">
          <div data-history-modal className="w-full max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-24px)] rounded-[16px] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-card)] flex flex-col overflow-hidden">
            <div data-modal-header className="shrink-0 border-b border-[var(--border)] px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div id="feedback-history-title" className="text-[15px] font-extrabold leading-snug flex items-center gap-2"><span>📜</span> History</div>
                <div className="text-[11.5px] text-[var(--dim)] mt-0.5">Changes that shipped — v{APP_VERSION.slice(0,7)} • {fmtTime(Date.now())}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => void refreshHistory()}
                  disabled={historyRefreshSpinning || changelogQ.isFetching}
                  className="size-8 grid place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[13px] active:scale-[0.97] disabled:opacity-50"
                  aria-label="Refresh history"
                  title="Refresh"
                >
                  <span aria-hidden="true" className={historyRefreshSpinning ? "refresh-icon-spin" : "inline-block"}>↻</span>
                </button>
                <button
                  onClick={() => setChangelogOpen(false)}
                  className="size-8 grid place-items-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[12px] font-bold active:scale-[0.97]"
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="mt-4 relative">
              <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-[var(--dim-2)]">⌕</span>
              <input
                type="search"
                value={historySearchInput}
                onChange={e => setHistorySearchInput(e.target.value)}
                placeholder="Search requests and summaries"
                aria-label="Search history by original request or completion summary"
                autoComplete="off"
                className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--bg)] py-2.5 pl-9 pr-10 text-[13px] text-[var(--text)] placeholder:text-[var(--dim-2)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
              {historySearchInput && (
                <button
                  type="button"
                  onClick={() => setHistorySearchInput("")}
                  aria-label="Clear history search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 size-7 grid place-items-center rounded-full text-[12px] text-[var(--dim)] hover:bg-[var(--surface-2)] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  ✕
                </button>
              )}
            </div>
            </div>
            <div data-modal-scroll-body className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-5 py-4 space-y-2" style={{ WebkitOverflowScrolling: "touch" as any }}>
              {changelogQ.isLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 animate-pulse">
                      <div className="h-3.5 w-3/4 bg-[var(--surface-2)] rounded" />
                      <div className="mt-2 h-3 w-1/2 bg-[var(--surface-2)] rounded" />
                    </div>
                  ))}
                </div>
              ) : changelogQ.isError ? (
                <div className="text-[13px] text-[var(--crit)]">Couldn't load history — {(changelogQ.error as any)?.message ?? "check connection"}</div>
              ) : (() => {
                const headRows = (changelogQ.data as any)?.results as ChangelogRow[] | undefined;
                const seenIds = new Set((headRows ?? []).map(r => r.id));
                const rows = [...(headRows ?? []), ...logOlder.filter(r => !seenIds.has(r.id))];
                if (rows.length === 0) {
                  return <div className="rounded-[10px] border border-dashed border-[var(--border)] px-3 py-5 text-center text-[13px] text-[var(--dim)]">{historySearch ? <>No history matches “{historySearch}”.</> : <>No changes yet — once requests are completed they'll show up here with a one-line summary.</>}</div>;
                }
                return (<>
                {rows.map(r => {
                  const isExpanded = expandedLogIds.has(r.id);
                  const when = r.updated_at ?? r.created_at;
                  const { body: historyBody, context: historyContext } = splitViewContext(r.text);
                  return (
                    <div
                      key={r.id}
                      role="button"
                      tabIndex={0}
                      aria-expanded={isExpanded}
                      aria-controls={`history-detail-${r.id}`}
                      onClick={() => toggleChangelogRow(r.id)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleChangelogRow(r.id); } }}
                      className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 cursor-pointer text-left focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none hover:border-[var(--border-strong)] active:scale-[0.99] transition-colors"
                      title={isExpanded ? "Tap to show summary" : "Tap to view raw request"}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className={`text-[13px] font-semibold leading-snug text-[var(--text)] ${isExpanded ? "" : "line-clamp-2"}`}>{r.summary || historyBody}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--dim-2)]">
                            {r.status && <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-bold capitalize">{r.status === "completed" ? "✅ shipped" : r.status === "blocked" ? "⚠️ held" : r.status}</span>}
                            {r.who && <span className="font-medium">{r.who}</span>}
                            {when && <span>{fmtTime(when)}</span>}
                          </div>
                        </div>
                        <span aria-hidden="true" className={`shrink-0 mt-1 text-[11px] transition-transform ${isExpanded ? "rotate-90" : ""}`}>▶</span>
                      </div>
                      {isExpanded && (
                        <div id={`history-detail-${r.id}`} className="mt-2.5 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] px-2.5 py-2">
                          <div className="text-[11px] font-bold tracking-wide uppercase text-[var(--dim-2)]">Original request</div>
                          <div className="mt-1 text-[12.5px] leading-snug whitespace-pre-wrap text-[var(--dim)]">{historyBody}</div>
                          {(r.plan_summary || r.plan_text) && <div className="mt-2.5 border-t border-dashed border-[var(--border)] pt-2"><div className="text-[10.5px] font-bold tracking-wide uppercase text-[var(--dim-2)]">🗺️ Plan used</div>{r.plan_summary && <div className="mt-1 text-[12px] font-semibold leading-snug text-[var(--text)]">{r.plan_summary}</div>}{r.plan_text && <div className="mt-1.5 text-[12px] leading-relaxed whitespace-pre-wrap text-[var(--dim)]">{r.plan_text}</div>}</div>}
                          {historyContext && historyContext.length > 0 && <div className="mt-2.5 border-t border-dashed border-[var(--border)] pt-2"><div className="text-[10.5px] font-bold tracking-wide uppercase text-[var(--dim-2)]">📎 Context</div><ul className="mt-1 space-y-0.5">{historyContext.map((item, index) => <li key={index} className="text-[11.5px] leading-snug text-[var(--dim)]"><FeedbackContextItem item={item} /></li>)}</ul></div>}
                          {r.reason && <div className="mt-2 text-[11.5px] leading-snug text-[var(--dim)]"><span className="font-bold">Note:</span> {r.reason}</div>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {/* The sentinel auto-loads in modern browsers; the button is
                    an accessible fallback when IntersectionObserver is absent. */}
                {logOlderErr ? (
                  <div className="text-center" role="status" aria-live="polite">
                    <div className="text-[12px] text-[var(--crit)]">{logOlderErr}</div>
                    <button type="button" onClick={() => loadOlderChangelog()} className="mt-1 min-h-11 rounded-[8px] px-3 text-[12px] font-bold text-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Try again</button>
                  </div>
                ) : logHasMore ? (
                  canAutoLoadHistory
                    ? <div ref={changelogSentinelRef} aria-hidden="true" className="h-px" />
                    : <div className="text-center"><button type="button" onClick={() => loadOlderChangelog()} className="min-h-11 rounded-[8px] px-3 text-[12px] font-bold text-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Load more</button></div>
                ) : rows.length > 3 ? (
                  <div role="status" className="text-center text-[11px] text-[var(--dim-2)] font-medium">— the whole history —</div>
                ) : null}
                {logOlderBusy && <div role="status" aria-live="polite" className="text-center text-[12px] text-[var(--dim)] font-medium">Loading more…</div>}
                </>);
              })()}
            </div>
            <div data-modal-footer className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]"><button onClick={() => setChangelogOpen(false)} className="min-h-11 w-full rounded-[10px] border border-[var(--border)] text-[var(--text)] font-bold text-[14px] py-2.5 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Close</button></div>
          </div>
        </ModalShell>
      )}

      {a2hsOpen && <AddToHomeScreenModal appTitle={APP_TITLE} platform={a2hsPlatform} />}

      {keyPromptOpen && !a2hsOpen && (
        <ModalShell z={120} maxWidth={360} closeOnBackdrop={false}>
          <div className="w-full rounded-[16px] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-card)] p-5">
            <div className="text-[15px] font-extrabold leading-snug">{APP_ACCESS_MODE === "public" ? "Owner login" : APP_ACCESS_MODE === "private" ? "Private app" : "Your app passphrase"}</div>
            <div className="text-[12px] text-[var(--dim)] mt-1">
              {APP_ACCESS_MODE === "public" ? "Enter your owner passphrase to unlock editing and admin controls." : APP_ACCESS_MODE === "private" ? "Enter your passphrase to open this private app. It stays on this device." : "Use the personal passphrase you were given. It stays on this device."}
            </div>
            <input
              type="password"
              autoFocus
              value={keyInput}
              onChange={e => { setKeyInput(e.target.value); setKeyError(null); }}
              onKeyDown={e => { if (e.key === "Enter") saveKey(); }}
              placeholder="Passphrase"
              className="mt-4 w-full rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[14px] text-[var(--text)] placeholder:text-[var(--dim-2)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            {keyError && <div className="mt-2 text-[12px] text-[var(--crit)] font-semibold">{keyError}</div>}
            <div className={`mt-4 grid gap-2 ${APP_ACCESS_MODE === "public" ? "grid-cols-2" : "grid-cols-1"}`}>
              {APP_ACCESS_MODE === "public" && <button type="button" onClick={() => { setKeyPromptOpen(false); setKeyError(null); }} className="min-h-11 rounded-[10px] border border-[var(--border)] text-[var(--text)] font-bold text-[14px]">Cancel</button>}
              <button onClick={saveKey} disabled={!keyInput.trim()} className="min-h-11 rounded-[10px] bg-[var(--text)] text-[var(--bg)] font-bold text-[14px] disabled:opacity-40 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Save & connect</button>
            </div>
          </div>
        </ModalShell>
      )}

      {healthQ.isError && !authProblem && !keyPromptOpen && (
        <div className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-[420px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[12px] font-semibold text-[var(--dim)] shadow-[var(--shadow-card)]">
          Connection hiccup — try again in a moment.
        </div>
      )}
      <div className="sr-only" data-current-who={currentWho() ?? ""} />
    </div>
  );
}
