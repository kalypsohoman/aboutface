import axios from "axios";
import type { AnalyzeResult, AuthResult, EnrollResult } from "./types";

const DEFAULT_SERVER = "/api";

function server(serverUrl?: string) {
  return serverUrl ?? DEFAULT_SERVER;
}

function multipart(blobs: Blob[], fieldName: string, extra?: Record<string, string>): FormData {
  const form = new FormData();
  blobs.forEach((blob, i) => form.append(fieldName, blob, `frame_${i}.jpg`));
  if (extra) Object.entries(extra).forEach(([k, v]) => form.append(k, v));
  return form;
}

export async function analyzeFrames(
  blobs: Blob[],
  serverUrl?: string
): Promise<AnalyzeResult> {
  const { data } = await axios.post<AnalyzeResult>(
    `${server(serverUrl)}/enroll/analyze`,
    multipart(blobs, "images"),
  );
  return data;
}

export async function extendSession(
  blobs: Blob[],
  sessionId: string,
  serverUrl?: string
): Promise<AnalyzeResult> {
  const { data } = await axios.post<AnalyzeResult>(
    `${server(serverUrl)}/enroll/analyze/extend`,
    multipart(blobs, "images", { session_id: sessionId }),
  );
  return data;
}

export async function completeEnroll(
  sessionId: string,
  serverUrl?: string
): Promise<EnrollResult> {
  const form = new FormData();
  form.append("session_id", sessionId);
  const { data } = await axios.post<EnrollResult>(
    `${server(serverUrl)}/enroll/complete`,
    form,
  );
  return data;
}

export async function authenticateFace(
  imageBlob: Blob,
  userId: string,
  serverUrl?: string
): Promise<AuthResult> {
  const form = new FormData();
  form.append("image", imageBlob, "auth.jpg");
  form.append("user_id", userId);
  const { data } = await axios.post<AuthResult>(
    `${server(serverUrl)}/authenticate`,
    form,
  );
  return data;
}

export async function fetchPublicKey(
  userId: string,
  serverUrl?: string
): Promise<string> {
  const { data } = await axios.get<{ public_key_pem: string }>(
    `${server(serverUrl)}/public-key/${userId}`
  );
  return data.public_key_pem;
}
