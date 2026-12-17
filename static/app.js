"use strict";

const elements = {
  status: document.querySelector("#status"),
  error: document.querySelector("#error"),
  voiceIndicator: document.querySelector("#voice-indicator"),
  dashboardVoiceStatus: document.querySelector("#dashboard-voice-status"),
  loginForm: document.querySelector("#login-form"),
  registerForm: document.querySelector("#register-form"),
  headerGreeting: document.querySelector("#header-greeting"),
  headerSubtitle: document.querySelector("#header-subtitle"),
  balance: document.querySelector("#balance"),
  balanceUpdated: document.querySelector("#balance-updated"),
  dashboardNotice: document.querySelector("#dashboard-notice"),
  voiceInteraction: document.querySelector("#voice-interaction"),
  voiceState: document.querySelector("#voice-state"),
  speakerStatus: document.querySelector("#speaker-status"),
  successSummary: document.querySelector("#success-summary"),
  recipient: document.querySelector("#recipient"),
  amount: document.querySelector("#amount"),
  paymentReview: document.querySelector("#payment-review"),
  paymentAuth: document.querySelector("#payment-auth"),
  verificationState: document.querySelector("#verification-state"),
  payNow: document.querySelector("#pay-now"),
  history: document.querySelector("#history"),
  recentTransactions: document.querySelector("#recent-transactions"),
};

const state = {
  userId: null,
  sessionToken: null,
  name: "",
  voiceRegistered: false,
  voiceToken: null,
  activeRecognition: null,
  voiceFlow: null,
  lastInstruction: "",
  speechResolve: null,
  repeatRequested: false,
  activeScreen: "welcome",
  pendingPin: null,
  pendingAuth: null,
  voiceStatus: "idle",
  speechVoiceWaited: false,
  pendingConfirmationToken: null,
  confirmedPayment: false,
  idempotencyKey: null,
  latestIncoming: null,
  lastIncomingSeenId: null,
};

const authenticatedScreens = new Set([
  "dashboard",
  "send-money",
  "recipient-selection",
  "payment-confirmation",
  "payment-success",
  "transaction-history",
  "settings",
  "speaker-verification",
]);

let statusTimer;

function updateVoiceAssistanceButtons() {
  const active = Boolean(state.voiceFlow);
  for (const button of document.querySelectorAll("#global-voice, #welcome-voice")) {
    const label = button.querySelector("[data-voice-label]");
    if (label) label.textContent = active ? "Cancel Voice Assistance" : "Start Voice Assistance";
    button.setAttribute("aria-label", active ? "Cancel Voice Assistance" : "Start Voice Assistance");
    button.setAttribute("aria-pressed", String(active));
  }
}

function isLikelyFemaleVoice(voice) {
  return /female|woman|susan|hazel|zira|samantha|karen|aarti|aashi|ananya|heera|kavya|neerja|priya|swara|veena|aditi|aria|ava|jenny|sonia|natasha/i.test(voice.name);
}

function selectSpeechVoice(voices) {
  const englishVoices = voices.filter((voice) => /^en(-|$)/i.test(voice.lang || ""));
  const indianFemaleVoice = englishVoices.find(
    (voice) => /^en-IN(-|$)/i.test(voice.lang) && isLikelyFemaleVoice(voice),
  );
  const neutralEnglishFemaleVoice =
    englishVoices.find((voice) => /\bsusan\b/i.test(voice.name)) ||
    englishVoices.find((voice) => /\bhazel\b/i.test(voice.name)) ||
    englishVoices.find(isLikelyFemaleVoice);

  return indianFemaleVoice ||
    neutralEnglishFemaleVoice ||
    englishVoices.find((voice) => voice.default) ||
    englishVoices[0] ||
    null;
}

function speechTextForPronunciation(message) {
  return message.replace(/\bParvathi Suresh\b/gi, "Par-vah-thee Soo-resh");
}

function speak(message) {
  state.lastInstruction = message;
  if (!("speechSynthesis" in window) || !window.SpeechSynthesisUtterance) {
    return Promise.resolve(false);
  }
  if (state.speechResolve) {
    state.speechResolve(false);
    window.speechSynthesis.cancel();
  }
  return new Promise((resolve) => {
    let timer;
    let voicesTimer;
    let voicesChanged;
    const finish = (spoken) => {
      const isCurrentSpeech = state.speechResolve === finish;
      window.clearTimeout(timer);
      window.clearTimeout(voicesTimer);
      if (voicesChanged) {
        window.speechSynthesis.removeEventListener("voiceschanged", voicesChanged);
      }
      if (isCurrentSpeech) state.speechResolve = null;
      if (isCurrentSpeech && state.voiceStatus === "speaking") {
        setVoiceStatus("Ready for your next instruction.", false, "ready");
      }
      resolve(spoken);
    };
    const startSpeaking = (voices) => {
      if (state.speechResolve !== finish) return;
      window.clearTimeout(voicesTimer);
      if (voicesChanged) {
        window.speechSynthesis.removeEventListener("voiceschanged", voicesChanged);
        voicesChanged = null;
      }
      const selectedVoice = selectSpeechVoice(voices);
      const utterance = new SpeechSynthesisUtterance(speechTextForPronunciation(message));
      utterance.lang = selectedVoice?.lang || "en-IN";
      utterance.rate = 0.96;
      utterance.pitch = 1;
      utterance.voice = selectedVoice;
      utterance.onend = () => finish(true);
      utterance.onerror = () => finish(false);
      window.speechSynthesis.speak(utterance);
      timer = window.setTimeout(() => finish(false), Math.max(10000, message.length * 100));
    };

    state.speechResolve = finish;
    setVoiceStatus(message, false, "speaking");
    const voices = window.speechSynthesis.getVoices();
    if (voices.length) {
      state.speechVoiceWaited = true;
      startSpeaking(voices);
      return;
    }
    if (state.speechVoiceWaited) {
      startSpeaking(voices);
      return;
    }

    voicesChanged = () => {
      const availableVoices = window.speechSynthesis.getVoices();
      if (availableVoices.length) {
        state.speechVoiceWaited = true;
        startSpeaking(availableVoices);
      }
    };
    window.speechSynthesis.addEventListener("voiceschanged", voicesChanged);
    voicesChanged();
    if (state.speechResolve !== finish) return;
    voicesTimer = window.setTimeout(() => {
      const availableVoices = window.speechSynthesis.getVoices();
      state.speechVoiceWaited = true;
      startSpeaking(availableVoices);
    }, 1000);
  });
}

function setVoiceStatus(message, listening = false, explicitState = null) {
  const activeSection = document.querySelector(`[data-screen="${state.activeScreen}"]`);
  const status = activeSection?.querySelector(".voice-indicator") || elements.voiceIndicator;
  const text = message.toLowerCase();
  const requestedState = explicitState || (listening
    ? "listening"
    : /\b(processing|received)\b/.test(text)
      ? "processing"
      : "idle");
  const phase = ["listening", "processing", "speaking"].includes(requestedState)
    ? requestedState
    : "idle";
  const phaseLabel = phase.charAt(0).toUpperCase() + phase.slice(1);
  state.voiceStatus = phase;
  updateVoiceAssistanceButtons();

  if (elements.voiceIndicator) {
    elements.voiceIndicator.textContent = phaseLabel;
    elements.voiceIndicator.dataset.state = phase;
    elements.voiceIndicator.setAttribute("aria-label", `Voice status: ${phaseLabel}`);
  }
  if (status && status !== elements.voiceIndicator) {
    status.textContent = `${phaseLabel}: ${message}`;
    status.classList.toggle("is-listening", phase === "listening");
  }

  if (state.activeScreen === "dashboard" && elements.voiceInteraction) {
    const voiceState = explicitState || (listening
      ? "listening"
      : /\b(retry|keep trying|temporarily unavailable|could not understand|try again|not hear)\b/.test(text)
        ? "retry"
        : /\b(error|failed|denied|unavailable)\b/.test(text)
          ? "error"
          : /\b(processing|received)\b/.test(text)
            ? "processing"
            : /\b(recognized|succeeded|successful|completed)\b/.test(text)
              ? "recognized"
                : "ready");
    elements.voiceInteraction.dataset.state = voiceState === "speaking" ? "processing" : voiceState;
  }
}

function showScreen(name, focus = true) {
  const target = document.querySelector(`[data-screen="${name}"]`);
  if (!target) throw new Error(`Unknown VoicePay screen: ${name}`);
  if (authenticatedScreens.has(name) && !state.userId) {
    showError("Sign in to open your wallet.");
    return null;
  }
  state.activeScreen = name;
  document.body.classList.toggle("has-session", Boolean(state.userId));
  if (name === "dashboard" && !state.voiceFlow && elements.voiceInteraction) {
    elements.voiceInteraction.dataset.state = "ready";
  }
  for (const screen of document.querySelectorAll("[data-screen]")) {
    screen.hidden = screen !== target;
  }
  for (const control of document.querySelectorAll("[data-auth-only]")) {
    control.hidden = !state.userId;
  }
  for (const control of document.querySelectorAll("[data-guest-only]")) {
    control.hidden = Boolean(state.userId);
  }
  const profileButton = document.querySelector(".profile-button");
  profileButton.dataset.screenTarget = state.userId ? "settings" : "login";
  profileButton.setAttribute("aria-label", state.userId ? "Open profile and settings" : "Sign in to your wallet");
  const activeNavigationScreen = name === "recipient-selection" || name === "payment-confirmation"
    ? "send-money"
    : name === "speaker-verification"
      ? "settings"
      : name;
  for (const control of document.querySelectorAll(".sidebar-link, #primary-nav [data-screen-target]")) {
    if (control.dataset.screenTarget === activeNavigationScreen) {
      control.setAttribute("aria-current", "page");
    } else {
      control.removeAttribute("aria-current");
    }
  }
  if (elements.headerGreeting) {
    elements.headerGreeting.textContent = state.userId
      ? `Hello, ${state.name}!`
      : "Hello, Parvathi!";
  }
  if (elements.headerSubtitle) {
    elements.headerSubtitle.textContent = "Your voice journey, made simple.";
  }
  if (name === "dashboard" && state.userId) {
    const voiceHelp = document.querySelector("#dashboard-voice-help");
    const noticeMessage = document.querySelector("#dashboard-notice-message");
    const isSignedIn = Boolean(state.userId);
    voiceHelp.textContent = isSignedIn
      ? "Say “Send money” or “Check balance”"
      : "Say “Create wallet”, “Sign in”, or “Help” to get started";
    if (!isSignedIn) {
      elements.dashboardNotice.dataset.kind = "info";
      noticeMessage.textContent = "Sign in to view your wallet balance or create a wallet to get started.";
      elements.balance.textContent = "Sign in";
      elements.balanceUpdated.textContent = "Sign in for your live balance";
    }
  }
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
  if (focus) {
    const heading = target.querySelector("h1");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus();
    }
  }
  return target;
}

for (const control of document.querySelectorAll("[data-screen-target]")) {
  control.addEventListener("click", () => {
    const target = control.dataset.screenTarget;
    if (authenticatedScreens.has(target) && !state.userId) {
      showError("Sign in to open your wallet.");
      return;
    }
    if (target === "recipient-selection") {
      const amount = Number(elements.amount.value);
      if (!Number.isFinite(amount) || amount <= 0 || !/^\d+(\.\d{1,2})?$/.test(elements.amount.value)) {
        showError("Enter a valid payment amount before choosing a recipient.");
        elements.amount.focus();
        return;
      }
    }
    if (state.voiceFlow && state.activeScreen !== target) {
      cancelVoiceInteraction();
    }
    showScreen(target);
    if (target === "transaction-history") {
      loadHistory().catch((error) => showError(error.message));
    }
    if (target === "send-money" || target === "recipient-selection") {
      loadBeneficiaries().catch((error) => showError(error.message));
    }
  });
}

async function announceAndWait(message) {
  window.clearTimeout(statusTimer);
  elements.error.textContent = "";
  elements.status.textContent = message;
  setVoiceStatus(message);
  const spoke = await speak(message);
  if (!spoke) {
    setVoiceStatus(`${message} Speech output is unavailable; use the screen reader or read the on-screen instructions.`);
  }
  statusTimer = window.setTimeout(() => {
    elements.status.textContent = "";
  }, 8000);
}

function announce(message) {
  window.clearTimeout(statusTimer);
  elements.error.textContent = "";
  elements.status.textContent = message;
  setVoiceStatus(message);
  speak(message);
  statusTimer = window.setTimeout(() => {
    elements.status.textContent = "";
  }, 10000);
}

function showError(message) {
  window.clearTimeout(statusTimer);
  elements.status.textContent = "";
  elements.error.textContent = message;
  setVoiceStatus(`Error: ${message}`);
  speak(message);
}

function scrollToElement(selector) {
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
  document.querySelector(selector).scrollIntoView({ behavior });
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.sessionToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${state.sessionToken}`);
  }
  options = { ...options, headers };
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error(
      `Cannot reach the VoicePay backend at ${window.location.origin}. ` +
      "Start the FastAPI server and try again. No account data was submitted.",
    );
  }

  const contentType = response.headers.get("content-type") || "unknown content type";
  const body = await response.text();
  if (!body.trim()) {
    if (response.status === 405) {
      throw new Error(
        `HTTP 405: this server does not support ${options.method || "the requested"} ${path}. ` +
        "The browser is likely reaching a static or stale server instead of the FastAPI server. " +
        "Start VoicePay with uvicorn and open the FastAPI origin.",
      );
    }
    throw new Error(
      `The VoicePay backend returned an empty response (HTTP ${response.status}). ` +
      "Check the backend terminal for errors.",
    );
  }
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json" && !mediaType.endsWith("+json")) {
    throw new Error(
      `The VoicePay backend returned HTTP ${response.status} with ${contentType}, ` +
      "not JSON. Check the backend terminal and database connection.",
    );
  }

  let result;
  try {
    result = JSON.parse(body);
  } catch {
    throw new Error(
      `The VoicePay backend returned HTTP ${response.status} with ${contentType}, ` +
      "not JSON. Check the backend terminal and database connection.",
    );
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error(
      `The VoicePay backend returned an unexpected JSON response (HTTP ${response.status}). ` +
      "Check the backend terminal.",
    );
  }

  if (!response.ok) {
    const detail = result.detail;
    const message = Array.isArray(detail)
      ? detail.map((item) => item.msg).join(". ")
      : typeof detail === "string"
        ? detail
        : `The request failed with HTTP ${response.status}.`;
    throw new Error(message);
  }
  return result;
}

function jsonOptions(data) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

async function setUser(session) {
  state.userId = session.user_id;
  state.sessionToken = session.session_token;
  state.name = session.name;
  state.voiceRegistered = Boolean(session.voice_registered);
  state.voiceToken = null;
  state.latestIncoming = null;
  state.lastIncomingSeenId = null;
  elements.balance.textContent = Number.isFinite(Number(session.balance))
    ? formatRupees(session.balance)
    : "—";
  elements.dashboardNotice.hidden = false;
  elements.dashboardNotice.dataset.kind = "success";
  document.querySelector("#dashboard-notice-message").textContent =
    `Welcome back, ${state.name}. Your live wallet balance is loading.`;
  elements.voiceInteraction.dataset.state = "ready";
  elements.voiceState.textContent = state.voiceRegistered
    ? "Your speaker sample is saved. Verify your voice separately for every payment."
    : "Record a short sample in a quiet place. Voice verification and your PIN are required for every payment.";
  for (const control of document.querySelectorAll("[data-auth-only]")) control.hidden = false;
  resetPaymentFlow();
  showScreen("dashboard");
  setVoiceStatus("Ready to listen. Tap the microphone and say a command.", false, "ready");
  await Promise.all([loadBalance(), loadBeneficiaries(), loadHistory()]);
  await announceIncomingPayment();
}

function formatRupees(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format(Number(value));
}

function updateBalanceTimestamp() {
  elements.balanceUpdated.textContent = `Today, ${new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date())}`;
}

async function loadBalance() {
  const result = await request("/balance");
  elements.balance.textContent = formatRupees(result.balance);
  updateBalanceTimestamp();
  if (state.activeScreen === "dashboard") {
    document.querySelector("#dashboard-notice-message").textContent =
      `Your wallet is ready, ${state.name}. Your live balance is up to date.`;
  }
}

async function loadBeneficiaries() {
  const result = await request("/beneficiaries");
  const currentId = elements.recipient.value;
  elements.recipient.replaceChildren(new Option("Choose a saved recipient", ""));
  for (const person of result.beneficiaries) {
    const option = new Option(`${person.name} — ${person.upi_id}`, String(person.id));
    option.dataset.name = person.name;
    option.dataset.recipientUserId = String(person.recipient_user_id);
    elements.recipient.add(option);
  }
  if ([...elements.recipient.options].some((option) => option.value === currentId)) {
    elements.recipient.value = currentId;
  }
}

function resetPaymentFlow() {
  state.voiceToken = null;
  state.pendingPin = null;
  state.pendingConfirmationToken = null;
  state.confirmedPayment = false;
  state.idempotencyKey = null;
  elements.paymentReview.hidden = true;
  elements.paymentAuth.hidden = true;
  elements.verificationState.textContent = "";
  elements.payNow.disabled = true;
  document.querySelector("#verify-payment-voice").disabled = true;
}

async function loadHistory() {
  const result = await request("/transactions");
  state.latestIncoming = result.transactions.find(
    (item) => item.transaction_type === "incoming" && item.status === "SUCCESS",
  ) || null;
  renderTransactions(elements.history, result.transactions, "No simulated payments yet.");
  renderTransactions(elements.recentTransactions, result.transactions.slice(0, 3), "No recent payments yet.");
}

async function announceIncomingPayment() {
  const incoming = state.latestIncoming;
  if (!incoming || state.lastIncomingSeenId === incoming.id) return;
  state.lastIncomingSeenId = incoming.id;
  elements.dashboardNotice.hidden = false;
  elements.dashboardNotice.dataset.kind = "success";
  document.querySelector("#dashboard-notice-message").textContent =
    `You have received ${formatRupees(incoming.amount)} from ${incoming.sender_name}.`;
  await announceAndWait(
    `You have received ${formatRupees(incoming.amount)} from ${incoming.sender_name}.`,
  );
}

function renderTransactions(container, transactions, emptyMessage) {
  container.replaceChildren();
  if (transactions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = emptyMessage;
    container.append(empty);
    return;
  }
  const list = document.createElement("ul");
  list.className = "transaction-list";
  for (const item of transactions) {
    const row = document.createElement("li");
    row.className = "transaction-item";
    const details = document.createElement("div");
    const recipient = document.createElement("p");
    recipient.textContent = item.transaction_type === "incoming"
      ? `From ${item.sender_name}`
      : `To ${item.receiver_name}`;
    const time = document.createElement("p");
    time.className = "muted";
    time.textContent = item.created_at
      ? new Date(item.created_at).toLocaleString()
      : "Time unavailable";
    details.append(recipient, time);
    const amount = document.createElement("strong");
    amount.textContent = `${item.transaction_type === "incoming" ? "+" : "-"}${formatRupees(item.amount)}`;
    const status = document.createElement("p");
    status.className = "muted";
    status.textContent = item.status === "FAILED"
      ? `Failed: ${item.failure_reason || "The transfer was not completed."}`
      : item.status;
    details.append(status);
    row.append(details, amount);
    list.append(row);
  }
  container.append(list);
}

async function captureWav(seconds = 4) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new Error("This browser cannot record audio. Try a current version of Chrome or Edge.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let recorder;
  let chunks = [];
  try {
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.start();
    await new Promise((resolve) => window.setTimeout(resolve, seconds * 1000));
    const recording = new Promise((resolve, reject) => {
      recorder.onerror = () => reject(new Error("Audio recording failed. Please try again."));
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
    });
    recorder.stop();
    const audioBlob = await recording;
    const audioContext = new AudioContext();
    try {
      const buffer = await audioContext.decodeAudioData(await audioBlob.arrayBuffer());
      return audioBufferToWav(buffer);
    } finally {
      await audioContext.close();
    }
  } finally {
    if (recorder?.state && recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
}

function audioBufferToWav(buffer) {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = buffer.sampleRate * blockAlign;
  const output = new ArrayBuffer(44 + frames * blockAlign);
  const view = new DataView(output);
  const writeText = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, output.byteLength - 8, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, frames * blockAlign, true);

  const channelData = Array.from({ length: channels }, (_, channel) =>
    buffer.getChannelData(channel),
  );
  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return new Blob([output], { type: "audio/wav" });
}

function recognitionErrorMessage(error) {
  const messages = {
    "not-allowed": "VoicePay could not access speech recognition or your microphone. Allow microphone access for this site in your browser settings, check your device microphone privacy settings, then try again.",
    "service-not-allowed": "Speech recognition is blocked by this browser or device. Use a supported browser and allow speech recognition.",
    "audio-capture": "No microphone is available or the microphone could not be opened. Connect or enable a microphone, then start voice control again.",
    "start-error": "Speech recognition could not start. Check microphone access and try voice control again.",
  };
  return messages[error] || "Speech recognition is unavailable. Check microphone and browser access, then try voice control again.";
}

async function ensureMicrophoneAvailable(activeFlow) {
  if (activeFlow?.microphoneReady) return;
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot access a microphone. Use a current version of Chrome or Edge with microphone support.");
  }

  setVoiceStatus("Requesting microphone permission.", false, "processing");
  const microphoneRequest = mediaDevices.getUserMedia({ audio: true }).then(
    (stream) => ({ stream }),
    (error) => ({ error }),
  );
  let permission;
  if (navigator.permissions?.query) {
    try {
      permission = await navigator.permissions.query({ name: "microphone" });
    } catch {
      permission = null;
    }
  }
  if (permission?.state === "denied") {
    microphoneRequest
      .then(({ stream }) => stream?.getTracks().forEach((track) => track.stop()));
    throw new Error(recognitionErrorMessage("not-allowed"));
  }

  let stream;
  try {
    const result = await microphoneRequest;
    if (result.error) throw result.error;
    stream = result.stream;
  } catch (error) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      throw new Error(recognitionErrorMessage("not-allowed"));
    }
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
      throw new Error(recognitionErrorMessage("audio-capture"));
    }
    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
      throw new Error("The microphone is busy or could not be opened. Close other apps using it, then start voice control again.");
    }
    throw new Error(`Could not access the microphone: ${error.message}`);
  }

  const tracks = stream.getAudioTracks();
  if (tracks.length === 0 || tracks.some((track) => track.readyState !== "live")) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error(recognitionErrorMessage("audio-capture"));
  }
  stream.getTracks().forEach((track) => track.stop());
  if (activeFlow) activeFlow.microphoneReady = true;
}

function retryInstruction(prompt, error) {
  if (error === "network") {
    return "Speech recognition is temporarily unavailable. I will keep trying the same question.";
  }
  if (error === "audio-capture") {
    return "Microphone capture was interrupted. I will check the microphone and listen for the same question again.";
  }
  if (error === "start-error") {
    return "I could not start listening. I will try the same question again.";
  }
  if (/\bconfirm|say yes|say no/i.test(prompt)) {
    return "Sorry, I couldn't understand your confirmation. Please say yes to confirm or no to repeat.";
  }
  if (/recipient name and upi/i.test(prompt)) {
    return "Sorry, I couldn't understand the recipient details. Please say the recipient's name and UPI ID again.";
  }
  if (/\bphone\b|\bmobile\b/i.test(prompt)) {
    return "Sorry, I couldn't understand your phone number. Please say your phone number again.";
  }
  if (/\bamount\b|\brupees?\b/i.test(prompt)) {
    return "Sorry, I couldn't understand the payment amount. Please say the amount in rupees again.";
  }
  if (/\brecipient\b/i.test(prompt)) {
    return "Sorry, I couldn't understand the recipient's name. Please say the saved recipient's full name again.";
  }
  if (/\bname\b/i.test(prompt)) {
    return "Sorry, I couldn't understand your name. Please say your name again.";
  }
  if (/create wallet|sign in/i.test(prompt)) {
    return "Sorry, I couldn't understand your command. Please say Create wallet, Sign in, Help, or Cancel.";
  }
  if (/\bpay\b|\bbalance\b|\bhistory\b/i.test(prompt)) {
    return "Sorry, I couldn't understand your command. Please say pay followed by a saved recipient, balance, history, help, or sign out. You can say cancel to stop.";
  }
  const question = prompt.replace(/[.!?]+$/g, "");
  return `Sorry, I couldn't understand that. ${question}. Please say your answer again.`;
}

function recognizeOnce(Recognition, activeFlow, prompt) {
  const recognition = new Recognition();
  recognition.lang = "en-IN";
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  state.activeRecognition = recognition;

  return new Promise((resolve) => {
    let settled = false;
    let transcript = null;
    let recognitionError = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (state.activeRecognition === recognition) state.activeRecognition = null;
      resolve(result);
    };

    const timeout = window.setTimeout(() => {
      const result = recognitionError
        ? { error: recognitionError }
        : transcript
          ? { transcript }
          : { error: "no-speech" };
      finish(result);
      recognition.abort();
    }, 12000);

    recognition.onstart = () => setVoiceStatus(prompt, true);
    recognition.onresult = (event) => {
      transcript = event.results?.[0]?.[0]?.transcript?.trim() || null;
    };
    recognition.onerror = (event) => {
      if (event.error === "aborted" && state.repeatRequested) {
        recognitionError = "repeat";
      } else if (activeFlow && state.voiceFlow !== activeFlow) {
        recognitionError = "cancelled";
      } else {
        recognitionError = event.error || "unknown";
      }
    };
    recognition.onend = () => {
      if (state.repeatRequested || recognitionError === "repeat") {
        state.repeatRequested = false;
        finish({ repeat: true });
      } else if (activeFlow && state.voiceFlow !== activeFlow) {
        finish({ cancelled: true });
      } else {
        finish(transcript
          ? { transcript }
          : { error: recognitionError || "no-speech" });
      }
    };

    try {
      recognition.start();
    } catch (error) {
      finish({ error: error.name === "NotAllowedError" ? "not-allowed" : "start-error" });
    }
  });
}

async function listenForSpeech(prompt) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    throw new Error("Voice recognition is not supported in this browser. Use a current version of Chrome or Edge to speak your PIN.");
  }

  const activeFlow = state.voiceFlow;
  if (state.activeRecognition) {
    throw new Error("A voice question is already listening. Say cancel to stop this interaction.");
  }

  let retryCount = 0;
  let nextPrompt = prompt;
  while (true) {
    if (activeFlow && state.voiceFlow !== activeFlow) {
      throw new Error("Voice interaction was cancelled.");
    }
    await ensureMicrophoneAvailable(activeFlow);
    await announceAndWait(nextPrompt);
    if (activeFlow && state.voiceFlow !== activeFlow) {
      throw new Error("Voice interaction was cancelled.");
    }

    const result = await recognizeOnce(Recognition, activeFlow, prompt);
    if (result.cancelled) throw new Error("Voice interaction was cancelled.");
    if (result.transcript) {
      setVoiceStatus("Speech received. Processing your answer.");
      await announceAndWait("Your answer has been received.");
      return result.transcript;
    }
    if (result.repeat) {
      nextPrompt = prompt;
      continue;
    }
    if (result.error === "not-allowed" || result.error === "service-not-allowed") {
      throw new Error(recognitionErrorMessage(result.error));
    }

    if (result.error === "audio-capture" && activeFlow) activeFlow.microphoneReady = false;
    nextPrompt = retryInstruction(prompt, result.error);
    setVoiceStatus(nextPrompt, false, "retry");
    const delay = Math.min(600 * (2 ** Math.min(retryCount, 3)), 4800);
    retryCount += 1;
    await new Promise((resolve) => window.setTimeout(resolve, delay));
  }
}

async function listenOnce(onTranscript, prompt) {
  if (state.voiceFlow) return;
  const commandFlow = state.voiceFlow || { kind: "command", step: "command" };
  state.voiceFlow = commandFlow;
  let nextPrompt = prompt;
  try {
    while (state.voiceFlow === commandFlow) {
      const transcript = await listenForSpeech(nextPrompt);
      if (state.voiceFlow !== commandFlow) return;
      setVoiceStatus("Processing your voice command.", false, "processing");
      const handled = await onTranscript(transcript);
      if (state.voiceFlow !== commandFlow) return;
      if (handled !== false) {
        setVoiceStatus("Command recognized.", false, "recognized");
        return;
      }
      nextPrompt = retryInstruction(prompt);
    }
  } catch (error) {
    if (error.message !== "Voice interaction was cancelled.") showError(error.message);
  } finally {
    if (state.voiceFlow === commandFlow) state.voiceFlow = null;
    updateVoiceAssistanceButtons();
  }
}

function isRepeatCommand(transcript) {
  return /\b(repeat|say that again|again|pardon)\b/i.test(transcript);
}

function isCancelCommand(transcript) {
  return /\b(cancel|stop|never mind|nevermind)\b/i.test(transcript);
}

function isYesCommand(transcript) {
  return /\b(yes|confirm|correct|continue|that's right|that is right)\b/i.test(transcript);
}

function isNoCommand(transcript) {
  return /\b(no|incorrect|wrong|start over|change it)\b/i.test(transcript);
}

async function askSpeech(prompt) {
  const activeFlow = state.voiceFlow;
  while (true) {
    const transcript = await listenForSpeech(prompt);
    if (!activeFlow || state.voiceFlow !== activeFlow) {
      throw new Error("Voice interaction was cancelled.");
    }
    if (!transcript) {
      throw new Error("I did not hear you. The microphone is off. Choose the voice control to try again.");
    }
    if (transcript === "__repeat__") continue;
    if (isCancelCommand(transcript)) {
      cancelVoiceInteraction();
      throw new Error("Voice interaction was cancelled.");
    }
    if (isRepeatCommand(transcript)) continue;
    return transcript;
  }
}

async function confirmSpokenValue(prompt) {
  while (true) {
    const answer = await askSpeech(prompt);
    if (isYesCommand(answer)) return true;
    if (isNoCommand(answer)) return false;
    await announceAndWait("Please say yes to confirm, no to repeat the information, or cancel to stop.");
  }
}

function cancelVoiceInteraction() {
  const wasPaymentFlow = state.voiceFlow?.kind === "payment";
  const cancelledKind = state.voiceFlow?.kind;
  const recognition = state.activeRecognition;
  state.voiceFlow = null;
  state.pendingPin = null;
  state.pendingAuth = null;
  if (recognition) {
    state.activeRecognition = null;
    try {
      recognition.abort();
    } catch (error) {
      console.warn("Could not stop the speech recognition session.", error);
    }
  }
  if (state.speechResolve) state.speechResolve(false);
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (wasPaymentFlow) {
    resetPaymentFlow();
    showScreen("send-money", false);
  } else if (state.activeScreen === "voice-pin") {
    const returnScreen = cancelledKind === "register"
      ? "register"
      : cancelledKind === "login"
        ? "login"
        : "welcome";
    showScreen(returnScreen, false);
  }
  setVoiceStatus("Voice interaction cancelled. VoicePay cleared any in-progress PIN.");
  announce("Voice interaction cancelled.");
}

async function repeatCurrentInstruction() {
  if (state.activeRecognition) {
    state.repeatRequested = true;
    try {
      state.activeRecognition.abort();
    } catch (error) {
      console.warn("Could not restart the speech recognition prompt.", error);
    }
    return;
  }
  if (!state.lastInstruction) {
    await announceAndWait("Choose Start Voice Assistance to create a wallet or sign in. Say Help for more instructions.");
    return;
  }
  await announceAndWait(state.lastInstruction);
}

function phoneDigitsFromSpeech(transcript) {
  const digitWords = {
    zero: "0", oh: "0", one: "1", two: "2", to: "2", too: "2",
    three: "3", four: "4", for: "4", five: "5", six: "6",
    seven: "7", eight: "8", ate: "8", nine: "9",
  };
  const tokens = transcript.toLowerCase().match(/[a-z]+|\d+/g) || [];
  return tokens
    .map((token) => /^\d+$/.test(token) ? token : digitWords[token] || "")
    .join("");
}

function pinDigitsFromSpeech(transcript) {
  const digitWords = {
    zero: "0", oh: "0", one: "1", two: "2", to: "2", too: "2",
    three: "3", four: "4", for: "4", five: "5", six: "6",
    seven: "7", eight: "8", ate: "8", nine: "9",
  };
  const tokens = transcript.toLowerCase().match(/[a-z]+|\d+/g) || [];
  const allowedFillers = new Set(["my", "pin", "is", "please", "number"]);
  if (tokens.length === 0 || tokens.some((token) =>
    !/^\d+$/.test(token) && !Object.hasOwn(digitWords, token) && !allowedFillers.has(token),
  )) {
    return null;
  }
  const digits = tokens
    .map((token) => /^\d+$/.test(token) ? token : digitWords[token] || "")
    .join("");
  return /^[0-9]{4,6}$/.test(digits) ? digits : null;
}

async function capturePin(kind) {
  showScreen("voice-pin");
  if (kind === "register") {
    await announceAndWait("Please create your secure 4 to 6 digit PIN by speaking it.");
  } else {
    await announceAndWait("Please speak your 4 to 6 digit PIN. VoicePay will not repeat the digits. Say cancel to stop.");
  }

  while (state.voiceFlow && state.voiceFlow.kind === kind) {
    const transcript = await listenForSpeech("Please speak only your 4 to 6 digit PIN now. Say cancel to stop.");
    if (isCancelCommand(transcript)) {
      cancelVoiceInteraction();
      throw new Error("Voice interaction was cancelled.");
    }
    if (isRepeatCommand(transcript)) {
      await announceAndWait("Please speak only your 4 to 6 digit PIN now. Say cancel to stop.");
      continue;
    }
    const pin = pinDigitsFromSpeech(transcript);
    if (pin) return pin;
    await announceAndWait("I could not recognize that PIN. Please repeat only your 4 to 6 digit PIN, or say cancel to stop.");
  }
  throw new Error("Voice interaction was cancelled.");
}

const CHALLENGE_ADJECTIVES = [
  "blue", "silver", "gentle", "bright", "open", "quiet", "golden", "clear",
  "soft", "calm", "warm", "happy", "green", "sunny", "kind", "morning",
];
const CHALLENGE_NOUNS = [
  "river", "ocean", "garden", "horizon", "meadow", "sunlight", "mountain", "forest",
  "flower", "island", "window", "valley", "harbor", "breeze", "candle", "star",
];

function createVoiceChallenge() {
  const choices = new Uint32Array(2);
  window.crypto.getRandomValues(choices);
  return `${CHALLENGE_ADJECTIVES[choices[0] % CHALLENGE_ADJECTIVES.length]} ${CHALLENGE_NOUNS[choices[1] % CHALLENGE_NOUNS.length]}`;
}

async function captureVoiceChallenge() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    throw new Error("Speaker verification needs speech recognition. Try a current version of Chrome or Edge.");
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const challenge = createVoiceChallenge();
    await ensureMicrophoneAvailable(state.voiceFlow);
    await announceAndWait(`For speaker verification, please say these two words: ${challenge}. Say cancel to stop.`);

    const recording = captureWav(5);
    const recognition = recognizeOnce(
      Recognition,
      state.voiceFlow,
      `Please say the two words ${challenge}.`,
    );
    let audio;
    let result;
    try {
      [audio, result] = await Promise.all([recording, recognition]);
    } catch (error) {
      if (state.activeRecognition) state.activeRecognition.abort();
      await recognition;
      throw error;
    }
    if (result.cancelled) {
      throw new Error("Voice interaction was cancelled.");
    }
    const spoken = (result.transcript || "")
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (isCancelCommand(spoken)) {
      cancelVoiceInteraction();
      throw new Error("Voice interaction was cancelled.");
    }
    if (spoken === challenge) return audio;
    await announceAndWait("I could not recognize those words. Please repeat only the two words I say next, or say cancel.");
  }
  throw new Error("Speaker verification could not recognize the spoken challenge. Please try again.");
}

async function captureConfirmedName() {
  while (true) {
    const name = (await askSpeech("Please say your full name.")).replace(/[,.!?]+$/g, "").trim();
    if (name.length < 2 || name.length > 100) {
      await announceAndWait("I could not understand that name. Please say your full name again.");
      continue;
    }
    if (await confirmSpokenValue(`I heard ${name}. Say yes to confirm, or no to say your name again.`)) {
      return name;
    }
  }
}

function maskPhone(phone) {
  return `ending in ${phone.slice(-2).split("").join(" ")}`;
}

async function captureConfirmedPhone(kind) {
  while (true) {
    const spoken = await askSpeech("Please say your 10-digit mobile phone number, one digit at a time.");
    const phone = phoneDigitsFromSpeech(spoken);
    if (!/^\d{10}$/.test(phone)) {
      await announceAndWait("I need exactly 10 digits. Please say your 10-digit mobile number again, one digit at a time.");
      continue;
    }
    const confirmation = kind === "register"
      ? `I heard a 10-digit phone number ${maskPhone(phone)}. Say yes to confirm or no to repeat it.`
      : `I heard a 10-digit phone number ${maskPhone(phone)}. Say yes to continue or no to say it again.`;
    if (await confirmSpokenValue(confirmation)) return phone;
  }
}

async function completeAuth(kind, details, existingFlow = null) {
  const flow = existingFlow || {
    kind,
    step: "pin",
    microphoneReady: false,
    answers: { ...details },
  };
  state.voiceFlow = flow;
  state.pendingAuth = { kind, ...details };
  try {
    const pin = await capturePin(kind);
    state.pendingPin = pin;
    if (kind === "register") {
      const result = await request("/register", jsonOptions({
        name: details.name,
        phone: details.phone,
        pin,
      }));
      state.voiceFlow = null;
      state.pendingPin = null;
      state.pendingAuth = null;
      elements.registerForm.reset();
      await setUser({
        user_id: result.user_id,
        name: result.name,
        balance: result.balance,
        voice_registered: result.voice_registered,
        session_token: result.session_token,
      });
      showScreen("speaker-verification");
      await announceAndWait("Your demo wallet has been created. Next, set up your speaker profile using the Record my voice sample button. The sample does not include your PIN.");
      return;
    }

    await announceAndWait("PIN received. Next, repeat the two words I say for speaker verification. Your PIN will not be recorded as audio.");
    const speakerAudio = await captureVoiceChallenge();
    const form = new FormData();
    form.append("phone", details.phone);
    form.append("pin", pin);
    form.append("audio", speakerAudio, "speaker-verification.wav");
    const session = await request("/login", { method: "POST", body: form });
    state.voiceFlow = null;
    state.pendingPin = null;
    state.pendingAuth = null;
    elements.loginForm.reset();
    await setUser(session);
    const message = session.voice_profile_created
      ? `Welcome back, ${session.name}. Your speaker profile was enrolled for this existing wallet. Future sign-ins will verify your speaker.`
      : `Welcome back, ${session.name}. Your simulated wallet is ready.`;
    await announceAndWait(message);
  } catch (error) {
    state.pendingPin = null;
    state.pendingAuth = null;
    if (error.message !== "Voice interaction was cancelled.") {
      state.voiceFlow = null;
      showScreen(kind === "register" ? "register" : "login", false);
      showError(error.message);
    }
  }
}

async function startAuthConversation(kind) {
  const microphoneReady = Boolean(state.voiceFlow?.microphoneReady);
  const flow = { kind, step: "starting", microphoneReady, answers: {} };
  state.voiceFlow = flow;
  try {
    showScreen(kind === "register" ? "register" : "login");
    await ensureMicrophoneAvailable(flow);
    if (kind === "register") {
      await announceAndWait("Let's create your demo wallet. You can say repeat at any question or cancel to stop.");
      const name = await captureConfirmedName();
      flow.answers.name = name;
      document.querySelector("#register-name").value = name;
      state.voiceFlow.step = "phone";
      const phone = await captureConfirmedPhone(kind);
      flow.answers.phone = phone;
      document.querySelector("#register-phone").value = phone;
      await completeAuth(kind, { name, phone }, flow);
    } else {
      await announceAndWait("Let's sign in. You can say repeat at any question or cancel to stop.");
      const phone = await captureConfirmedPhone(kind);
      flow.answers.phone = phone;
      document.querySelector("#login-phone").value = phone;
      await completeAuth(kind, { phone }, flow);
    }
  } catch (error) {
    if (error.message !== "Voice interaction was cancelled.") {
      state.voiceFlow = null;
      showError(error.message);
    }
    else return;
  }
}

function normalizeUpi(spoken) {
  return spoken
    .toLowerCase()
    .replace(/\s+at\s+/g, "@")
    .replace(/\s+dot\s+/g, ".")
    .replace(/\s+underscore\s+/g, "_")
    .replace(/\s+(dash|hyphen)\s+/g, "-")
    .replace(/\s/g, "");
}

const NUMBER_WORDS = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const NUMBER_TOKENS = [
  ...Object.keys(NUMBER_WORDS),
  "hundred",
  "thousand",
  "lakh",
  "lakhs",
  "crore",
  "crores",
  "and",
  "point",
].join("|");

function numberWordsToAmount(phrase) {
  const tokens = phrase.split(/\s+/);
  const pointIndex = tokens.indexOf("point");
  const wholeTokens = pointIndex === -1 ? tokens : tokens.slice(0, pointIndex);
  let total = 0;
  let current = 0;
  for (const token of wholeTokens) {
    if (token === "and") continue;
    if (Object.hasOwn(NUMBER_WORDS, token)) {
      current += NUMBER_WORDS[token];
    } else if (token === "hundred") {
      current = (current || 1) * 100;
    } else {
      const scale = token.startsWith("crore") ? 10000000 : token.startsWith("lakh") ? 100000 : 1000;
      total += (current || 1) * scale;
      current = 0;
    }
  }
  const whole = total + current;
  if (pointIndex === -1) return String(whole);

  const decimalTokens = tokens.slice(pointIndex + 1);
  if (
    decimalTokens.length === 0 ||
    decimalTokens.length > 2 ||
    decimalTokens.some((token) => !Object.hasOwn(NUMBER_WORDS, token) || NUMBER_WORDS[token] > 9)
  ) {
    return null;
  }
  return `${whole}.${decimalTokens.map((token) => NUMBER_WORDS[token]).join("").padEnd(2, "0")}`;
}

function findSpokenAmount(words) {
  const normalized = words.replace(/-/g, " ");
  const numberWithUnit = normalized.match(/\b(\d+(?:\.\d{1,2})?)\s*(?:rupees?|rs|inr)\b/);
  if (numberWithUnit) {
    return { phrase: numberWithUnit[0], value: numberWithUnit[1] };
  }
  const numberWordsWithUnit = normalized.match(
    new RegExp(`\\b((?:${NUMBER_TOKENS})(?:\\s+(?:${NUMBER_TOKENS}))*)\\s*(?:rupees?|rs|inr)\\b`),
  );
  if (numberWordsWithUnit) {
    const value = numberWordsToAmount(numberWordsWithUnit[1]);
    if (value !== null) return { phrase: numberWordsWithUnit[0], value };
  }
  const number = normalized.match(/\b\d+(?:\.\d{1,2})?\b/);
  return number ? { phrase: number[0], value: number[0] } : null;
}

function handleBeneficiaryDictation(transcript) {
  const normalized = transcript
    .toLowerCase()
    .replace(/[,.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const match = normalized.match(/(?:recipient|name)\s+(.+?)\s+(?:upi\s*(?:id)?|id)\s+(.+)$/);
  if (!match) {
    showError("Please say: recipient Maya, UPI ID maya at bank. Check both fields before saving.");
    return false;
  }
  document.querySelector("#beneficiary-name").value = match[1].trim();
  document.querySelector("#beneficiary-upi").value = normalizeUpi(match[2]);
  announce("Recipient details filled in. Check the name and demo UPI ID, then choose Save recipient.");
  return true;
}

async function findExactRecipient(spokenName) {
  const result = await request(
    `/match-recipient?name=${encodeURIComponent(spokenName)}`,
  );
  const exact = result.matches.filter(
    (person) => person.name.toLowerCase().trim() === spokenName.toLowerCase().trim(),
  );
  return exact.length === 1 ? exact[0] : null;
}

async function startVoicePayment(transcript = "") {
  const microphoneReady = Boolean(state.voiceFlow?.microphoneReady);
  const flow = { kind: "payment", step: "recipient", microphoneReady, answers: {} };
  state.voiceFlow = flow;
  try {
    let words = transcript.toLowerCase().replace(/-/g, " ").trim();
    let spokenName = words
      .replace(/^(please\s+)?(pay|send|transfer)\s+/, "")
      .replace(/\b(to|please)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    let amount = findSpokenAmount(words);

    if (amount) {
      spokenName = spokenName
        .replace(amount.phrase, "")
        .replace(/\b(rupees?|rs|inr|to|for|please)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    }

    let recipient = null;
    while (!recipient) {
      if (!spokenName) {
        spokenName = (await askSpeech("Who would you like to pay? Please say the saved recipient's full name."))
          .replace(/[,.!?]+$/g, "")
          .trim();
      }
      recipient = await findExactRecipient(spokenName);
      if (!recipient) {
        await announceAndWait(`I could not find ${spokenName} as a saved recipient. Please say the full name of a saved recipient, or say cancel.`);
        spokenName = "";
      }
    }
    flow.answers.recipient = { id: recipient.id, name: recipient.name };
    elements.recipient.value = String(recipient.id);

    if (!amount) {
      state.voiceFlow.step = "amount";
      const spokenAmount = await askSpeech(`Who would you like to pay? ${recipient.name}. Please say the payment amount in rupees.`);
      amount = findSpokenAmount(spokenAmount);
    }

    while (
      !amount ||
      !/^\d+(?:\.\d{1,2})?$/.test(amount.value) ||
      !Number.isFinite(Number(amount.value)) ||
      Number(amount.value) <= 0
    ) {
      state.voiceFlow.step = "amount";
      const spokenAmount = await askSpeech("I could not understand a valid positive payment amount. Please say the amount in rupees, for example five hundred rupees.");
      amount = findSpokenAmount(spokenAmount);
    }
    flow.answers.amount = amount.value;
    elements.amount.value = amount.value;

    const confirmation = `You are about to send ${formatRupees(amount.value)} to ${recipient.name}. Say confirm to continue, or cancel to stop.`;
    state.voiceFlow.step = "confirm";
    await announceAndWait(confirmation);
    let confirmed = false;
    while (!confirmed) {
      const answer = await askSpeech("Please say confirm to continue, no to cancel, or cancel to stop.");
      if (isYesCommand(answer)) {
        confirmed = true;
        flow.answers.confirmed = true;
      } else if (isNoCommand(answer)) {
        state.voiceFlow = null;
        resetPaymentFlow();
        await announceAndWait("Payment cancelled. No payment was made.");
        return;
      } else {
        await announceAndWait("I did not hear a confirmation. Say confirm to continue, no to cancel, or cancel to stop.");
      }
    }

    elements.recipient.value = String(recipient.id);
    elements.amount.value = amount.value;
    await showPaymentReview();
    if (!(await confirmPendingPayment())) return;
    elements.paymentAuth.hidden = false;
    state.voiceFlow.step = "pin";
    if (!state.voiceRegistered) {
      showScreen("speaker-verification");
      await announceAndWait(`You confirmed ${formatRupees(amount.value)} to ${recipient.name}. First record your speaker profile. Your PIN is not part of that recording. Say cancel to stop.`);
    } else {
      await beginPaymentAuthentication(flow);
    }
  } catch (error) {
    if (error.message !== "Voice interaction was cancelled.") {
      state.voiceFlow = null;
      showError(error.message);
    }
    else return;
  }
}

async function startVoicePaymentFromIntent(parsed) {
  const recipientOption = [...elements.recipient.options].find(
    (option) => Number(option.dataset.recipientUserId) === Number(parsed.recipient_user_id),
  );
  if (!recipientOption) {
    showError("The recipient account is not in your saved recipient list.");
    return;
  }
  const flow = {
    kind: "payment",
    step: "confirm",
    microphoneReady: Boolean(state.voiceFlow?.microphoneReady),
    answers: {
      recipient: { id: recipientOption.value, name: parsed.recipient },
      amount: parsed.amount,
      confirmed: false,
    },
  };
  state.voiceFlow = flow;
  state.pendingConfirmationToken = parsed.confirmation_token;
  elements.recipient.value = recipientOption.value;
  elements.amount.value = String(parsed.amount);
  await showPaymentReview({ prepare: false });
  await announceAndWait(parsed.message);
  while (state.voiceFlow === flow) {
    const answer = await askSpeech(
      "Please say confirm to continue, no to cancel, or cancel to stop.",
    );
    if (isYesCommand(answer)) {
      flow.answers.confirmed = true;
      if (!(await confirmPendingPayment())) return;
      await beginPaymentAuthentication(flow);
      return;
    }
    if (isNoCommand(answer)) {
      state.voiceFlow = null;
      resetPaymentFlow();
      await announceAndWait("Payment cancelled. No payment was made.");
      return;
    }
    await announceAndWait(
      "I did not hear a confirmation. Say confirm to continue, no to cancel, or cancel to stop.",
    );
  }
}

async function handleWelcomeCommand(transcript) {
  const words = transcript.toLowerCase().trim();
  if (isCancelCommand(words)) {
    cancelVoiceInteraction();
  } else if (isRepeatCommand(words)) {
    await announceAndWait("To create a wallet, say Create wallet. To sign in, say Sign in. VoicePay asks for your details, then asks you to speak your PIN. Say cancel at any time.");
  } else if (/\bhelp\b/.test(words)) {
    showScreen("help");
    await announceAndWait("VoicePay help is open. Say Create wallet or Sign in to begin. Say cancel at any time.");
  } else if (/\b(create|register|new)\b.*\b(wallet|account)\b/.test(words) || /\bcreate wallet\b/.test(words)) {
    await startAuthConversation("register");
  } else if (/\b(sign in|log ?in|login|existing wallet)\b/.test(words)) {
    await startAuthConversation("login");
  } else if (/\b(register|registration|sign up|create account)\b/.test(words)) {
    showScreen("register");
    await announceAndWait("Wallet registration is ready. Say your name and mobile number using Start voice setup, or complete the labelled fields.");
  } else {
    return false;
  }
}

async function handlePaymentCommand(transcript) {
  const words = transcript.toLowerCase().replace(/-/g, " ").trim();
  if (isCancelCommand(words)) {
    cancelVoiceInteraction();
    resetPaymentFlow();
    return;
  }
  if (isRepeatCommand(words)) {
    await announceAndWait("You can say pay followed by a saved recipient, such as pay Rahul. VoicePay will ask for the amount, confirmation, spoken PIN, and speaker verification. You can also say balance, history, settings, or sign out. Say cancel at any time.");
    return;
  }
  if (/\bhelp\b/.test(words)) {
    showScreen("help");
    await announceAndWait("VoicePay help is open. Use Start Voice Assistance to say Send money, Check balance, Transaction history, Settings, or Sign out. Say cancel at any time.");
    return;
  }
  if (words.includes("settings")) {
    showScreen("settings");
    await announceAndWait("Settings and privacy information is shown.");
    return;
  }
  if (/\b(wallet|home|dashboard)\b/.test(words)) {
    showScreen("dashboard");
    await loadBalance();
    await loadHistory();
    await announceAndWait("Your wallet is ready.");
    return;
  }
  if (/\b(balance|history|receive|send|pay|transfer)\b/.test(words)) {
    const parsed = await request("/voice-command", jsonOptions({ text: transcript }));
    if (parsed.intent === "check_balance") {
      await loadBalance();
      await announceAndWait(`Your simulated wallet balance is ${elements.balance.textContent}.`);
      return;
    }
    if (parsed.intent === "transaction_history") {
      showScreen("transaction-history");
      await loadHistory();
      await announceAndWait("Recent transaction history is shown.");
      return;
    }
    if (parsed.intent === "receive_money") {
      await announceAndWait(parsed.message);
      return;
    }
    if (parsed.intent === "send_money") {
      if (parsed.requires_clarification) {
        await startVoicePayment(words);
      } else {
        await startVoicePaymentFromIntent(parsed);
      }
      return;
    }
    if (parsed.intent === "unclear") {
      await announceAndWait(parsed.message);
      return;
    }
  }
  if (/\b(sign out|log out|logout)\b/.test(words)) {
    document.querySelector("#sign-out").click();
    return;
  }
  if (/\b(verify|check)\b.*\b(voice|speaker)\b/.test(words)) {
    await verifyPaymentVoice();
    return;
  }
  if (/\b(make|send|pay|confirm)\b.*\b(payment|pay)\b/.test(words)) {
    await makePayment();
    return;
  }
  if (words.includes("recipient") && !/\b(pay|send|transfer)\b/.test(words)) {
    showScreen("send-money");
    document.querySelector("#beneficiary-name").focus();
    await announceAndWait("The add recipient form is ready. Choose Dictate recipient details to speak the name and demo UPI ID.");
    return;
  }

  return false;
}

elements.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  await completeAuth("login", { phone: String(form.get("phone")).trim() });
});

elements.registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  await completeAuth("register", {
    name: String(form.get("name")).trim(),
    phone: String(form.get("phone")).trim(),
  });
});

document.querySelector("#start-register-voice").addEventListener("click", () => {
  void startAuthConversation("register");
});

document.querySelector("#start-login-voice").addEventListener("click", () => {
  void startAuthConversation("login");
});

document.querySelector("#sign-out").addEventListener("click", () => {
  cancelVoiceInteraction();
  state.userId = null;
  state.sessionToken = null;
  state.name = "";
  state.voiceRegistered = false;
  state.voiceToken = null;
  state.pendingPin = null;
  state.pendingAuth = null;
  elements.dashboardNotice.hidden = false;
  for (const control of document.querySelectorAll("[data-auth-only]")) control.hidden = true;
  elements.history.replaceChildren();
  showScreen("dashboard");
  elements.dashboardNotice.dataset.kind = "info";
  document.querySelector("#dashboard-notice-message").textContent =
    "You are signed out. Sign in to view your wallet balance or create a wallet to get started.";
  announce("You are signed out.");
});

document.querySelector("#speak-help").addEventListener("click", () => {
  showScreen("help");
  void announceAndWait("VoicePay help is open. Choose Read these instructions aloud for payment guidance. Payments in this prototype are simulated only.");
});

function toggleVoiceAssistance() {
  if (state.voiceFlow) {
    cancelVoiceInteraction();
    return;
  }
  if (state.userId) {
    void listenOnce(
      handlePaymentCommand,
      "Say pay followed by a recipient, send money, balance, history, settings, wallet, help, or sign out.",
    );
  } else {
    void listenOnce(handleWelcomeCommand, "Say Create wallet, Sign in, or Help.");
  }
}

document.querySelector("#welcome-voice").addEventListener("click", toggleVoiceAssistance);
document.querySelector("#global-voice").addEventListener("click", toggleVoiceAssistance);

document.querySelector("#dashboard-voice").addEventListener("click", () => {
  if (state.userId) {
    void listenOnce(
      handlePaymentCommand,
      "Say pay followed by a saved recipient, balance, history, help, verify my voice, make simulated payment, or sign out.",
    );
  } else {
    void listenOnce(handleWelcomeCommand, "Say Create wallet, Sign in, or Help.");
  }
});

document.querySelector("#quick-check-balance").addEventListener("click", async () => {
  if (!state.userId) {
    showError("Sign in to view your wallet balance.");
    return;
  }
  try {
    await loadBalance();
    await announceAndWait(`Your simulated wallet balance is ${elements.balance.textContent}.`);
  } catch (error) {
    showError(error.message);
  }
});

document.querySelector("#read-help").addEventListener("click", () => {
  void announceAndWait(
  "VoicePay is a simulated wallet. Use Start Voice Assistance and say Send money, Check balance, Transaction history, or Settings. To make a payment, select a saved recipient, review the amount, speak your PIN privately, verify your speaker, and confirm the simulated payment. VoicePay never reads your PIN aloud. Say cancel at any time.",
  );
});

document.querySelector("#dismiss-notice").addEventListener("click", () => {
  elements.dashboardNotice.hidden = true;
});

document.querySelector("#repeat").addEventListener("click", () => {
  void repeatCurrentInstruction();
});
document.querySelector("#dashboard-repeat").addEventListener("click", () => {
  void repeatCurrentInstruction();
});
document.querySelector("#cancel-voice").addEventListener("click", cancelVoiceInteraction);
document.querySelector("#dashboard-cancel").addEventListener("click", cancelVoiceInteraction);

document.querySelector("#pin-cancel").addEventListener("click", cancelVoiceInteraction);
document.querySelector("#payment-pin-start").addEventListener("click", () => {
  void beginPaymentAuthentication(state.voiceFlow);
});

document.querySelector("#enroll-voice").addEventListener("click", async () => {
  if (!state.userId) return;
  try {
    await announceAndWait("I will say two words. Repeat only those words so your PIN is not included in the recording.");
    const audio = await captureVoiceChallenge();
    const form = new FormData();
    form.append("audio", audio, "voice-profile.wav");
    const result = await request("/register-voice", { method: "POST", body: form });
    state.voiceRegistered = true;
    elements.voiceState.textContent = "Your speaker sample is saved. Verify your voice separately for every payment.";
    if (elements.speakerStatus) elements.speakerStatus.textContent = result.message;
    if (state.voiceFlow?.kind === "payment") {
      await announceAndWait("Speaker profile saved. Now speak your PIN for this payment.");
      await beginPaymentAuthentication(state.voiceFlow);
    } else {
      showScreen("dashboard");
      await announceAndWait("Your speaker profile is saved. You can now use voice verification when signing in or making a payment.");
    }
  } catch (error) {
    if (error.message !== "Voice interaction was cancelled.") showError(error.message);
  }
});

document.querySelector("#beneficiary-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  try {
    const form = new FormData(formElement);
    const result = await request("/add-beneficiary", jsonOptions({
      name: form.get("name"),
      upi_id: form.get("upi_id"),
    }));
    formElement.reset();
    announce(`${result.beneficiary.name} has been added as a saved recipient.`);
    try {
      await loadBeneficiaries();
    } catch (error) {
      showError(`Recipient was saved, but the list could not be refreshed: ${error.message}`);
    }
  } catch (error) {
    showError(error.message);
  }
});

document.querySelector("#voice-beneficiary").addEventListener("click", () => {
  listenOnce(handleBeneficiaryDictation, "Say the recipient name and UPI ID. For example, recipient Maya, UPI ID maya at bank.");
});

elements.recipient.addEventListener("change", resetPaymentFlow);
elements.amount.addEventListener("input", resetPaymentFlow);

async function showPaymentReview({ prepare = true } = {}) {
  const option = elements.recipient.selectedOptions[0];
  const amount = Number(elements.amount.value);
  if (!option?.value) {
    showError("Choose a saved recipient before reviewing your payment.");
    elements.recipient.focus();
    return;
  }
  if (!Number.isFinite(amount) || amount <= 0 || !/^\d+(\.\d{1,2})?$/.test(elements.amount.value)) {
    showError("Enter a valid payment amount with up to two decimal places.");
    elements.amount.focus();
    return;
  }
  if (prepare) {
    const recipientUserId = Number(option.dataset.recipientUserId);
    if (!recipientUserId) {
      showError("This recipient is not linked to a registered wallet account.");
      return;
    }
    try {
      const confirmation = await request("/prepare-payment", jsonOptions({
        recipient_user_id: recipientUserId,
        amount: elements.amount.value,
      }));
      state.pendingConfirmationToken = confirmation.confirmation_token;
    } catch (error) {
      showError(error.message);
      return;
    }
  }
  document.querySelector("#review-recipient").textContent = option.dataset.name;
  document.querySelector("#review-amount").textContent = formatRupees(amount);
  elements.paymentReview.hidden = false;
  elements.paymentAuth.hidden = true;
  elements.payNow.disabled = true;
  document.querySelector("#verify-payment-voice").disabled = true;
  showScreen("payment-confirmation");
  state.voiceToken = null;
  state.pendingPin = null;
  state.confirmedPayment = false;
  announce(`Please review. Recipient: ${option.dataset.name}. Amount: ${formatRupees(amount)}. Confirm only if both details are correct.`);
  return true;
}

document.querySelector("#review-payment").addEventListener("click", () => {
  void showPaymentReview();
});

async function confirmPendingPayment() {
  if (!state.pendingConfirmationToken) {
    showError("Review the payment details before confirming.");
    return false;
  }
  try {
    await request("/confirm-payment", jsonOptions({
      confirmation_token: state.pendingConfirmationToken,
    }));
    state.confirmedPayment = true;
    return true;
  } catch (error) {
    showError(error.message);
    return false;
  }
}

document.querySelector("#confirm-payment").addEventListener("click", async () => {
  if (!(await confirmPendingPayment())) return;
  elements.paymentAuth.hidden = false;
  state.voiceFlow = {
    kind: "payment",
    step: "pin",
    microphoneReady: false,
    answers: {},
  };
  announce("Details confirmed. Activate Speak my PIN, then complete speaker verification. Say cancel to stop.");
});

async function beginPaymentAuthentication(flow = null) {
  const paymentFlow = flow?.kind === "payment"
    ? flow
    : { kind: "payment", step: "pin", microphoneReady: false, answers: {} };
  state.voiceFlow = paymentFlow;
  paymentFlow.step = "pin";
  if (!state.voiceRegistered) {
    showScreen("speaker-verification");
    await announceAndWait("Before payment, record your speaker profile. Your PIN is not included in the voice sample. Say cancel to stop.");
    return;
  }
  try {
    state.pendingPin = await capturePin("payment");
    showScreen("payment-confirmation");
    elements.paymentAuth.hidden = false;
    document.querySelector("#verify-payment-voice").disabled = false;
    await announceAndWait("PIN received. Now verify your speaker by repeating the two words I say. Your PIN is not included in the recording.");
    await verifyPaymentVoice();
  } catch (error) {
    state.pendingPin = null;
    if (error.message !== "Voice interaction was cancelled.") {
      showError(error.message);
    }
  }
}

async function verifyPaymentVoice() {
  if (!state.voiceRegistered) {
    showError("Record your voice sample before making a payment.");
    return;
  }
  if (!state.pendingPin) {
    showError("Speak your PIN before verifying your speaker for this payment.");
    return;
  }
  const button = document.querySelector("#verify-payment-voice");
  button.disabled = true;
  try {
    const audio = await captureVoiceChallenge();
    const form = new FormData();
    form.append("audio", audio, "payment-verification.wav");
    const result = await request("/verify-voice", {
      method: "POST",
      body: form,
    });
    if (!result.verified) {
      state.voiceToken = null;
      elements.payNow.disabled = true;
      elements.verificationState.textContent = result.message;
      showError(result.message);
      return;
    }
    state.voiceToken = result.voice_token;
    state.voiceFlow = null;
    elements.verificationState.textContent = "Voice verified. The one-time authorization expires in five minutes.";
    elements.payNow.disabled = false;
    showScreen("payment-confirmation", false);
    await announceAndWait("Speaker verification succeeded. Say Make simulated payment, or activate the Make simulated payment button.");
  } catch (error) {
    state.voiceToken = null;
    elements.payNow.disabled = true;
    elements.verificationState.textContent = error.message;
    if (error.message !== "Voice interaction was cancelled.") showError(error.message);
  } finally {
    button.disabled = false;
  }
}

document.querySelector("#verify-payment-voice").addEventListener("click", () => {
  void verifyPaymentVoice();
});

async function makePayment() {
  const pin = state.pendingPin;
  const amount = elements.amount.value;
  if (!pin || !/^[0-9]{4,6}$/.test(pin)) {
    showError("Speak your 4 to 6 digit PIN before continuing.");
    return;
  }
  if (!state.voiceToken) {
    showError("Verify your voice again before making this payment.");
    return;
  }
  if (!state.confirmedPayment || !state.pendingConfirmationToken) {
    showError("Confirm the recipient and amount before making this payment.");
    return;
  }
  state.idempotencyKey = state.idempotencyKey || window.crypto.randomUUID();
  elements.payNow.disabled = true;
  try {
    const result = await request("/pay", jsonOptions({
      amount,
      pin,
      voice_token: state.voiceToken,
      confirmation_token: state.pendingConfirmationToken,
      idempotency_key: state.idempotencyKey,
    }));
    state.voiceToken = null;
    state.voiceFlow = null;
    state.pendingPin = null;
    elements.balance.textContent = formatRupees(result.remaining_balance);
    updateBalanceTimestamp();
    resetPaymentFlow();
    elements.successSummary.textContent = `${formatRupees(result.amount)} sent to ${result.recipient}. Your new demo balance is ${formatRupees(result.remaining_balance)}.`;
    showScreen("payment-success");
    await announceAndWait(`Simulated payment successful. ${formatRupees(result.amount)} sent to ${result.recipient}. Remaining demo balance: ${formatRupees(result.remaining_balance)}.`);
    try {
      await loadHistory();
    } catch (error) {
      showError(`Payment succeeded, but transaction history could not be refreshed: ${error.message}`);
    }
  } catch (error) {
    state.pendingPin = null;
    showError(error.message);
  } finally {
    elements.payNow.disabled = !state.voiceToken;
  }
}

elements.payNow.addEventListener("click", () => {
  void makePayment();
});

document.querySelector("#refresh-balance").addEventListener("click", async () => {
  if (!state.userId) {
    showError("Sign in to view your wallet balance.");
    return;
  }
  try {
    await loadBalance();
    announce(`Your simulated wallet balance is ${elements.balance.textContent}.`);
  } catch (error) {
    showError(error.message);
  }
});

document.querySelector("#refresh-history").addEventListener("click", async () => {
  try {
    await loadHistory();
    announce("Transaction history refreshed.");
  } catch (error) {
    showError(error.message);
  }
});

window.setTimeout(() => {
  showScreen("welcome", false);
}, 0);
