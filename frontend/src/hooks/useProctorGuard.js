import { useState, useEffect, useCallback, useRef } from "react";

function createSessionId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

export default function useProctorGuard({
  assessmentId,
  assessmentType,
  onIntegrityEvent,
  enabled = true,
  proctoring = {},
}) {
  const methods = {
    fullscreen: proctoring?.fullscreen !== false,
    tabSwitch: proctoring?.tabSwitch !== false,
    windowBlur: proctoring?.windowBlur !== false,
    copyPaste: proctoring?.copyPaste !== false,
    devTools: proctoring?.devTools !== false,
  };
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const [warning, setWarning] = useState(null);
  const enabledRef = useRef(enabled);
  const wasEnabledRef = useRef(enabled);
  const desktopKioskRef = useRef(false);
  const sessionIdRef = useRef("");
  const sequenceRef = useRef(0);
  const onIntegrityEventRef = useRef(onIntegrityEvent);
  const eventQueueRef = useRef(Promise.resolve());

  useEffect(() => {
    onIntegrityEventRef.current = onIntegrityEvent;
  }, [onIntegrityEvent]);

  useEffect(() => {
    sessionIdRef.current = createSessionId();
    sequenceRef.current = 0;
    eventQueueRef.current = Promise.resolve();
  }, [assessmentId, assessmentType]);

  const recordIntegrityEvent = useCallback((eventType, reason = "") => {
    if (!sessionIdRef.current) sessionIdRef.current = createSessionId();
    const event = {
      assessmentId,
      assessmentType,
      sessionId: sessionIdRef.current,
      sequence: ++sequenceRef.current,
      eventType,
      timestamp: new Date().toISOString(),
      reason,
    };
    setWarning({
      reason,
      message: "Integrity activity is recorded as evidence for review; it does not automatically disqualify you.",
    });
    const record = onIntegrityEventRef.current;
    if (record) {
      const queued = eventQueueRef.current
        .catch(() => undefined)
        .then(() => record(event));
      eventQueueRef.current = queued;
      queued.catch((error) => {
        console.error("Failed to record assessment integrity evidence:", error);
      });
    }
  }, [assessmentId, assessmentType]);

  useEffect(() => {
    enabledRef.current = enabled;
    if (wasEnabledRef.current && !enabled) {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch((error) => {
          console.error("Failed to exit fullscreen after the assessment ended:", error);
        });
      }
      if (desktopKioskRef.current) {
        const desktopSetChallengeMode =
          typeof window !== "undefined" &&
          window.codeClashDesktop?.window?.setChallengeMode;
        if (typeof desktopSetChallengeMode === "function") {
          Promise.resolve(desktopSetChallengeMode(false)).catch(() => {});
        }
        desktopKioskRef.current = false;
      }
      setIsFullscreen(false);
    }
    wasEnabledRef.current = enabled;
  }, [enabled]);

  // Best-effort fullscreen. Returns true when the challenge is in a
  // fullscreen/locked-down state (browser fullscreen OR desktop kiosk).
  const requestFullscreen = useCallback(async () => {
    if (!enabledRef.current) return false;
    setFullscreenError("");
    if (
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    ) {
      setIsFullscreen(true);
      return true;
    }
    try {
      // Desktop app: use native kiosk/fullscreen for a locked-down experience.
      const desktopSetChallengeMode =
        typeof window !== "undefined" &&
        window.codeClashDesktop?.window?.setChallengeMode;
      if (typeof desktopSetChallengeMode === "function") {
        try {
          await desktopSetChallengeMode(true);
          desktopKioskRef.current = true;
          setIsFullscreen(true);
          return true;
        } catch {
          // Fall back to the browser fullscreen API below.
          desktopKioskRef.current = false;
        }
      }
      const target = document.documentElement;
      const request =
        target.requestFullscreen ||
        target.webkitRequestFullscreen ||
        target.mozRequestFullScreen ||
        target.msRequestFullscreen;
      if (!request) {
        // Browser/webview has no Fullscreen API — allow the participant to
        // continue (the attempt is still monitored) instead of blocking.
        setFullscreenError(
          "Fullscreen is not available in this browser. You can continue to attend.",
        );
        setIsFullscreen(true);
        return true;
      }
      await request.call(target);
      setIsFullscreen(true);
      return true;
    } catch (error) {
      recordIntegrityEvent(
        "FULLSCREEN_EXIT",
        "Failed to enter fullscreen mode",
      );
      setFullscreenError(
        error?.message ||
          "Fullscreen could not be enabled. Click Enter Fullscreen again, or continue without it.",
      );
      return false;
    }
  }, [recordIntegrityEvent]);

  const exitAssessment = useCallback(() => {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch((error) => {
        console.error("Failed to exit assessment fullscreen:", error);
      });
    }
    const desktopSetChallengeMode =
      typeof window !== "undefined" &&
      window.codeClashDesktop?.window?.setChallengeMode;
    if (typeof desktopSetChallengeMode === "function") {
      desktopSetChallengeMode(false).catch?.(() => {});
    }
    desktopKioskRef.current = false;
    setIsFullscreen(false);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;

    recordIntegrityEvent("ASSESSMENT_START", "Assessment monitoring started");
    const handleFullscreenChange = () => {
      // The desktop app locks the window via a native kiosk mode, where the
      // DOM never reports a fullscreenElement. In that case the native mode
      // owns fullscreen, so a browser fullscreenchange signal must not flip
      // the gate back on and strand the participant on the overlay.
      const hasDesktopBridge =
        typeof window !== "undefined" &&
        typeof window.codeClashDesktop?.window?.setChallengeMode === "function";
      if (hasDesktopBridge && desktopKioskRef.current) return;
      const isFs = Boolean(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement,
      );
      setIsFullscreen(isFs);
      if (!isFs) {
        if (methods.fullscreen) {
          recordIntegrityEvent("FULLSCREEN_EXIT", "Exited fullscreen mode");
        }
      }
    };

    const handleVisibilityChange = () => {
      if (methods.tabSwitch && document.hidden) {
        recordIntegrityEvent("TAB_SWITCH", "Tab switch detected");
      }
    };

    const handleWindowBlur = () => {
      if (methods.windowBlur) {
        recordIntegrityEvent("WINDOW_BLUR", "Window focus lost");
      }
    };

    const handleCopy = (event) => {
      if (!methods.copyPaste) return;
      if (event.target?.closest?.(".monaco-editor")) return;
      // Explicit copy controls (marked with data-ccp-copy) are legitimate
      // author/participant actions — let them through and don't flag them.
      if (event.target?.closest?.("[data-ccp-copy]")) return;
      event.preventDefault();
      recordIntegrityEvent("COPY_ATTEMPT", "Copy action outside editor detected");
    };

    const handlePaste = (event) => {
      if (!methods.copyPaste) return;
      if (event.target?.closest?.(".monaco-editor")) return;
      event.preventDefault();
      recordIntegrityEvent("PASTE_ATTEMPT", "Paste action outside editor detected");
    };

    const handleCut = (event) => {
      if (!methods.copyPaste) return;
      if (event.target?.closest?.(".monaco-editor")) return;
      event.preventDefault();
    };

    const handleContextMenu = (event) => {
      if (methods.copyPaste) event.preventDefault();
    };

    const handleSelectStart = (event) => {
      if (!methods.copyPaste) return;
      if (event.target?.closest?.(".monaco-editor")) return;
      event.preventDefault();
    };

    const handleKeyDown = (event) => {
      if (!methods.devTools && !methods.copyPaste) return;
      if (
        (methods.devTools && event.key === "F12") ||
        ((event.ctrlKey || event.metaKey) &&
          event.shiftKey &&
          ["I", "J"].includes(event.key.toUpperCase()) &&
          methods.devTools)
      ) {
        event.preventDefault();
        event.stopPropagation();
        recordIntegrityEvent("DEVTOOLS_OPEN", "Developer tools shortcut detected");
        return;
      }

      const isInEditor = event.target?.closest?.(".monaco-editor");
      const isCopyControl = event.target?.closest?.("[data-ccp-copy]");
      if (
        methods.copyPaste &&
        (event.ctrlKey || event.metaKey) &&
        ["c", "v", "x"].includes(event.key.toLowerCase()) &&
        !isInEditor &&
        !isCopyControl
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key.toLowerCase() === "c") {
          recordIntegrityEvent("COPY_ATTEMPT", "Copy shortcut outside editor detected");
        } else if (event.key.toLowerCase() === "v") {
          recordIntegrityEvent("PASTE_ATTEMPT", "Paste shortcut outside editor detected");
        }
      }

      if (
        methods.devTools &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "u"
      ) {
        event.preventDefault();
        event.stopPropagation();
        recordIntegrityEvent("KEYBOARD_SHORTCUT", "View source shortcut detected");
      }
    };

    if (methods.fullscreen) {
      document.addEventListener("fullscreenchange", handleFullscreenChange);
      document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.addEventListener("mozfullscreenchange", handleFullscreenChange);
      document.addEventListener("MSFullscreenChange", handleFullscreenChange);
    }
    if (methods.tabSwitch) {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    const onDesktopFocusChanged = methods.windowBlur
      ? window.codeClashDesktop?.window?.onAssessmentFocusChanged
      : null;
    const removeDesktopFocusListener =
      typeof onDesktopFocusChanged === "function"
        ? onDesktopFocusChanged((isFocused) => {
            if (!isFocused) {
              recordIntegrityEvent(
                "WINDOW_BLUR",
                "Cogniclash desktop app moved to the background",
              );
            }
          })
        : null;
    if (methods.windowBlur && !removeDesktopFocusListener) {
      window.addEventListener("blur", handleWindowBlur);
    }
    if (methods.copyPaste) {
      document.addEventListener("copy", handleCopy, true);
      document.addEventListener("paste", handlePaste, true);
      document.addEventListener("cut", handleCut, true);
      document.addEventListener("contextmenu", handleContextMenu);
      document.addEventListener("selectstart", handleSelectStart, true);
    }
    if (methods.devTools || methods.copyPaste) {
      document.addEventListener("keydown", handleKeyDown, true);
    }

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("mozfullscreenchange", handleFullscreenChange);
      document.removeEventListener("MSFullscreenChange", handleFullscreenChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (removeDesktopFocusListener) {
        removeDesktopFocusListener();
      } else if (methods.windowBlur) {
        window.removeEventListener("blur", handleWindowBlur);
      }
      document.removeEventListener("copy", handleCopy, true);
      document.removeEventListener("paste", handlePaste, true);
      document.removeEventListener("cut", handleCut, true);
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("selectstart", handleSelectStart, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [
    enabled,
    methods.copyPaste,
    methods.devTools,
    methods.fullscreen,
    methods.tabSwitch,
    methods.windowBlur,
    recordIntegrityEvent,
  ]);

  return {
    isFullscreen:
      isFullscreen ||
      (typeof document !== "undefined" &&
        Boolean(
          document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement,
        )),
    warning,
    fullscreenError,
    isDisqualified: false,
    requestFullscreen,
    exitAssessment,
  };
}
