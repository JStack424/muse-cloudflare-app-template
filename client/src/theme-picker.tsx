import { APP_THEMES, resolveAppTheme, type AppThemeId } from "./theme-registry";

export type ThemePickerProps = {
  value: AppThemeId;
  onChange: (theme: AppThemeId) => void;
  disabled?: boolean;
  label?: string;
};

/** Clone-friendly palette control. Apps choose where it belongs in their own UI. */
export function ThemePicker({ value, onChange, disabled = false, label = "Color theme" }: ThemePickerProps) {
  const selected = resolveAppTheme(value);
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-3 text-[13px] font-extrabold text-[var(--text)]">{label}</legend>
      <div className="grid gap-2" role="radiogroup" aria-label={label}>
        {APP_THEMES.map(theme => {
          const checked = theme.id === selected;
          return (
            <label
              key={theme.id}
              className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] border bg-[var(--surface)] px-3 py-2.5 transition disabled:cursor-not-allowed ${checked ? "border-[var(--accent)] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]" : "border-[var(--border)] hover:bg-[var(--surface-2)]"}`}
            >
              <input
                className="size-5 shrink-0 accent-[var(--accent)]"
                type="radio"
                name="app-theme"
                value={theme.id}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(theme.id)}
              />
              <span className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex shrink-0 overflow-hidden rounded-full border border-[var(--border)]" aria-hidden="true">
                  {theme.swatches.map(color => <span key={color} className="size-4" style={{ backgroundColor: color }} />)}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-bold text-[var(--text)]">{theme.label}</span>
                  <span className="block text-[11.5px] leading-snug text-[var(--dim)]">{theme.description}</span>
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
