import io
import os

import torch
import torchaudio
from cryptography.fernet import Fernet, InvalidToken

from speechbrain.inference.speaker import SpeakerRecognition

MODEL = None


class VoiceVerificationUnavailable(RuntimeError):
    pass


def _fernet():
    key = os.getenv("VOICE_ENCRYPTION_KEY")
    if not key:
        raise VoiceVerificationUnavailable(
            "Voice encryption is not configured. Set VOICE_ENCRYPTION_KEY before "
            "enrolling a voice sample."
        )
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, UnicodeEncodeError) as error:
        raise VoiceVerificationUnavailable(
            "VOICE_ENCRYPTION_KEY is invalid. Generate a new Fernet key and update it."
        ) from error


def encrypt_voice_sample(audio: bytes) -> bytes:
    return _fernet().encrypt(audio)


def decrypt_voice_sample(encrypted_audio: bytes) -> bytes:
    try:
        return _fernet().decrypt(encrypted_audio)
    except InvalidToken as error:
        raise VoiceVerificationUnavailable(
            "The voice sample could not be decrypted. Check that the configured "
            "VOICE_ENCRYPTION_KEY matches the key used during enrollment."
        ) from error


def _load_model():
    global MODEL
    if MODEL is None:
        try:
            MODEL = SpeakerRecognition.from_hparams(
                source="speechbrain/spkrec-ecapa-voxceleb",
                savedir="pretrained_models/ecapa",
            )
        except (ImportError, OSError, RuntimeError) as error:
            raise VoiceVerificationUnavailable(
                "Speaker verification could not load its model. Check the server's "
                "internet access and SpeechBrain model setup, then try again."
            ) from error
    return MODEL


def load_audio(audio):
    signal, sample_rate = torchaudio.load(io.BytesIO(audio))

    if signal.shape[0] > 1:
        signal = signal.mean(dim=0, keepdim=True)

    if sample_rate != 16000:
        resampler = torchaudio.transforms.Resample(
            orig_freq=sample_rate,
            new_freq=16000
        )
        signal = resampler(signal)

    return signal


def verify_voice(registered_audio, current_audio):
    registered = load_audio(decrypt_voice_sample(registered_audio))
    current = load_audio(current_audio)

    with torch.no_grad():
        score, prediction = _load_model().verify_batch(
            registered,
            current,
        )

    similarity_score = float(score.item())

    return {
        "verified": bool(prediction.item()),
        "score": similarity_score
    }