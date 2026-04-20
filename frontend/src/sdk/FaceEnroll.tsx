import React, { useCallback, useEffect, useRef, useState } from "react";
import Webcam from "react-webcam";
import { analyzeFrames, extendSession, completeEnroll } from "./api";
import type { AnalyzeResult, EnrollResult, AboutFaceConfig } from "./types";

interface Props extends AboutFaceConfig {
  onSuccess: (result: EnrollResult) => void;
  onError?: (err: Error) => void;
}

type Phase =
  | "scanning"      // auto-capturing forward-facing frames
  | "analyzing"     // waiting for server confidence score
  | "movement"      // uncertain — user prompted to turn head
  | "sweeping"      // auto-capturing during head sweep
  | "extending"     // sending sweep frames, waiting for re-score
  | "completing"    // finalising enrollment
  | "done"
  | "error";

const FORWARD_INTERVAL_MS  = 500;   // capture rate during forward scan
const FORWARD_FRAME_COUNT  = 5;     // frames to collect before first analyze call
const SWEEP_INTERVAL_MS    = 300;   // faster capture during head movement
const SWEEP_FRAME_COUNT    = 10;    // frames to collect during the sweep

export function FaceEnroll({ onSuccess, onError, serverUrl }: Props) {
  const webcamRef   = useRef<Webcam>(null);
  const bufferRef   = useRef<Blob[]>([]);       // frames accumulating between API calls
  const sessionRef  = useRef<string>("");
  const timerRef    = useRef<ReturnType<typeof setInterval> | null>(null);

  const [phase, setPhase]         = useState<Phase>("scanning");
  const [camReady, setCamReady]   = useState(false);
  const [confidence, setConfidence] = useState(0);
  const [stableDims, setStableDims] = useState(0);
  const [errorMsg, setErrorMsg]   = useState("");
  const [sweepPos, setSweepPos]   = useState(0);  // 0-100 sweep animation progress

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const captureFrame = useCallback((): Blob | null => {
    const dataUrl = webcamRef.current?.getScreenshot();
    if (!dataUrl) return null;
    // Convert data URL to Blob synchronously via canvas round-trip is async;
    // store as data URL string and convert in batch instead.
    // We'll use a small trick: store as a fetch-resolved blob.
    return null; // placeholder — see startCapturing below
  }, []);

  // Collect N frames at intervalMs, then run onComplete with the blobs.
  const startCapturing = useCallback(
    (intervalMs: number, frameCount: number, onComplete: (blobs: Blob[]) => void) => {
      stopTimer();
      bufferRef.current = [];

      const collected: Blob[] = [];

      timerRef.current = setInterval(() => {
        const dataUrl = webcamRef.current?.getScreenshot();
        if (!dataUrl) return;

        fetch(dataUrl)
          .then((r) => r.blob())
          .then((blob) => {
            collected.push(blob);
            if (collected.length >= frameCount) {
              stopTimer();
              onComplete(collected);
            }
          });
      }, intervalMs);
    },
    [stopTimer],
  );

  // Phase: scanning → analyzing
  const startForwardScan = useCallback(() => {
    setPhase("scanning");
    startCapturing(FORWARD_INTERVAL_MS, FORWARD_FRAME_COUNT, async (blobs) => {
      setPhase("analyzing");
      try {
        const result = await analyzeFrames(blobs, serverUrl);
        sessionRef.current = result.session_id;
        setConfidence(result.confidence_pct);
        setStableDims(result.stable_dims);
        if (result.ready) {
          await finish();
        } else {
          setPhase("movement");
        }
      } catch (e) {
        handleError(e as Error);
      }
    });
  }, [startCapturing, serverUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Phase: sweeping → extending → movement (loop) or completing
  const startSweep = useCallback(() => {
    setPhase("sweeping");
    setSweepPos(0);

    // Animate the sweep indicator
    const startTime = Date.now();
    const animTimer = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const total   = SWEEP_FRAME_COUNT * SWEEP_INTERVAL_MS;
      setSweepPos(Math.min(100, Math.round((elapsed / total) * 100)));
    }, 50);

    startCapturing(SWEEP_INTERVAL_MS, SWEEP_FRAME_COUNT, async (blobs) => {
      clearInterval(animTimer);
      setSweepPos(100);
      setPhase("extending");
      try {
        const result = await extendSession(blobs, sessionRef.current, serverUrl);
        setConfidence(result.confidence_pct);
        setStableDims(result.stable_dims);
        if (result.ready) {
          await finish();
        } else {
          // Still uncertain — let user do another sweep
          setPhase("movement");
        }
      } catch (e) {
        handleError(e as Error);
      }
    });
  }, [startCapturing, serverUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = async () => {
    setPhase("completing");
    try {
      const result = await completeEnroll(sessionRef.current, serverUrl);
      setPhase("done");
      onSuccess(result);
    } catch (e) {
      handleError(e as Error);
    }
  };

  const handleError = (err: Error) => {
    stopTimer();
    const msg =
      (err as { response?: { data?: { detail?: string } } })?.response?.data
        ?.detail ?? err.message;
    setErrorMsg(msg);
    setPhase("error");
    onError?.(err);
  };

  const reset = () => {
    stopTimer();
    sessionRef.current = "";
    setConfidence(0);
    setStableDims(0);
    setErrorMsg("");
    setPhase("scanning");
  };

  // Begin scanning as soon as the camera is ready
  useEffect(() => {
    if (camReady && phase === "scanning") {
      startForwardScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camReady]);

  // Cleanup on unmount
  useEffect(() => () => stopTimer(), [stopTimer]);

  const isActive = phase === "scanning" || phase === "sweeping";

  return (
    <div style={s.card}>
      <h2 style={s.title}>Create Face Key</h2>

      <div style={s.videoWrapper}>
        <Webcam
          ref={webcamRef}
          screenshotFormat="image/jpeg"
          screenshotQuality={0.92}
          videoConstraints={{ facingMode: "user", width: 480, height: 360 }}
          onUserMedia={() => setCamReady(true)}
          style={s.video}
          mirrored
        />
        {/* scanning pulse ring */}
        {isActive && <div style={s.pulseRing} />}
        {/* sweep overlay */}
        {phase === "sweeping" && (
          <SweepOverlay progress={sweepPos} />
        )}
      </div>

      <div style={s.statusArea}>
        {(phase === "scanning" || phase === "analyzing") && (
          <StatusRow icon="◉" color="#818cf8" text="Scanning face…" />
        )}

        {phase === "movement" && (
          <MovementPrompt onStartSweep={startSweep} confidence={confidence} stableDims={stableDims} />
        )}

        {phase === "sweeping" && (
          <>
            <StatusRow icon="↔" color="#f59e0b" text="Keep turning slowly…" />
            <SweepBar progress={sweepPos} />
          </>
        )}

        {phase === "extending" && (
          <StatusRow icon="⟳" color="#818cf8" text="Re-scoring…" />
        )}

        {phase === "completing" && (
          <StatusRow icon="⟳" color="#818cf8" text="Deriving face key…" />
        )}

        {phase === "done" && (
          <StatusRow icon="✓" color="#10b981" text="Face key created!" />
        )}

        {phase === "error" && (
          <div style={s.errorBlock}>
            <span style={{ color: "#ef4444" }}>✗ {errorMsg}</span>
            <button onClick={reset} style={s.retryBtn}>Try again</button>
          </div>
        )}

        {confidence > 0 && phase !== "done" && phase !== "error" && (
          <ConfidenceMeter pct={confidence} dims={stableDims} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function MovementPrompt({
  onStartSweep,
  confidence,
  stableDims,
}: {
  onStartSweep: () => void;
  confidence: number;
  stableDims: number;
}) {
  return (
    <div style={s.promptBox}>
      <div style={s.promptIcon}>↔</div>
      <p style={s.promptTitle}>Turn your head slowly</p>
      <p style={s.promptDesc}>
        {stableDims} stable dimensions found so far. Moving left → right gives
        the system pose-diverse views and locks in more reliable key bits.
      </p>
      <div style={s.arrowGuide}>
        <span style={s.arrowLabel}>◀ left</span>
        <div style={s.arrowLine} />
        <span style={s.arrowLabel}>right ▶</span>
      </div>
      <button onClick={onStartSweep} style={s.sweepBtn}>
        Start sweep
      </button>
    </div>
  );
}

function SweepOverlay({ progress }: { progress: number }) {
  // A vertical line that sweeps across the video from left to right
  const xPct = progress;
  return (
    <div
      style={{
        ...s.sweepLine,
        left: `${xPct}%`,
        opacity: progress < 100 ? 0.7 : 0,
        transition: "opacity 0.4s",
      }}
    />
  );
}

function SweepBar({ progress }: { progress: number }) {
  return (
    <div style={s.sweepBarTrack}>
      <div style={{ ...s.sweepBarFill, width: `${progress}%` }} />
    </div>
  );
}

function ConfidenceMeter({ pct, dims }: { pct: number; dims: number }) {
  const color = pct >= 100 ? "#10b981" : pct >= 60 ? "#f59e0b" : "#6366f1";
  return (
    <div style={s.meterWrap}>
      <div style={s.meterTrack}>
        <div style={{ ...s.meterFill, width: `${pct}%`, background: color }} />
      </div>
      <span style={{ ...s.meterLabel, color }}>
        {dims} stable dims · {pct}% confidence
      </span>
    </div>
  );
}

function StatusRow({ icon, color, text }: { icon: string; color: string; text: string }) {
  return (
    <div style={s.statusRow}>
      <span style={{ color, fontSize: 18 }}>{icon}</span>
      <span style={s.statusText}>{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const s: Record<string, React.CSSProperties> = {
  card: {
    background: "#1a1a2e",
    borderRadius: 16,
    padding: 28,
    maxWidth: 560,
    margin: "0 auto",
    color: "#e5e7eb",
    fontFamily: "system-ui, sans-serif",
    boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
  },
  title: { margin: "0 0 16px", fontSize: 20, fontWeight: 700 },
  videoWrapper: {
    position: "relative",
    borderRadius: 12,
    overflow: "hidden",
    border: "2px solid #2d2d4e",
    marginBottom: 16,
  },
  video: { display: "block", width: "100%", height: "auto" },
  pulseRing: {
    position: "absolute",
    inset: 0,
    borderRadius: 12,
    border: "3px solid #6366f1",
    animation: "pulse 1.8s ease-in-out infinite",
    pointerEvents: "none",
  },
  sweepLine: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 3,
    background: "linear-gradient(to bottom, transparent, #f59e0b, transparent)",
    pointerEvents: "none",
    transition: "left 0.08s linear",
  },
  statusArea: {
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  statusRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 14px",
    background: "#111827",
    borderRadius: 8,
  },
  statusText: { fontSize: 14, color: "#d1d5db" },
  promptBox: {
    background: "#111827",
    borderRadius: 10,
    padding: "16px 18px",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  promptIcon: { fontSize: 28, textAlign: "center" },
  promptTitle: { margin: 0, fontWeight: 600, fontSize: 16, textAlign: "center" },
  promptDesc: {
    margin: 0,
    fontSize: 13,
    color: "#9ca3af",
    lineHeight: 1.5,
    textAlign: "center",
  },
  arrowGuide: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    justifyContent: "center",
    padding: "4px 0",
  },
  arrowLabel: { fontSize: 13, color: "#f59e0b", fontWeight: 600 },
  arrowLine: {
    flex: 1,
    height: 2,
    background: "linear-gradient(to right, #f59e0b, #f59e0b)",
    maxWidth: 120,
  },
  sweepBtn: {
    alignSelf: "center",
    padding: "9px 28px",
    background: "#f59e0b",
    color: "#000",
    border: "none",
    borderRadius: 8,
    fontWeight: 700,
    fontSize: 14,
    cursor: "pointer",
    marginTop: 4,
  },
  sweepBarTrack: {
    height: 6,
    background: "#1f2937",
    borderRadius: 3,
    overflow: "hidden",
  },
  sweepBarFill: {
    height: "100%",
    background: "#f59e0b",
    borderRadius: 3,
    transition: "width 0.1s linear",
  },
  meterWrap: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  meterTrack: {
    height: 8,
    background: "#1f2937",
    borderRadius: 4,
    overflow: "hidden",
  },
  meterFill: {
    height: "100%",
    borderRadius: 4,
    transition: "width 0.4s ease, background 0.4s ease",
  },
  meterLabel: {
    fontSize: 11,
    textAlign: "right",
    letterSpacing: "0.03em",
  },
  errorBlock: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 10,
    padding: "12px 0",
    fontSize: 14,
  },
  retryBtn: {
    padding: "8px 24px",
    background: "#374151",
    color: "#e5e7eb",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 14,
  },
};
