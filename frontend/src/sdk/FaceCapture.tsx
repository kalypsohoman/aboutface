import React, { useCallback, useRef, useState } from "react";
import Webcam from "react-webcam";

interface Props {
  onCapture: (blob: Blob) => void;
  label?: string;
  disabled?: boolean;
}

export function FaceCapture({ onCapture, label = "Capture", disabled }: Props) {
  const webcamRef = useRef<Webcam>(null);
  const [ready, setReady] = useState(false);

  const capture = useCallback(() => {
    const dataUrl = webcamRef.current?.getScreenshot();
    if (!dataUrl) return;

    fetch(dataUrl)
      .then((r) => r.blob())
      .then(onCapture);
  }, [onCapture]);

  return (
    <div style={styles.container}>
      <div style={styles.videoWrapper}>
        <Webcam
          ref={webcamRef}
          screenshotFormat="image/jpeg"
          screenshotQuality={0.92}
          videoConstraints={{ facingMode: "user", width: 480, height: 360 }}
          onUserMedia={() => setReady(true)}
          style={styles.video}
          mirrored
        />
        <div style={styles.overlay} />
      </div>
      <button
        onClick={capture}
        disabled={disabled || !ready}
        style={{
          ...styles.button,
          ...(disabled || !ready ? styles.buttonDisabled : {}),
        }}
      >
        {label}
      </button>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 12,
  },
  videoWrapper: {
    position: "relative",
    borderRadius: 16,
    overflow: "hidden",
    border: "2px solid #333",
  },
  video: {
    display: "block",
    width: 480,
    height: 360,
  },
  overlay: {
    position: "absolute",
    inset: 0,
    border: "3px solid rgba(255,255,255,0.15)",
    borderRadius: 16,
    pointerEvents: "none",
  },
  button: {
    padding: "10px 28px",
    fontSize: 15,
    fontWeight: 600,
    borderRadius: 8,
    border: "none",
    background: "#4f46e5",
    color: "#fff",
    cursor: "pointer",
    transition: "background 0.15s",
  },
  buttonDisabled: {
    background: "#555",
    cursor: "not-allowed",
  },
};
