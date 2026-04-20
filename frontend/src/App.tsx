import React, { useState } from "react";
import { FaceEnroll, FaceAuth } from "./sdk";
import type { EnrollResult, AuthResult } from "./sdk";

type Screen = "home" | "enroll" | "auth" | "success";

interface SessionState {
  userId: string;
  publicKeyPem: string;
  stableDims: number;
  token?: string;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("home");
  const [session, setSession] = useState<SessionState | null>(null);
  const [enrolledUserId, setEnrolledUserId] = useState<string>(
    () => localStorage.getItem("aboutface_user_id") ?? ""
  );

  const handleEnrollSuccess = (result: EnrollResult) => {
    localStorage.setItem("aboutface_user_id", result.user_id);
    localStorage.setItem("aboutface_public_key", result.public_key_pem);
    setEnrolledUserId(result.user_id);
    setSession({
      userId: result.user_id,
      publicKeyPem: result.public_key_pem,
      stableDims: result.stable_dims,
    });
    setTimeout(() => setScreen("success"), 800);
  };

  const handleAuthSuccess = (result: AuthResult) => {
    setSession((prev) =>
      prev ? { ...prev, token: result.token } : null
    );
    setTimeout(() => setScreen("success"), 400);
  };

  return (
    <div style={styles.root}>
      <header style={styles.header}>
        <span style={styles.logo}>◈ AboutFace</span>
        <span style={styles.tagline}>Biometric Cryptography — your face IS the key</span>
      </header>

      <main style={styles.main}>
        {screen === "home" && (
          <HomeScreen
            hasAccount={!!enrolledUserId}
            userId={enrolledUserId}
            onEnroll={() => setScreen("enroll")}
            onLogin={() => setScreen("auth")}
          />
        )}

        {screen === "enroll" && (
          <FaceEnroll
            onSuccess={handleEnrollSuccess}
            onError={(e) => console.error(e)}
            capturesNeeded={5}
          />
        )}

        {screen === "auth" && enrolledUserId && (
          <FaceAuth
            userId={enrolledUserId}
            onSuccess={handleAuthSuccess}
            onError={(e) => console.error(e)}
          />
        )}

        {screen === "success" && session && (
          <SuccessScreen
            session={session}
            onReset={() => {
              setScreen("home");
              setSession(null);
            }}
          />
        )}
      </main>
    </div>
  );
}

function HomeScreen({
  hasAccount,
  userId,
  onEnroll,
  onLogin,
}: {
  hasAccount: boolean;
  userId: string;
  onEnroll: () => void;
  onLogin: () => void;
}) {
  return (
    <div style={styles.homeCard}>
      <h1 style={styles.homeTitle}>Face-Derived Cryptographic Auth</h1>
      <p style={styles.homeDesc}>
        Unlike password or OTP systems, AboutFace never stores your face or a
        secret. Your CNN face embedding deterministically derives an Ed25519
        keypair — the private key exists only in memory during authentication.
      </p>

      <div style={styles.flowDiagram}>
        <Step n={1} label="CNN extracts 128-d face embedding" />
        <Arrow />
        <Step n={2} label="Stable bit positions identified across captures" />
        <Arrow />
        <Step n={3} label="HKDF derives Ed25519 seed from stable bits" />
        <Arrow />
        <Step n={4} label="Public key stored · Private key never persisted" />
        <Arrow />
        <Step n={5} label="Auth: face → same seed → same keypair → JWT signed" />
      </div>

      <div style={styles.btnRow}>
        <button onClick={onEnroll} style={styles.primaryBtn}>
          Create Face Key
        </button>
        {hasAccount && (
          <button onClick={onLogin} style={styles.secondaryBtn}>
            Authenticate
          </button>
        )}
      </div>

      {hasAccount && (
        <p style={styles.userId}>
          Enrolled user: <code>{userId.slice(0, 8)}…</code>
        </p>
      )}
    </div>
  );
}

function SuccessScreen({
  session,
  onReset,
}: {
  session: SessionState;
  onReset: () => void;
}) {
  const [showToken, setShowToken] = useState(false);
  const [showKey, setShowKey] = useState(false);

  return (
    <div style={styles.successCard}>
      <div style={styles.successBadge}>✓</div>
      <h2 style={styles.successTitle}>
        {session.token ? "Authentication Successful" : "Enrollment Complete"}
      </h2>

      <InfoRow label="User ID" value={session.userId} mono />
      <InfoRow
        label="Stable Dimensions"
        value={`${session.stableDims} / 128 (key entropy: ~${session.stableDims} bits)`}
      />

      {session.token && (
        <div style={styles.infoBlock}>
          <div style={styles.infoLabel}>
            JWT (signed by face-derived Ed25519 private key)
            <button
              onClick={() => setShowToken((v) => !v)}
              style={styles.toggleBtn}
            >
              {showToken ? "hide" : "show"}
            </button>
          </div>
          {showToken && (
            <pre style={styles.codeBlock}>{session.token}</pre>
          )}
        </div>
      )}

      <div style={styles.infoBlock}>
        <div style={styles.infoLabel}>
          Ed25519 Public Key (safe to share — apps use this to verify tokens)
          <button
            onClick={() => setShowKey((v) => !v)}
            style={styles.toggleBtn}
          >
            {showKey ? "hide" : "show"}
          </button>
        </div>
        {showKey && (
          <pre style={styles.codeBlock}>{session.publicKeyPem}</pre>
        )}
      </div>

      <button onClick={onReset} style={styles.resetBtn}>
        Back to home
      </button>
    </div>
  );
}

function Step({ n, label }: { n: number; label: string }) {
  return (
    <div style={styles.step}>
      <span style={styles.stepNum}>{n}</span>
      <span style={styles.stepLabel}>{label}</span>
    </div>
  );
}

function Arrow() {
  return <div style={styles.arrow}>↓</div>;
}

function InfoRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div style={styles.infoRow}>
      <span style={styles.infoLabel}>{label}</span>
      <span style={{ ...(mono ? styles.mono : {}), color: "#e5e7eb" }}>
        {value}
      </span>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  root: {
    minHeight: "100vh",
    background: "#0f0f1a",
    color: "#e5e7eb",
    fontFamily: "system-ui, -apple-system, sans-serif",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: 16,
    padding: "16px 32px",
    borderBottom: "1px solid #1f2937",
    background: "#111827",
  },
  logo: { fontSize: 20, fontWeight: 700, color: "#818cf8" },
  tagline: { fontSize: 13, color: "#6b7280" },
  main: {
    maxWidth: 660,
    margin: "48px auto",
    padding: "0 16px",
  },
  homeCard: {
    background: "#1a1a2e",
    borderRadius: 16,
    padding: 40,
    boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
  },
  homeTitle: { margin: "0 0 12px", fontSize: 26, fontWeight: 700 },
  homeDesc: { color: "#9ca3af", fontSize: 14, lineHeight: 1.6, margin: "0 0 28px" },
  flowDiagram: {
    background: "#111827",
    borderRadius: 12,
    padding: 20,
    margin: "0 0 28px",
  },
  step: {
    display: "flex",
    alignItems: "flex-start",
    gap: 10,
  },
  stepNum: {
    background: "#4f46e5",
    color: "#fff",
    borderRadius: "50%",
    width: 22,
    height: 22,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 12,
    fontWeight: 700,
    flexShrink: 0,
  },
  stepLabel: { fontSize: 13, color: "#d1d5db", paddingTop: 2 },
  arrow: { color: "#4b5563", textAlign: "center", lineHeight: "20px", padding: "2px 0 2px 16px" },
  btnRow: { display: "flex", gap: 12 },
  primaryBtn: {
    padding: "11px 28px",
    background: "#4f46e5",
    color: "#fff",
    border: "none",
    borderRadius: 8,
    fontWeight: 600,
    fontSize: 15,
    cursor: "pointer",
  },
  secondaryBtn: {
    padding: "11px 28px",
    background: "transparent",
    color: "#818cf8",
    border: "1px solid #4f46e5",
    borderRadius: 8,
    fontWeight: 600,
    fontSize: 15,
    cursor: "pointer",
  },
  userId: { margin: "12px 0 0", fontSize: 12, color: "#6b7280" },
  successCard: {
    background: "#1a1a2e",
    borderRadius: 16,
    padding: 40,
    boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
    display: "flex",
    flexDirection: "column",
    gap: 16,
  },
  successBadge: {
    fontSize: 48,
    color: "#10b981",
    textAlign: "center",
  },
  successTitle: { margin: 0, fontSize: 22, textAlign: "center", color: "#10b981" },
  infoRow: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    background: "#111827",
    borderRadius: 8,
    padding: 12,
  },
  infoLabel: {
    fontSize: 11,
    color: "#6b7280",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  },
  infoBlock: {
    background: "#111827",
    borderRadius: 8,
    padding: 12,
  },
  mono: { fontFamily: "monospace", fontSize: 13 },
  codeBlock: {
    margin: "8px 0 0",
    fontSize: 11,
    color: "#a5b4fc",
    overflowX: "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
  },
  toggleBtn: {
    background: "transparent",
    border: "none",
    color: "#6366f1",
    cursor: "pointer",
    fontSize: 11,
  },
  resetBtn: {
    alignSelf: "center",
    padding: "10px 24px",
    background: "#374151",
    color: "#e5e7eb",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 14,
  },
};
