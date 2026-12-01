import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

export interface FilterChipOption {
  id: string;
  label: string;
  count?: number;
  disabled?: boolean;
  /** Options in the same group replace one another in multiple mode. */
  exclusiveGroup?: string;
}

export type FilterChipSelectionMode = "single" | "multiple";

export interface FilterChipBarProps {
  label: string;
  options: readonly FilterChipOption[];
  selectedIds: readonly string[];
  onChange: (selectedIds: string[]) => void;
  mode?: FilterChipSelectionMode;
  allowEmpty?: boolean;
  showClearAll?: boolean;
  clearLabel?: string;
  selectedLabel?: (count: number) => string;
  longLabels?: "truncate" | "wrap";
  className?: string;
}

/**
 * Prunes unknown/disabled IDs, enforces mode and exclusive groups, and returns
 * IDs in option order so controlled state is stable across rerenders.
 */
export function normalizeFilterSelection(
  options: readonly FilterChipOption[],
  selectedIds: readonly string[],
  mode: FilterChipSelectionMode = "multiple",
): string[] {
  const requested = new Set(selectedIds);
  const normalized: string[] = [];
  const occupiedGroups = new Set<string>();
  for (const option of options) {
    if (option.disabled || !requested.has(option.id)) continue;
    if (mode === "single" && normalized.length > 0) continue;
    if (option.exclusiveGroup) {
      if (occupiedGroups.has(option.exclusiveGroup)) continue;
      occupiedGroups.add(option.exclusiveGroup);
    }
    normalized.push(option.id);
  }
  return normalized;
}

export function toggleFilterSelection(
  options: readonly FilterChipOption[],
  selectedIds: readonly string[],
  optionId: string,
  mode: FilterChipSelectionMode = "multiple",
  allowEmpty = true,
): string[] {
  const option = options.find(candidate => candidate.id === optionId);
  const current = normalizeFilterSelection(options, selectedIds, mode);
  if (!option || option.disabled) return current;
  if (mode === "single") {
    if (current[0] === optionId) return allowEmpty ? [] : current;
    return [optionId];
  }
  if (current.includes(optionId)) return current.filter(id => id !== optionId);
  const withoutExclusiveSibling = option.exclusiveGroup
    ? current.filter(id => options.find(candidate => candidate.id === id)?.exclusiveGroup !== option.exclusiveGroup)
    : current;
  return normalizeFilterSelection(options, [...withoutExclusiveSibling, optionId], mode);
}

function sameIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

export function FilterChipBar({
  label,
  options,
  selectedIds,
  onChange,
  mode = "multiple",
  allowEmpty = true,
  showClearAll = true,
  clearLabel = "Clear all",
  selectedLabel = count => `${count} selected`,
  longLabels = "truncate",
  className = "",
}: FilterChipBarProps) {
  const groupId = useId();
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const normalized = useMemo(() => normalizeFilterSelection(options, selectedIds, mode), [mode, options, selectedIds]);
  const enabledIds = useMemo(() => options.filter(option => !option.disabled).map(option => option.id), [options]);
  const [rovingId, setRovingId] = useState(() => normalized[0] ?? enabledIds[0] ?? "");
  const lastPruned = useRef("");

  useEffect(() => {
    if (enabledIds.includes(rovingId)) return;
    setRovingId(normalized.find(id => enabledIds.includes(id)) ?? enabledIds[0] ?? "");
  }, [enabledIds, normalized, rovingId]);

  useEffect(() => {
    if (sameIds(normalized, selectedIds)) {
      lastPruned.current = "";
      return;
    }
    const fingerprint = `${selectedIds.join("\u001f")}→${normalized.join("\u001f")}`;
    if (lastPruned.current === fingerprint) return;
    lastPruned.current = fingerprint;
    onChange(normalized);
  }, [normalized, onChange, selectedIds]);

  const moveFocus = (event: KeyboardEvent<HTMLButtonElement>, fromId: string) => {
    if (!enabledIds.length) return;
    const current = Math.max(0, enabledIds.indexOf(fromId));
    let next = current;
    if (event.key === "ArrowRight") next = (current + 1) % enabledIds.length;
    else if (event.key === "ArrowLeft") next = (current - 1 + enabledIds.length) % enabledIds.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabledIds.length - 1;
    else return;
    event.preventDefault();
    const nextId = enabledIds[next]!;
    setRovingId(nextId);
    buttonRefs.current.get(nextId)?.focus();
  };

  const canClear = normalized.length > 0 && (allowEmpty || mode === "multiple");

  return (
    <section className={`min-w-0 ${className}`} aria-labelledby={groupId}>
      <div className="mb-2 grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <h3 id={groupId} className="truncate text-[12px] font-extrabold uppercase tracking-[0.08em] text-[var(--dim)]">{label}</h3>
          <div role="status" aria-live="polite" className="h-5 text-[12px] font-semibold tabular-nums text-[var(--dim-2)]">{selectedLabel(normalized.length)}</div>
        </div>
        {showClearAll && (
          <button
            type="button"
            onClick={() => onChange([])}
            disabled={!canClear}
            aria-hidden={!canClear}
            tabIndex={canClear ? 0 : -1}
            className="min-h-11 min-w-20 rounded-[11px] px-3 text-[12px] font-extrabold text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:invisible"
          >{clearLabel}</button>
        )}
      </div>
      <div className="relative -mx-1 min-w-0" data-filter-chip-overflow>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 bg-gradient-to-r from-[var(--surface)] to-transparent" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-10 w-5 bg-gradient-to-l from-[var(--surface)] to-transparent" />
        <div
          role="group"
          aria-labelledby={groupId}
          className="flex min-h-12 snap-x snap-proximity gap-2 overflow-x-auto overscroll-x-contain px-[max(0.5rem,env(safe-area-inset-left,0px))] pb-1 pr-[max(1.25rem,env(safe-area-inset-right,0px))] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={{ WebkitOverflowScrolling: "touch", touchAction: "pan-x pan-y" }}
        >
          {options.map(option => {
            const selected = normalized.includes(option.id);
            return (
              <button
                key={option.id}
                ref={node => { if (node) buttonRefs.current.set(option.id, node); else buttonRefs.current.delete(option.id); }}
                type="button"
                aria-pressed={selected}
                disabled={option.disabled}
                tabIndex={!option.disabled && option.id === rovingId ? 0 : -1}
                onFocus={() => setRovingId(option.id)}
                onKeyDown={event => moveFocus(event, option.id)}
                onClick={() => onChange(toggleFilterSelection(options, normalized, option.id, mode, allowEmpty))}
                className={`flex min-h-11 shrink-0 snap-start items-center justify-center gap-2 rounded-full border px-4 py-2 text-[13px] font-extrabold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] disabled:cursor-not-allowed disabled:opacity-45 ${selected ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]"}`}
              >
                <span className={longLabels === "wrap" ? "max-w-48 whitespace-normal text-left" : "max-w-40 truncate"}>{option.label}</span>
                {option.count !== undefined && <span aria-label={`${option.count} results`} className={`inline-grid w-8 shrink-0 place-items-center rounded-full px-1 py-0.5 text-[10.5px] tabular-nums ${selected ? "bg-[color-mix(in_srgb,var(--on-accent)_20%,transparent)] text-[var(--on-accent)]" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}>{option.count}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
