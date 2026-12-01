# Filter Chip Bar

A compact, controlled row of toggle buttons for category, status, or result filters. It keeps app-specific predicates and data fetching outside the component while providing consistent selection rules, keyboard behavior, counts, disabled states, and phone-safe horizontal overflow.

Canonical source: [`client/src/filter-chip-bar.tsx`](../../../client/src/filter-chip-bar.tsx)  
Focused coverage: [`test/filter-chip-bar.test.tsx`](../../../test/filter-chip-bar.test.tsx)

## Minimal usage

```tsx
const options = [
  { id: "open", label: "Open", count: 12 },
  { id: "saved", label: "Saved", count: 4 },
  { id: "nearby", label: "Nearby", exclusiveGroup: "distance" },
  { id: "anywhere", label: "Anywhere", exclusiveGroup: "distance" },
];

const [filters, setFilters] = useState<string[]>(["open", "nearby"]);

<FilterChipBar
  label="Filter results"
  options={options}
  selectedIds={filters}
  onChange={setFilters}
/>
```

For one active choice, set `mode="single"`. Set `allowEmpty={false}` when a selected single option may not be toggled off. In multiple mode, options sharing an `exclusiveGroup` replace one another while unrelated selections stay active.

## Selection contract

- IDs are stable keys. `onChange` always returns IDs in current option order.
- Unknown and disabled selected IDs are pruned. `normalizeFilterSelection` is exported for reducers, persistence migrations, and tests.
- In single mode, the first selected enabled option in option order wins.
- In multiple mode, the first selected enabled option in each exclusive group wins during normalization. A user selecting another member of that group replaces the prior member.
- Counts are display-only. Filtering, sorting, URL state, analytics, persistence, and result predicates belong to the parent app.
- Clear all reserves its footprint even when unavailable, preventing surrounding content from shifting. It is hidden from focus and assistive technology until actionable.

## Accessibility and keyboard behavior

The rail is a labeled `role="group"`; each native button exposes `aria-pressed` and the native disabled state. One enabled chip participates in Tab order. Left/Right wraps between enabled chips and Home/End jump to the first/last; disabled options are skipped. Tab is never intercepted, so focus can leave normally. Space and Enter retain native button activation.

The component repairs the roving focus target when options are removed or disabled. Every chip and Clear all has at least a 44px touch target. The selected count is a stable-height polite status, and option counts have explicit result labels.

On narrow screens the chips stay on one line and scroll horizontally with contained overscroll, snap points, safe-area padding, and visible edge fades. The rail claims horizontal (`pan-x`) touch only; place it inside a normal vertical scroller without adding a competing gesture handler. `longLabels="truncate"` is the compact default; use `"wrap"` when seeing the complete label matters more than rail density.

## Keep standard

- Controlled state, deterministic option-order normalization, and exclusive-group replacement.
- Group, pressed, disabled, count, and polite selected-total semantics.
- Roving arrow/Home/End focus that skips disabled options without trapping Tab.
- 44px targets, non-wrapping horizontal rail, edge affordance, safe-area padding, and stable toolbar height.
- App predicates and network/storage behavior outside this presentation component.

## Customize here

- Labels, option data, selected-total wording, and whether Clear all is shown.
- Chip colors, radius, spacing, shadows, edge-fade strength, and count badge styling.
- `truncate` versus bounded `wrap` labels and where the bar is composed in the page.
- The parent’s filtering logic, query parameters, analytics, persistence, and empty-results UI.

## Testing guidance

Test the pure helpers for single/multiple toggles, exclusive groups, order normalization, clearing, disabled options, and removed IDs. In the rendered component, assert the group label, `aria-pressed`, disabled state, stable overflow rail, selected/count announcements, and roving keyboard focus. Also exercise a constrained phone-width container with long labels and enough options to overflow.
