import pickle
import sqlite3
import time
from typing import List, Optional

import numpy as np

from face_engine import stable_mask_to_bytes, bytes_to_stable_mask

DB_PATH = "aboutface.db"

SESSION_TTL = 600  # seconds — in-progress enrollment sessions expire after 10 min


def init_db() -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id          TEXT    PRIMARY KEY,
                stable_mask BLOB    NOT NULL,
                salt        BLOB    NOT NULL,
                public_key  BLOB    NOT NULL,
                stable_dims INTEGER NOT NULL,
                created_at  INTEGER NOT NULL
            )
        """)
        # Stores embeddings accumulated during a multi-phase enrollment.
        # embeddings_pkl is pickle-serialised List[np.ndarray].
        conn.execute("""
            CREATE TABLE IF NOT EXISTS enroll_sessions (
                session_id   TEXT    PRIMARY KEY,
                embeddings   BLOB    NOT NULL,
                created_at   INTEGER NOT NULL
            )
        """)
        conn.commit()


def save_user(
    user_id: str,
    stable_mask: np.ndarray,
    salt: bytes,
    public_key_bytes: bytes,
) -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)",
            (
                user_id,
                stable_mask_to_bytes(stable_mask),
                salt,
                public_key_bytes,
                int(np.sum(stable_mask)),
                int(time.time()),
            ),
        )
        conn.commit()


def get_user(user_id: str) -> Optional[dict]:
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "SELECT stable_mask, salt, public_key, stable_dims FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()

    if not row:
        return None

    mask_bytes, salt, public_key_bytes, stable_dims = row
    return {
        "stable_mask": bytes_to_stable_mask(mask_bytes),
        "salt": salt,
        "public_key": bytes(public_key_bytes),
        "stable_dims": stable_dims,
    }


def user_exists(user_id: str) -> bool:
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "SELECT 1 FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    return row is not None


# ---------------------------------------------------------------------------
# Enrollment sessions
# ---------------------------------------------------------------------------

def save_session(session_id: str, embeddings: List[np.ndarray]) -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO enroll_sessions VALUES (?, ?, ?)",
            (session_id, pickle.dumps(embeddings), int(time.time())),
        )
        conn.commit()


def get_session(session_id: str) -> Optional[List[np.ndarray]]:
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "SELECT embeddings, created_at FROM enroll_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()

    if not row:
        return None
    embeddings_pkl, created_at = row
    if time.time() - created_at > SESSION_TTL:
        delete_session(session_id)
        return None
    return pickle.loads(embeddings_pkl)


def append_session(session_id: str, new_embeddings: List[np.ndarray]) -> List[np.ndarray]:
    existing = get_session(session_id) or []
    merged = existing + new_embeddings
    save_session(session_id, merged)
    return merged


def delete_session(session_id: str) -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM enroll_sessions WHERE session_id = ?", (session_id,))
        conn.commit()
