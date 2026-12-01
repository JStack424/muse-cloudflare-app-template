/**
 * Fleet-standard browser-verification bypass for mandatory install gates.
 *
 * Keep the scope deliberately narrow: this may suppress only the app's
 * Add-to-Home-Screen / install interstitial. It is not an authentication,
 * authorization, feature, privacy, or safety bypass.
 */
export const INSTALL_VERIFICATION_PARAM = "skipInstall";
export const INSTALL_VERIFICATION_VALUE = "1";

/** Exact, fail-closed query-string check. */
export function hasInstallVerificationBypass(search: string): boolean {
  try {
    return new URLSearchParams(search).get(INSTALL_VERIFICATION_PARAM) === INSTALL_VERIFICATION_VALUE;
  } catch {
    return false;
  }
}

/**
 * Gate predicate shared by apps that already have a required install prompt.
 * `isStandalone` comes from the app's existing PWA/Home-Screen detection.
 */
export function shouldShowRequiredInstallGate(isStandalone: boolean, search: string): boolean {
  return !isStandalone && !hasInstallVerificationBypass(search);
}
