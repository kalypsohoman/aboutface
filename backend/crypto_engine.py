import base64
import hashlib
import json
import threading
import time
from typing import Optional, Tuple

import numpy as np
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

# ---------------------------------------------------------------------------
# ML-DSA-65 backend selection
#
# Preference: liboqs-python  (~1 ms sign/verify, wraps NIST reference C impl)
# Fallback:   dilithium-py   (~200 ms, pure Python, no compiled deps)
#
# Both implement identical ML-DSA-65 (CRYSTALS-Dilithium3, NIST FIPS 204).
# Key/signature bytes are NOT interchangeable between backends — pick one and
# stick with it per deployment. The backend name is recorded in ALGORITHM so
# tokens self-describe which implementation signed them.
# ---------------------------------------------------------------------------

try:
    import oqs as _oqs

    # Confirm the algorithm is available in this liboqs build
    if "ML-DSA-65" not in _oqs.get_enabled_sig_mechanisms():
        # Some builds ship under the pre-standardisation name
        if "Dilithium3" not in _oqs.get_enabled_sig_mechanisms():
            raise ImportError("ML-DSA-65 / Dilithium3 not in this liboqs build")
        _OQS_ALG = "Dilithium3"
    else:
        _OQS_ALG = "ML-DSA-65"

    _BACKEND = "liboqs"

    # liboqs uses a process-global RNG. Seeded keygen must be serialised.
    _rng_lock = threading.Lock()

except ImportError:
    _oqs = None
    _BACKEND = "dilithium-py"

    try:
        from dilithium_py.ml_dsa import ML_DSA_65 as _PY_DSA
    except ImportError:
        from dilithium_py.dilithium import Dilithium3 as _PY_DSA  # type: ignore


ALGORITHM = f"ML-DSA-65+{_BACKEND}"   # recorded in JWT header

from face_engine import bits_to_bytes


# ---------------------------------------------------------------------------
# Key derivation
# ---------------------------------------------------------------------------

def derive_keypair(bits: np.ndarray, salt: bytes) -> Tuple[bytes, bytes]:
    """
    Derive a deterministic ML-DSA-65 keypair from face stable bits + salt.

      stable_bits → SHA-256 → HKDF(salt) → 48-byte seed
      seed injected into NIST CTR-DRBG → deterministic ML-DSA-65 keygen

    Returns (private_key_bytes, public_key_bytes).
    The private key is never stored — only the public key is persisted.
    """
    bit_bytes = bits_to_bytes(bits)
    bit_hash  = hashlib.sha256(bit_bytes).digest()

    # NIST-KAT DRBG requires exactly 48 bytes of entropy input.
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=48,
        salt=salt,
        info=b"aboutface-mldsa65-v1",
    )
    seed_48 = hkdf.derive(bit_hash)

    if _BACKEND == "liboqs":
        return _liboqs_keygen(seed_48)
    else:
        # dilithium-py _keygen_internal takes 32 bytes (its own seed schedule)
        return _dilithiumpy_keygen(seed_48[:32])


def _liboqs_keygen(seed_48: bytes) -> Tuple[bytes, bytes]:
    """
    Deterministic keygen via liboqs NIST-KAT CTR-DRBG.
    The lock serialises RNG-state mutation so concurrent requests don't
    cross-contaminate each other's seeds.
    """
    with _rng_lock:
        _oqs.randombytes_switch_algorithm("NIST-KAT")
        _oqs.randombytes_nist_kat_init_256bit(seed_48)
        try:
            with _oqs.Signature(_OQS_ALG) as sig:
                pk = sig.generate_keypair()
                sk = sig.export_secret_key()
        finally:
            # Always restore the system CSPRNG before releasing the lock.
            _oqs.randombytes_switch_algorithm("system")
    return sk, pk


def _dilithiumpy_keygen(seed_32: bytes) -> Tuple[bytes, bytes]:
    pk, sk = _PY_DSA._keygen_internal(seed_32)
    return sk, pk


# ---------------------------------------------------------------------------
# JWT sign / verify
# ---------------------------------------------------------------------------

def sign_jwt(user_id: str, private_key: bytes, expiry_seconds: int = 3600) -> str:
    """
    Assemble and sign a JWT with the face-derived ML-DSA-65 private key.
    Structurally identical to a standard JWT (header.payload.signature).
    PyJWT does not support ML-DSA yet, so token construction is manual.
    """
    header  = _b64url(json.dumps({"alg": ALGORITHM, "typ": "JWT"}).encode())
    payload = _b64url(json.dumps({
        "sub": user_id,
        "iat": int(time.time()),
        "exp": int(time.time()) + expiry_seconds,
    }).encode())

    signing_input = f"{header}.{payload}".encode()
    sig = _sign(private_key, signing_input)
    return f"{header}.{payload}.{_b64url(sig)}"


def verify_jwt(token: str, public_key: bytes) -> Optional[dict]:
    """
    Verify an AboutFace ML-DSA-65 JWT. Returns claims or None.
    Any party holding the public key can verify without contacting the server.
    """
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None

        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode()
        sig           = _b64url_decode(sig_b64)

        if not _verify(public_key, signing_input, sig):
            return None

        claims = json.loads(_b64url_decode(payload_b64))
        if claims.get("exp", 0) < int(time.time()):
            return None

        return claims
    except Exception:
        return None


def _sign(sk: bytes, message: bytes) -> bytes:
    if _BACKEND == "liboqs":
        with _oqs.Signature(_OQS_ALG, secret_key=sk) as sig:
            return sig.sign(message)
    return _PY_DSA.sign(sk, message)


def _verify(pk: bytes, message: bytes, sig: bytes) -> bool:
    if _BACKEND == "liboqs":
        with _oqs.Signature(_OQS_ALG) as verifier:
            return verifier.verify(message, sig, pk)
    return _PY_DSA.verify(pk, message, sig)


# ---------------------------------------------------------------------------
# Public key encoding
# ---------------------------------------------------------------------------

def public_key_to_pem(public_key: bytes) -> str:
    """
    Encode an ML-DSA-65 public key as a PEM-like block.
    No RFC PEM type exists for ML-DSA yet; we use a clearly labelled
    custom header so consuming code knows which algorithm to expect.
    """
    b64   = base64.b64encode(public_key).decode()
    lines = "\n".join(b64[i:i + 64] for i in range(0, len(b64), 64))
    return (
        f"-----BEGIN ML-DSA-65 PUBLIC KEY-----\n"
        f"{lines}\n"
        f"-----END ML-DSA-65 PUBLIC KEY-----\n"
    )


def pem_to_public_key(pem: str) -> bytes:
    lines = pem.strip().splitlines()
    b64   = "".join(ln for ln in lines if not ln.startswith("-----"))
    return base64.b64decode(b64)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _b64url_decode(s: str) -> bytes:
    pad = 4 - len(s) % 4
    return base64.urlsafe_b64decode(s + "=" * (pad % 4))
