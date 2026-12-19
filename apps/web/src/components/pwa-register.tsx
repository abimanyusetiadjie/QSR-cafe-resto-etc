import { useEffect } from "react";

export function PWARegister() {
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !import.meta.env.PROD
    ) {
      return;
    }
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Ignore registration failures on non-HTTPS local previews.
    });
  }, []);

  return null;
}
