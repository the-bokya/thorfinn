"""Encrypts what must stay secret in the database: password hashes, model keys, variables and tokens.

AES-256-GCM, with a key that only root can read and that is not in the database, so a copy of the database alone gives nothing away.
`what` names the place a value belongs to, so that a sealed value does not open anywhere else."""
import base64, os, secrets
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from . import config

MARK = "sealed1:"
_aes = None


def start(may_create):
    """Reads the key. Makes one only if nothing is sealed yet: a new key could not open what the old one closed."""
    global _aes
    if not os.path.exists(config.KEY):
        if not may_create:
            raise SystemExit(f"{config.KEY} is missing. Put it back from a backup: without it the saved keys and passwords cannot be read")
        with os.fdopen(os.open(config.KEY, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            f.write(secrets.token_hex(32))
            f.flush()
            os.fsync(f.fileno())
    with open(config.KEY) as f:
        _aes = AESGCM(bytes.fromhex(f.read().strip()))


def _key():
    if _aes is None:
        start(False)
    return _aes


def close(text, what):
    n = secrets.token_bytes(12)
    return MARK + base64.b64encode(n + _key().encrypt(n, text.encode(), what.encode())).decode()


def open_(text, what):
    if not text.startswith(MARK):
        return text         # from before values were sealed. Start-up seals these
    b = base64.b64decode(text[len(MARK):])
    try:
        return _key().decrypt(b[:12], b[12:], what.encode()).decode()
    except InvalidTag:
        raise RuntimeError(f"Cannot open the saved {what}: {config.KEY} is not the key it was sealed with") from None
