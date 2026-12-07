import secrets
from argon2 import PasswordHasher
import argon2

ph = PasswordHasher()

# The Penpot "Claim username" design shows keys in the form
# PS-XXXX-XXXX-XXXX. Use an unambiguous alphabet so keys survive being read
# aloud, copied from a screenshot, or typed by hand.
KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
KEY_GROUPS = 3
KEY_GROUP_LENGTH = 4


def generate_key():
    groups = [
        "".join(secrets.choice(KEY_ALPHABET) for _ in range(KEY_GROUP_LENGTH))
        for _ in range(KEY_GROUPS)
    ]
    return "PS-" + "-".join(groups)


def normalise_key(key):
    """Keys are shown in upper case; accept lower case and stray whitespace."""
    return key.strip().upper() if isinstance(key, str) else key


def key_prefix(key):
    """The stored, non-secret lookup hint for a key (first 10 characters)."""
    key = normalise_key(key)
    return key[:10] if key else None


def verify_key(key, hash):
    key = normalise_key(key)
    if not isinstance(key, str) or not key:
        return False
    try:
        ph.verify(hash, key)
    except argon2.exceptions.VerifyMismatchError:
        return False
    except argon2.exceptions.InvalidHashError:
        return False
    return True


def generate_and_hash_key():
    key = generate_key()
    hash = ph.hash(key)
    return hash, key
