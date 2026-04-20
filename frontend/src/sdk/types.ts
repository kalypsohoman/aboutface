export interface EnrollResult {
  user_id: string;
  public_key_pem: string;
  stable_dims: number;
}

export interface AnalyzeResult {
  session_id: string;
  stable_dims: number;
  confidence_pct: number;
  level: "high" | "medium" | "low";
  needs_movement: boolean;
  ready: boolean;
  total_frames?: number;
}

export interface AuthResult {
  token: string;
  user_id: string;
}

export interface AboutFaceConfig {
  serverUrl?: string;
}
