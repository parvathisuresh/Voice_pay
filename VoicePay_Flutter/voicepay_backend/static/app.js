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
  paymentRequestList: document.querySelector("#payment-request-list"),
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
  phone: "",
  voiceRegistered: false,
  voiceToken: null,
  activeRecognition: null,
  voiceFlow: null,
  lastInstruction: "",
  speechResolve: null,
  repeatRequested: false,
  activeScreen: "welcome",
  pendingAuth: null,
  voiceStatus: "idle",
  speechVoiceWaited: false,
  pendingConfirmationToken: null,
  confirmedPayment: false,
  idempotencyKey: null,
  latestIncoming: null,
  lastIncomingSeenId: null,
  transactions: [],
  paymentRequests: [],
  paymentRequestId: null,
};

const authenticatedScreens = new Set([
  "dashboard",
  "send-money",
  "receive-money",
  "recipient-selection",
  "payment-confirmation",
  "payment-success",
  "transaction-history",
  "settings",
  "speaker-verification",
]);

let statusTimer;
const KEEP_VOICE_ASSISTANCE_ACTIVE = Symbol("keepVoiceAssistanceActive");

function updateVoiceAssistanceButtons() {
  const active = Boolean(state.voiceFlow);
  for (const button of document.querySelectorAll("#global-voice, #welcome-voice")) {
    const label = button.querySelector("[data-voice-label]");
    if (label) label.textContent = active ? "Cancel Voice Assistance" : "Start Voice Assistance";
    button.setAttribute("aria-label", active ? "Cancel Voice Assistance" : "Start Voice Assistance");
    button.setAttribute("aria-pressed", String(active));
  }
}

async function loadPaymentRequests() {
  const result = await request("/payment-requests");
  state.paymentRequests = result.payment_requests;
  renderPaymentRequests(elements.paymentRequestList, state.paymentRequests);
}

function renderPaymentRequests(container, paymentRequests) {
  container.replaceChildren();
  if (paymentRequests.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "There are no simulated payment requests yet.";
    container.append(empty);
    return;
  }

  for (const paymentRequest of paymentRequests) {
    const card = document.createElement("article");
    card.className = "payment-request-card";
    const heading = document.createElement("h3");
    heading.textContent = paymentRequest.role === "incoming"
      ? `${paymentRequest.requester_name} (${paymentRequest.requester_phone}) requested money`
      : `You requested money from ${paymentRequest.payer_name} (${paymentRequest.payer_phone})`;
    const details = document.createElement("p");
    details.textContent = `${formatRupees(paymentRequest.amount)} · Request ${paymentRequest.id}`;
    const status = document.createElement("p");
    status.className = "muted";
    status.textContent = `${paymentRequest.status.toLowerCase()} · ${new Date(paymentRequest.created_at).toLocaleString()}`;
    card.append(heading, details, status);
    if (paymentRequest.role === "incoming" && paymentRequest.status === "PENDING") {
      const payButton = document.createElement("button");
      payButton.className = "button button-primary";
      payButton.type = "button";
      payButton.dataset.payRequestId = String(paymentRequest.id);
      payButton.textContent = `Pay request from ${paymentRequest.requester_name}`;
      card.append(payButton);
    }
    if (paymentRequest.transaction_id) {
      const transaction = document.createElement("p");
      transaction.className = "muted";
      transaction.textContent = `Completed in transaction ${paymentRequest.transaction_id}.`;
      card.append(transaction);
    }
    container.append(card);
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

function speak(message, rate = 0.96) {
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
      utterance.rate = rate;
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
      ? "Say “Send money”, “Receive money”, or “Check balance”"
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

function getVoiceNavigationTarget(transcript) {
  const words = transcript.toLowerCase().replace(/-/g, " ").trim().replace(/^please\s+/, "");
  if (/^(go back|back|previous screen)( please)?$/.test(words)) return "back";
  if (/^(help|read help|instructions)( please)?$/.test(words)) return "help";
  if (/^(?:(?:go to|open|show)\s+)?(dashboard|home|wallet)( please)?$/.test(words)) {
    return "dashboard";
  }
  if (/^(?:(?:go to|open|show)\s+)?send (money|payment)(?:\s+(?:to|for)\s+.+)?$/.test(words)) {
    return "send-money";
  }
  if (/^(?:(?:go to|open|show)\s+)?receive (money|payment)( please)?$/.test(words)) {
    return "receive-money";
  }
  if (/^(?:(?:go to|open|show)\s+)?settings( please)?$/.test(words)) return "settings";
  if (/^(?:(?:go to|open|show)\s+)?(view history|transaction history|payment history|history)( please)?$/.test(words)) {
    return "transaction-history";
  }
  return null;
}

function voiceBackTarget() {
  if (state.activeScreen === "speaker-verification" && state.voiceFlow?.kind === "payment") {
    return "send-money";
  }
  if (state.activeScreen === "voice-pin") {
    return state.voiceFlow?.kind === "register"
      ? "register"
      : state.voiceFlow?.kind === "login"
        ? "login"
        : state.voiceFlow?.kind === "payment"
          ? "send-money"
          : "welcome";
  }
  return {
    welcome: null,
    register: "welcome",
    login: "welcome",
    "speaker-verification": "dashboard",
    dashboard: null,
    "send-money": "dashboard",
    "receive-money": "dashboard",
    "recipient-selection": "send-money",
    "payment-confirmation": "send-money",
    "payment-success": "dashboard",
    "transaction-history": "dashboard",
    settings: "dashboard",
    help: state.userId ? "dashboard" : "welcome",
  }[state.activeScreen] || null;
}

async function announceScreenInstructions(screen, transactions = null) {
  const instructions = {
    welcome: "Welcome to VoicePay, a simulated wallet. Say Create wallet, Sign in, or Help.",
    register: "Wallet registration is open. Say Start voice setup to provide your name and mobile number, or use the labelled form. Say Go back to return to welcome.",
    login: "Sign in is open. Say Start voice sign in to provide your phone number, PIN, and speaker verification, or use the labelled form.",
    dashboard: `Your wallet dashboard is open. Your balance is ${elements.balance.textContent}. Say Send money, Receive money, View history, or Help.`,
    "send-money": "Send money is open. Say a saved recipient's full name or their registered phone number. Then say the amount in rupees. VoicePay will read the details back and ask you to confirm before any simulated payment.",
    "receive-money": `Receive money is open. Your registered name is ${state.name}. Say Request money to create a request, or say View history to review transactions. You can also use the labelled form.`,
    "transaction-history": transactions?.length
      ? `Transaction history. ${transactions.slice(0, 5).map((item) =>
        `${item.transaction_type === "incoming" ? "Received from" : "Sent to"} ${
          item.transaction_type === "incoming" ? item.sender_name : item.receiver_name
        }, ${formatRupees(item.amount)}, status ${item.status}.`,
      ).join(" ")}`
      : "Transaction history is open. There are no simulated payments yet.",
    settings: "Settings and privacy is open. Say Go back to return to your wallet, or Help for guidance.",
    help: "VoicePay is a simulated-payment prototype and never sends real money. Say Go to dashboard, Send money, Receive money, View history, or Go back. Say Repeat to hear the current instruction again and Cancel to stop a voice interaction. Payments require spoken confirmation, your private PIN, and speaker verification.",
  };
  await announceAndWait(instructions[screen] || "This section is open. Say Help or Go back.");
}

async function navigateByVoice(
  target,
  { startSendFlow = false, transcript = "" } = {},
) {
  if (target === "back") target = voiceBackTarget();
  if (!target) {
    await announceAndWait("You are already at the first screen. Say Help for voice commands.");
    return KEEP_VOICE_ASSISTANCE_ACTIVE;
  }

  if (state.voiceFlow && state.voiceFlow.kind !== "command") {
    cancelVoiceInteraction(false);
  }
  if (
    (state.activeScreen === "payment-confirmation" || state.activeScreen === "recipient-selection") &&
    target !== state.activeScreen
  ) {
    resetPaymentFlow();
  }

  const screen = showScreen(target);
  if (!screen) return KEEP_VOICE_ASSISTANCE_ACTIVE;

  let transactions = null;
  if (target === "dashboard" && state.userId) {
    await Promise.all([loadBalance(), loadHistory()]);
  } else if (target === "send-money" || target === "recipient-selection") {
    await loadBeneficiaries();
  } else if (target === "receive-money") {
    await loadPaymentRequests();
  } else if (target === "transaction-history") {
    transactions = await loadHistory();
  }

  if (target === "send-money" && startSendFlow) {
    const spokenPayment = transcript.replace(/^go to /i, "").trim();
    await startVoicePayment(spokenPayment === "send money" ? "" : spokenPayment);
    return state.voiceFlow?.kind === "command"
      ? KEEP_VOICE_ASSISTANCE_ACTIVE
      : undefined;
  }
  await announceScreenInstructions(target, transactions);
  return KEEP_VOICE_ASSISTANCE_ACTIVE;
}

async function handleVoiceNavigationCommand(transcript) {
  if (isRepeatCommand(transcript)) {
    await repeatCurrentInstruction();
    return KEEP_VOICE_ASSISTANCE_ACTIVE;
  }
  const target = getVoiceNavigationTarget(transcript);
  if (!target) return false;
  return navigateByVoice(target, {
    startSendFlow: target === "send-money",
    transcript,
  });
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
    if (target === "help") {
      void announceScreenInstructions("help");
    }
    if (target === "receive-money") {
      loadPaymentRequests().catch((error) => showError(error.message));
    }
    if (target === "send-money" || target === "recipient-selection") {
      loadBeneficiaries().catch((error) => showError(error.message));
    }
  });
}

async function announceAndWait(message, rate = 0.96) {
  window.clearTimeout(statusTimer);
  elements.error.textContent = "";
  elements.status.textContent = message;
  setVoiceStatus(message);
  const spoke = await speak(message, rate);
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
const API_BASE_URL = "http://127.0.0.1:8000";

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.sessionToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${state.sessionToken}`);
  }
  options = { ...options, headers };
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, options);
  } catch {
    throw new Error(
      `Cannot reach the VoicePay backend at ${API_BASE_URL}. ` +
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
  state.phone = session.phone || "";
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
  document.querySelector("#receive-account-name").textContent = state.name;
  document.querySelector("#receive-account-phone").textContent = state.phone;
  for (const control of document.querySelectorAll("[data-auth-only]")) control.hidden = false;
  resetPaymentFlow();
  showScreen("dashboard");
  setVoiceStatus("Ready to listen. Tap the microphone and say a command.", false, "ready");
  await Promise.all([
    loadBalance(),
    loadBeneficiaries(),
    loadHistory(),
    loadPaymentRequests(),
  ]);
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
  const selected = elements.recipient.selectedOptions[0];
  const directRecipient = selected?.value.startsWith("account-")
    ? {
      value: selected.value,
      name: selected.dataset.name,
      phone: selected.dataset.phone,
      recipientUserId: selected.dataset.recipientUserId,
    }
    : null;
  elements.recipient.replaceChildren(new Option("Choose a saved recipient", ""));
  for (const person of result.beneficiaries) {
    const option = new Option(`${person.name} — ${person.upi_id}`, String(person.id));
    option.dataset.name = person.name;
    option.dataset.recipientUserId = String(person.recipient_user_id);
    elements.recipient.add(option);
  }
  if (
    directRecipient &&
    ![...elements.recipient.options].some(
      (option) => option.dataset.recipientUserId === directRecipient.recipientUserId,
    )
  ) {
    const option = new Option(
      `${directRecipient.name} — ${directRecipient.phone}`,
      directRecipient.value,
    );
    option.dataset.name = directRecipient.name;
    option.dataset.phone = directRecipient.phone;
    option.dataset.recipientUserId = directRecipient.recipientUserId;
    elements.recipient.add(option);
  }
  if ([...elements.recipient.options].some((option) => option.value === currentId)) {
    elements.recipient.value = currentId;
  }
}

function resetPaymentFlow() {
  state.voiceToken = null;
  state.pendingConfirmationToken = null;
  state.paymentRequestId = null;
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
  state.transactions = result.transactions;
  state.latestIncoming = result.transactions.find(
    (item) => item.transaction_type === "incoming" && item.status === "SUCCESS",
  ) || null;
  renderTransactions(elements.history, result.transactions, "No simulated payments yet.");
  renderTransactions(elements.recentTransactions, result.transactions.slice(0, 3), "No recent payments yet.");
  return result.transactions;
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
    return "Sorry, I couldn't understand your command. Please say send money, receive money, request money, pay a request, balance, history, help, or sign out. You can say cancel to stop.";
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
      state.lastInstruction = nextPrompt;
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
      if (handled === KEEP_VOICE_ASSISTANCE_ACTIVE) {
        nextPrompt = state.userId
          ? "Say Go to dashboard, Send money, Receive money, Request money, Pay a request, Check balance, View history, Settings, Help, Repeat, or Cancel."
          : "Say Create wallet, Sign in, Help, Repeat, or Cancel.";
        continue;
      }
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
    if (/\bhelp\b/.test(transcript)) {
      await announceScreenInstructions("help");
      continue;
    }
    const navigationTarget = getVoiceNavigationTarget(transcript);
    if (navigationTarget) {
      await navigateByVoice(navigationTarget);
      throw new Error("Voice interaction was cancelled.");
    }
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

function cancelVoiceInteraction(announceCancellation = true) {
  const wasPaymentFlow = state.voiceFlow?.kind === "payment";
  const cancelledKind = state.voiceFlow?.kind;
  const recognition = state.activeRecognition;
  state.voiceFlow = null;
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
  if (announceCancellation) {
    setVoiceStatus("Voice interaction cancelled. VoicePay cleared any in-progress PIN.");
    announce("Voice interaction cancelled.");
  }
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
    if (/\bhelp\b/.test(transcript)) {
      await announceAndWait(
        "Your PIN must be 4 to 6 digits. Speak it privately. VoicePay will not repeat or record it. " +
        "Say Repeat to hear the instruction again or Cancel to stop.",
      );
      continue;
    }
    const navigationTarget = getVoiceNavigationTarget(transcript);
    if (navigationTarget) {
      await navigateByVoice(navigationTarget);
      throw new Error("Voice interaction was cancelled.");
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

  await ensureMicrophoneAvailable(state.voiceFlow);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const challenge = createVoiceChallenge();
    let speakSlowly = false;
    let readyToRecord = false;

    while (!readyToRecord) {
      await announceAndWait(
        `For speaker verification, the two words are: ${challenge}. ` +
        "Your PIN is private and is not part of this recording. Repeat only these two words after I announce that recording has started. " +
        "Say Repeat, Speak slowly, Help, or Ready to record. Say Cancel to stop.",
        speakSlowly ? 0.68 : 0.88,
      );
      const command = (await listenForSpeech(
        "Say Repeat, Speak slowly, Help, or Ready to record.",
      )).toLowerCase().trim();

      if (isCancelCommand(command)) {
        cancelVoiceInteraction();
        throw new Error("Voice interaction was cancelled.");
      }
      if (isRepeatCommand(command) || /\bsay it again\b|\bspeak again\b/.test(command)) {
        continue;
      }
      if (/\bspeak slowly\b|\bslow down\b|\bmore slowly\b/.test(command)) {
        speakSlowly = true;
        await announceAndWait("I will speak more slowly.");
        continue;
      }
      if (/\bhelp\b/.test(command)) {
        await announceAndWait(
          "I will say two words. You can ask me to repeat them or speak slowly as often as you need. " +
          "When ready, say Ready to record. I will then announce the recording and you should repeat only the two words. Your PIN is never recorded.",
        );
        continue;
      }
      if (getVoiceNavigationTarget(command)) {
        await navigateByVoice(getVoiceNavigationTarget(command));
        throw new Error("Voice interaction was cancelled.");
      }
      if (/^(ready|ready to record|start recording|begin recording|record now|go ahead)$/.test(command)) {
        readyToRecord = true;
        continue;
      }
      await announceAndWait(
        "I did not recognize that command. Say Repeat, Speak slowly, Help, or Ready to record.",
      );
    }

    await announceAndWait(
      `Recording starts now. Repeat only the two words: ${challenge}. Do not say your PIN.`,
    );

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
    await announceAndWait("Recording has finished.");
    if (spoken === challenge) return audio;
    await announceAndWait(
      "I could not recognize the two words. I will provide a new phrase. You can ask me to repeat it or speak slowly before recording.",
    );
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

async function enrollVoiceProfile() {
  if (!state.userId) {
    showError("Sign in before recording your speaker profile.");
    return false;
  }

  const paymentFlow = state.voiceFlow?.kind === "payment" ? state.voiceFlow : null;
  const enrollmentFlow = paymentFlow || {
    kind: "enrollment",
    step: "challenge",
    microphoneReady: Boolean(state.voiceFlow?.microphoneReady),
  };
  state.voiceFlow = enrollmentFlow;
  showScreen("speaker-verification");

  try {
    await announceAndWait(
      "Speaker profile setup is starting. I will say two words. " +
      "Your PIN is private and will not be recorded.",
    );
    const audio = await captureVoiceChallenge();
    const form = new FormData();
    form.append("audio", audio, "voice-profile.wav");
    const result = await request("/register-voice", { method: "POST", body: form });
    state.voiceRegistered = true;
    elements.voiceState.textContent =
      "Your speaker sample is saved. Verify your voice separately for every payment.";
    if (elements.speakerStatus) elements.speakerStatus.textContent = result.message;

    if (paymentFlow) {
      state.voiceFlow = paymentFlow;
      await announceAndWait("Speaker profile saved successfully. Now speak your PIN for this payment.");
      await beginPaymentAuthentication(paymentFlow);
    } else {
      state.voiceFlow = null;
      showScreen("dashboard");
      await announceAndWait(
        "Your speaker profile was registered successfully. Your wallet is ready. " +
        "Say Send money, Receive money, View history, or Help.",
      );
    }
    return true;
  } catch (error) {
    if (state.voiceFlow === enrollmentFlow) {
      state.voiceFlow = paymentFlow;
    }
    if (error.message !== "Voice interaction was cancelled.") {
      showScreen("speaker-verification", false);
      const failureMessage =
        `Speaker registration was unsuccessful. Your wallet is still available. ${error.message} ` +
        "You can retry with the Record my voice sample button.";
      elements.voiceState.textContent = failureMessage;
      showError(failureMessage);
    }
    return false;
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
  let pin = "";
  try {
    pin = await capturePin(kind);
    if (kind === "register") {
      const result = await request("/register", jsonOptions({
        name: details.name,
        phone: details.phone,
        pin,
      }));
      pin = "";
      state.pendingAuth = null;
      elements.registerForm.reset();
      await setUser({
        user_id: result.user_id,
        name: result.name,
        phone: result.phone,
        balance: result.balance,
        voice_registered: result.voice_registered,
        session_token: result.session_token,
      });
      showScreen("speaker-verification");
      if (flow.microphoneReady) {
        await announceAndWait(
          "Your demo wallet was created successfully. I will now set up your speaker profile automatically. " +
          "Your PIN was not recorded.",
        );
        const enrolled = await enrollVoiceProfile();
        if (enrolled && flow.returnToCommand) {
          state.voiceFlow = flow.returnToCommand;
        }
      } else {
        state.voiceFlow = null;
        await announceAndWait(
          "Your demo wallet was created successfully. Activate Record my voice sample when you are ready. " +
          "Your PIN is not part of that recording.",
        );
      }
      return;
    }

    await announceAndWait("PIN received. Next, repeat the two words I say for speaker verification. Your PIN will not be recorded as audio.");
    const speakerAudio = await captureVoiceChallenge();
    const form = new FormData();
    form.append("phone", details.phone);
    form.append("pin", pin);
    form.append("audio", speakerAudio, "speaker-verification.wav");
    const session = await request("/login", { method: "POST", body: form });
    pin = "";
    state.voiceFlow = null;
    state.pendingAuth = null;
    elements.loginForm.reset();
    await setUser(session);
    const message = session.voice_profile_created
      ? `Welcome back, ${session.name}. Your speaker profile was enrolled for this existing wallet. Future sign-ins will verify your speaker.`
      : `Welcome back, ${session.name}. Your simulated wallet is ready.`;
    await announceAndWait(message);
    if (flow.returnToCommand) state.voiceFlow = flow.returnToCommand;
  } catch (error) {
    pin = "";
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
  const returnToCommand = state.voiceFlow?.kind === "command" ? state.voiceFlow : null;
  const flow = { kind, step: "starting", microphoneReady, answers: {} };
  if (returnToCommand) flow.returnToCommand = returnToCommand;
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

async function findVoiceRecipient(spokenRecipient) {
  const phone = phoneDigitsFromSpeech(spokenRecipient);
  if (/^\d{7,15}$/.test(phone)) {
    const result = await request(`/match-recipient?phone=${encodeURIComponent(phone)}`);
    return result.matches[0] || null;
  }
  return findExactRecipient(spokenRecipient);
}

function selectVoiceRecipient(recipient) {
  let option = [...elements.recipient.options].find(
    (item) => item.dataset.recipientUserId === String(recipient.recipient_user_id),
  );
  if (!option) {
    const isBeneficiary = recipient.upi_id != null;
    option = new Option(
      `${recipient.name} — ${recipient.phone || recipient.upi_id || ""}`,
      isBeneficiary ? String(recipient.id) : `account-${recipient.recipient_user_id}`,
    );
    elements.recipient.add(option);
  }
  option.dataset.name = recipient.name;
  option.dataset.recipientUserId = String(recipient.recipient_user_id);
  if (recipient.phone) option.dataset.phone = recipient.phone;
  elements.recipient.value = option.value;
  return option;
}

async function lookupRecipientByPhone() {
  const phone = document.querySelector("#recipient-phone").value.trim();
  if (!/^\+?[0-9]{7,15}$/.test(phone)) {
    showError("Enter a registered phone number with 7 to 15 digits.");
    document.querySelector("#recipient-phone").focus();
    return;
  }
  try {
    const result = await request(
      `/match-recipient?phone=${encodeURIComponent(phone)}`,
    );
    const recipient = result.matches[0];
    if (!recipient) {
      showError("No registered wallet uses that phone number.");
      return;
    }
    let option = [...elements.recipient.options].find(
      (item) => Number(item.dataset.recipientUserId) === recipient.recipient_user_id,
    );
    if (!option) {
      option = new Option(
        `${recipient.name} — ${recipient.phone}`,
        `account-${recipient.recipient_user_id}`,
      );
      elements.recipient.add(option);
    }
    option.dataset.name = recipient.name;
    option.dataset.phone = recipient.phone;
    option.dataset.recipientUserId = String(recipient.recipient_user_id);
    elements.recipient.value = option.value;
    document.querySelector("#recipient-lookup-result").textContent =
      `Registered recipient: ${recipient.name}, ${recipient.phone}.`;
    await announceAndWait(
      `I found ${recipient.name}, registered with phone number ${recipient.phone}.`,
    );
  } catch (error) {
    showError(error.message);
  }
}

document.querySelector("#lookup-recipient").addEventListener("click", () => {
  void lookupRecipientByPhone();
});

async function savePaymentRequest(payerPhone, amount) {
  const result = await request("/payment-requests", jsonOptions({
    payer_phone: payerPhone,
    amount,
  }));
  await loadPaymentRequests();
  const paymentRequest = result.payment_request;
  await announceAndWait(
    `Payment request ${paymentRequest.id} for ${formatRupees(paymentRequest.amount)} ` +
    `has been sent to ${paymentRequest.payer_name}. It is pending.`,
  );
  return paymentRequest;
}

document.querySelector("#payment-request-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const payerPhone = String(form.get("payer_phone")).trim();
  const amount = String(form.get("amount")).trim();
  try {
    await savePaymentRequest(payerPhone, amount);
    formElement.reset();
  } catch (error) {
    showError(error.message);
  }
});

document.querySelector("#refresh-payment-requests").addEventListener("click", async () => {
  try {
    await loadPaymentRequests();
    await announceAndWait("Payment requests refreshed.");
  } catch (error) {
    showError(error.message);
  }
});

async function createPaymentRequestByVoice() {
  showScreen("receive-money");
  await loadPaymentRequests();
  const phoneTranscript = await askSpeech(
    "Please say the registered mobile number of the person you are requesting money from, one digit at a time.",
  );
  const payerPhone = phoneDigitsFromSpeech(phoneTranscript);
  if (!/^\d{7,15}$/.test(payerPhone)) {
    await announceAndWait("I could not recognize a valid registered phone number. Please say request money again and retry.");
    return;
  }
  const amountTranscript = await askSpeech(
    "Please say the amount in rupees that you are requesting.",
  );
  const requestedAmount = findSpokenAmount(amountTranscript);
  if (
    !requestedAmount ||
    !/^\d+(?:\.\d{1,2})?$/.test(requestedAmount.value) ||
    !Number.isFinite(Number(requestedAmount.value)) ||
    Number(requestedAmount.value) <= 0
  ) {
    await announceAndWait("I could not recognize a valid amount. No payment request was created.");
    return;
  }
  const spokenPayerPhone = payerPhone.split("").join(" ");
  const confirmation = `You are requesting ${formatRupees(requestedAmount.value)} from the phone number ${spokenPayerPhone}. Say yes to create this request, or no to cancel.`;
  await announceAndWait(confirmation);
  if (!(await confirmSpokenValue("Please say yes to create the request, or no to cancel."))) {
    await announceAndWait("Payment request cancelled. No request was created.");
    return;
  }
  await savePaymentRequest(payerPhone, requestedAmount.value);
}

async function startPaymentRequestPayment(paymentRequest, voiceInitiated = false) {
  if (
    paymentRequest.role !== "incoming" ||
    paymentRequest.status !== "PENDING"
  ) {
    showError("This payment request is not available to pay.");
    return;
  }
  resetPaymentFlow();
  const recipientId = Number(paymentRequest.requester_id);
  let option = [...elements.recipient.options].find(
    (item) => Number(item.dataset.recipientUserId) === recipientId,
  );
  if (!option) {
    option = new Option(
      `${paymentRequest.requester_name} — ${paymentRequest.requester_phone}`,
      `account-${recipientId}`,
    );
    option.dataset.name = paymentRequest.requester_name;
    option.dataset.phone = paymentRequest.requester_phone;
    option.dataset.recipientUserId = String(recipientId);
    elements.recipient.add(option);
  }
  elements.recipient.value = option.value;
  elements.amount.value = String(paymentRequest.amount);
  state.paymentRequestId = paymentRequest.id;
  const paymentFlow = voiceInitiated
    ? {
      kind: "payment",
      step: "confirm",
      microphoneReady: Boolean(state.voiceFlow?.microphoneReady),
      voiceInitiated: true,
      answers: { recipient: paymentRequest.requester_name, amount: paymentRequest.amount },
    }
    : null;
  if (paymentFlow && state.voiceFlow?.kind === "command") {
    paymentFlow.returnToCommand = state.voiceFlow;
  }
  if (paymentFlow) state.voiceFlow = paymentFlow;
  if (await showPaymentReview({ announceReview: !voiceInitiated })) {
    await announceAndWait(
      `${paymentRequest.requester_name} requested ${formatRupees(paymentRequest.amount)}. ` +
      `You are paying this request to ${paymentRequest.requester_name}, phone number ending in ` +
      `${paymentRequest.requester_phone.slice(-2).split("").join(" ")}. ` +
      "Your PIN and voice verification are still required.",
    );
    if (voiceInitiated) {
      const answer = await askSpeech(
        `Say Confirm to pay ${formatRupees(paymentRequest.amount)} to ${paymentRequest.requester_name}, or No to cancel.`,
      );
      if (!isYesCommand(answer)) {
        state.voiceFlow = null;
        resetPaymentFlow();
        await announceAndWait("Payment request was not paid. No transfer was made.");
        return;
      }
      if (!(await confirmPendingPayment())) return;
      if (!state.voiceRegistered) {
        showScreen("speaker-verification");
        await announceAndWait(
          "You confirmed this simulated payment. I will register your speaker profile automatically. Your PIN is not part of that recording.",
        );
        await enrollVoiceProfile();
      } else {
        await beginPaymentAuthentication(paymentFlow);
      }
    }
  }
}

elements.paymentRequestList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-pay-request-id]");
  if (!button) return;
  const paymentRequest = state.paymentRequests.find(
    (item) => item.id === Number(button.dataset.payRequestId),
  );
  if (paymentRequest) void startPaymentRequestPayment(paymentRequest);
});

async function startVoicePayment(transcript = "") {
  const microphoneReady = Boolean(state.voiceFlow?.microphoneReady);
  const returnToCommand = state.voiceFlow?.kind === "command" ? state.voiceFlow : null;
  const flow = {
    kind: "payment",
    step: "recipient",
    microphoneReady,
    voiceInitiated: true,
    answers: {},
  };
  if (returnToCommand) flow.returnToCommand = returnToCommand;
  state.voiceFlow = flow;
  try {
    let words = transcript.toLowerCase().replace(/-/g, " ").trim();
    let spokenName = words
      .replace(/^(please\s+)?(pay|send|transfer)(?:\s+money)?\s+/, "")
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
        spokenName = (await askSpeech(
          "Who would you like to pay? Say the saved recipient's full name or their registered phone number, one digit at a time.",
        ))
          .replace(/[,.!?]+$/g, "")
          .trim();
      }
      recipient = await findVoiceRecipient(spokenName);
      if (!recipient) {
        await announceAndWait(
          `I could not find ${spokenName} as a registered recipient. ` +
          "Please say the full name of a saved recipient or a registered phone number, or say Cancel.",
        );
        spokenName = "";
      }
    }
    const recipientOption = selectVoiceRecipient(recipient);
    flow.answers.recipient = { id: recipientOption.value, name: recipient.name };
    const recipientDetails = recipientOption.dataset.phone
      ? `${recipient.name}, phone number ending in ${recipientOption.dataset.phone.slice(-2).split("").join(" ")}`
      : recipient.name;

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

    const confirmation = `You are about to send ${formatRupees(amount.value)} to ${recipientDetails}. Say confirm to continue, or cancel to stop.`;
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

    elements.recipient.value = recipientOption.value;
    elements.amount.value = amount.value;
    await showPaymentReview({ announceReview: false });
    if (!(await confirmPendingPayment())) return;
    elements.paymentAuth.hidden = false;
    state.voiceFlow.step = "pin";
    if (!state.voiceRegistered) {
      showScreen("speaker-verification");
      await announceAndWait(
        `You confirmed ${formatRupees(amount.value)} to ${recipient.name}. ` +
        "I will register your speaker profile automatically. Your PIN is not part of that recording.",
      );
      await enrollVoiceProfile();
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
    voiceInitiated: true,
    answers: {
      recipient: { id: recipientOption.value, name: parsed.recipient },
      amount: parsed.amount,
      confirmed: false,
    },
  };
  if (state.voiceFlow?.kind === "command") {
    flow.returnToCommand = state.voiceFlow;
  }
  state.voiceFlow = flow;
  state.pendingConfirmationToken = parsed.confirmation_token;
  elements.recipient.value = recipientOption.value;
  elements.amount.value = String(parsed.amount);
  await showPaymentReview({ prepare: false, announceReview: false });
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
  } else if (await handleVoiceNavigationCommand(words) !== false) {
    return KEEP_VOICE_ASSISTANCE_ACTIVE;
  } else if (/\b(create|register|new)\b.*\b(wallet|account)\b/.test(words) || /\bcreate wallet\b/.test(words)) {
    await startAuthConversation("register");
    return state.voiceFlow?.kind === "command"
      ? KEEP_VOICE_ASSISTANCE_ACTIVE
      : undefined;
  } else if (/\b(sign in|log ?in|login|existing wallet)\b/.test(words)) {
    await startAuthConversation("login");
    return state.voiceFlow?.kind === "command"
      ? KEEP_VOICE_ASSISTANCE_ACTIVE
      : undefined;
  } else if (/\b(register|registration|sign up|create account)\b/.test(words)) {
    showScreen("register");
    await announceAndWait("Wallet registration is ready. Say your name and mobile number using Start voice setup, or complete the labelled fields.");
    return KEEP_VOICE_ASSISTANCE_ACTIVE;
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
  const navigationResult = await handleVoiceNavigationCommand(words);
  if (navigationResult !== false) {
    return navigationResult;
  }
  if (words.includes("settings")) {
    showScreen("settings");
    await announceAndWait("Settings and privacy information is shown.");
    return KEEP_VOICE_ASSISTANCE_ACTIVE;
  }
  if (/\b(request|ask)\b.*\b(money|payment)\b/.test(words)) {
    await createPaymentRequestByVoice();
    return state.voiceFlow?.kind === "command"
      ? KEEP_VOICE_ASSISTANCE_ACTIVE
      : undefined;
  }
  if (/\b(pay|accept)\b.*\brequest\b/.test(words)) {
    await loadPaymentRequests();
    const pending = state.paymentRequests.filter(
      (item) => item.role === "incoming" && item.status === "PENDING",
    );
    const matching = pending.filter((item) =>
      words.includes(item.requester_name.toLowerCase()),
    );
    const selected = matching.length === 1
      ? matching[0]
      : pending.length === 1
        ? pending[0]
        : null;
    if (selected) {
      await startPaymentRequestPayment(selected, true);
      return state.voiceFlow?.kind === "command"
        ? KEEP_VOICE_ASSISTANCE_ACTIVE
        : undefined;
    } else {
      await announceAndWait(
        pending.length
          ? "There is more than one pending request. Open Receive Money and choose which request to pay."
          : "There are no pending payment requests to pay.",
      );
      return KEEP_VOICE_ASSISTANCE_ACTIVE;
    }
  }
  if (/\b(receive|show)\b.*\b(money|payment|requests?)\b/.test(words)) {
    showScreen("receive-money");
    await loadPaymentRequests();
    await announceAndWait(
      `Receive Money is open. Your registered name is ${state.name}, and your registered phone number is ${state.phone}. ` +
      "You can create a request from a registered phone number or review existing payment requests.",
    );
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
      return KEEP_VOICE_ASSISTANCE_ACTIVE;
    }
    if (parsed.intent === "transaction_history") {
      showScreen("transaction-history");
      const transactions = await loadHistory();
      await announceScreenInstructions("transaction-history", transactions);
      return KEEP_VOICE_ASSISTANCE_ACTIVE;
    }
    if (parsed.intent === "receive_money") {
      showScreen("receive-money");
      await loadPaymentRequests();
      await announceAndWait(
        `Receive Money is open. Your registered name is ${state.name}, and your registered phone number is ${state.phone}. ` +
        parsed.message,
      );
      return KEEP_VOICE_ASSISTANCE_ACTIVE;
    }
    if (parsed.intent === "send_money") {
      if (parsed.requires_clarification) {
        await startVoicePayment(words);
      } else {
        await startVoicePaymentFromIntent(parsed);
      }
      return state.voiceFlow?.kind === "command"
        ? KEEP_VOICE_ASSISTANCE_ACTIVE
        : undefined;
    }
    if (parsed.intent === "unclear") {
      await announceAndWait(parsed.message);
      return KEEP_VOICE_ASSISTANCE_ACTIVE;
    }
  }
  if (/\b(sign out|log out|logout)\b/.test(words)) {
    document.querySelector("#sign-out").click();
    return;
  }
  if (/\b(verify|check)\b.*\b(voice|speaker)\b/.test(words)) {
    await beginPaymentAuthentication(state.voiceFlow);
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
  state.phone = "";
  state.voiceRegistered = false;
  state.voiceToken = null;
  state.pendingAuth = null;
  state.transactions = [];
  state.latestIncoming = null;
  state.lastIncomingSeenId = null;
  state.paymentRequests = [];
  elements.dashboardNotice.hidden = false;
  for (const control of document.querySelectorAll("[data-auth-only]")) control.hidden = true;
  elements.history.replaceChildren();
  showScreen("dashboard");
  elements.dashboardNotice.dataset.kind = "info";
  document.querySelector("#dashboard-notice-message").textContent =
    "You are signed out. Sign in to view your wallet balance or create a wallet to get started.";
  announce("You are signed out.");
});

function toggleVoiceAssistance() {
  if (state.voiceFlow) {
    cancelVoiceInteraction();
    return;
  }
  if (state.userId) {
    void listenOnce(
      handlePaymentCommand,
      "Say Go to dashboard, Send money, Receive money, Request money, Pay a request, Check balance, View history, Settings, Help, Go back, Repeat, or Cancel.",
    );
  } else {
    void listenOnce(handleWelcomeCommand, "Say Create wallet, Sign in, Help, Repeat, or Cancel.");
  }
}

document.querySelector("#welcome-voice").addEventListener("click", toggleVoiceAssistance);
document.querySelector("#global-voice").addEventListener("click", toggleVoiceAssistance);

document.querySelector("#dashboard-voice").addEventListener("click", () => {
  if (state.userId) {
    void listenOnce(
      handlePaymentCommand,
      "Say Go to dashboard, Send money, Receive money, Request money, Pay a request, Check balance, View history, Help, Go back, Repeat, or Cancel.",
    );
  } else {
    void listenOnce(handleWelcomeCommand, "Say Create wallet, Sign in, Help, Repeat, or Cancel.");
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
  "VoicePay is a simulated wallet and never sends real money. While Voice Assistance is active, say Go to dashboard, Send money, Receive money, Request money, View history, Go back, Help, Repeat, or Cancel. To send money, say a saved recipient's name or registered phone number and the amount. VoicePay reads the details back and requires your spoken confirmation, PIN, and speaker verification before a simulated payment. For a speaker phrase, say Repeat, Speak slowly, or Help before saying Ready to record. VoicePay never reads or records your PIN.",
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
  await enrollVoiceProfile();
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

async function showPaymentReview({ prepare = true, announceReview = true } = {}) {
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
        ...(state.paymentRequestId
          ? { payment_request_id: state.paymentRequestId }
          : {}),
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
  state.confirmedPayment = false;
  if (announceReview) {
    announce(`Please review. Recipient: ${option.dataset.name}. Amount: ${formatRupees(amount)}. Confirm only if both details are correct.`);
  }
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
  const flow = {
    kind: "payment",
    step: "pin",
    microphoneReady: false,
    answers: {},
  };
  state.voiceFlow = flow;
  try {
    const option = elements.recipient.selectedOptions[0];
    const amount = formatRupees(elements.amount.value);
    const confirmation = `You are about to send ${amount} to ${option.dataset.name}. Say yes to confirm these details, or no to cancel.`;
    await announceAndWait(confirmation);
    if (!(await confirmSpokenValue("Please say yes to confirm the recipient and amount, or no to cancel."))) {
      state.voiceFlow = null;
      resetPaymentFlow();
      showScreen("send-money", false);
      await announceAndWait("Payment cancelled. No payment was made.");
      return;
    }
    if (!(await confirmPendingPayment())) {
      state.voiceFlow = null;
      return;
    }
    elements.paymentAuth.hidden = false;
    await announceAndWait("Spoken confirmation received. Activate Speak my PIN, then complete speaker verification. Say cancel to stop.");
  } catch (error) {
    if (state.voiceFlow === flow) state.voiceFlow = null;
    if (error.message !== "Voice interaction was cancelled.") showError(error.message);
  }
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
  let pin = "";
  try {
    pin = await capturePin("payment");
    showScreen("payment-confirmation");
    elements.paymentAuth.hidden = false;
    document.querySelector("#verify-payment-voice").disabled = false;
    await announceAndWait("PIN received. I will verify it with your speaker check. Repeat the two words I say. Your PIN is not included in that recording.");
    await verifyPaymentVoice(pin);
    pin = "";
  } catch (error) {
    pin = "";
    if (error.message !== "Voice interaction was cancelled.") {
      showError(error.message);
    }
  }
}

async function verifyPaymentVoice(pin) {
  if (!state.voiceRegistered) {
    showError("Record your voice sample before making a payment.");
    return;
  }
  if (!pin || !/^[0-9]{4,6}$/.test(pin)) {
    showError("Speak your PIN before verifying your speaker for this payment.");
    return;
  }
  const button = document.querySelector("#verify-payment-voice");
  button.disabled = true;
  try {
    const paymentFlow = state.voiceFlow;
    const voiceInitiated = Boolean(paymentFlow?.voiceInitiated);
    const returnToCommand = paymentFlow?.returnToCommand || null;
    const audio = await captureVoiceChallenge();
    const form = new FormData();
    form.append("audio", audio, "payment-verification.wav");
    form.append("pin", pin);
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
    if (voiceInitiated) {
      await announceAndWait(
        "Speaker verification succeeded. Your previously confirmed simulated payment is now being completed.",
      );
      await makePayment(returnToCommand);
    } else {
      await announceAndWait(
        "Speaker verification succeeded. Say Make simulated payment, or activate the Make simulated payment button.",
      );
    }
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
  void beginPaymentAuthentication(state.voiceFlow);
});

async function makePayment(returnToCommand = null) {
  returnToCommand = returnToCommand || state.voiceFlow?.returnToCommand || null;
  const amount = elements.amount.value;
  if (!state.voiceToken) {
    showError("Verify your PIN and voice again before making this payment.");
    return;
  }
  if (!state.confirmedPayment || !state.pendingConfirmationToken) {
    showError("Confirm the recipient and amount before making this payment.");
    return;
  }
  state.idempotencyKey = state.idempotencyKey || window.crypto.randomUUID();
  elements.payNow.disabled = true;
  let paymentSucceeded = false;
  try {
    const result = await request("/pay", jsonOptions({
      amount,
      voice_token: state.voiceToken,
      confirmation_token: state.pendingConfirmationToken,
      idempotency_key: state.idempotencyKey,
    }));
    paymentSucceeded = true;
    state.voiceToken = null;
    state.voiceFlow = null;
    elements.balance.textContent = formatRupees(result.remaining_balance);
    updateBalanceTimestamp();
    resetPaymentFlow();
    state.paymentRequestId = null;
    elements.successSummary.textContent = `${formatRupees(result.amount)} sent to ${result.recipient}. Your new demo balance is ${formatRupees(result.remaining_balance)}.`;
    showScreen("payment-success");
    await announceAndWait(`Simulated payment successful. ${formatRupees(result.amount)} sent to ${result.recipient}. Remaining demo balance: ${formatRupees(result.remaining_balance)}.`);
    try {
      await Promise.all([loadHistory(), loadPaymentRequests()]);
    } catch (error) {
      showError(`Payment succeeded, but transaction history could not be refreshed: ${error.message}`);
    }
  } catch (error) {
    showError(error.message);
  } finally {
    elements.payNow.disabled = !state.voiceToken;
    if (paymentSucceeded && returnToCommand) {
      state.voiceFlow = returnToCommand;
    }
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
