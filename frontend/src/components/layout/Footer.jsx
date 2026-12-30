import { useState } from "react";
import { ShieldCheck, Download } from "lucide-react";
import {
  DOWNLOAD_URL,
  isDesktopRuntime,
  isMobileDevice,
} from "../../utils/desktopDownload";

export default function Footer() {
  const isDesktop = isDesktopRuntime();
  const [downloadNotice, setDownloadNotice] = useState("");

  const handleDownload = () => {
    if (isMobileDevice()) {
      setDownloadNotice(
        "The CogniClash desktop app is available on Windows. Open this page on a desktop computer to download it.",
      );
      return;
    }

    window.open(DOWNLOAD_URL, "_blank", "noopener,noreferrer");
  };

  return (
    <footer className="app-footer">
      <div className="app-footer-copy">
        <span>
          CogniClash · Evaluation platform by AMUX &copy;{" "}
          {new Date().getFullYear()}
        </span>
      </div>
      <div className="app-footer-actions">
        <span className="app-footer-integrity">
          <ShieldCheck size={13} aria-hidden="true" />
          Built with integrity
        </span>
        {!isDesktop && (
          <button
            type="button"
            className="footer-download-link"
            onClick={handleDownload}
          >
            <Download size={13} />
            Download desktop app
          </button>
        )}
        <span>v1.0.0</span>
      </div>
      {downloadNotice && (
        <p className="app-footer-download-notice" role="status">
          {downloadNotice}
        </p>
      )}
    </footer>
  );
}
