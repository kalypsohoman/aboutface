# AboutFace
AboutFace is here to improve the login experience.

Passwords are terrible. They are hard to remember and a pain in the ass to change. They're expected to include special characters and you're not supposed to repeat them?? And for all that, they aren't even particularly strong cryptography.

AboutFace is an authentication tool that uses faces to generate quantum secure hashes. Users biometric data is never stored, only used to generate the hashes.

## How It Works

```
Enrollment (streaming, pose-diverse):
  FaceNet512 CNN → 512-d embeddings across N captures
    ↓
  stable_mask = dimensions where ALL captures agree on sign
               AND mean |value| > 0.06  (magnitude filter)
    ↓
  canonical_bits = sign(mean_embedding)[stable_mask]   (~200 bits typical)
    ↓
  seed_48 = HKDF-SHA256(SHA256(canonical_bits), salt, len=48)
    ↓
  ML-DSA-65 keypair from seed_48 via NIST CTR-DRBG  ← quantum secure
    ↓
  Store: { stable_mask, salt, public_key }   ← no face, no secret

Authentication (1 capture):
  FaceNet512 CNN → embedding
    ↓
  auth_bits = sign(embedding)[stable_mask]
    ↓
  seed_48' = HKDF-SHA256(SHA256(auth_bits), salt, len=48)
    ↓
  keypair' from seed_48'
    ↓
  public_key' == stored public_key?  →  YES: sign JWT   NO: reject
```

**Security properties:**
- Server stores nothing that can reconstruct the face
- Wrong face → different bits → different seed → public key mismatch → rejected
- JWT is signed with the face-derived private key; apps verify with the public key independently
- No central secret to steal — each user's "secret" is their unique face geometry
- **Quantum secure**: ML-DSA-65 resists Shor's algorithm; ~200 stable bits resists Grover's (2¹⁰⁰ cost)

---

## Project Structure

```
aboutface/
├── backend/
│   ├── face_engine.py      # FaceNet512 embeddings + stable bit logic
│   ├── crypto_engine.py    # HKDF + ML-DSA-65 keypair (liboqs / dilithium-py) + JWT
│   ├── database.py         # SQLite (swap for Postgres in production)
│   ├── main.py             # FastAPI: /enroll/analyze  /enroll/complete  /authenticate
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── sdk/
    │   │   ├── FaceEnroll.tsx   # Streaming enrollment widget with head-sweep phase
    │   │   ├── FaceAuth.tsx     # Auth widget (single capture)
    │   │   ├── FaceCapture.tsx  # Webcam component
    │   │   ├── api.ts           # API client
    │   │   └── index.ts         # SDK exports
    │   ├── App.tsx              # Demo app
    │   └── main.tsx
    └── package.json
```

---

## Setup

### Backend

**Signature backend:** `liboqs-python` (~1 ms sign/verify, NIST reference C impl) is preferred. `dilithium-py` (pure Python, ~200 ms) is used automatically as a fallback if liboqs is not installed.

```bash
# macOS — install liboqs C library
brew install liboqs

# Ubuntu / Debian — build liboqs from source
sudo apt-get install cmake ninja-build libssl-dev
git clone --depth 1 https://github.com/open-quantum-safe/liboqs
cmake -S liboqs -B liboqs/build -DBUILD_SHARED_LIBS=ON
cmake --build liboqs/build --parallel
sudo cmake --install liboqs/build
```

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt   # liboqs-python links against the installed liboqs

uvicorn main:app --reload --port 8000
```

API docs available at `http://localhost:8000/docs`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Using the SDK in Your App

```tsx
import { FaceEnroll, FaceAuth } from './sdk';

// Enrollment — call once when user creates account
<FaceEnroll
  onSuccess={({ user_id, public_key_pem }) => {
    // Save user_id + public_key_pem in your database.
    // The user's JWT is verifiable with public_key_pem — no server needed.
  }}
/>

// Authentication — on subsequent logins
<FaceAuth
  userId={storedUserId}
  onSuccess={({ token }) => {
    // Verify token with the stored public_key_pem using any ML-DSA-65 library.
  }}
/>
```

---

## API Reference

| Method | Path | Description |
|--------|------|-------------|
| POST | `/enroll/analyze` | Submit initial frames. Returns confidence score + `session_id`. |
| POST | `/enroll/analyze/extend` | Append head-sweep frames and re-score. |
| POST | `/enroll/complete` | Finalise enrollment. Returns `user_id` + `public_key_pem`. |
| POST | `/authenticate` | Auth with 1 face + `user_id`. Returns signed JWT on success. |
| GET | `/public-key/{user_id}` | Fetch a user's ML-DSA-65 public key. |
| POST | `/verify-token` | Server-side JWT verification (convenience). |

---

## Known Limitations & Future Work

- **Liveness detection** — not implemented; a photo could spoof auth. Production use should add anti-spoofing (depth sensor, blink detection, challenge-response).
- **Noise tolerance** — stable bit filtering handles most lighting/angle variation. For adversarial conditions, a fuzzy extractor (BCH error-correction codes) would add robustness.
- **Client-side inference** — for maximum privacy, FaceNet512 could run in-browser (TensorFlow.js) so raw face images never leave the device.
- **Multi-device enrollment** — different cameras produce different stable masks; per-device enrollment records are recommended.
