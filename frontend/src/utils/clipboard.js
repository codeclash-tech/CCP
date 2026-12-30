/**
 * Cross-browser clipboard helpers.
 *
 * Some environments (desktop Electron shells, insecure origins, sandboxed
 * iframes, or pages under a capturing "copy" listener) reject the async
 * Clipboard API. These helpers try the modern API first and then fall back to
 * a temporary textarea + `execCommand("copy")` so copying always works.
 */

export async function copyTextToClipboard(text) {
  const value = String(text ?? "");
  if (!value) return false;

  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }

  if (typeof document === "undefined") return false;

  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-1000px";
    textarea.style.left = "-1000px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}

export default copyTextToClipboard;
