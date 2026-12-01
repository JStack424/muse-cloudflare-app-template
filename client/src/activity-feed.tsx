import { useMemo, useState, type ReactNode } from "react";

export type ActivityActor = {
  id: string;
  name: string;
  imageUrl?: string;
  fallback?: string;
  icon?: ReactNode;
};

export type ActivityMedia = {
  src: string;
  alt: string;
  fallbackLabel?: string;
};

export type ActivityItem = {
  id: string;
  actor: ActivityActor;
  action: string;
  target?: string;
  timestamp: string | number | Date;
  group?: string;
  metadata?: string[];
  media?: ActivityMedia;
  unread?: boolean;
  emphasized?: boolean;
  href?: string;
  onActivate?: (item: ActivityItem) => void;
};

export type ActivityPageState = "idle" | "loading" | "more" | "end";

export type ActivityFeedProps = {
  items: ActivityItem[];
  label?: string;
  now?: string | number | Date;
  locale?: string;
  grouped?: boolean;
  loading?: boolean;
  skeletonCount?: number;
  emptyTitle?: string;
  emptyDescription?: string;
  pageState?: ActivityPageState;
  onLoadMore?: () => void;
  loadMoreLabel?: string;
};

export type ActivityTimestamp = {
  dateTime: string;
  relative: string;
  absolute: string;
};

function toDate(value: string | number | Date): Date {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

export function formatActivityTimestamp(
  value: string | number | Date,
  now: string | number | Date = Date.now(),
  locale?: string,
): ActivityTimestamp {
  const date = toDate(value);
  const reference = toDate(now);
  const seconds = Math.round((date.getTime() - reference.getTime()) / 1000);
  const absolute = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  const magnitude = Math.abs(seconds);
  let relative: string;
  if (magnitude < 45) relative = "just now";
  else if (magnitude < 60 * 60) relative = formatter.format(Math.round(seconds / 60), "minute");
  else if (magnitude < 24 * 60 * 60) relative = formatter.format(Math.round(seconds / 3600), "hour");
  else if (magnitude < 7 * 24 * 60 * 60) relative = formatter.format(Math.round(seconds / 86400), "day");
  else relative = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
  return { dateTime: date.toISOString(), relative, absolute };
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("") || "?";
}

function ActorAvatar({ actor }: { actor: ActivityActor }) {
  const [failed, setFailed] = useState(false);
  const fallback = actor.fallback || initials(actor.name);
  return (
    <span data-activity-avatar className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--accent-soft)] text-[12px] font-extrabold text-[var(--text)]" aria-hidden="true">
      {actor.imageUrl && !failed
        ? <img src={actor.imageUrl} alt="" className="size-full object-cover" onError={() => setFailed(true)} />
        : actor.icon ?? fallback}
    </span>
  );
}

function ActivityImage({ media }: { media: ActivityMedia }) {
  const [failed, setFailed] = useState(false);
  return (
    <span data-activity-media className="mt-3 block aspect-[16/9] w-full overflow-hidden rounded-[12px] bg-[var(--surface-2)]">
      {!failed
        ? <img src={media.src} alt={media.alt} className="size-full object-cover" onError={() => setFailed(true)} />
        : <span role="img" aria-label={media.alt} className="grid size-full min-h-28 place-items-center px-4 text-center text-[12px] font-bold text-[var(--dim)]">{media.fallbackLabel || "Image unavailable"}</span>}
    </span>
  );
}

function ActivityEntry({ item, now, locale }: { item: ActivityItem; now?: ActivityFeedProps["now"]; locale?: string }) {
  const stamp = formatActivityTimestamp(item.timestamp, now, locale);
  const body = (
    <>
      <ActorAvatar actor={item.actor} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[14px] leading-relaxed text-[var(--text)]">
          <strong className="font-extrabold">{item.actor.name}</strong>{" "}{item.action}{item.target ? <>{" "}<strong className="font-bold">{item.target}</strong></> : null}
        </span>
        <time dateTime={stamp.dateTime} title={stamp.absolute} aria-label={`${stamp.relative}; ${stamp.absolute}`} className="mt-0.5 block text-[11.5px] text-[var(--dim)]">{stamp.relative}</time>
        {item.metadata?.length ? <span data-activity-metadata className="mt-2 flex flex-wrap gap-1.5">{item.metadata.map(value => <span key={value} className="max-w-full break-words rounded-full bg-[var(--surface-2)] px-2 py-1 text-[11px] font-bold text-[var(--dim)]">{value}</span>)}</span> : null}
        {item.media ? <ActivityImage media={item.media} /> : null}
      </span>
      {item.unread ? <span className="mt-1 flex shrink-0 items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide text-[var(--accent)]"><span className="size-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />Unread</span> : null}
    </>
  );
  const className = `flex min-h-16 w-full items-start gap-3 rounded-[14px] border p-3 text-left outline-none transition-colors motion-reduce:transition-none ${item.unread || item.emphasized ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"} ${(item.href || item.onActivate) ? "cursor-pointer hover:bg-[var(--surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)]" : ""}`;
  if (item.href) return <a data-activity-entry data-activity-id={item.id} href={item.href} className={className}>{body}<span className="sr-only">Open activity</span></a>;
  if (item.onActivate) return <button data-activity-entry data-activity-id={item.id} type="button" onClick={() => item.onActivate?.(item)} className={className}>{body}<span className="sr-only">Open activity</span></button>;
  return <div data-activity-entry data-activity-id={item.id} className={className}>{body}</div>;
}

function ActivityList({ items, label, now, locale }: { items: ActivityItem[]; label: string; now?: ActivityFeedProps["now"]; locale?: string }) {
  return <ol aria-label={label} className="space-y-2">{items.map(item => <li key={item.id}><ActivityEntry item={item} now={now} locale={locale} /></li>)}</ol>;
}

function LoadingSkeleton({ count, label }: { count: number; label: string }) {
  return (
    <div role="status" aria-label="Loading activity" aria-live="polite">
      <span className="sr-only">Loading activity</span>
      <ol aria-label={label} aria-busy="true" className="space-y-2">
        {Array.from({ length: count }, (_, index) => <li key={index} aria-hidden="true" className="flex min-h-20 animate-pulse items-start gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3 motion-reduce:animate-none"><span className="size-11 shrink-0 rounded-full bg-[var(--surface-2)]" /><span className="flex-1 space-y-2 pt-1"><span className="block h-3 w-4/5 rounded bg-[var(--surface-2)]" /><span className="block h-3 w-2/5 rounded bg-[var(--surface-2)]" /></span></li>)}
      </ol>
    </div>
  );
}

export function ActivityFeed({
  items,
  label = "Recent activity",
  now,
  locale,
  grouped = false,
  loading = false,
  skeletonCount = 3,
  emptyTitle = "No activity yet",
  emptyDescription = "New activity will appear here.",
  pageState = "idle",
  onLoadMore,
  loadMoreLabel = "Load more activity",
}: ActivityFeedProps) {
  const groups = useMemo(() => {
    if (!grouped) return [{ name: "", items }];
    const values = new Map<string, ActivityItem[]>();
    for (const item of items) {
      const name = item.group || "Earlier";
      values.set(name, [...(values.get(name) || []), item]);
    }
    return Array.from(values, ([name, groupedItems]) => ({ name, items: groupedItems }));
  }, [grouped, items]);

  if (loading) return <LoadingSkeleton count={Math.max(1, skeletonCount)} label={label} />;
  if (!items.length) return <div data-activity-empty role="status" className="rounded-[14px] border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center"><strong className="block text-[14px] text-[var(--text)]">{emptyTitle}</strong><span className="mt-1 block text-[12.5px] text-[var(--dim)]">{emptyDescription}</span></div>;

  return (
    <div data-activity-feed>
      <div className="space-y-4">
        {groups.map(group => <section key={group.name || "all"} aria-label={group.name || undefined}>{group.name ? <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[var(--dim)]">{group.name}</h3> : null}<ActivityList items={group.items} label={group.name ? `${label}: ${group.name}` : label} now={now} locale={locale} /></section>)}
      </div>
      {pageState !== "idle" ? <div data-activity-pagination className="mt-3 min-h-12 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-center text-[12.5px] text-[var(--dim)]">
        {pageState === "loading" ? <span role="status" aria-live="polite" className="flex min-h-12 items-center justify-center">Loading more activity…</span> : pageState === "more" ? <button type="button" onClick={onLoadMore} disabled={!onLoadMore} className="min-h-12 w-full rounded-[12px] px-4 font-extrabold text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50">{loadMoreLabel}</button> : <span className="flex min-h-12 items-center justify-center">You’re all caught up</span>}
      </div> : null}
    </div>
  );
}
