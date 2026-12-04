"""Request/response models for authentication. Binary values travel as standard base64."""

import base64
import binascii
import re
import uuid
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{2,63}$")


def _b64(min_len: int, max_len: int, exact: tuple[int, ...] = ()):
    def validate(value: bytes) -> bytes:
        try:
            raw = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("trebuie să fie base64 valid") from None
        if exact and len(raw) not in exact:
            raise ValueError(f"lungime invalidă ({len(raw)} octeți; acceptat: {exact})")
        if not min_len <= len(raw) <= max_len:
            raise ValueError(f"lungime invalidă ({len(raw)} octeți)")
        return raw

    return AfterValidator(validate)


# Key sizes fixed by the algorithms (spec §5):
P256PublicKey = Annotated[bytes, _b64(33, 65, exact=(33, 65))]  # compressed or uncompressed point
MlKem768PublicKey = Annotated[bytes, _b64(1184, 1184)]  # FIPS 203, ML-KEM-768 encapsulation key
Ed25519PublicKey = Annotated[bytes, _b64(32, 32)]
KdfSalt = Annotated[bytes, _b64(16, 16)]
EncryptedBackup = Annotated[bytes, _b64(28, 16384)]  # nonce(12) + tag(16) at minimum
# 32-byte key derived ON THE PHONE from the password (PBKDF2 -> HKDF "RETEAUA-auth-v1").
# The server never receives the password itself, so it cannot derive the key-backup key.
AuthKey = Annotated[bytes, _b64(32, 32)]

KDF_NAME = "PBKDF2-HMAC-SHA256"
KDF_ITERATIONS = 600_000


def normalize_email(value: str) -> str:
    value = value.strip().lower()
    if not _EMAIL_RE.match(value):
        raise ValueError("adresă de email invalidă")
    return value


class DeviceInfo(BaseModel):
    id: uuid.UUID | None = Field(default=None, description="Dispozitiv existent, la autentificări ulterioare")
    name: str = Field(min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=100)


class PublicKeys(BaseModel):
    ecdh: P256PublicKey
    mlkem: MlKem768PublicKey
    sign: Ed25519PublicKey


class KeyBackup(BaseModel):
    ciphertext: EncryptedBackup
    salt: KdfSalt


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: str
    auth_key: AuthKey
    device: DeviceInfo
    public_keys: PublicKeys
    key_backup: KeyBackup

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return normalize_email(v)


class LoginRequest(BaseModel):
    email: str
    auth_key: AuthKey
    device: DeviceInfo

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return normalize_email(v)


class PreloginRequest(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return normalize_email(v)


class PreloginResponse(BaseModel):
    """Parameters the phone needs to derive auth_key/backup_key from the password."""

    kdf: str = KDF_NAME
    iterations: int = KDF_ITERATIONS
    salt: str  # base64, 16 bytes


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    device_id: uuid.UUID
    user_id: uuid.UUID
