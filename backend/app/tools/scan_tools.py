import json
import os
import re
import shutil
import subprocess
from agents import RunContextWrapper, function_tool
from ..config import cap_output, redact_secrets
from ..context import RepoContext, safe_path

MAX_HITS = 40

_CODE_LANGS = {
    "javascript",
    "typescript",
    "python",
    "java",
    "kotlin",
    "go",
    "ruby",
    "php",
    "csharp",
    "rust",
    "c",
    "cpp",
    "swift",
    "shell",
}


def _iter_source_lines(rctx: RepoContext, allowed_langs: set[str] | None = None):
    for f in rctx.files:
        lang = f["language"]
        if allowed_langs is not None and lang not in allowed_langs:
            continue
        if lang == "env":
            continue
        rel = f["path"]
        try:
            text = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        yield rel, lang, text.splitlines()


def _format_hits(hits: list[str], label: str) -> str:
    if not hits:
        return f"No {label} signals detected."
    return cap_output("\n".join(hits[:MAX_HITS]))


@function_tool
def scan_secrets(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan for committed .env files, hardcoded credentials, API keys, private keys, and tokens."""
    rctx = ctx.context
    hits: list[str] = []

    for f in rctx.files:
        rel = f["path"]
        lower = rel.rsplit("/", 1)[-1].lower()
        if f["language"] == "env" and not lower.endswith((".example", ".sample", ".template")):
            hits.append(f"{rel}:1: [committed-env] Live environment file committed to repository")

    patterns = [
        ("aws-access-key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
        ("private-key", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PRIVATE )?PRIVATE KEY-----")),
        ("github-token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b")),
        ("api-key-token", re.compile(r"\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{15,})\b")),
        (
            "hardcoded-secret",
            re.compile(
                r"""(?i)\b(password|passwd|pwd|secret|api_key|apikey|jwt_secret|client_secret|access_token)\s*[:=]\s*['"](?!\$\{|<|your_|changeme|example|test|dummy|null|none)[^'"]{8,}['"]"""
            ),
        ),
    ]

    for rel, _, lines in _iter_source_lines(rctx):
        if "test" in rel.lower() and len(hits) >= MAX_HITS // 2:
            continue
        for ln, line in enumerate(lines, start=1):
            for tag, pat in patterns:
                if pat.search(line):
                    hits.append(f"{rel}:{ln}: [{tag}] {redact_secrets(line.strip())[:160]}")
                    break
            if len(hits) >= MAX_HITS:
                return _format_hits(hits, "secret")

    return _format_hits(hits, "secret")


@function_tool
def scan_injection(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan for SQL injection, shell/command injection, eval/code execution, and unsafe deserialization."""
    rctx = ctx.context
    hits: list[str] = []
    patterns = [
        (
            "sql-interpolation",
            re.compile(
                r"""(?i)(?:\.(?:query|execute|raw|exec|queryRow)\s*\(\s*(?:f['"]|['"][^'"]*\+|`[^`]*\$\{)|(?:SELECT|INSERT|UPDATE|DELETE)\b[^;\n]*(?:\+\s*\w+|\$\{|%s|\.format\())"""
            ),
        ),
        (
            "shell-exec",
            re.compile(
                r"""(?:\bsubprocess\.(?:run|Popen|call|check_output)\s*\([^)]*shell\s*=\s*True|\bos\.system\s*\(|\bos\.popen\s*\(|\bchild_process\.(?:exec|execSync)\s*\(|\bRuntime\.getRuntime\(\)\.exec\s*\(|\bshell_exec\s*\()"""
            ),
        ),
        (
            "dynamic-code-eval",
            re.compile(r"""(?:\beval\s*\(|\bnew\s+Function\s*\(|\bexec\s*\(\s*[A-Za-z_])"""),
        ),
        (
            "unsafe-deserialization",
            re.compile(
                r"""(?:\bpickle\.loads?\s*\(|\byaml\.load\s*\([^)]*(?!SafeLoader)|\bMarshal\.load\s*\(|\bunserialize\s*\(|\bObjectInputStream\s*\()"""
            ),
        ),
    ]

    for rel, _, lines in _iter_source_lines(rctx, _CODE_LANGS):
        for ln, line in enumerate(lines, start=1):
            for tag, pat in patterns:
                if pat.search(line):
                    hits.append(f"{rel}:{ln}: [{tag}] {line.strip()[:160]}")
                    break
            if len(hits) >= MAX_HITS:
                return _format_hits(hits, "injection")

    return _format_hits(hits, "injection")


@function_tool
def scan_authz(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan for permissive CORS, disabled TLS/CSRF checks, weak crypto (MD5/SHA1/DES), JWT issues, and unprotected routes."""
    rctx = ctx.context
    hits: list[str] = []
    patterns = [
        ("permissive-cors", re.compile(r"""(?i)(?:allow_origins\s*=\s*\[\s*['"]\*['"]|Access-Control-Allow-Origin['"]\s*,\s*['"]\*['"]|cors\s*\(\s*\))""")),
        ("tls-disabled", re.compile(r"""(?i)(?:verify\s*=\s*False|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|InsecureSkipVerify\s*:\s*true|rejectUnauthorized\s*:\s*false)""")),
        ("csrf-disabled", re.compile(r"""(?i)(?:@csrf_exempt|csrf\s*\(\s*\)\.disable|csrfProtection\s*:\s*false)""")),
        ("weak-crypto", re.compile(r"""(?i)\b(?:hashlib\.(?:md5|sha1)|createHash\s*\(\s*['"](?:md5|sha1)['"]|MessageDigest\.getInstance\s*\(\s*['"](?:MD5|SHA-1)['"]|DES\.)""")),
        ("jwt-risk", re.compile(r"""(?i)(?:algorithms\s*=\s*\[\s*['"]none['"]|verify_signature['"]?\s*:\s*False|jwt\.decode\s*\([^)]*verify\s*=\s*False)""")),
    ]

    route_pat = re.compile(
        r"""^\s*(?:@(?:app|router|bp)\.(?:get|post|put|delete|patch|route)\s*\(|(?:app|router)\.(?:get|post|put|delete|patch)\s*\()"""
    )
    auth_hint_pat = re.compile(r"(?i)(auth|login|token|jwt|perm|role|guard|session|current_user|middleware|Depends)")

    for rel, _, lines in _iter_source_lines(rctx, _CODE_LANGS):
        for idx, line in enumerate(lines):
            ln = idx + 1
            for tag, pat in patterns:
                if pat.search(line):
                    hits.append(f"{rel}:{ln}: [{tag}] {line.strip()[:160]}")
                    break
            else:
                if route_pat.search(line):
                    window = "\n".join(lines[max(0, idx - 2) : min(len(lines), idx + 6)])
                    if not auth_hint_pat.search(window) and any(
                        mut in line.lower() for mut in ("post(", "put(", "delete(", "patch(")
                    ):
                        hits.append(f"{rel}:{ln}: [route-no-visible-auth] {line.strip()[:160]}")

            if len(hits) >= MAX_HITS:
                return _format_hits(hits, "auth/crypto")

    return _format_hits(hits, "auth/crypto")


@function_tool
def scan_blocking_calls(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan for blocking I/O in async/request code, N+1 queries/awaits in loops, unbounded SELECT *, and missing pagination."""
    rctx = ctx.context
    hits: list[str] = []
    sync_pat = re.compile(
        r"""(?:\bfs\.[A-Za-z]+Sync\s*\(|\btime\.sleep\s*\(|\brequests\.(?:get|post|put|delete|request)\s*\(|\bThread\.sleep\s*\()"""
    )
    unbounded_sql_pat = re.compile(r"(?i)\bSELECT\s+\*\s+FROM\s+\w+(?![^;\n]*\bLIMIT\b)")
    loop_pat = re.compile(r"^\s*(?:for\b|while\b|async\s+for\b)")
    io_in_loop_pat = re.compile(r"(?:\bawait\b|\.(?:query|execute|find|findOne|save|create|update|get|post)\s*\(|\bsession\.(?:execute|query))")

    for rel, _, lines in _iter_source_lines(rctx, _CODE_LANGS | {"sql"}):
        in_async = False
        for idx, line in enumerate(lines):
            ln = idx + 1
            if re.search(r"\basync\s+(?:def|function)\b|=>\s*\{", line):
                in_async = True

            if sync_pat.search(line) and (in_async or "fs." in line):
                hits.append(f"{rel}:{ln}: [blocking-io] {line.strip()[:160]}")
            elif unbounded_sql_pat.search(line):
                hits.append(f"{rel}:{ln}: [unbounded-select] {line.strip()[:160]}")
            elif loop_pat.search(line):
                body_window = lines[idx + 1 : min(len(lines), idx + 8)]
                for offset, inner in enumerate(body_window, start=1):
                    if io_in_loop_pat.search(inner):
                        hits.append(f"{rel}:{ln + offset}: [loop-io-n-plus-1] {inner.strip()[:160]}")
                        break

            if len(hits) >= MAX_HITS:
                return _format_hits(hits, "blocking/performance")

    return _format_hits(hits, "blocking/performance")


@function_tool
def scan_scalability(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan for in-memory session/cache state, local upload storage, missing HTTP client timeouts, and hardcoded hosts/ports."""
    rctx = ctx.context
    hits: list[str] = []
    patterns = [
        (
            "in-memory-state",
            re.compile(
                r"""^\s*(?:const|let|var|[A-Za-z_][A-Za-z0-9_]*)\s*(?:cache|sessions|session_store|rate_limit|clients|active_users|in_memory\w*)\s*[:=]\s*(?:new\s+(?:Map|Set)|\{\}|\[\]|dict\()""",
                re.I,
            ),
        ),
        (
            "local-upload-storage",
            re.compile(r"""(?i)(?:multer\.diskStorage|UPLOAD_FOLDER|save_upload_file|FileSystemStorage|uploads/)"""),
        ),
        (
            "http-no-timeout",
            re.compile(r"""\b(?:requests\.(?:get|post|put|delete)|httpx\.(?:get|post)|axios\.(?:get|post))\s*\((?![^)]*timeout)"""),
        ),
        (
            "hardcoded-endpoint",
            re.compile(r"""['"]https?://(?:127\.0\.0\.1|localhost|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+):\d+"""),
        ),
    ]

    for rel, _, lines in _iter_source_lines(rctx, _CODE_LANGS):
        for ln, line in enumerate(lines, start=1):
            for tag, pat in patterns:
                if pat.search(line):
                    hits.append(f"{rel}:{ln}: [{tag}] {line.strip()[:160]}")
                    break
            if len(hits) >= MAX_HITS:
                return _format_hits(hits, "scalability")

    return _format_hits(hits, "scalability")


@function_tool
def scan_db_usage(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan SQL schemas, ORM models, migrations presence, missing index/FK signals, and raw SQL in route/controller layers."""
    rctx = ctx.context
    hits: list[str] = []
    has_migrations = any("migration" in f["path"].lower() or "alembic" in f["path"].lower() or f["language"] == "prisma" for f in rctx.files)

    sql_files = [f["path"] for f in rctx.files if f["language"] in {"sql", "prisma"}]
    indexed_cols: set[str] = set()
    where_cols: list[tuple[str, int, str]] = []
    has_any_db = bool(sql_files)

    create_idx_pat = re.compile(r"(?i)CREATE\s+(?:UNIQUE\s+)?INDEX\s+\S+\s+ON\s+\S+\s*\(([^)]+)\)")
    orm_pat = re.compile(r"\b(?:CREATE\s+TABLE|models\.Model|declarative_base|@Entity|prisma\.|mongoose\.Schema|knex\(|typeorm|Sequelize)\b", re.I)
    where_pat = re.compile(r"(?i)\bWHERE\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*(?:=|IN\b|LIKE\b|>|<)")

    for rel, _, lines in _iter_source_lines(rctx, _CODE_LANGS | {"sql", "prisma"}):
        is_controller = any(seg in rel.lower() for seg in ("route", "controller", "view", "handler"))
        for ln, line in enumerate(lines, start=1):
            m_idx = create_idx_pat.search(line)
            if m_idx:
                for col in m_idx.group(1).split(","):
                    indexed_cols.add(col.strip().split()[0].strip('"`').lower())

            if orm_pat.search(line):
                has_any_db = True
                hits.append(f"{rel}:{ln}: [schema/orm] {line.strip()[:150]}")

            if is_controller and re.search(r"(?i)\b(?:SELECT|INSERT|UPDATE|DELETE)\s+", line):
                has_any_db = True
                hits.append(f"{rel}:{ln}: [raw-sql-in-controller] {line.strip()[:150]}")

            m_where = where_pat.search(line)
            if m_where:
                col_name = m_where.group(1).split(".")[-1].lower()
                if col_name not in {"id", "1"}:
                    where_cols.append((rel, ln, col_name))

            if len(hits) >= MAX_HITS - 8:
                break

    if has_any_db and not has_migrations:
        hits.insert(0, "repo:1: [missing-migrations] Database usage detected without a migrations directory")

    for rel, ln, col in where_cols[:10]:
        if col not in indexed_cols and not col.endswith("_id"):
            hits.append(f"{rel}:{ln}: [unindexed-where-candidate] Column '{col}' queried in WHERE without visible CREATE INDEX")
        elif col.endswith("_id") and col not in indexed_cols:
            hits.append(f"{rel}:{ln}: [fk-index-check] Foreign-key column '{col}' filtered in WHERE; verify index & FK constraint")

    return _format_hits(hits, "database")


@function_tool
def scan_error_handling(ctx: RunContextWrapper[RepoContext]) -> str:
    """Scan for bare except, empty catch blocks, swallowed errors, unwrap/panic abuse, and ignored Go err returns."""
    rctx = ctx.context
    hits: list[str] = []

    for rel, lang, lines in _iter_source_lines(rctx, _CODE_LANGS):
        for idx, line in enumerate(lines):
            ln = idx + 1
            nxt = lines[idx + 1].strip() if idx + 1 < len(lines) else ""

            if lang == "python":
                if re.match(r"^\s*except\s*:\s*$", line):
                    hits.append(f"{rel}:{ln}: [bare-except] {line.strip()}")
                elif re.match(r"^\s*except\b.*:\s*$", line) and nxt in {"pass", "..."}:
                    hits.append(f"{rel}:{ln}: [swallowed-exception] {line.strip()} -> {nxt}")

            elif lang in {"javascript", "typescript", "java", "kotlin", "csharp", "php"}:
                if re.search(r"catch\s*(?:\([^)]*\))?\s*\{\s*\}", line):
                    hits.append(f"{rel}:{ln}: [empty-catch] {line.strip()[:150]}")
                elif re.search(r"catch\s*(?:\([^)]*\))?\s*\{\s*$", line) and nxt == "}":
                    hits.append(f"{rel}:{ln}: [empty-catch] {line.strip()[:150]}")
                elif lang in {"javascript", "typescript"} and re.search(r"\.catch\s*\(\s*\(\s*\)\s*=>\s*(?:null|undefined|\{\s*\})\s*\)", line):
                    hits.append(f"{rel}:{ln}: [swallowed-promise] {line.strip()[:150]}")

            elif lang == "rust":
                if ".unwrap()" in line and "test" not in rel.lower():
                    hits.append(f"{rel}:{ln}: [unwrap-in-prod] {line.strip()[:150]}")
                elif "panic!(" in line and "test" not in rel.lower():
                    hits.append(f"{rel}:{ln}: [panic] {line.strip()[:150]}")

            elif lang == "go":
                if re.search(r"\b_,\s*_\s*:?=\s*\w+", line) or re.search(r",\s*_\s*:?=\s*.*\(", line):
                    hits.append(f"{rel}:{ln}: [ignored-error] {line.strip()[:150]}")

            if len(hits) >= MAX_HITS:
                return _format_hits(hits, "error-handling")

    return _format_hits(hits, "error-handling")


@function_tool
def scan_config_infra(ctx: RunContextWrapper[RepoContext]) -> str:
    """Inspect Dockerfiles, docker-compose, CI configuration, .gitignore, and README/LICENSE hygiene."""
    rctx = ctx.context
    hits: list[str] = []
    paths = {f["path"] for f in rctx.files}

    if not any(p.lower() == "readme.md" or p.lower().endswith("/readme.md") for p in paths):
        hits.append("repo:1: [missing-readme] No README.md found")
    if not (rctx.root / ".gitignore").is_file():
        hits.append("repo:1: [missing-gitignore] No root .gitignore file found")
    if not (rctx.root / ".github" / "workflows").is_dir() and not (rctx.root / ".gitlab-ci.yml").is_file():
        hits.append("repo:1: [missing-ci] No GitHub Actions or GitLab CI workflow detected")

    for f in rctx.files:
        rel = f["path"]
        lower = rel.lower()
        if f["language"] == "dockerfile":
            lines = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace").splitlines()
            has_user = any(re.match(r"^\s*USER\s+(?!root\b)\S+", l, re.I) for l in lines)
            has_health = any(re.match(r"^\s*HEALTHCHECK\b", l, re.I) for l in lines)
            if not has_user:
                hits.append(f"{rel}:1: [docker-runs-as-root] Dockerfile has no non-root USER instruction")
            if not has_health:
                hits.append(f"{rel}:1: [docker-no-healthcheck] Dockerfile defines no HEALTHCHECK")
            for ln, l in enumerate(lines, start=1):
                if re.match(r"^\s*FROM\s+\S+:latest\b", l, re.I) or re.match(r"^\s*FROM\s+[a-z0-9/_-]+\s*$", l, re.I):
                    hits.append(f"{rel}:{ln}: [docker-unpinned-tag] {l.strip()}")
                if re.match(r"^\s*(?:ENV|ARG)\s+.*(?:SECRET|PASSWORD|TOKEN|KEY)", l, re.I):
                    hits.append(f"{rel}:{ln}: [docker-secret-in-layer] {redact_secrets(l.strip())[:140]}")
        elif ("compose" in lower) and f["language"] == "yaml":
            lines = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace").splitlines()
            for ln, l in enumerate(lines, start=1):
                if "privileged: true" in l:
                    hits.append(f"{rel}:{ln}: [compose-privileged] {l.strip()}")

    return _format_hits(hits, "config/infra")


@function_tool
def complexity_hotspots(ctx: RunContextWrapper[RepoContext], top: int = 15) -> str:
    """Return functions across the codebase with the highest approximate cyclomatic complexity or line length."""
    rctx = ctx.context
    limit = max(1, min(30, int(top)))
    fn_start_pat = re.compile(
        r"^\s*(?:(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)|(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(|func\s+(?:\([^)]+\)\s*)?([A-Za-z0-9_]+)\s*\(|(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*[<(]|(?:public|private|protected)\s+[\w<>\[\], ?]+\s+([A-Za-z0-9_]+)\s*\()"
    )
    branch_pat = re.compile(r"\b(if|elif|else\s+if|for|while|case|catch|except|\?\s*[^:]|&&|\|\|)\b")

    hotspots: list[dict] = []
    for rel, _, lines in _iter_source_lines(rctx, _CODE_LANGS):
        starts: list[tuple[int, str]] = []
        for idx, line in enumerate(lines):
            m = fn_start_pat.search(line)
            if m:
                name = next((g for g in m.groups() if g), "anonymous")
                starts.append((idx, name))

        for i, (start_idx, fn_name) in enumerate(starts):
            end_idx = starts[i + 1][0] if i + 1 < len(starts) else min(len(lines), start_idx + 250)
            chunk = lines[start_idx:end_idx]
            complexity = 1 + sum(len(branch_pat.findall(l)) for l in chunk)
            length = len(chunk)
            if complexity >= 8 or length >= 50:
                hotspots.append(
                    {
                        "file": rel,
                        "line": start_idx + 1,
                        "function": fn_name,
                        "complexity": complexity,
                        "lines": length,
                    }
                )

    hotspots.sort(key=lambda h: (-h["complexity"], -h["lines"]))
    return cap_output(json.dumps(hotspots[:limit], indent=2))


@function_tool
def run_semgrep(ctx: RunContextWrapper[RepoContext]) -> str:
    """Run Semgrep static security analyzer if installed; silently returns 'semgrep unavailable' if absent."""
    if shutil.which("semgrep") is None:
        return "semgrep unavailable"

    rctx = ctx.context
    cmd = [
        "semgrep",
        "--config",
        "p/default",
        "--config",
        "p/security-audit",
        "--json",
        "--quiet",
        "--timeout",
        "20",
        "--metrics=off",
        str(rctx.root),
    ]
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": "/tmp",
        "SEMGREP_VERSION_CACHE_PATH": "/tmp/.semgrep_version",
    }

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=240,
            env=env,
            check=False,
        )
    except (subprocess.TimeoutExpired, OSError):
        return "semgrep unavailable"

    stdout = (proc.stdout or "").strip()
    if not stdout.startswith("{"):
        return "semgrep unavailable"

    try:
        parsed = json.loads(stdout)
    except json.JSONDecodeError:
        return "semgrep unavailable"

    out: list[str] = []
    for item in (parsed.get("results") or [])[:MAX_HITS]:
        raw_path = item.get("path", "")
        try:
            rel = safe_path(rctx, raw_path).relative_to(rctx.root).as_posix()
        except Exception:
            rel = str(raw_path)
        line = (item.get("start") or {}).get("line", 1)
        extra = item.get("extra") or {}
        sev = extra.get("severity", "WARNING")
        msg = (extra.get("message") or item.get("check_id") or "Semgrep finding").strip()
        out.append(f"{rel}:{line}: [{sev}] {msg[:200]}")

    if not out:
        return "Semgrep completed: 0 findings."
    return cap_output("\n".join(out))
