import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "../../utils/clipboard";

/**
 * Small reusable copy button.
 *
 * Marks itself with `data-ccp-copy` so in-page proctoring listeners know the
 * copy is an intentional user/author action (and never flag it).
 */
export default function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  title,
  className = "btn-secondary",
  style,
  iconSize = 13,
  disabled = false,
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleCopy = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    setFailed(false);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      setFailed(true);
      window.setTimeout(() => setFailed(false), 2500);
    }
  };

  return (
    <button
      type="button"
      data-ccp-copy="true"
      onClick={handleCopy}
      disabled={disabled || !text}
      title={title || label}
      aria-label={title || label}
      className={className}
      style={{
        padding: "4px 10px",
        fontSize: 11,
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        cursor: disabled || !text ? "not-allowed" : "pointer",
        opacity: disabled || !text ? 0.55 : 1,
        ...style,
      }}
    >
      {failed ? (
        <>
          <Copy size={iconSize} /> Press Ctrl+C
        </>
      ) : copied ? (
        <>
          <Check size={iconSize} /> {copiedLabel}
        </>
      ) : (
        <>
          <Copy size={iconSize} /> {label}
        </>
      )}
    </button>
  );
}
