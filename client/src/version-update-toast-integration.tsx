import { useEffect, useState } from "react";
import { onUpdateAvailable, updateAvailable } from "./api";
import { cacheBustedVersionUrl, cleanVersionMarkerUrl, VersionUpdateToast } from "./version-update-toast";

/** Default App Template integration for response-header or service-worker version events. */
export function AppVersionUpdateToast({ appTitle }: { appTitle: string }) {
  const [visible, setVisible] = useState(() => updateAvailable());

  useEffect(() => {
    try {
      const cleaned = cleanVersionMarkerUrl(window.location.href);
      if (cleaned) window.history.replaceState(window.history.state, "", cleaned);
    } catch {
      // History can be unavailable in embedded or privacy-restricted contexts.
    }
    return onUpdateAvailable(setVisible);
  }, []);

  return (
    <VersionUpdateToast
      visible={visible}
      appTitle={appTitle}
      onDismiss={() => setVisible(false)}
      onRefresh={() => {
        try {
          window.location.replace(cacheBustedVersionUrl(window.location.href));
        } catch {
          window.location.reload();
        }
      }}
    />
  );
}
