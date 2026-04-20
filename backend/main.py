import os
import uuid
from typing import List

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from crypto_engine import derive_keypair, public_key_to_pem, sign_jwt, verify_jwt
from database import (
    append_session,
    delete_session,
    get_session,
    get_user,
    init_db,
    save_session,
    save_user,
)
from face_engine import (
    compute_confidence,
    compute_stable_mask,
    embedding_to_bits,
    extract_embedding,
)

# With 512-d FaceNet512 embeddings, 128 stable dims = 64-bit PQ security floor.
# The enroll/analyze flow targets 200 dims (100-bit PQ) before finalising.
MIN_STABLE_DIMS = 128

app = FastAPI(
    title="AboutFace",
    description="Biometric cryptosystem: your face IS the key.",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # restrict in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup() -> None:
    init_db()


# ---------------------------------------------------------------------------
# Enrollment — two-phase streaming flow
# ---------------------------------------------------------------------------

async def _extract_embeddings(images: List[UploadFile]) -> List[np.ndarray]:
    embeddings: List[np.ndarray] = []
    for idx, img_file in enumerate(images):
        raw = await img_file.read()
        emb = extract_embedding(raw)
        if emb is None:
            raise HTTPException(400, f"No face detected in frame #{idx + 1}")
        embeddings.append(emb)
    return embeddings


def _finalize_enrollment(embeddings: List[np.ndarray]) -> dict:
    """Derive key material and persist the user record. Returns enrollment payload."""
    stable_mask = compute_stable_mask(embeddings)
    stable_dims = int(np.sum(stable_mask))

    if stable_dims < MIN_STABLE_DIMS:
        raise HTTPException(
            400,
            f"Only {stable_dims} stable dimensions found (need {MIN_STABLE_DIMS}+ "
            "for 64-bit post-quantum security floor). "
            "Re-enroll with better lighting and complete the head-sweep.",
        )

    mean_emb = np.mean(embeddings, axis=0)
    canonical_bits = embedding_to_bits(mean_emb, stable_mask)

    salt = os.urandom(32)
    _, public_key_bytes = derive_keypair(canonical_bits, salt)

    user_id = str(uuid.uuid4())
    save_user(user_id, stable_mask, salt, public_key_bytes)

    return {
        "user_id": user_id,
        "public_key_pem": public_key_to_pem(public_key_bytes),
        "stable_dims": stable_dims,
    }


@app.post(
    "/enroll/analyze",
    summary="Phase 1 — submit initial frames, receive confidence score",
)
async def enroll_analyze(images: List[UploadFile] = File(...)):
    """
    Send 3-5 frames captured while the user faces the camera directly.
    The server scores stability and tells the client whether more data
    (head-movement scan) is needed.

    Returns:
      session_id      – carry this token into /enroll/complete or further /enroll/analyze calls
      stable_dims     – dimensions stable so far
      confidence_pct  – 0-100
      level           – "high" | "medium" | "low"
      needs_movement  – True → ask user to turn head left to right and re-submit
      ready           – True → call /enroll/complete immediately
    """
    embeddings = await _extract_embeddings(images)
    confidence = compute_confidence(embeddings)

    session_id = str(uuid.uuid4())
    save_session(session_id, embeddings)

    return {
        "session_id": session_id,
        **confidence,
        "ready": not confidence["needs_movement"],
    }


@app.post(
    "/enroll/analyze/extend",
    summary="Phase 2 — append movement frames and re-score",
)
async def enroll_analyze_extend(
    images: List[UploadFile] = File(...),
    session_id: str = Form(...),
):
    """
    Append frames captured during the left-to-right head sweep to the existing
    session and re-score. Repeat until ready=True, then call /enroll/complete.
    """
    session_embeddings = get_session(session_id)
    if session_embeddings is None:
        raise HTTPException(404, "Session not found or expired. Start again with /enroll/analyze.")

    new_embeddings = await _extract_embeddings(images)
    all_embeddings = append_session(session_id, new_embeddings)
    confidence = compute_confidence(all_embeddings)

    return {
        "session_id": session_id,
        **confidence,
        "ready": not confidence["needs_movement"],
        "total_frames": len(all_embeddings),
    }


@app.post(
    "/enroll/complete",
    summary="Finalize enrollment and derive the face key",
)
async def enroll_complete(session_id: str = Form(...)):
    """
    Finalize enrollment using all frames accumulated in the session.
    Derives the Ed25519 keypair, persists {stable_mask, salt, public_key},
    and deletes the session. The private key is never stored.

    Returns: { user_id, public_key_pem, stable_dims }
    """
    embeddings = get_session(session_id)
    if embeddings is None:
        raise HTTPException(404, "Session not found or expired.")

    delete_session(session_id)
    return _finalize_enrollment(embeddings)


# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------

@app.post("/authenticate", summary="Authenticate with a live face capture")
async def authenticate(
    image: UploadFile = File(...),
    user_id: str = Form(...),
):
    """
    Submit a face image and user_id. The server re-derives the Ed25519 keypair
    from the face, checks that the resulting public key matches the enrolled one,
    and — only on match — signs a JWT with the private key.

    The JWT can be verified by any party holding the user's public_key_pem.
    Returns: { token, user_id }
    """
    user = get_user(user_id)
    if not user:
        raise HTTPException(404, "User not found")

    raw = await image.read()
    emb = extract_embedding(raw)
    if emb is None:
        raise HTTPException(400, "No face detected in the submitted image")

    auth_bits = embedding_to_bits(emb, user["stable_mask"])
    private_seed, derived_public_key = derive_keypair(auth_bits, user["salt"])

    if derived_public_key != user["public_key"]:
        raise HTTPException(401, "Face authentication failed")

    token = sign_jwt(user_id, private_seed)
    return {"token": token, "user_id": user_id}


# ---------------------------------------------------------------------------
# Public key distribution (so apps can verify tokens independently)
# ---------------------------------------------------------------------------

@app.get("/public-key/{user_id}", summary="Retrieve a user's Ed25519 public key")
async def get_public_key(user_id: str):
    """
    Returns the PEM-encoded Ed25519 public key for a user.
    Apps call this once (at first login or user creation) and cache it locally
    to verify AboutFace JWTs without contacting this server.
    """
    user = get_user(user_id)
    if not user:
        raise HTTPException(404, "User not found")

    return {
        "user_id": user_id,
        "public_key_pem": public_key_to_pem(user["public_key"]),
        "stable_dims": user["stable_dims"],
    }


# ---------------------------------------------------------------------------
# Token verification (convenience endpoint — apps can also verify locally)
# ---------------------------------------------------------------------------

@app.post("/verify-token", summary="Verify an AboutFace JWT")
async def verify_token(token: str = Form(...), user_id: str = Form(...)):
    user = get_user(user_id)
    if not user:
        raise HTTPException(404, "User not found")

    claims = verify_jwt(token, user["public_key"])
    if claims is None:
        raise HTTPException(401, "Invalid or expired token")

    return {"valid": True, "claims": claims}
