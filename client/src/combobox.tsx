import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

export type ComboboxOption = {
  id: string;
  label: string;
  description?: string;
  group?: string;
};

export type ComboboxProvider = (
  query: string,
  signal: AbortSignal,
) => ComboboxOption[] | Promise<ComboboxOption[]>;

export type ComboboxProps = {
  label: string;
  value: string;
  onCommit: (value: string, option?: ComboboxOption) => void;
  getSuggestions: ComboboxProvider;
  placeholder?: string;
  minimumQueryLength?: number;
  debounceMs?: number;
  emptyMessage?: string;
  loadingMessage?: string;
  onCancel?: () => void;
};

/**
 * Copy-first autocomplete.
 * KEEP STANDARD: combobox/listbox ARIA linkage, stale-request cancellation,
 * keyboard commit/cancel, pointer-safe blur, 44px controls, and bounded results.
 * CUSTOMIZE HERE: tokens, result rendering, ranking, wording, and data adapters.
 */
export function Combobox({
  label,
  value,
  onCommit,
  getSuggestions,
  placeholder = "Search…",
  minimumQueryLength = 0,
  debounceMs = 180,
  emptyMessage = "No results",
  loadingMessage = "Loading results",
  onCancel,
}: ComboboxProps) {
  const generatedId = useId().replace(/:/g, "");
  const inputId = `combobox-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  const [query, setQuery] = useState(value);
  const [options, setOptions] = useState<ComboboxOption[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const committedRef = useRef(value);
  const sequenceRef = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    committedRef.current = value;
    setQuery(value);
  }, [value]);

  useEffect(() => {
    const normalized = query.trim();
    const sequence = ++sequenceRef.current;
    const controller = new AbortController();
    setActiveIndex(-1);
    setFailed(false);
    if (!open || normalized.length < minimumQueryLength) {
      setLoading(false);
      setOptions([]);
      return () => controller.abort();
    }
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const next = await getSuggestions(normalized, controller.signal);
        if (!controller.signal.aborted && sequence === sequenceRef.current) {
          setOptions(next);
          setLoading(false);
        }
      } catch {
        if (!controller.signal.aborted && sequence === sequenceRef.current) {
          setOptions([]);
          setFailed(true);
          setLoading(false);
        }
      }
    }, Math.max(0, debounceMs));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [debounceMs, getSuggestions, minimumQueryLength, open, query]);

  const choose = (option: ComboboxOption) => {
    committedRef.current = option.label;
    setQuery(option.label);
    setOpen(false);
    setActiveIndex(-1);
    onCommit(option.label, option);
  };

  const cancel = () => {
    setQuery(committedRef.current);
    setOpen(false);
    setActiveIndex(-1);
    onCancel?.();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex(current => current < 0
        ? (direction > 0 ? 0 : options.length - 1)
        : (current + direction + options.length) % options.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const selected = options[activeIndex];
      if (selected) choose(selected);
      else {
        const normalized = query.trim();
        committedRef.current = normalized;
        setQuery(normalized);
        setOpen(false);
        onCommit(normalized);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  };

  const showPanel = open && query.trim().length >= minimumQueryLength;
  const status = loading
    ? loadingMessage
    : failed
      ? "Couldn't load results"
      : options.length
        ? `${options.length} result${options.length === 1 ? "" : "s"} available`
        : emptyMessage;
  let previousGroup: string | undefined;

  const closeWhenFocusLeaves = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && rootRef.current?.contains(nextTarget)) return;
    window.setTimeout(() => {
      if (!rootRef.current?.contains(document.activeElement)) setOpen(false);
    }, 0);
  };

  return (
    <div ref={rootRef} data-combobox onBlur={closeWhenFocusLeaves} className="relative w-full">
      <label htmlFor={inputId} className="mb-1.5 block text-[12px] font-extrabold text-[var(--text)]">{label}</label>
      <div className="flex min-h-11 items-stretch rounded-[14px] border border-[var(--border)] bg-[var(--bg)] shadow-sm focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]">
        <input
          id={inputId}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? `${inputId}-option-${activeIndex}` : undefined}
          autoComplete="off"
          value={query}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={event => { setQuery(event.currentTarget.value); setOpen(true); }}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[16px] text-[var(--text)] outline-none placeholder:text-[var(--dim-2)]"
        />
        {query && (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { committedRef.current = ""; setQuery(""); setOptions([]); setOpen(true); onCommit(""); }}
            className="grid min-h-11 min-w-11 place-items-center rounded-r-[13px] text-[20px] text-[var(--dim)] hover:bg-[var(--surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          ><span aria-hidden="true">×</span></button>
        )}
      </div>

      <div aria-live="polite" className="sr-only">{showPanel ? status : ""}</div>
      {showPanel && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute inset-x-0 top-[calc(100%+0.4rem)] z-[120] max-h-[min(18rem,45dvh)] overflow-y-auto overscroll-contain rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text)] shadow-2xl"
          style={{ WebkitOverflowScrolling: "touch" as any }}
        >
          {loading || failed || !options.length ? (
            <div className="px-3 py-3 text-[13px] text-[var(--dim)]">{status}</div>
          ) : options.map((option, index) => {
            const heading = option.group && option.group !== previousGroup ? option.group : undefined;
            previousGroup = option.group;
            return <div key={option.id}>
              {heading && <div role="presentation" className="px-3 pb-1 pt-2 text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--dim-2)]">{heading}</div>}
              <div
                id={`${inputId}-option-${index}`}
                role="option"
                aria-selected={activeIndex === index}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={event => event.preventDefault()}
                onPointerDown={event => event.preventDefault()}
                onClick={() => choose(option)}
                className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-[10px] px-3 py-2 ${activeIndex === index ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-2)]"}`}
              >
                <span className="text-[14px] font-bold">{option.label}</span>
                {option.description && <span className="text-[12px] leading-snug text-[var(--dim)]">{option.description}</span>}
              </div>
            </div>;
          })}
        </div>
      )}
    </div>
  );
}

export function createLocalSuggestionProvider(options: ComboboxOption[]): ComboboxProvider {
  return query => {
    const needle = query.trim().toLocaleLowerCase();
    return needle
      ? options.filter(option => `${option.label} ${option.description ?? ""}`.toLocaleLowerCase().includes(needle))
      : options;
  };
}
