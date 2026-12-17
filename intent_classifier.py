from __future__ import annotations

import re
from dataclasses import dataclass

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline


LOW_CONFIDENCE_THRESHOLD = 0.50

TRAINING_DATA = [
    ("send 500 rupees to Anjali", "send_money"),
    ("transfer 1000 rupees to Rahul", "send_money"),
    ("pay 200 rupees to Arun", "send_money"),
    ("I want to pay 350 rupees to Maya", "send_money"),
    ("please send 750 rupees to Priya", "send_money"),
    ("make a payment of 125 rupees to Kiran", "send_money"),
    ("send money to Neha", "send_money"),
    ("transfer money to Sana", "send_money"),
    ("I need to send 90 rupees to Dev", "send_money"),
    ("pay Rohan 400 rupees", "send_money"),
    ("send 25 rupees for lunch to Meera", "send_money"),
    ("can you transfer 600 rupees to Asha", "send_money"),
    ("send five hundred rupees to Anjali", "send_money"),
    ("I want to send 300 rupees to Rahul", "send_money"),
    ("please pay 80 rupees to Arun", "send_money"),
    ("receive 500 rupees from Anjali", "receive_money"),
    ("I want to receive 1000 rupees", "receive_money"),
    ("show payments received from Rahul", "receive_money"),
    ("receive money from Maya", "receive_money"),
    ("incoming payment of 200 rupees", "receive_money"),
    ("I received 350 rupees from Priya", "receive_money"),
    ("show my incoming transfers", "receive_money"),
    ("how much did I receive", "receive_money"),
    ("display incoming money", "receive_money"),
    ("payments sent to me", "receive_money"),
    ("receive 75 rupees from Kiran", "receive_money"),
    ("tell me about money received", "receive_money"),
    ("show received money", "receive_money"),
    ("incoming payment from Neha", "receive_money"),
    ("I am receiving 450 rupees", "receive_money"),
    ("check my wallet balance", "check_balance"),
    ("how much money do I have", "check_balance"),
    ("what is my current balance", "check_balance"),
    ("show my available balance", "check_balance"),
    ("wallet balance please", "check_balance"),
    ("tell me my balance", "check_balance"),
    ("how much is left in my wallet", "check_balance"),
    ("check balance", "check_balance"),
    ("show available money", "check_balance"),
    ("what is my wallet amount", "check_balance"),
    ("balance", "check_balance"),
    ("can I see my balance", "check_balance"),
    ("current wallet balance", "check_balance"),
    ("how much rupees are in my wallet", "check_balance"),
    ("display my money balance", "check_balance"),
    ("show my recent transactions", "transaction_history"),
    ("view transaction history", "transaction_history"),
    ("show my payment history", "transaction_history"),
    ("recent transactions please", "transaction_history"),
    ("tell me my past payments", "transaction_history"),
    ("display my transaction list", "transaction_history"),
    ("history", "transaction_history"),
    ("show all my transfers", "transaction_history"),
    ("what are my recent payments", "transaction_history"),
    ("view my wallet activity", "transaction_history"),
    ("show incoming and outgoing transactions", "transaction_history"),
    ("transaction history", "transaction_history"),
    ("past transfers", "transaction_history"),
    ("show my recent activity", "transaction_history"),
    ("list my payments", "transaction_history"),
]

NUMBER_WORDS = {
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "seventy": 70,
    "eighty": 80,
    "ninety": 90,
}

NUMBER_WORD_PATTERN = (
    r"(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|"
    r"eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|"
    r"eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|"
    r"eighty|ninety|hundred|thousand|lakh|lakhs|crore|crores|and)"
)


@dataclass(frozen=True)
class IntentPrediction:
    intent: str
    confidence: float
    is_confident: bool


def _build_model() -> Pipeline:
    return Pipeline(
        [
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)),
            ("classifier", LogisticRegression(max_iter=1000, random_state=42)),
        ]
    )


def train_intent_model() -> Pipeline:
    texts, labels = zip(*TRAINING_DATA)
    model = _build_model()
    model.fit(texts, labels)
    return model


def evaluate_intent_model() -> dict:
    texts, labels = zip(*TRAINING_DATA)
    train_texts, test_texts, train_labels, test_labels = train_test_split(
        texts,
        labels,
        test_size=0.25,
        random_state=42,
        stratify=labels,
    )
    model = _build_model()
    model.fit(train_texts, train_labels)
    predictions = model.predict(test_texts)
    return {
        "accuracy": accuracy_score(test_labels, predictions),
        "report": classification_report(
            test_labels,
            predictions,
            output_dict=True,
            zero_division=0,
        ),
    }


MODEL = train_intent_model()


def predict_intent(text: str) -> IntentPrediction:
    normalized = " ".join(text.casefold().split())
    if not normalized:
        return IntentPrediction("unclear", 0.0, False)
    probabilities = MODEL.predict_proba([normalized])[0]
    best_index = int(probabilities.argmax())
    confidence = float(probabilities[best_index])
    intent = str(MODEL.classes_[best_index])
    if confidence < LOW_CONFIDENCE_THRESHOLD:
        return IntentPrediction("unclear", confidence, False)
    return IntentPrediction(intent, confidence, True)


def _number_words_to_amount(phrase: str) -> float | None:
    tokens = phrase.casefold().split()
    if not tokens:
        return None
    total = 0
    current = 0
    for token in tokens:
        if token == "and":
            continue
        if token in NUMBER_WORDS:
            current += NUMBER_WORDS[token]
        elif token == "hundred":
            current = (current or 1) * 100
        elif token.startswith(("thousand", "lakh", "crore")):
            scale = (
                10000000
                if token.startswith("crore")
                else 100000
                if token.startswith("lakh")
                else 1000
            )
            total += (current or 1) * scale
            current = 0
        else:
            return None
    return float(total + current)


def extract_amount(text: str) -> float | None:
    normalized = " ".join(text.casefold().replace("-", " ").split())
    numeric = re.search(
        r"(?<![\d.])(\d+(?:\.\d{1,2})?)\s*(?:rupees?|rs|inr)\b",
        normalized,
    )
    if numeric:
        return float(numeric.group(1))
    numeric = re.search(r"(?<![\d.])(\d+(?:\.\d{1,2})?)(?![\d.])", normalized)
    if numeric:
        return float(numeric.group(1))
    words = re.search(
        rf"\b((?:{NUMBER_WORD_PATTERN})(?:\s+(?:{NUMBER_WORD_PATTERN}))*)"
        rf"\s*(?:rupees?|rs|inr)\b",
        normalized,
    )
    if words:
        return _number_words_to_amount(words.group(1))
    return None


def extract_recipient(text: str) -> str | None:
    normalized = " ".join(text.strip().split())
    match = re.search(
        r"\b(?:to|for)\s+([A-Za-z][A-Za-z .'-]{1,99}?)(?=$|[,.!?]|"
        r"\s+(?:please|now|today)\b)",
        normalized,
        flags=re.IGNORECASE,
    )
    if match:
        return match.group(1).strip(" .,-")
    match = re.search(
        r"\b(?:recipient|person)\s+([A-Za-z][A-Za-z .'-]{1,99}?)(?=$|[,.!?])",
        normalized,
        flags=re.IGNORECASE,
    )
    if match:
        return match.group(1).strip(" .,-")
    return None


def extract_sender(text: str) -> str | None:
    normalized = " ".join(text.strip().split())
    match = re.search(
        r"\bfrom\s+([A-Za-z][A-Za-z .'-]{1,99}?)(?=$|[,.!?]|"
        r"\s+(?:please|now|today)\b)",
        normalized,
        flags=re.IGNORECASE,
    )
    return match.group(1).strip(" .,-") if match else None
