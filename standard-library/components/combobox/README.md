# Combobox

A copy-first autocomplete for local or debounced asynchronous suggestions. It keeps draft text separate from the committed value, handles stale requests, and provides keyboard, touch, and screen-reader behavior without coupling to an app API.

Canonical source: [`client/src/combobox.tsx`](../../../client/src/combobox.tsx).

## Minimal usage

```tsx
const provider = useMemo(() => createLocalSuggestionProvider(people), [people]);
<Combobox label="Person" value={person} getSuggestions={provider}
  onCommit={(label, option) => setPerson(option?.label ?? label)} />
```

An async provider receives the normalized query and an `AbortSignal`:

```tsx
<Combobox label="Place" value={place} debounceMs={250}
  getSuggestions={(query, signal) => searchPlaces(query, { signal })}
  onCommit={setPlace} />
```

Options require stable `id` and `label`; `description` and `group` are optional. The component owns draft/open/active-option state while `value` remains the committed external value. `minimumQueryLength`, messages, placeholder, debounce, and `onCancel` are optional.

## Keep standard

- Preserve `combobox`/`listbox`/`option` roles, `aria-controls`, `aria-expanded`, `aria-activedescendant`, selected state, and the polite result status.
- Keep Arrow Up/Down wraparound, Enter commit, Escape restore/cancel, clear behavior, query-reset active state, and pointer-safe selection before blur. Close the popover only when focus genuinely leaves the whole combobox; focus moving within its root must stay open.
- Abort or ignore stale providers. Keep loading, no-results, and safe failure states deterministic.
- Keep every control and result at least 44px, bound the list by viewport height, contain overscroll, and keep it above ordinary page content without competing with dialogs.
- Preserve visible focus and theme-token contrast in light and dark mode. Group headings are descriptions, never selectable options.

## Customize here

Replace the option renderer, wording, iconography, tokens, spacing, ranking, grouping, and app-specific provider. API calls, caching, analytics, permissions, and product-specific free-text validation belong outside this component. If results must portal across an overflow boundary, preserve the same ARIA ownership and focus behavior and choose a stack level below dialogs.

Test narrow mobile widths, touch selection, keyboard-only use, screen-reader announcements, slow and out-of-order responses, external value changes, empty results, and both color themes.

Regression coverage: `test/combobox.test.tsx`, `test/standard-library.test.ts`, and `test/new-app-clone.test.sh`.
