import os
import re
from pathlib import Path
from dotenv import load_dotenv
import agents

_APP_DIR = Path(__file__).resolve().parent
_BACKEND_DIR = _APP_DIR.parent
_REPO_ROOT = _BACKEND_DIR.parent

for _candidate in (_REPO_ROOT / ".env", _BACKEND_DIR / ".env", Path.cwd() / ".env"):
    if _candidate.is_file():
        load_dotenv(_candidate, override=False)
        break

agents.set_tracing_disabled(True)

MODEL_PROVIDER: str = os.getenv("MODEL_PROVIDER", "bedrock").strip().lower()

AWS_REGION: str = os.getenv("AWS_REGION", "us-east-1").strip() or "us-east-1"
os.environ["AWS_REGION_NAME"] = AWS_REGION
os.environ["AWS_DEFAULT_REGION"] = AWS_REGION

BEDROCK_MODEL_ID: str = (
    os.getenv("BEDROCK_MODEL_ID", "us.anthropic.claude-sonnet-4-5-20250929-v1:0").strip()
)
BEDROCK_FAST_MODEL_ID: str = (
    os.getenv("BEDROCK_FAST_MODEL_ID", "us.anthropic.claude-haiku-4-5-20251001-v1:0").strip()
)

OPENAI_MODEL: str = os.getenv("OPENAI_MODEL", "gpt-4.1").strip()
OPENAI_FAST_MODEL: str = os.getenv("OPENAI_FAST_MODEL", "gpt-4.1-mini").strip()

GIT_TOKEN: str = os.getenv("GIT_TOKEN", "").strip()

_raw_workspaces = os.getenv("WORKSPACES_DIR", "./workspaces").strip()
WORKSPACES_DIR: Path = (
    Path(_raw_workspaces)
    if Path(_raw_workspaces).is_absolute()
    else (_REPO_ROOT / _raw_workspaces)
).resolve()

_raw_db = os.getenv("DB_PATH", "./repomind.db").strip()
DB_PATH: Path = (
    Path(_raw_db)
    if Path(_raw_db).is_absolute()
    else (_REPO_ROOT / _raw_db)
).resolve()

PORT: int = int(os.getenv("PORT", "8000").strip() or "8000")

MAX_TOOL_OUTPUT_CHARS: int = 12_000

_SECRET_REDACTION_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"AKIA[0-9A-Z]{16}"), "AKIA[REDACTED]"),
    (re.compile(r"ASIA[0-9A-Z]{16}"), "ASIA[REDACTED]"),
    (re.compile(r"gh[pousr]_[A-Za-z0-9_]{20,}"), "gh_[REDACTED]"),
    (re.compile(r"github_pat_[A-Za-z0-9_]{20,}"), "github_pat_[REDACTED]"),
    (re.compile(r"sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}"), "sk-[REDACTED]"),
    (re.compile(r"xox[baprs]-[A-Za-z0-9-]{15,}"), "xox-[REDACTED]"),
    (re.compile(r"AIza[0-9A-Za-z_-]{35}"), "AIza[REDACTED]"),
    (
        re.compile(
            r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PRIVATE )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PRIVATE )?PRIVATE KEY-----"
        ),
        "-----BEGIN PRIVATE KEY-----[REDACTED]-----END PRIVATE KEY-----",
    ),
    (
        re.compile(
            r"(?i)((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*['\"])([^'\"]{8,})(['\"])"
        ),
        r"\1[REDACTED]\3",
    ),
    (
        re.compile(r"(://[^/\s:@]+:)([^@\s/]{4,})(@)"),
        r"\1[REDACTED]\3",
    ),
]


def redact_secrets(text: str) -> str:
    if not text:
        return text
    out = text
    for pattern, repl in _SECRET_REDACTION_PATTERNS:
        out = pattern.sub(repl, out)
    return out


def cap_output(text: str, limit: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    redacted = redact_secrets(text)
    if len(redacted) <= limit:
        return redacted
    return redacted[:limit] + "\n…truncated"
