
import os
from pathlib import Path
from urllib.parse import unquote, urlsplit

from dotenv import load_dotenv
from sqlalchemy import create_engine, URL
from sqlalchemy.orm import declarative_base, sessionmaker


PROJECT_DIR = Path(__file__).resolve().parent
DOTENV_PATH = PROJECT_DIR / ".env"

if not DOTENV_PATH.exists():
    DOTENV_PATH = PROJECT_DIR / "env"

load_dotenv(DOTENV_PATH)

DATABASE_URL = os.getenv("DATABASE_URL")

if DATABASE_URL and DATABASE_URL.startswith("postgresql://"):

    parsed = urlsplit(DATABASE_URL)

    database_url = URL.create(
        drivername="postgresql+psycopg2",
        username=unquote(parsed.username or ""),
        password=unquote(parsed.password or ""),
        host=parsed.hostname,
        port=parsed.port or 5432,
        database=parsed.path.lstrip("/"),
    )

    engine = create_engine(database_url)

elif DATABASE_URL:

    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False}
        if DATABASE_URL.startswith("sqlite")
        else {},
    )

else:

    DATABASE_URL = f"sqlite:///{(PROJECT_DIR / 'voicepay.db').as_posix()}"

    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False},
    )


SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
