export const APP_THEMES = [
  {
    id: "app-template",
    label: "App Template",
    description: "The calm blue-gray default.",
    swatches: ["#395E8A", "#EFF3F8", "#18202E"],
  },
  {
    id: "sunset",
    label: "Sunset Studio",
    description: "Warm coral, apricot, and plum.",
    swatches: ["#B83A52", "#FFF1E8", "#3A1D2B"],
  },
  {
    id: "evergreen",
    label: "Evergreen",
    description: "Forest green, moss, and cream.",
    swatches: ["#176B57", "#F1F5E9", "#183229"],
  },
] as const;

export type AppThemeId = (typeof APP_THEMES)[number]["id"];
export type AppTheme = (typeof APP_THEMES)[number];
export const DEFAULT_APP_THEME: AppThemeId = "app-template";

const themeIds = new Set<string>(APP_THEMES.map(theme => theme.id));

export function isAppThemeId(value: unknown): value is AppThemeId {
  return typeof value === "string" && themeIds.has(value);
}

export function resolveAppTheme(value: unknown): AppThemeId {
  return isAppThemeId(value) ? value : DEFAULT_APP_THEME;
}
