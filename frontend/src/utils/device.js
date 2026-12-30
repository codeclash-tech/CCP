export function isMobileDevice() {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }

  const userAgent = navigator.userAgent || "";
  const isPhoneUserAgent =
    /Android.*Mobile|iPhone|iPod|Windows Phone|Mobile Safari|Opera Mini|IEMobile/i.test(
      userAgent,
    );
  // iPadOS reports a "Macintosh" user agent but exposes touch points.
  const isIpad =
    /Macintosh/i.test(userAgent) &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1;
  const isTabletUserAgent = /iPad|Tablet/i.test(userAgent);

  // A coarse primary pointer with no hover is a touch device. Desktops with
  // touchscreens still report hover-capable fine pointers, so this avoids
  // false positives on Windows laptops.
  const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
  const hoverPointer = window.matchMedia("(hover: hover)").matches;
  const isTouchOnlyDevice = coarsePointer && !hoverPointer;

  // NOTE: viewport width is intentionally NOT used. A desktop browser window
  // resized smaller than 1024px (common during exams) must still be allowed to
  // attend and enter fullscreen.
  return (
    isPhoneUserAgent || isIpad || isTabletUserAgent || isTouchOnlyDevice
  );
}
