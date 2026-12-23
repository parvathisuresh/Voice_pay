import hashlib
import io
import os
import sys
import tempfile
import unittest
import wave
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from cryptography.fernet import Fernet


PROJECT_DIR = Path(__file__).resolve().parents[1]
TEST_DATA = tempfile.TemporaryDirectory(prefix="voicepay-tests-")
DATABASE_FILE = Path(TEST_DATA.name) / "tests.db"
os.environ["DATABASE_URL"] = f"sqlite:///{DATABASE_FILE.as_posix()}"
os.environ["VOICE_ENCRYPTION_KEY"] = Fernet.generate_key().decode("ascii")
sys.path.insert(0, str(PROJECT_DIR))

import main
from fastapi.testclient import TestClient
from intent_classifier import evaluate_intent_model, predict_intent
from voice_auth import decrypt_voice_sample, load_audio


def wav_sample() -> bytes:
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(b"\x00\x00" * 16000)
    return output.getvalue()


class VoicePayApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        main.VOICE_DIR = Path(TEST_DATA.name) / "voice_data"
        cls.client_context = TestClient(main.app)
        cls.client = cls.client_context.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client_context.__exit__(None, None, None)
        main.engine.dispose()
        TEST_DATA.cleanup()

    def setUp(self):
        main.Base.metadata.drop_all(bind=main.engine)
        main.Base.metadata.create_all(bind=main.engine)

    def auth_headers(self, session_token):
        return {"Authorization": f"Bearer {session_token}"}

    def create_user(
        self,
        name="Asha",
        phone="+919876543210",
        pin="1234",
    ):
        response = self.client.post(
            "/register",
            json={"name": name, "phone": phone, "pin": pin},
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def enroll_voice(self, session_token):
        response = self.client.post(
            "/register-voice",
            headers=self.auth_headers(session_token),
            files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
        )
        self.assertEqual(response.status_code, 200, response.text)

    def login(self, phone="+919876543210", pin="1234"):
        with patch("main.verify_voice", return_value={"verified": True, "score": 0.9}):
            return self.client.post(
                "/login",
                data={"phone": phone, "pin": pin},
                files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
            )

    def verify_voice(self, session_token, pin=None):
        data = {"pin": pin} if pin is not None else None
        with patch("main.verify_voice", return_value={"verified": True, "score": 0.9}):
            response = self.client.post(
                "/verify-voice",
                headers=self.auth_headers(session_token),
                data=data,
                files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
            )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["voice_token"]

    def add_beneficiary(self, session_token, name, upi_id):
        response = self.client.post(
            "/add-beneficiary",
            headers=self.auth_headers(session_token),
            json={"name": name, "upi_id": upi_id},
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["beneficiary"]

    def prepare_payment(
        self,
        session_token,
        recipient_user_id,
        amount,
        payment_request_id=None,
    ):
        payload = {
            "recipient_user_id": recipient_user_id,
            "amount": str(amount),
        }
        if payment_request_id is not None:
            payload["payment_request_id"] = payment_request_id
        response = self.client.post(
            "/prepare-payment",
            headers=self.auth_headers(session_token),
            json=payload,
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["confirmation_token"]

    def confirm_payment(self, session_token, confirmation_token):
        response = self.client.post(
            "/confirm-payment",
            headers=self.auth_headers(session_token),
            json={"confirmation_token": confirmation_token},
        )
        self.assertEqual(response.status_code, 200, response.text)

    def set_balance(self, user_id, balance):
        with main.SessionLocal() as db:
            wallet = db.scalar(
                main.select(main.Wallet).where(main.Wallet.user_id == user_id)
            )
            wallet.balance = Decimal(str(balance))
            db.commit()

    def execute_payment(
        self,
        session_token,
        confirmation_token,
        voice_token,
        amount,
        idempotency_key,
        pin="1234",
    ):
        return self.client.post(
            "/pay",
            headers=self.auth_headers(session_token),
            json={
                "amount": str(amount),
                **({"pin": pin} if pin is not None else {}),
                "voice_token": voice_token,
                "confirmation_token": confirmation_token,
                "idempotency_key": idempotency_key,
            },
        )

    def test_registration_login_and_pin_hashing(self):
        registration = self.create_user()
        with main.SessionLocal() as db:
            user = db.get(main.User, registration["user_id"])
            self.assertTrue(user.pin_hash.startswith("scrypt$"))
            self.assertNotEqual(user.pin_hash, "1234")

        main.engine.dispose()
        login = self.login()
        self.assertEqual(login.status_code, 200, login.text)
        self.assertEqual(login.json()["balance"], 5000.0)
        balance = self.client.get(
            "/balance",
            headers=self.auth_headers(login.json()["session_token"]),
        )
        self.assertEqual(balance.json()["balance"], 5000.0)
        bad_login = self.login(pin="0000")
        self.assertEqual(bad_login.status_code, 401)

    def test_duplicate_and_invalid_registration_are_rejected(self):
        self.create_user()
        duplicate = self.client.post(
            "/register",
            json={"name": "Duplicate", "phone": "+919876543210", "pin": "1234"},
        )
        self.assertEqual(duplicate.status_code, 409)

        invalid_phone = self.client.post(
            "/register",
            json={"name": "Invalid", "phone": "not-a-phone", "pin": "1234"},
        )
        self.assertEqual(invalid_phone.status_code, 422)

        invalid_pin = self.client.post(
            "/register",
            json={"name": "Invalid", "phone": "+919876543212", "pin": "12ab"},
        )
        self.assertEqual(invalid_pin.status_code, 422)

    def test_existing_wallet_without_voice_profile_enrolls_on_first_sign_in(self):
        self.create_user()
        response = self.login()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["voice_profile_created"])
        with main.SessionLocal() as db:
            path = Path(db.get(main.User, response.json()["user_id"]).voice_path)
        self.assertEqual(path.suffix, ".enc")
        self.assertFalse(path.read_bytes().startswith(b"RIFF"))

    def test_login_rejects_a_speaker_mismatch(self):
        registration = self.create_user()
        self.enroll_voice(registration["session_token"])
        with patch("main.verify_voice", return_value={"verified": False, "score": 0.1}):
            response = self.client.post(
                "/login",
                data={"phone": "+919876543210", "pin": "1234"},
                files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
            )
        self.assertEqual(response.status_code, 401)

    def test_legacy_plaintext_pin_is_upgraded_on_login(self):
        registration = self.create_user()
        self.enroll_voice(registration["session_token"])
        with main.SessionLocal() as db:
            user = db.get(main.User, registration["user_id"])
            user.pin_hash = "2468"
            db.commit()

        response = self.login(pin="2468")
        self.assertEqual(response.status_code, 200, response.text)
        with main.SessionLocal() as db:
            user = db.get(main.User, registration["user_id"])
            self.assertTrue(user.pin_hash.startswith("scrypt$"))

    def test_login_locks_out_after_repeated_incorrect_pin_attempts(self):
        self.create_user()
        for _ in range(main.AUTH_MAX_ATTEMPTS):
            response = self.login(pin="0000")
            self.assertEqual(response.status_code, 401)
        locked = self.login(pin="1234")
        self.assertEqual(locked.status_code, 429)

    def test_voice_verification_locks_out_after_repeated_mismatches(self):
        registration = self.create_user()
        self.enroll_voice(registration["session_token"])
        for _ in range(main.AUTH_MAX_ATTEMPTS):
            with patch("main.verify_voice", return_value={"verified": False, "score": 0.1}):
                response = self.client.post(
                    "/verify-voice",
                    headers=self.auth_headers(registration["session_token"]),
                    files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
                )
            self.assertEqual(response.status_code, 200)
            self.assertFalse(response.json()["verified"])
        locked = self.client.post(
            "/verify-voice",
            headers=self.auth_headers(registration["session_token"]),
            files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
        )
        self.assertEqual(locked.status_code, 429)

    def test_pbkdf2_pin_is_upgraded_after_successful_voice_login(self):
        registration = self.create_user()
        self.enroll_voice(registration["session_token"])
        salt = b"voicepay-legacy-salt"
        digest = hashlib.pbkdf2_hmac("sha256", b"1234", salt, 600_000)
        with main.SessionLocal() as db:
            user = db.get(main.User, registration["user_id"])
            user.pin_hash = f"pbkdf2_sha256$600000${salt.hex()}${digest.hex()}"
            db.commit()

        response = self.login()
        self.assertEqual(response.status_code, 200, response.text)
        with main.SessionLocal() as db:
            self.assertTrue(
                db.get(main.User, registration["user_id"]).pin_hash.startswith("scrypt$")
            )

    def test_atomic_wallet_transfer_and_replay_protection(self):
        sender = self.create_user()
        receiver = self.create_user(
            name="Maya",
            phone="+919876543211",
        )
        self.set_balance(receiver["user_id"], 2000)
        self.enroll_voice(sender["session_token"])
        self.add_beneficiary(sender["session_token"], "Maya", "maya@bank")
        confirmation = self.prepare_payment(
            sender["session_token"],
            receiver["user_id"],
            "125.50",
        )
        self.confirm_payment(sender["session_token"], confirmation)
        voice_token = self.verify_voice(sender["session_token"])
        idempotency_key = f"idem-{uuid4().hex}"

        success = self.execute_payment(
            sender["session_token"],
            confirmation,
            voice_token,
            "125.50",
            idempotency_key,
        )
        self.assertEqual(success.status_code, 200, success.text)
        self.assertEqual(success.json()["amount"], 125.5)
        self.assertEqual(success.json()["remaining_balance"], 4874.5)

        replay = self.execute_payment(
            sender["session_token"],
            confirmation,
            voice_token,
            "125.50",
            idempotency_key,
        )
        self.assertEqual(replay.status_code, 200, replay.text)
        sender_balance = self.client.get(
            "/balance",
            headers=self.auth_headers(sender["session_token"]),
        )
        receiver_balance = self.client.get(
            "/balance",
            headers=self.auth_headers(receiver["session_token"]),
        )
        self.assertEqual(sender_balance.json()["balance"], 4874.5)
        self.assertEqual(receiver_balance.json()["balance"], 2125.5)

        sender_history = self.client.get(
            "/transactions",
            headers=self.auth_headers(sender["session_token"]),
        )
        receiver_history = self.client.get(
            "/transactions",
            headers=self.auth_headers(receiver["session_token"]),
        )
        self.assertEqual(sender_history.json()["transactions"][0]["transaction_type"], "outgoing")
        self.assertEqual(receiver_history.json()["transactions"][0]["transaction_type"], "incoming")
        self.assertEqual(receiver_history.json()["transactions"][0]["sender_name"], "Asha")

    def test_phone_lookup_and_payment_request_lifecycle(self):
        requester = self.create_user(
            name="Maya",
            phone="+919876543211",
        )
        payer = self.create_user(
            name="Asha",
            phone="+919876543210",
        )

        unauthenticated = self.client.get("/payment-requests")
        self.assertEqual(unauthenticated.status_code, 401)

        lookup = self.client.get(
            "/match-recipient",
            headers=self.auth_headers(payer["session_token"]),
            params={"phone": requester["phone"]},
        )
        self.assertEqual(lookup.status_code, 200, lookup.text)
        self.assertEqual(lookup.json()["matches"][0]["name"], requester["name"])
        self.assertEqual(
            lookup.json()["matches"][0]["recipient_user_id"],
            requester["user_id"],
        )

        created = self.client.post(
            "/payment-requests",
            headers=self.auth_headers(requester["session_token"]),
            json={"payer_phone": payer["phone"], "amount": "125.50"},
        )
        self.assertEqual(created.status_code, 201, created.text)
        request_id = created.json()["payment_request"]["id"]
        self.assertEqual(created.json()["payment_request"]["status"], "PENDING")

        requester_requests = self.client.get(
            "/payment-requests",
            headers=self.auth_headers(requester["session_token"]),
        ).json()["payment_requests"]
        payer_requests = self.client.get(
            "/payment-requests",
            headers=self.auth_headers(payer["session_token"]),
        ).json()["payment_requests"]
        self.assertEqual(requester_requests[0]["role"], "outgoing")
        self.assertEqual(payer_requests[0]["role"], "incoming")
        self.assertEqual(payer_requests[0]["requester_phone"], requester["phone"])

        wrong_payer = self.client.post(
            "/prepare-payment",
            headers=self.auth_headers(requester["session_token"]),
            json={
                "recipient_user_id": payer["user_id"],
                "amount": "125.50",
                "payment_request_id": request_id,
            },
        )
        self.assertEqual(wrong_payer.status_code, 403)

        wrong_amount = self.client.post(
            "/prepare-payment",
            headers=self.auth_headers(payer["session_token"]),
            json={
                "recipient_user_id": requester["user_id"],
                "amount": "125",
                "payment_request_id": request_id,
            },
        )
        self.assertEqual(wrong_amount.status_code, 400)

        confirmation = self.prepare_payment(
            payer["session_token"],
            requester["user_id"],
            "125.50",
            request_id,
        )
        self.confirm_payment(payer["session_token"], confirmation)
        self.enroll_voice(payer["session_token"])
        voice_token_without_pin = self.verify_voice(payer["session_token"])
        missing_pin = self.execute_payment(
            payer["session_token"],
            confirmation,
            voice_token_without_pin,
            "125.50",
            f"idem-{uuid4().hex}",
            pin=None,
        )
        self.assertEqual(missing_pin.status_code, 401)

        voice_token = self.verify_voice(payer["session_token"], pin="1234")
        success = self.execute_payment(
            payer["session_token"],
            confirmation,
            voice_token,
            "125.50",
            f"idem-{uuid4().hex}",
            pin=None,
        )
        self.assertEqual(success.status_code, 200, success.text)
        self.assertTrue(success.json()["transaction_id"])

        completed = self.client.get(
            "/payment-requests",
            headers=self.auth_headers(requester["session_token"]),
        ).json()["payment_requests"][0]
        self.assertEqual(completed["status"], "COMPLETED")
        self.assertEqual(completed["transaction_id"], success.json()["transaction_id"])

        history = self.client.get(
            "/transactions",
            headers=self.auth_headers(requester["session_token"]),
        ).json()["transactions"][0]
        self.assertEqual(history["transaction_id"], success.json()["transaction_id"])
        self.assertEqual(history["sender_phone"], payer["phone"])
        self.assertEqual(history["receiver_phone"], requester["phone"])

        already_paid = self.client.post(
            "/prepare-payment",
            headers=self.auth_headers(payer["session_token"]),
            json={
                "recipient_user_id": requester["user_id"],
                "amount": "125.50",
                "payment_request_id": request_id,
            },
        )
        self.assertEqual(already_paid.status_code, 409)

    def test_insufficient_funds_records_failed_transaction(self):
        sender = self.create_user()
        receiver = self.create_user(name="Maya", phone="+919876543211")
        self.set_balance(sender["user_id"], 100)
        self.enroll_voice(sender["session_token"])
        self.add_beneficiary(sender["session_token"], "Maya", "maya@bank")
        confirmation = self.prepare_payment(
            sender["session_token"],
            receiver["user_id"],
            "200",
        )
        self.confirm_payment(sender["session_token"], confirmation)
        voice_token = self.verify_voice(sender["session_token"])
        response = self.execute_payment(
            sender["session_token"],
            confirmation,
            voice_token,
            "200",
            f"idem-{uuid4().hex}",
        )
        self.assertEqual(response.status_code, 400)
        history = self.client.get(
            "/transactions",
            headers=self.auth_headers(sender["session_token"]),
        )
        transaction = history.json()["transactions"][0]
        self.assertEqual(transaction["status"], "FAILED")
        self.assertIn("insufficient", transaction["failure_reason"].lower())
        balance = self.client.get(
            "/balance",
            headers=self.auth_headers(sender["session_token"]),
        )
        self.assertEqual(balance.json()["balance"], 100.0)

    def test_ai_voice_command_parses_without_executing(self):
        sender = self.create_user()
        receiver = self.create_user(name="Anjali", phone="+919876543211")
        response = self.client.post(
            "/voice-command",
            headers=self.auth_headers(sender["session_token"]),
            json={"text": "Send 500 rupees to Anjali."},
        )
        self.assertEqual(response.status_code, 200, response.text)
        parsed = response.json()
        self.assertEqual(parsed["intent"], "send_money")
        self.assertEqual(parsed["amount"], 500.0)
        self.assertEqual(parsed["recipient"], "Anjali")
        self.assertEqual(parsed["sender"], "Asha")
        self.assertTrue(parsed["confirmation_token"])
        self.assertEqual(
            self.client.get(
                "/transactions",
                headers=self.auth_headers(sender["session_token"]),
            ).json()["transactions"],
            [],
        )

        receive = self.client.post(
            "/voice-command",
            headers=self.auth_headers(receiver["session_token"]),
            json={"text": "Receive 500 rupees from Anjali."},
        )
        self.assertEqual(receive.json()["intent"], "receive_money")
        self.assertEqual(receive.json()["action"], "receive_information")
        self.assertIsNone(receive.json()["confirmation_token"])

        balance = self.client.post(
            "/voice-command",
            headers=self.auth_headers(sender["session_token"]),
            json={"text": "Check my wallet balance."},
        )
        self.assertEqual(balance.json()["intent"], "check_balance")
        self.assertEqual(balance.json()["action"], "check_balance")
        history = self.client.post(
            "/voice-command",
            headers=self.auth_headers(sender["session_token"]),
            json={"text": "Show my recent transactions."},
        )
        self.assertEqual(history.json()["intent"], "transaction_history")
        self.assertEqual(history.json()["action"], "transaction_history")

    def test_voice_command_clarifies_missing_unknown_self_and_unclear(self):
        sender = self.create_user()
        self.create_user(name="Anjali", phone="+919876543211")
        commands = [
            ("send rupees to Anjali", "send_money", True),
            ("send 500 rupees to Nobody", "send_money", True),
            ("send 500 rupees to Asha", "send_money", False),
            ("banana", "unclear", False),
        ]
        for text, intent, clarification in commands:
            response = self.client.post(
                "/voice-command",
                headers=self.auth_headers(sender["session_token"]),
                json={"text": text},
            )
            self.assertEqual(response.json()["intent"], intent)
            if clarification:
                self.assertTrue(response.json()["requires_clarification"])
            if text.startswith("send 500 rupees to Asha"):
                self.assertEqual(response.json()["action"], "reject")
            if text == "banana":
                self.assertFalse(response.json()["confidence"] >= 0.55)

    def test_payment_locks_out_after_repeated_incorrect_pin_attempts(self):
        sender = self.create_user()
        receiver = self.create_user(name="Maya", phone="+919876543211")
        confirmation = self.prepare_payment(
            sender["session_token"],
            receiver["user_id"],
            "1",
        )
        self.confirm_payment(sender["session_token"], confirmation)
        payment = {
            "amount": "1",
            "pin": "0000",
            "voice_token": "x" * 32,
            "confirmation_token": confirmation,
            "idempotency_key": f"idem-{uuid4().hex}",
        }
        for _ in range(main.AUTH_MAX_ATTEMPTS):
            response = self.client.post(
                "/pay",
                headers=self.auth_headers(sender["session_token"]),
                json=payment,
            )
            self.assertEqual(response.status_code, 401)
        locked = self.client.post(
            "/pay",
            headers=self.auth_headers(sender["session_token"]),
            json={**payment, "pin": "1234"},
        )
        self.assertEqual(locked.status_code, 429)

    def test_invalid_beneficiary_audio_and_payment_amount_are_rejected(self):
        registration = self.create_user()
        invalid_audio = self.client.post(
            "/register-voice",
            headers=self.auth_headers(registration["session_token"]),
            files={"audio": ("sample.wav", b"not a wav file", "audio/wav")},
        )
        self.assertEqual(invalid_audio.status_code, 400)
        with patch.dict(os.environ, {"VOICE_ENCRYPTION_KEY": ""}):
            unencrypted_audio = self.client.post(
                "/register-voice",
                headers=self.auth_headers(registration["session_token"]),
                files={"audio": ("sample.wav", wav_sample(), "audio/wav")},
            )
        self.assertEqual(unencrypted_audio.status_code, 503)

        invalid_beneficiary = self.client.post(
            "/add-beneficiary",
            headers=self.auth_headers(registration["session_token"]),
            json={"name": "Bad", "upi_id": "not-an-upi"},
        )
        self.assertEqual(invalid_beneficiary.status_code, 422)
        unknown_account = self.client.post(
            "/add-beneficiary",
            headers=self.auth_headers(registration["session_token"]),
            json={"name": "Nobody", "upi_id": "nobody@bank"},
        )
        self.assertEqual(unknown_account.status_code, 404)

        invalid_payment = self.client.post(
            "/pay",
            headers=self.auth_headers(registration["session_token"]),
            json={
                "amount": "-1",
                "pin": "1234",
                "voice_token": "x" * 32,
                "confirmation_token": "x" * 32,
                "idempotency_key": f"idem-{uuid4().hex}",
            },
        )
        self.assertEqual(invalid_payment.status_code, 422)

    def test_health_match_recipient_and_frontend(self):
        sender = self.create_user()
        self.create_user(name="Maya", phone="+919876543211")
        self.add_beneficiary(sender["session_token"], "Maya", "maya@bank")
        beneficiaries = self.client.get(
            "/beneficiaries",
            headers=self.auth_headers(sender["session_token"]),
        )
        self.assertEqual(beneficiaries.json()["beneficiaries"][0]["name"], "Maya")
        matches = self.client.get(
            "/match-recipient",
            headers=self.auth_headers(sender["session_token"]),
            params={"name": "Maya"},
        )
        self.assertEqual(matches.json()["matches"][0]["name"], "Maya")
        self.assertEqual(self.client.get("/health").json()["payments"], "simulated")

        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn("SIMULATED WALLET", page.text)
        self.assertEqual(self.client.get("/static/app.js").status_code, 200)
        self.assertEqual(self.client.get("/static/styles.css").status_code, 200)
        app_js = self.client.get("/static/app.js").text
        self.assertIn('request("/register", jsonOptions({', app_js)
        self.assertIn("session_token: result.session_token", app_js)
        self.assertIn('request("/login", { method: "POST", body: form })', app_js)

    def test_intent_model_evaluation_and_low_confidence(self):
        evaluation = evaluate_intent_model()
        self.assertGreaterEqual(evaluation["accuracy"], 0.85)
        self.assertEqual(predict_intent("Send 500 rupees to Anjali").intent, "send_money")
        self.assertEqual(predict_intent("Check my wallet balance").intent, "check_balance")
        self.assertEqual(predict_intent("Show my recent transactions").intent, "transaction_history")
        self.assertEqual(predict_intent("banana").intent, "unclear")

    def test_voice_sample_is_encrypted(self):
        registration = self.create_user()
        audio = wav_sample()
        response = self.client.post(
            "/register-voice",
            headers=self.auth_headers(registration["session_token"]),
            files={"audio": ("sample.wav", audio, "audio/wav")},
        )
        self.assertEqual(response.status_code, 200, response.text)
        with main.SessionLocal() as db:
            voice_path = Path(db.get(main.User, registration["user_id"]).voice_path)
        self.assertEqual(voice_path.suffix, ".enc")
        self.assertFalse(voice_path.read_bytes().startswith(b"RIFF"))
        decrypted = decrypt_voice_sample(voice_path.read_bytes())
        self.assertEqual(decrypted, audio)
        self.assertEqual(tuple(load_audio(decrypted).shape), (1, 16000))


if __name__ == "__main__":
    unittest.main()
