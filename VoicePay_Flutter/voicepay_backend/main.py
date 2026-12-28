from __future__ import annotations

import hashlib
import hmac
import io
import os
import re
import secrets
import wave
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Optional
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    func,
    inspect,
    or_,
    select,
    text,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database import Base, PROJECT_DIR, SessionLocal, engine, get_db
from intent_classifier import (
    extract_amount,
    extract_recipient,
    extract_sender,
    predict_intent,
)
from name_matcher import find_matching_names
from voice_auth import (
    VoiceVerificationUnavailable,
    encrypt_voice_sample,
    verify_voice,
)


VOICE_DIR = PROJECT_DIR / "voice_data"
STATIC_DIR = PROJECT_DIR / "static"
MAX_AUDIO_BYTES = 5 * 1024 * 1024
VOICE_TOKEN_LIFETIME = timedelta(minutes=5)
SESSION_TOKEN_LIFETIME = timedelta(minutes=30)
CONFIRMATION_TOKEN_LIFETIME = timedelta(minutes=5)
PIN_HASH_N = 2**14
PIN_HASH_R = 8
PIN_HASH_P = 1
AUTH_MAX_ATTEMPTS = 5
AUTH_LOCKOUT = timedelta(minutes=15)
UPI_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$")
PHONE_PATTERN = re.compile(r"^\+?[0-9]{7,15}$")
bearer_scheme = HTTPBearer(auto_error=False)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    phone = Column(String(16), unique=True, nullable=False)
    voice_path = Column(String(512))
    # Keep the existing database column name so existing prototype databases remain readable.
    pin_hash = Column("pin", String(256), nullable=False)


class Beneficiary(Base):
    __tablename__ = "beneficiaries"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    upi_id = Column(String(129), nullable=False)
    recipient_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)


class Wallet(Base):
    __tablename__ = "wallets"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), unique=True, nullable=False)
    balance = Column(Numeric(12, 2), default=Decimal("5000.00"), nullable=False)


class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True)
    sender_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    receiver_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    recipient = Column(String(100), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    status = Column(String(20), nullable=False)
    failure_reason = Column(String(255))
    idempotency_key = Column(String(128), unique=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class VoiceAuthorization(Base):
    __tablename__ = "voice_authorizations"

    token_hash = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    consumed_at = Column(DateTime(timezone=True))
    pin_verified = Column(Boolean, default=False, nullable=False)


class AuthAttempt(Base):
    __tablename__ = "auth_attempts"

    key = Column(String(64), primary_key=True)
    failed_attempts = Column(Integer, default=0, nullable=False)
    locked_until = Column(DateTime(timezone=True))


class SessionAuthorization(Base):
    __tablename__ = "session_authorizations"

    token_hash = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)


class PendingConfirmation(Base):
    __tablename__ = "pending_confirmations"

    token_hash = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    recipient_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    payment_request_id = Column(Integer, ForeignKey("payment_requests.id"))
    amount = Column(Numeric(12, 2), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    confirmed_at = Column(DateTime(timezone=True))
    consumed_at = Column(DateTime(timezone=True))


class IncomingPaymentRequest(Base):
    __tablename__ = "payment_requests"

    id = Column(Integer, primary_key=True)
    requester_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    payer_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    amount = Column(Numeric(12, 2), nullable=False)
    status = Column(String(20), nullable=False, default="PENDING")
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    completed_at = Column(DateTime(timezone=True))
    transaction_id = Column(Integer, ForeignKey("transactions.id"), unique=True)


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=7, max_length=16)
    pin: str = Field(min_length=4, max_length=4, pattern=r"^[0-9]{4}$")

    @field_validator("name", "phone", "pin")
    @classmethod
    def strip_values(cls, value: str) -> str:
        return value.strip()

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        if not PHONE_PATTERN.fullmatch(value):
            raise ValueError("Enter a phone number with 7 to 15 digits.")
        return value


class BeneficiaryRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    upi_id: str = Field(min_length=5, max_length=129)

    @field_validator("name", "upi_id")
    @classmethod
    def strip_values(cls, value: str) -> str:
        return value.strip()

    @field_validator("upi_id")
    @classmethod
    def validate_upi_id(cls, value: str) -> str:
        if not UPI_ID_PATTERN.fullmatch(value):
            raise ValueError("Enter a valid prototype UPI ID, such as name@bank.")
        return value


class CreatePaymentRequest(BaseModel):
    payer_phone: str = Field(min_length=7, max_length=16)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)

    @field_validator("payer_phone")
    @classmethod
    def validate_payer_phone(cls, value: str) -> str:
        value = value.strip()
        if not PHONE_PATTERN.fullmatch(value):
            raise ValueError("Enter a registered phone number with 7 to 15 digits.")
        return value


class PaymentRequest(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    pin: Optional[str] = Field(
        default=None,
        min_length=4,
        max_length=6,
        pattern=r"^[0-9]+$",
    )
    voice_token: Optional[str] = Field(default=None, min_length=32, max_length=128)
    confirmation_token: str = Field(min_length=32, max_length=128)
    idempotency_key: str = Field(min_length=16, max_length=128)


class VerifyPinRequest(BaseModel):
    pin: str = Field(min_length=4, max_length=4, pattern=r"^[0-9]{4}$")


class PreparePaymentRequest(BaseModel):
    recipient_user_id: int = Field(gt=0)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    payment_request_id: Optional[int] = Field(default=None, gt=0)


class ConfirmationRequest(BaseModel):
    confirmation_token: str = Field(min_length=32, max_length=128)


class VoiceCommandRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)

    @field_validator("text")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


def _ensure_column(table: str, column: str, column_type: str) -> None:
    columns = {item["name"] for item in inspect(engine).get_columns(table)}
    if column in columns:
        return
    with engine.begin() as connection:
        connection.execute(
            text(f"ALTER TABLE {table} ADD COLUMN {column} {column_type}")
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    VOICE_DIR.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    timestamp_type = (
        "TIMESTAMP WITH TIME ZONE"
        if engine.dialect.name == "postgresql"
        else "TIMESTAMP"
    )
    _ensure_column("transactions", "created_at", timestamp_type)
    _ensure_column("transactions", "receiver_id", "INTEGER")
    _ensure_column("transactions", "failure_reason", "VARCHAR(255)")
    _ensure_column("transactions", "idempotency_key", "VARCHAR(128)")
    _ensure_column("beneficiaries", "recipient_user_id", "INTEGER")
    _ensure_column("pending_confirmations", "payment_request_id", "INTEGER")
    _ensure_column(
        "voice_authorizations",
        "pin_verified",
        "BOOLEAN NOT NULL DEFAULT FALSE",
    )
    with engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE transactions SET created_at = CURRENT_TIMESTAMP "
                "WHERE created_at IS NULL"
            )
        )
        connection.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS "
                "uq_transactions_idempotency_key "
                "ON transactions (idempotency_key)"
            )
        )
        connection.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_transactions_receiver_id "
                "ON transactions (receiver_id)"
            )
        )
        connection.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_beneficiaries_recipient_user_id "
                "ON beneficiaries (recipient_user_id)"
            )
        )

    legacy_voice_files = []
    with SessionLocal() as db:
        for user in db.scalars(select(User)).all():
            if user.pin_hash and not user.pin_hash.startswith(("scrypt$", "pbkdf2_sha256$")):
                user.pin_hash = _pin_hash(user.pin_hash)
            if user.voice_path:
                old_path = Path(user.voice_path)
                if not old_path.is_absolute():
                    old_path = PROJECT_DIR / old_path
                if old_path.parent == VOICE_DIR and old_path.suffix.lower() == ".wav":
                    if old_path.is_file():
                        try:
                            encrypted = encrypt_voice_sample(old_path.read_bytes())
                        except VoiceVerificationUnavailable as error:
                            raise RuntimeError(
                                "A legacy plaintext voice sample exists. Configure "
                                "VOICE_ENCRYPTION_KEY before starting VoicePay."
                            ) from error
                        new_path = VOICE_DIR / f"{user.id}_voice.enc"
                        temporary_path = new_path.with_suffix(f".{uuid4().hex}.tmp")
                        temporary_path.write_bytes(encrypted)
                        os.replace(temporary_path, new_path)
                        user.voice_path = str(new_path)
                        legacy_voice_files.append(old_path)
        db.commit()
    for old_path in legacy_voice_files:
        old_path.unlink(missing_ok=True)
    yield


app = FastAPI(
    title="VoicePay Prototype API",
    description="Accessible simulated-payment prototype. No real UPI transfers are made.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(?:localhost|127\.0\.0\.1)(?::\d+)?$",
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def _pin_hash(pin: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        pin.encode("utf-8"),
        salt=salt,
        n=PIN_HASH_N,
        r=PIN_HASH_R,
        p=PIN_HASH_P,
        dklen=32,
        maxmem=64 * 1024 * 1024,
    )
    return f"scrypt${PIN_HASH_N}${PIN_HASH_R}${PIN_HASH_P}${salt.hex()}${derived.hex()}"


def _verify_pin(pin: str, stored_hash: str) -> tuple[bool, bool]:
    """Return whether the PIN matches and whether an older value needs rehashing."""
    if stored_hash.startswith("scrypt$"):
        try:
            algorithm, n, r, p, salt_hex, digest_hex = stored_hash.split("$", 5)
            if algorithm != "scrypt":
                return False, False
            expected = bytes.fromhex(digest_hex)
            actual = hashlib.scrypt(
                pin.encode("utf-8"),
                salt=bytes.fromhex(salt_hex),
                n=int(n),
                r=int(r),
                p=int(p),
                dklen=len(expected),
                maxmem=64 * 1024 * 1024,
            )
        except (ValueError, TypeError):
            return False, False
        return hmac.compare_digest(actual, expected), False

    if stored_hash.startswith("pbkdf2_sha256$"):
        try:
            algorithm, iterations, salt_hex, digest_hex = stored_hash.split("$", 3)
            if algorithm != "pbkdf2_sha256":
                return False, False
            actual = hashlib.pbkdf2_hmac(
                "sha256",
                pin.encode("utf-8"),
                bytes.fromhex(salt_hex),
                int(iterations),
            )
            return hmac.compare_digest(actual, bytes.fromhex(digest_hex)), True
        except (ValueError, TypeError):
            return False, False

    return hmac.compare_digest(stored_hash, pin), True


def _attempt_key(scope: str, identity: str) -> str:
    return hashlib.sha256(f"{scope}:{identity}".encode("utf-8")).hexdigest()


def _require_attempt_available(db: Session, key: str) -> None:
    attempt = db.get(AuthAttempt, key)
    if attempt is None:
        return
    locked_until = attempt.locked_until
    if locked_until is not None:
        if locked_until.tzinfo is None:
            locked_until = locked_until.replace(tzinfo=timezone.utc)
        if locked_until > datetime.now(timezone.utc):
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect attempts. Please wait 15 minutes before trying again.",
            )
        attempt.failed_attempts = 0
        attempt.locked_until = None
        db.commit()


def _record_failed_attempt(db: Session, key: str) -> None:
    attempt = db.get(AuthAttempt, key)
    if attempt is None:
        attempt = AuthAttempt(key=key, failed_attempts=0)
        db.add(attempt)
    attempt.failed_attempts += 1
    if attempt.failed_attempts >= AUTH_MAX_ATTEMPTS:
        attempt.locked_until = datetime.now(timezone.utc) + AUTH_LOCKOUT
    db.commit()


def _clear_failed_attempts(db: Session, key: str) -> None:
    attempt = db.get(AuthAttempt, key)
    if attempt is not None:
        db.delete(attempt)
        db.commit()


def _registered_voice_path(user: User) -> Path:
    path = Path(user.voice_path or "")
    if not path.is_absolute():
        path = PROJECT_DIR / path
    if path.suffix != ".enc" or not path.is_file():
        raise HTTPException(
            status_code=409,
            detail="Record your speaker sample before signing in with voice.",
        )
    return path


def _read_voice_upload(audio: UploadFile) -> bytes:
    payload = audio.file.read(MAX_AUDIO_BYTES + 1)
    if len(payload) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio must be smaller than 5 MB.")
    if len(payload) < 44 or payload[:4] != b"RIFF" or payload[8:12] != b"WAVE":
        raise HTTPException(
            status_code=400,
            detail="Please record a valid WAV audio sample and try again.",
        )
    try:
        with wave.open(io.BytesIO(payload), "rb") as sample:
            if (
                sample.getcomptype() != "NONE"
                or sample.getnchannels() not in (1, 2)
                or sample.getframerate() < 8000
                or sample.getnframes() < sample.getframerate()
            ):
                raise HTTPException(
                    status_code=400,
                    detail="Record at least one second of uncompressed voice audio.",
                )
    except (EOFError, wave.Error) as error:
        raise HTTPException(
            status_code=400,
            detail="Please record a valid uncompressed WAV audio sample.",
        ) from error
    return payload


def _save_voice_sample(user_id: int, payload: bytes) -> Path:
    VOICE_DIR.mkdir(parents=True, exist_ok=True)
    destination = VOICE_DIR / f"{user_id}_voice.enc"
    temporary = destination.with_suffix(f".{uuid4().hex}.tmp")
    temporary.write_bytes(encrypt_voice_sample(payload))
    os.replace(temporary, destination)
    return destination


def _get_user(db: Session, user_id: int) -> User:
    user = db.scalar(select(User).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=404, detail="User not found.")
    return user


def _token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _create_session_authorization(db: Session, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        SessionAuthorization(
            token_hash=_token_digest(token),
            user_id=user_id,
            expires_at=datetime.now(timezone.utc) + SESSION_TOKEN_LIFETIME,
        )
    )
    return token


def _create_pending_confirmation(
    db: Session,
    user_id: int,
    recipient_id: int,
    amount: Decimal,
    payment_request_id: Optional[int] = None,
) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        PendingConfirmation(
            token_hash=_token_digest(token),
            user_id=user_id,
            recipient_id=recipient_id,
            payment_request_id=payment_request_id,
            amount=amount.quantize(Decimal("0.01")),
            expires_at=datetime.now(timezone.utc) + CONFIRMATION_TOKEN_LIFETIME,
        )
    )
    return token


def _resolve_registered_user(db: Session, name: str) -> Optional[User]:
    normalized = " ".join(name.casefold().split())
    return db.scalar(
        select(User).where(func.lower(User.name) == normalized)
    )


def _prepare_payment(
    db: Session,
    sender: User,
    recipient_id: int,
    amount: Decimal,
    payment_request_id: Optional[int] = None,
) -> str:
    recipient = db.scalar(select(User).where(User.id == recipient_id))
    if recipient is None:
        raise HTTPException(status_code=404, detail="Recipient account was not found.")
    if recipient.id == sender.id:
        raise HTTPException(status_code=400, detail="You cannot send money to yourself.")
    return _create_pending_confirmation(
        db,
        sender.id,
        recipient.id,
        amount,
        payment_request_id,
    )


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Sign in to access your wallet.")
    authorization = db.scalar(
        select(SessionAuthorization).where(
            SessionAuthorization.token_hash == _token_digest(credentials.credentials)
        )
    )
    if authorization is None or _as_utc(authorization.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Your wallet session has expired.")
    return _get_user(db, authorization.user_id)


@app.get("/", include_in_schema=False)
def home() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
def health(db: Session = Depends(get_db)) -> dict:
    db.execute(select(1))
    return {"status": "ok", "payments": "simulated"}


@app.get("/session")
def current_session(current_user: User = Depends(get_current_user)) -> dict:
    """Validate the app session without retrieving wallet balance."""
    return {"user_id": current_user.id, "name": current_user.name, "phone": current_user.phone}



@app.post("/register", status_code=201)
def register_user(data: RegisterRequest, db: Session = Depends(get_db)) -> dict:
    name = data.name.strip()

    if not name:
        raise HTTPException(
            status_code=422,
            detail="Name cannot be empty."
        )

    user = User(
        name=name,
        phone=data.phone,
        pin_hash=_pin_hash(data.pin)
    )

    try:
        db.add(user)
        db.flush()

        wallet = Wallet(
            user_id=user.id,
            balance=Decimal("5000.00")
        )

        db.add(wallet)

        session_token = _create_session_authorization(db, user.id)

        db.commit()
        db.refresh(user)

        return {
            "message": "Registration successful.",
            "user_id": user.id,
            "name": user.name,
            "phone": user.phone,
            "balance": 5000.0,
            "voice_registered": False,
            "session_token": session_token
        }

    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="That phone number is already registered."
        ) from error

    except Exception:
        db.rollback()
        raise



@app.post("/login-pin")
def login_with_pin(
    phone: str = Form(...),
    pin: str = Form(...),
    db: Session = Depends(get_db),
) -> dict:
    """Demo PIN login. The original /login route continues to require speaker verification."""
    phone = phone.strip()
    if not PHONE_PATTERN.fullmatch(phone) or not re.fullmatch(r"[0-9]{4}", pin):
        raise HTTPException(status_code=422, detail="Enter a valid phone number and four digit PIN.")
    attempt_key = _attempt_key("login", phone)
    _require_attempt_available(db, attempt_key)
    user = db.scalar(select(User).where(User.phone == phone))
    if user is None or not _verify_pin(pin, user.pin_hash)[0]:
        db.rollback()
        _record_failed_attempt(db, attempt_key)
        raise HTTPException(status_code=401, detail="Phone number or PIN is incorrect.")
    _clear_failed_attempts(db, attempt_key)
    wallet = db.scalar(select(Wallet).where(Wallet.user_id == user.id))
    if wallet is None:
        raise HTTPException(status_code=409, detail="Wallet setup is incomplete.")
    session_token = _create_session_authorization(db, user.id)
    db.commit()
    return {
        "user_id": user.id,
        "name": user.name,
        "phone": user.phone,
        "balance": float(wallet.balance),
        "voice_registered": bool(user.voice_path),
        "session_token": session_token,
        "authentication_method": "PIN demo fallback",
    }


@app.post("/login")
def login(
    phone: str = Form(...),
    pin: str = Form(...),
    audio: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> dict:
    phone = phone.strip()
    if not PHONE_PATTERN.fullmatch(phone) or not re.fullmatch(r"[0-9]{4,6}", pin):
        raise HTTPException(status_code=422, detail="Enter a valid phone number and 4 to 6 digit PIN.")
    attempt_key = _attempt_key("login", phone)
    _require_attempt_available(db, attempt_key)
    user = db.scalar(select(User).where(User.phone == phone))
    if user is None or not _verify_pin(pin, user.pin_hash)[0]:
        db.rollback()
        _record_failed_attempt(db, attempt_key)
        raise HTTPException(status_code=401, detail="Phone number or PIN is incorrect.")

    payload = _read_voice_upload(audio)
    voice_profile_created = False
    if user.voice_path:
        registered_path = _registered_voice_path(user)
        try:
            voice_result = verify_voice(registered_path.read_bytes(), payload)
        except VoiceVerificationUnavailable as error:
            raise HTTPException(status_code=503, detail=str(error)) from error
        if not voice_result["verified"]:
            db.rollback()
            _record_failed_attempt(db, attempt_key)
            raise HTTPException(status_code=401, detail="Phone, PIN, or speaker verification failed.")
    else:
        try:
            user.voice_path = str(_save_voice_sample(user.id, payload))
        except VoiceVerificationUnavailable as error:
            raise HTTPException(status_code=503, detail=str(error)) from error
        db.commit()
        voice_profile_created = True

    _, needs_rehash = _verify_pin(pin, user.pin_hash)
    if needs_rehash:
        user.pin_hash = _pin_hash(pin)
        db.commit()
    _clear_failed_attempts(db, attempt_key)

    wallet = db.scalar(select(Wallet).where(Wallet.user_id == user.id))
    if wallet is None:
        raise HTTPException(status_code=409, detail="Wallet setup is incomplete.")
    session_token = _create_session_authorization(db, user.id)
    db.commit()
    return {
        "user_id": user.id,
        "name": user.name,
        "phone": user.phone,
        "balance": float(wallet.balance),
        "voice_registered": bool(user.voice_path),
        "voice_profile_created": voice_profile_created,
        "session_token": session_token,
    }


@app.post("/register-voice")
def register_voice(
    audio: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    user = current_user
    payload = _read_voice_upload(audio)
    old_voice_path = user.voice_path
    try:
        user.voice_path = str(_save_voice_sample(user.id, payload))
    except VoiceVerificationUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    db.commit()
    if old_voice_path:
        old_path = Path(old_voice_path)
        if not old_path.is_absolute():
            old_path = PROJECT_DIR / old_path
        if old_path != Path(user.voice_path) and old_path.parent == VOICE_DIR:
            old_path.unlink(missing_ok=True)
    return {"message": "Voice sample saved. Speaker verification is enabled."}


@app.post("/verify-voice")
def check_voice(
    audio: UploadFile = File(...),
    pin: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    attempt_key = _attempt_key("voice", str(current_user.id))
    _require_attempt_available(db, attempt_key)
    user = current_user
    if not user.voice_path:
        raise HTTPException(
            status_code=409,
            detail="Record your voice sample before voice verification.",
        )
    registered_path = _registered_voice_path(user)
    payload = _read_voice_upload(audio)
    pin_verified = False
    if pin is not None:
        payment_attempt_key = _attempt_key("payment", str(user.id))
        _require_attempt_available(db, payment_attempt_key)
        if not re.fullmatch(r"[0-9]{4,6}", pin) or not _verify_pin(
            pin,
            user.pin_hash,
        )[0]:
            db.rollback()
            _record_failed_attempt(db, payment_attempt_key)
            raise HTTPException(status_code=401, detail="Incorrect PIN.")
        _clear_failed_attempts(db, payment_attempt_key)
        pin_verified = True
    try:
        result = verify_voice(registered_path.read_bytes(), payload)
    except VoiceVerificationUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error

    if not result["verified"]:
        _record_failed_attempt(db, attempt_key)
        return {
            "verified": False,
            "message": "Voice did not match. Please try again in a quiet place.",
        }

    _clear_failed_attempts(db, attempt_key)
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + VOICE_TOKEN_LIFETIME
    db.add(
        VoiceAuthorization(
            token_hash=_token_digest(token),
            user_id=user.id,
            expires_at=expires_at,
            pin_verified=pin_verified,
        )
    )
    db.commit()
    message = (
        "PIN and voice verified. Complete the simulated payment within five minutes."
        if pin_verified
        else "Voice verified. Complete payment with your PIN within five minutes."
    )
    return {
        "verified": True,
        "message": message,
        "voice_token": token,
    }


@app.post("/add-beneficiary", status_code=201)
def add_beneficiary(
    data: BeneficiaryRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    recipient = _resolve_registered_user(db, data.name)
    if recipient is None:
        raise HTTPException(
            status_code=404,
            detail="Recipient account was not found. Register that user before adding them.",
        )
    beneficiary = Beneficiary(
        user_id=current_user.id,
        name=data.name.strip(),
        upi_id=data.upi_id.strip(),
        recipient_user_id=recipient.id,
    )
    db.add(beneficiary)
    db.commit()
    db.refresh(beneficiary)
    return {
        "message": "Beneficiary added.",
        "beneficiary": {
            "id": beneficiary.id,
            "name": beneficiary.name,
            "upi_id": beneficiary.upi_id,
            "recipient_user_id": beneficiary.recipient_user_id,
        },
    }



@app.get("/recipients")
def list_registered_recipients(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    people = db.scalars(
        select(User)
        .where(User.id != current_user.id)
        .order_by(User.name)
    ).all()
    return {
        "recipients": [
            {"id": person.id, "name": person.name, "phone": person.phone}
            for person in people
        ]
    }


@app.get("/beneficiaries")
def list_beneficiaries(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    people = db.scalars(
        select(Beneficiary)
        .where(Beneficiary.user_id == current_user.id)
        .order_by(Beneficiary.name)
    ).all()
    return {
        "beneficiaries": [
            {
                "id": person.id,
                "name": person.name,
                "upi_id": person.upi_id,
                "recipient_user_id": person.recipient_user_id,
            }
            for person in people
        ]
    }


@app.get("/match-recipient")
def match_recipient(
    name: Optional[str] = Query(default=None, min_length=1, max_length=100),
    phone: Optional[str] = Query(default=None, min_length=7, max_length=16),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    if phone is not None:
        phone = phone.strip()
        if name is not None or not PHONE_PATTERN.fullmatch(phone):
            raise HTTPException(
                status_code=422,
                detail="Provide either a recipient name or a valid registered phone number.",
            )
        recipient = db.scalar(select(User).where(User.phone == phone))
        if recipient is None:
            raise HTTPException(status_code=404, detail="No registered wallet uses that phone number.")
        if recipient.id == current_user.id:
            raise HTTPException(status_code=400, detail="You cannot send money to yourself.")
        return {
            "matches": [
                {
                    "id": recipient.id,
                    "name": recipient.name,
                    "phone": recipient.phone,
                    "upi_id": None,
                    "recipient_user_id": recipient.id,
                }
            ]
        }
    if name is None:
        raise HTTPException(
            status_code=422,
            detail="Provide a recipient name or registered phone number.",
        )
    people = db.scalars(
        select(Beneficiary).where(Beneficiary.user_id == current_user.id)
    ).all()
    beneficiaries = [
        {
            "id": person.id,
            "name": person.name,
            "upi_id": person.upi_id,
            "recipient_user_id": person.recipient_user_id,
        }
        for person in people
    ]
    return {"matches": find_matching_names(name.strip(), beneficiaries)}


def _transaction_result(
    db: Session,
    transaction: Transaction,
    sender_id: int,
) -> dict:
    sender_wallet = db.scalar(
        select(Wallet).where(Wallet.user_id == sender_id)
    )
    return {
        "status": transaction.status,
        "message": "Simulated payment completed successfully.",
        "transaction_id": transaction.id,
        "recipient": transaction.recipient,
        "amount": float(transaction.amount),
        "remaining_balance": float(sender_wallet.balance)
        if sender_wallet is not None
        else None,
    }


@app.post("/prepare-payment")
def prepare_payment(
    data: PreparePaymentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    payment_request = None
    if data.payment_request_id is not None:
        payment_request = db.scalar(
            select(IncomingPaymentRequest)
            .where(IncomingPaymentRequest.id == data.payment_request_id)
            .with_for_update()
        )
        if payment_request is None:
            raise HTTPException(status_code=404, detail="Payment request was not found.")
        if payment_request.payer_id != current_user.id:
            raise HTTPException(status_code=403, detail="This payment request is not addressed to you.")
        if payment_request.status != "PENDING":
            raise HTTPException(status_code=409, detail="This payment request is no longer pending.")
        if (
            payment_request.requester_id != data.recipient_user_id
            or payment_request.amount != data.amount.quantize(Decimal("0.01"))
        ):
            raise HTTPException(
                status_code=400,
                detail="The recipient and amount must match the payment request.",
            )
    confirmation_token = _prepare_payment(
        db,
        current_user,
        data.recipient_user_id,
        data.amount,
        data.payment_request_id,
    )
    recipient = db.get(User, data.recipient_user_id)
    db.commit()
    return {
        "confirmation_token": confirmation_token,
        "recipient": recipient.name,
        "amount": float(data.amount.quantize(Decimal("0.01"))),
        "expires_in_seconds": int(CONFIRMATION_TOKEN_LIFETIME.total_seconds()),
    }


@app.post("/confirm-payment")
def confirm_payment(
    data: ConfirmationRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    now = datetime.now(timezone.utc)
    confirmation = db.scalar(
        select(PendingConfirmation).where(
            PendingConfirmation.token_hash == _token_digest(data.confirmation_token),
            PendingConfirmation.user_id == current_user.id,
            PendingConfirmation.consumed_at.is_(None),
        )
    )
    if confirmation is None:
        raise HTTPException(status_code=401, detail="Payment confirmation was not found.")
    if confirmation.confirmed_at is not None:
        return {"confirmed": True, "message": "Payment was already confirmed."}
    if _as_utc(confirmation.expires_at) <= now:
        raise HTTPException(status_code=401, detail="Payment confirmation expired.")
    confirmation.confirmed_at = now
    db.commit()
    return {"confirmed": True, "message": "Payment details confirmed."}


@app.post("/voice-command")
def understand_voice_command(
    data: VoiceCommandRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    prediction = predict_intent(data.text)
    response = {
        "intent": prediction.intent,
        "confidence": round(prediction.confidence, 4),
        "sender": current_user.name,
        "transaction_type": None,
        "amount": None,
        "recipient": None,
        "sender_name": None,
        "requires_clarification": False,
        "confirmation_required": False,
        "confirmation_token": None,
        "action": "clarify",
    }
    if not prediction.is_confident:
        response["message"] = (
            "I am not confident about that command. Please repeat it clearly."
        )
        return response

    if prediction.intent == "check_balance":
        response["transaction_type"] = "balance"
        response["action"] = "check_balance"
        response["message"] = "Your wallet balance is ready."
        return response

    if prediction.intent == "transaction_history":
        response["transaction_type"] = "history"
        response["action"] = "transaction_history"
        response["message"] = "Your transaction history is ready."
        return response

    if prediction.intent == "receive_money":
        response["transaction_type"] = "incoming"
        response["sender_name"] = extract_sender(data.text)
        response["action"] = "receive_information"
        response["message"] = (
            "Receiving money happens automatically when another registered user "
            "completes a transfer. No transaction was executed."
        )
        return response

    amount = extract_amount(data.text)
    recipient_name = extract_recipient(data.text)
    response["amount"] = amount
    response["recipient"] = recipient_name
    response["transaction_type"] = "outgoing"
    if amount is None or amount <= 0:
        response["requires_clarification"] = True
        response["message"] = "Please repeat the amount in rupees."
        return response
    if recipient_name is None:
        response["requires_clarification"] = True
        response["message"] = "Please repeat the registered recipient's name."
        return response

    recipient = _resolve_registered_user(db, recipient_name)
    if recipient is None:
        response["requires_clarification"] = True
        response["message"] = (
            f"I could not find a registered account named {recipient_name}. "
            "Please repeat the recipient's name."
        )
        return response
    if recipient.id == current_user.id:
        response["action"] = "reject"
        response["message"] = "You cannot send money to yourself."
        return response

    confirmation_token = _create_pending_confirmation(
        db,
        current_user.id,
        recipient.id,
        Decimal(str(amount)),
    )
    db.commit()
    response.update(
        {
            "recipient": recipient.name,
            "recipient_user_id": recipient.id,
            "confirmation_required": True,
            "confirmation_token": confirmation_token,
            "action": "confirm_send",
            "message": (
                f"You are about to send {amount:g} rupees to {recipient.name}. "
                "Please confirm the payment."
            ),
        }
    )
    return response


@app.post("/pay")
def make_payment(
    data: PaymentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    now = datetime.now(timezone.utc)
    attempt_key = _attempt_key("payment", str(current_user.id))
    if data.pin is not None:
        if not re.fullmatch(r"[0-9]{4}", data.pin):
            raise HTTPException(status_code=422, detail="Enter your four digit PIN.")
        _require_attempt_available(db, attempt_key)
        if not _verify_pin(data.pin, current_user.pin_hash)[0]:
            db.rollback()
            _record_failed_attempt(db, attempt_key)
            raise HTTPException(status_code=401, detail="Incorrect PIN.")
    else:
        if not data.voice_token:
            raise HTTPException(status_code=401, detail="PIN authorization is required.")
        pin_authorization = db.scalar(
            select(VoiceAuthorization).where(
                VoiceAuthorization.token_hash == _token_digest(data.voice_token),
                VoiceAuthorization.user_id == current_user.id,
                VoiceAuthorization.pin_verified.is_(True),
            )
        )
        if pin_authorization is None:
            db.rollback()
            raise HTTPException(
                status_code=401,
                detail="Speak your PIN and verify your speaker before authorizing payment.",
            )
    db.rollback()

    amount = data.amount.quantize(Decimal("0.01"))
    failure_error = None
    existing_response = None
    confirmation = None
    try:
        with db.begin():
            confirmation = db.scalar(
                select(PendingConfirmation)
                .where(
                    PendingConfirmation.token_hash
                    == _token_digest(data.confirmation_token),
                    PendingConfirmation.user_id == current_user.id,
                )
                .with_for_update()
            )
            if confirmation is None:
                raise HTTPException(
                    status_code=401,
                    detail="Confirm the payment details before continuing.",
                )
            if confirmation.confirmed_at is None:
                raise HTTPException(
                    status_code=401,
                    detail="The payment details have not been confirmed.",
                )
            if _as_utc(confirmation.expires_at) <= now:
                raise HTTPException(
                    status_code=401,
                    detail="Payment confirmation expired.",
                )
            if confirmation.amount != amount:
                raise HTTPException(
                    status_code=400,
                    detail="The amount does not match the confirmed payment.",
                )

            existing = db.scalar(
                select(Transaction).where(
                    Transaction.idempotency_key == data.idempotency_key
                )
            )
            if existing is not None:
                if (
                    existing.sender_id != current_user.id
                    or existing.receiver_id is None
                    or existing.receiver_id != confirmation.recipient_id
                    or existing.amount != amount
                ):
                    raise HTTPException(
                        status_code=409,
                        detail="This transaction key was already used for different details.",
                    )
                if existing.status == "FAILED":
                    raise HTTPException(
                        status_code=400,
                        detail=existing.failure_reason or "The previous transfer failed.",
                    )
                existing_response = _transaction_result(db, existing, current_user.id)

            if existing_response is None:
                if confirmation.consumed_at is not None:
                    raise HTTPException(
                        status_code=401,
                        detail="This payment confirmation was already used.",
                    )

                recipient = db.scalar(
                    select(User)
                    .where(User.id == confirmation.recipient_id)
                    .with_for_update()
                )
                if recipient is None:
                    raise HTTPException(
                        status_code=404,
                        detail="Recipient account was not found.",
                    )
                if recipient.id == current_user.id:
                    raise HTTPException(
                        status_code=400,
                        detail="You cannot send money to yourself.",
                    )

                payment_request = None
                if confirmation.payment_request_id is not None:
                    payment_request = db.scalar(
                        select(IncomingPaymentRequest)
                        .where(
                            IncomingPaymentRequest.id == confirmation.payment_request_id
                        )
                        .with_for_update()
                    )
                    if payment_request is None:
                        raise HTTPException(
                            status_code=404,
                            detail="Payment request was not found.",
                        )
                    if (
                        payment_request.payer_id != current_user.id
                        or payment_request.requester_id != recipient.id
                        or payment_request.amount != amount
                        or payment_request.status != "PENDING"
                    ):
                        raise HTTPException(
                            status_code=409,
                            detail="This payment request is no longer payable.",
                        )

                authorization = None
                # A correct four-digit PIN is a complete authorization path for
                # this prototype. Voice authorization is checked only when the
                # request explicitly uses the voice-token path.
                if data.pin is None:
                    authorization = db.scalar(
                        select(VoiceAuthorization)
                        .where(
                            VoiceAuthorization.token_hash
                            == _token_digest(data.voice_token),
                            VoiceAuthorization.user_id == current_user.id,
                            VoiceAuthorization.consumed_at.is_(None),
                        )
                        .with_for_update()
                    )
                    if authorization is None:
                        raise HTTPException(
                            status_code=401,
                            detail="Verify your voice and PIN before making this payment.",
                        )
                    if _as_utc(authorization.expires_at) <= now:
                        raise HTTPException(
                            status_code=401,
                            detail="Voice verification expired.",
                        )
                    if not authorization.pin_verified:
                        raise HTTPException(
                            status_code=401,
                            detail="Voice authorization must include PIN verification.",
                        )

                wallets = db.scalars(
                    select(Wallet)
                    .where(
                        Wallet.user_id.in_([current_user.id, recipient.id])
                    )
                    .order_by(Wallet.user_id)
                    .with_for_update()
                ).all()
                wallet_by_user = {wallet.user_id: wallet for wallet in wallets}
                sender_wallet = wallet_by_user.get(current_user.id)
                recipient_wallet = wallet_by_user.get(recipient.id)
                if sender_wallet is None or recipient_wallet is None:
                    raise HTTPException(
                        status_code=409,
                        detail="A wallet setup is incomplete.",
                    )
                if sender_wallet.balance < amount:
                    db.add(
                        Transaction(
                            sender_id=current_user.id,
                            receiver_id=recipient.id,
                            recipient=recipient.name,
                            amount=amount,
                            status="FAILED",
                            failure_reason="Your simulated wallet has insufficient funds.",
                            idempotency_key=data.idempotency_key,
                        )
                    )
                    failure_error = HTTPException(
                        status_code=400,
                        detail="Your simulated wallet has insufficient funds.",
                    )
                else:
                    if authorization is not None:
                        authorization.consumed_at = now
                    confirmation.consumed_at = now
                    sender_wallet.balance -= amount
                    recipient_wallet.balance += amount
                    transaction = Transaction(
                        sender_id=current_user.id,
                        receiver_id=recipient.id,
                        recipient=recipient.name,
                        amount=amount,
                        status="SUCCESS",
                        idempotency_key=data.idempotency_key,
                    )
                    db.add(transaction)
                    db.flush()
                    if payment_request is not None:
                        payment_request.status = "COMPLETED"
                        payment_request.completed_at = now
                        payment_request.transaction_id = transaction.id
                    existing_response = _transaction_result(
                        db,
                        transaction,
                        current_user.id,
                    )
    except IntegrityError as error:
        db.rollback()
        existing = db.scalar(
            select(Transaction).where(
                Transaction.idempotency_key == data.idempotency_key
            )
        )
        if existing is None:
            raise HTTPException(
                status_code=409,
                detail="The transaction could not be saved.",
            ) from error
        if (
            existing.sender_id != current_user.id
            or existing.receiver_id is None
            or confirmation is None
            or existing.receiver_id != confirmation.recipient_id
            or existing.amount != amount
        ):
            raise HTTPException(
                status_code=409,
                detail="This transaction key was already used for different details.",
            ) from error
        existing_response = _transaction_result(db, existing, current_user.id)
    except HTTPException as error:
        db.rollback()
        raise error

    if failure_error is not None:
        raise failure_error
    _clear_failed_attempts(db, attempt_key)
    return existing_response


@app.get("/balance")
def check_balance(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    wallet = db.scalar(select(Wallet).where(Wallet.user_id == current_user.id))
    if wallet is None:
        raise HTTPException(status_code=404, detail="Wallet not found.")
    return {"balance": float(wallet.balance)}


@app.post("/verify-pin")
def verify_pin_for_balance(
    data: VerifyPinRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    """Prototype fallback when device biometrics are unavailable."""
    attempt_key = _attempt_key("balance-pin", str(current_user.id))
    _require_attempt_available(db, attempt_key)
    if not _verify_pin(data.pin, current_user.pin_hash)[0]:
        db.rollback()
        _record_failed_attempt(db, attempt_key)
        raise HTTPException(status_code=401, detail="Incorrect PIN.")
    _clear_failed_attempts(db, attempt_key)
    return {"verified": True, "message": "PIN verified. Balance access granted."}


@app.get("/transactions")
def transaction_history(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    transactions = db.scalars(
        select(Transaction)
        .where(
            or_(
                Transaction.sender_id == current_user.id,
                Transaction.receiver_id == current_user.id,
            )
        )
        .order_by(Transaction.created_at.desc(), Transaction.id.desc())
        .limit(50)
    ).all()
    user_ids = {
        user_id
        for item in transactions
        for user_id in (item.sender_id, item.receiver_id)
        if user_id is not None
    }
    users = db.scalars(select(User).where(User.id.in_(user_ids))).all()
    names = {user.id: user.name for user in users}
    phones = {user.id: user.phone for user in users}
    return {
        "transactions": [
            {
                "id": item.id,
                "transaction_id": item.id,
                "sender_name": names.get(item.sender_id, "Unknown user"),
                "sender_phone": phones.get(item.sender_id),
                "receiver_name": names.get(item.receiver_id, item.recipient),
                "receiver_phone": phones.get(item.receiver_id),
                "recipient": item.recipient,
                "amount": float(item.amount),
                "status": item.status,
                "failure_reason": item.failure_reason,
                "transaction_type": "incoming"
                if item.receiver_id == current_user.id
                else "outgoing",
                "created_at": item.created_at.isoformat() if item.created_at else None,
            }
            for item in transactions
        ]
    }


@app.post("/payment-requests", status_code=201)
def create_payment_request(
    data: CreatePaymentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    payer = db.scalar(select(User).where(User.phone == data.payer_phone))
    if payer is None:
        raise HTTPException(
            status_code=404,
            detail="No registered wallet uses that phone number.",
        )
    if payer.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot request money from yourself.")
    payment_request = IncomingPaymentRequest(
        requester_id=current_user.id,
        payer_id=payer.id,
        amount=data.amount.quantize(Decimal("0.01")),
    )
    db.add(payment_request)
    db.commit()
    db.refresh(payment_request)
    return {
        "payment_request": _payment_request_response(
            db,
            payment_request,
            current_user.id,
        )
    }


@app.get("/payment-requests")
def list_payment_requests(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    requests = db.scalars(
        select(IncomingPaymentRequest)
        .where(
            or_(
                IncomingPaymentRequest.requester_id == current_user.id,
                IncomingPaymentRequest.payer_id == current_user.id,
            )
        )
        .order_by(
            IncomingPaymentRequest.created_at.desc(),
            IncomingPaymentRequest.id.desc(),
        )
        .limit(50)
    ).all()
    return {
        "payment_requests": [
            _payment_request_response(db, item, current_user.id)
            for item in requests
        ]
    }


def _payment_request_response(
    db: Session,
    payment_request: IncomingPaymentRequest,
    current_user_id: int,
) -> dict:
    requester = _get_user(db, payment_request.requester_id)
    payer = _get_user(db, payment_request.payer_id)
    return {
        "id": payment_request.id,
        "requester_id": requester.id,
        "requester_name": requester.name,
        "requester_phone": requester.phone,
        "payer_id": payer.id,
        "payer_name": payer.name,
        "payer_phone": payer.phone,
        "amount": float(payment_request.amount),
        "status": payment_request.status,
        "role": "incoming" if payment_request.payer_id == current_user_id else "outgoing",
        "created_at": payment_request.created_at.isoformat(),
        "completed_at": payment_request.completed_at.isoformat()
        if payment_request.completed_at
        else None,
        "transaction_id": payment_request.transaction_id,
    }
