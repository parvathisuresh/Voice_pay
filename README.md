
# VoicePay accessible payment prototype

VoicePay is a local learning prototype for voice-assisted, simulated payments. It does not connect to a bank, real UPI account, or payment network. A payment requires review of the recipient and amount, a verified speaker sample, and the user's PIN.

## Run on Windows in VS Code

Open the project folder in VS Code, then open a PowerShell terminal in the project root. For this simulated prototype, use the existing virtual environment and local SQLite database. The checked-in frontend is served by FastAPI on the same origin; **there is no separate frontend server to start**, and browser API requests use same-origin relative URLs.

```powershell
.\backend\venv\Scripts\Activate.ps1
$env:DATABASE_URL = "sqlite:///./voicepay.db"
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>. If you need a separate terminal for tests, run:

```powershell
.\backend\venv\Scripts\Activate.ps1
python -m unittest discover -s tests -v
```

## Voice-first access

The interface presents one screen at a time: welcome, registration, voice PIN setup, sign in, speaker verification, dashboard, send money, recipient selection, payment confirmation, payment success, transaction history, settings, and help. The inspected workspace contains a static browser frontend served by FastAPI; there is no Flutter/Dart source tree to modify. After sign-in, the dashboard shows the live wallet balance, voice-command controls, recent transactions, and shortcuts backed by the existing API. Buttons and voice commands navigate between screens. Start Voice Assistance accepts “Create wallet”, “Sign in”, or “Help”; the wallet voice control accepts send-money, balance, transaction-history, receive-information, settings, and sign-out commands. “Cancel” stops an active voice interaction. The header displays the current Idle, Listening, Processing, or Speaking phase.

The welcome screen and header provide prominent Start Voice Assistance buttons. Registration and sign-in also include direct voice setup buttons. VoicePay asks the user to speak a 4–6 digit PIN; it does not read the recognized digits back, display them, log them, or record the PIN audio. The PIN transcript is sent over the API for authentication and is stored only as a salted scrypt hash. Five incorrect PIN or speaker attempts lock the associated login, payment, or voice-verification flow for 15 minutes. Legacy plaintext PIN values are rehashed at startup; older PBKDF2 hashes are upgraded to scrypt after successful login.

An existing wallet that has no speaker profile can still sign in: after a correct PIN, that first sign-in records an encrypted speaker sample from the separate spoken challenge. Subsequent sign-ins verify against that stored profile. New registrations can create the profile from the speaker-verification screen.

Browser speech recognition requires a supported browser and microphone permission. If microphone access is blocked, allow it in the browser's site settings and the device's microphone privacy settings, then retry. The browser/provider may process speech outside VoicePay. VoicePay also uses a short, randomized spoken phrase for speaker enrollment and verification; the separate speaker recording does not include the spoken PIN. Female-named English voices are selected when available, subject to the voices exposed by the browser/operating system.

The randomized phrase is only a client-side challenge and is not independently checked against the uploaded recording by the server. It can deter a simple fixed recording in the normal interface, but it does **not** make this implementation secure against replay or synthetic-voice attacks. The existing ECAPA model is speaker similarity, not liveness or anti-spoof detection. Device-bound WebAuthn/passkey authentication is also not implemented. Do not connect this prototype to real payments until server-verified anti-spoofing and device-bound authentication have been implemented and independently tested.

This project already has a local `env` file with a PostgreSQL URL. That PostgreSQL server must be running at the configured address for PostgreSQL-backed startup. In the inspected environment, nothing was listening on `localhost:5432`, and Uvicorn exited during startup. The `DATABASE_URL` command above overrides that unavailable database for this demo process only; it does not change or replace the PostgreSQL configuration or its data. Each new terminal must set the SQLite URL again before starting VoicePay.

The local, git-ignored `env` file must contain a persistent `VOICE_ENCRYPTION_KEY` for encrypted voice enrollment. A local key has been generated in the ignored `env` file for this workspace. To create or rotate a key yourself:

```powershell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Keep the key private and persistent; do not commit it. Interactive API documentation is at <http://127.0.0.1:8000/docs>. Grant microphone access when asked; voice recording works on localhost in a supported browser. Speech-to-text commands work best in current Chrome or Edge. If browser speech recognition is unavailable, the accessible form controls remain usable.

The existing environment at `backend\venv` can also be selected as the VS Code Python interpreter if it is still installed. For a fresh setup, use the `.venv` commands above and select `.venv\Scripts\python.exe` in VS Code.

Run the API and simulated-payment tests with:

```powershell
python -m unittest discover -s tests -v
```

## Voice verification setup

The first speaker-verification request downloads the SpeechBrain ECAPA model. The server needs internet access for that first download; subsequent runs use the local model cache. Voice samples are encrypted before being written to `voice_data`. Set the same `VOICE_ENCRYPTION_KEY` on every run and back it up securely. If no key is configured, voice enrollment returns an explicit configuration error rather than saving unencrypted audio.

Legacy plaintext PIN values are rehashed to salted scrypt hashes during startup, and PBKDF2 hashes are upgraded after successful login. Legacy plaintext voice files in `voice_data` are encrypted during startup when a valid key is configured; if one exists but no key is set, startup stops rather than continuing to use plaintext biometric data. Keep a backup until the migration is verified.

## AI and wallet workflow

The server trains a scikit-learn TF-IDF and Logistic Regression classifier for `send_money`, `receive_money`, `check_balance`, and `transaction_history`. The model only interprets text. Low-confidence commands are rejected for clarification, and entity extraction does not execute a transaction.

For a send command, the server resolves a registered recipient account and creates a short-lived confirmation token. The user must explicitly confirm the details, speak a PIN, verify the speaker, and submit a unique idempotency key. The server independently validates the confirmation, voice authorization, sender, recipient, amount, and available balance. A PostgreSQL transaction locks both wallets and atomically debits and credits them. Duplicate idempotency keys return the existing result instead of executing the transfer twice.

The `receive_money` intent is informational only. A receiver's wallet is credited only when another registered user completes a send transfer. Incoming and outgoing transactions are returned by the history API and announced when the receiver signs in.

## Main API routes

- `POST /register`, `POST /login` (multipart phone, PIN, and ephemeral speaker challenge audio)
- `POST /register-voice`, `POST /verify-voice` (requires the session bearer token)
- `POST /add-beneficiary`, `GET /beneficiaries`, `GET /match-recipient`
- `POST /voice-command` (AI intent parsing only)
- `POST /prepare-payment`, `POST /confirm-payment`
- `POST /pay` (requires a confirmed payment, PIN, one-use voice token, and idempotency key)
- `GET /balance`, `GET /transactions`, `GET /health`

The web interface is served by FastAPI from `static/`. A wallet starts with a simulated balance of ₹5,000. Payments remain simulated. Speaker recognition is a prototype and is not liveness detection; the random phrase is client-side only, and replay/synthetic-voice attacks are not prevented. Device-bound passkeys are not implemented. Production financial use is not supported.

