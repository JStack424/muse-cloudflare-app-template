import { useId } from "react";
import { ModalShell } from "./modal-shell";
import { a2hsHint, a2hsSteps, type A2hsPlatform } from "./a2hs";

/** Mandatory, accessible install gate. It intentionally exposes no close path. */
export function AddToHomeScreenModal({
  appTitle,
  platform,
}: {
  appTitle: string;
  platform: A2hsPlatform;
}) {
  const steps = a2hsSteps(platform);
  const hint = a2hsHint(platform);
  const titleId = useId();
  return (
    <ModalShell z={125} maxWidth={380} closeOnBackdrop={false} labelledBy={titleId}>
      <div className="ui-surface relative w-full p-5">
        <div aria-hidden="true" className="text-[26px] leading-none">📲</div>
        <div id={titleId} className="mt-2 text-[15px] font-extrabold leading-snug text-[var(--text)]">
          Save {appTitle} to your Home Screen first
        </div>
        <div className="mt-1 text-[12px] leading-snug text-[var(--dim)]">
          It opens full-screen like a real app — no browser bars, always one tap away. Takes about 10 seconds:
        </div>
        <ol className="mt-4 space-y-2.5 list-none p-0 m-0">
          {steps.map((s, i) => (
            <li
              key={i}
              className="flex items-start gap-2.5 text-left rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5"
            >
              <span aria-hidden="true" className="w-6 shrink-0 text-center text-[15px] leading-5">
                {s.emoji}
              </span>
              <span className="text-[13px] leading-snug text-[var(--text)]">
                <span className="font-extrabold">{i + 1}.</span> {s.text}
              </span>
            </li>
          ))}
        </ol>
        {hint && <div className="mt-3 text-[11.5px] leading-snug text-[var(--dim-2)]">{hint}</div>}
      </div>
    </ModalShell>
  );
}
