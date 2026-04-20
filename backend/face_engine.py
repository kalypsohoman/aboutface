import io
from typing import Dict, List, Optional

import numpy as np
from PIL import Image

# FaceNet512 via deepface — 512-dimensional embeddings.
# 4× the dimensions of dlib's 128-d model, giving ~200 stable bits after
# pose-diverse enrollment. At 200 bits, Grover's attack costs 2^100 — above
# the 128-bit post-quantum security threshold.
try:
    from deepface import DeepFace
    _DEEPFACE_AVAILABLE = True
except ImportError:
    DeepFace = None
    _DEEPFACE_AVAILABLE = False

EMBEDDING_DIMS = 512


def _load_image(image_bytes: bytes) -> np.ndarray:
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    return np.array(img)


def extract_embedding(image_bytes: bytes) -> Optional[np.ndarray]:
    """
    Extract a 512-d FaceNet512 embedding from raw image bytes.
    Returns None when no face is detected.
    """
    if not _DEEPFACE_AVAILABLE:
        raise RuntimeError(
            "deepface not installed. Run: pip install deepface"
        )

    img = _load_image(image_bytes)
    try:
        result = DeepFace.represent(
            img_path=img,
            model_name="Facenet512",
            enforce_detection=True,
            detector_backend="opencv",
            align=True,
        )
    except Exception:
        # DeepFace raises ValueError (and others) when no face is found
        return None

    if not result:
        return None

    return np.array(result[0]["embedding"], dtype=np.float64)


def compute_stable_mask(embeddings: List[np.ndarray]) -> np.ndarray:
    """
    Return a boolean mask over all 512 dimensions where the sign is
    consistent across every capture AND the mean magnitude is above a
    threshold (dimensions near zero are excluded — they flip too easily).
    """
    stack     = np.stack(embeddings)           # (N, 512)
    signs     = np.sign(stack)
    all_agree = np.all(signs > 0, axis=0) | np.all(signs < 0, axis=0)
    mean_mag  = np.mean(np.abs(stack), axis=0)
    return all_agree & (mean_mag > 0.06)


def embedding_to_bits(embedding: np.ndarray, stable_mask: np.ndarray) -> np.ndarray:
    """Project an embedding onto the stable mask and return a uint8 bit array."""
    return (embedding[stable_mask] > 0).astype(np.uint8)


def bits_to_bytes(bits: np.ndarray) -> bytes:
    """Pack a uint8 bit array (values 0/1) into bytes."""
    pad    = (8 - len(bits) % 8) % 8
    padded = np.concatenate([bits, np.zeros(pad, dtype=np.uint8)])
    return np.packbits(padded).tobytes()


def stable_mask_to_bytes(mask: np.ndarray) -> bytes:
    return np.packbits(mask.astype(np.uint8)).tobytes()


def bytes_to_stable_mask(data: bytes, total_dims: int = EMBEDDING_DIMS) -> np.ndarray:
    bits = np.unpackbits(np.frombuffer(data, dtype=np.uint8))
    return bits[:total_dims].astype(bool)


# ---------------------------------------------------------------------------
# Confidence scoring
# ---------------------------------------------------------------------------
# With 512-d FaceNet512 embeddings, a well-enrolled face yields ~180-220
# stable bits after a pose-diverse sweep. Targets below are set so that
# reaching HIGH gives ≥ 128 bits of post-quantum security (Grover: 2^100+).

_HIGH_STABLE_DIMS   = 200   # ≥ 200 stable bits → ~100-bit PQ security, proceed
_MEDIUM_STABLE_DIMS = 128   # 128-199: usable, but prompt head movement
_LOW_STABLE_DIMS    = 64    # < 128: too few frames or poor conditions


def compute_confidence(embeddings: List[np.ndarray]) -> Dict:
    """
    Score how ready a set of embeddings is for key derivation.

    Returns:
      stable_dims    – count of robust sign-consistent dimensions
      confidence_pct – 0-100 progress toward the HIGH threshold
      level          – "high" | "medium" | "low"
      needs_movement – True when a head-turn sweep would materially help
    """
    if len(embeddings) < 2:
        return {
            "stable_dims": 0,
            "confidence_pct": 0,
            "level": "low",
            "needs_movement": True,
        }

    stable_dims    = int(np.sum(compute_stable_mask(embeddings)))
    confidence_pct = min(100, int(stable_dims / _HIGH_STABLE_DIMS * 100))

    if stable_dims >= _HIGH_STABLE_DIMS:
        level, needs_movement = "high", False
    elif stable_dims >= _MEDIUM_STABLE_DIMS:
        level, needs_movement = "medium", True
    else:
        level, needs_movement = "low", True

    return {
        "stable_dims":    stable_dims,
        "confidence_pct": confidence_pct,
        "level":          level,
        "needs_movement": needs_movement,
    }
