/** A short tick under the finger on phones that support it (Android). Silent everywhere else. */
export function haptic(ms = 8) {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator && !matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate(ms);
  } catch {}
}
