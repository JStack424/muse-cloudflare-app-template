import { useId, type ReactNode } from "react";
import { ModalShell } from "./modal-shell";

export type AppModalAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
};

export type AppModalProps = {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  primaryAction?: AppModalAction;
  secondaryAction?: AppModalAction;
  maxWidth?: number;
  closeOnBackdrop?: boolean;
  z?: number;
};

/**
 * Copy-first application modal.
 *
 * KEEP STANDARD: ModalShell's focus trap, topmost Escape/backdrop semantics,
 * accessible title, safe-area viewport limit, fixed header/footer, and one
 * scrolling body. These are interaction and mobile-safety contracts.
 *
 * CUSTOMIZE HERE: color tokens, radius, spacing, maxWidth, wording, and button
 * treatment should match the destination app. Keep 44px touch targets and do
 * not move scrolling from the body onto the header/footer.
 */
export function AppModal({
  open,
  title,
  children,
  onClose,
  primaryAction,
  secondaryAction,
  maxWidth = 520,
  closeOnBackdrop = true,
  z = 130,
}: AppModalProps) {
  const titleId = useId();
  if (!open) return null;
  const hasActions = Boolean(primaryAction || secondaryAction);
  const run = (action: AppModalAction) => {
    if (!action.disabled && !action.busy) action.onClick();
  };
  const actionText = (action: AppModalAction) => action.busy ? (action.busyLabel ?? `${action.label}…`) : action.label;

  return (
    <ModalShell
      z={z}
      maxWidth={maxWidth}
      onClose={onClose}
      closeOnBackdrop={closeOnBackdrop}
      labelledBy={titleId}
      backdropPadding="max(16px, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) max(16px, env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px))"
    >
      <div
        data-app-modal
        className="ui-modal-surface flex min-h-0 w-full flex-col overflow-hidden"
        style={{ maxHeight: "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 32px)" }}
      >
        <header data-app-modal-header className="flex shrink-0 items-center gap-3 border-b border-[var(--border)] px-5 py-3">
          <h2 id={titleId} className="min-w-0 flex-1 text-[18px] font-extrabold leading-tight">{title}</h2>
          <button
            type="button"
            aria-label={`Close ${title}`}
            onClick={onClose}
            className="ui-icon-button size-11 shrink-0 text-[24px] leading-none"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <div data-app-modal-body className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-5 py-5 text-[14px] leading-relaxed" style={{ WebkitOverflowScrolling: "touch" as any }}>
          {children}
        </div>

        {hasActions && (
          <footer data-app-modal-footer className="flex shrink-0 flex-row justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-4">
            {secondaryAction && (
              <button
                type="button"
                disabled={secondaryAction.disabled || secondaryAction.busy}
                aria-busy={secondaryAction.busy || undefined}
                onClick={() => run(secondaryAction)}
                className="ui-button ui-button--secondary min-w-0 flex-1 sm:flex-none"
              >{actionText(secondaryAction)}</button>
            )}
            {primaryAction && (
              <button
                type="button"
                disabled={primaryAction.disabled || primaryAction.busy}
                aria-busy={primaryAction.busy || undefined}
                onClick={() => run(primaryAction)}
                className="ui-button ui-button--primary min-w-0 flex-1 sm:flex-none"
              >{actionText(primaryAction)}</button>
            )}
          </footer>
        )}
      </div>
    </ModalShell>
  );
}
