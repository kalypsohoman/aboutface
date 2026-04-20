import React, { useState } from "react";
import { FaceCapture } from "./FaceCapture";
import { authenticateFace } from "./api";
import type { AuthResult, AboutFaceConfig } from "./types";

interface Props extends AboutFaceConfig {
  userId: string;
  onSuccess: (result: AuthResult) => void;
  onError?: (err: Error) => void;
}

type Phase = "ready" | "processing" | "done" | "error";

export function FaceAuth({ userId, onSuccess, onError, serverUrl }: Props) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [errorMsg, setErrorMsg] = useState("");

  const handleCapture = (blob: Blob) => {
    setPhase("processing");

    authenticateFace(blob, userId, serverUrl)
      .then((result) => {
        setPhase("done");
        onSuccess(result);
      })
      .catch((err: Error) => {
        const msg =
          (err as { response?: { data?: { detail?: string } } })?.response?.data
            ?.detail ?? err.message;
        setErrorMsg(msg);
        setPhase("error");
        onError?.(err);
      });
  };

  const reset = () => {
    setPhase("ready");
    setErrorMsg("");
  };

  return (
    <div style={styles.card}>
      <h2 style={styles.title}>Unlock with Face</h2>

      {phase === "ready" && (
        <>
          <p style={styles.sub}>
            Look at the camera, then click to authenticate.
          </p>
          <FaceCapture onCapture={handleCapture} label="Authenticate" />
        </>
      )}

      {phase === "processing" && (
        <div style={styles.status}>
          <Spinner />
          <p>Verifying face key…</p>
        </div>
      )}

      {phase === "done" && (
        <div style={styles.status}>
          <span style={styles.successIcon}>✓</span>
          <p style={styles.successText}>Authenticated</p>
        </div>
      )}

      {phase === "error" && (
        <div style={styles.status}>
          <span style={styles.errorIcon}>✗</span>
          <p style={styles.errorText}>{errorMsg}</p>
          <button onClick={reset} style={styles.retryBtn}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

function Spinner() {
  return <div style={styles.spinner} />;
}

const styles: Record<string, React.CSSProperties> = {
  card: {
    background: "#1a1a2e",
    borderRadius: 16,
    padding: 32,
    maxWidth: 560,
    margin: "0 auto",
    color: "#e5e7eb",
    fontFamily: "system-ui, sans-serif",
    boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
  },
  title: { margin: "0 0 8px", fontSize: 22, fontWeight: 700 },
  sub: { color: "#9ca3af", margin: "0 0 20px", fontSize: 14 },
  status: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 12,
    padding: "40px 0",
  },
  successIcon: { fontSize: 48, color: "#10b981" },
  successText: { fontSize: 18, fontWeight: 600, color: "#10b981", margin: 0 },
  errorIcon: { fontSize: 48, color: "#ef4444" },
  errorText: { color: "#ef4444", textAlign: "center", margin: 0 },
  retryBtn: {
    padding: "8px 24px",
    background: "#374151",
    color: "#e5e7eb",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 14,
  },
  spinner: {
    width: 40,
    height: 40,
    border: "3px solid #374151",
    borderTop: "3px solid #4f46e5",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },
};
