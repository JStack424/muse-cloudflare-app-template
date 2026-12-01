/**
 * Clone-time product mode. scripts/bootstrap.sh rewrites these constants for
 * each generated app, so access and install-prompt behavior is deterministic
 * before the first deploy.
 */
export type AppAccessMode = "public" | "shared" | "private";

export const APP_ACCESS_MODE: AppAccessMode = "shared";
export const SHOW_INSTALL_PROMPT = true;
