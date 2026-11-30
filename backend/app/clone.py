import ipaddress
import os
import re
import socket
import subprocess
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlparse
from .config import GIT_TOKEN, WORKSPACES_DIR
from .context import RepoContext

REPO_URL_REGEX = re.compile(r"^https://[A-Za-z0-9.-]+/[A-Za-z0-9._~/-]+?(\.git)?/?$")

IGNORED_DIRS = {
    "node_modules",
    ".git",
    "dist",
    "build",
    "out",
    "coverage",
    ".next",
    ".nuxt",
    "vendor",
    ".cache",
    "__pycache__",
    "venv",
    ".venv",
    "env",
    "target",
    "bin",
    "obj",
    ".gradle",
    ".idea",
    ".vscode",
    "Pods",
    ".turbo",
}

LOCKFILES = {
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lockb",
    "cargo.lock",
    "poetry.lock",
    "pipfile.lock",
    "gemfile.lock",
    "composer.lock",
    "go.sum",
}

MANIFEST_NAMES = {
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "go.mod",
    "gemfile",
    "composer.json",
    "cargo.toml",
}

EXT_TO_LANGUAGE = {
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".py": "python",
    ".java": "java",
    ".kt": "kotlin",
    ".kts": "kotlin",
    ".go": "go",
    ".rb": "ruby",
    ".php": "php",
    ".cs": "csharp",
    ".rs": "rust",
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".hpp": "cpp",
    ".swift": "swift",
    ".sql": "sql",
    ".prisma": "prisma",
    ".sh": "shell",
    ".bash": "shell",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".md": "markdown",
}

NON_CODE_LANGUAGES = {"markdown", "yaml", "manifest", "env"}

MAX_REPO_BYTES = 300 * 1024 * 1024  # 300 MB
MAX_FILE_BYTES = 300 * 1024         # 300 KB
MAX_FILES = 600
MAX_LOC = 100_000


def validate_repo_url(raw_url: str) -> tuple[str, str]:
    url = (raw_url or "").strip()
    if not REPO_URL_REGEX.match(url):
        raise ValueError("Invalid repository URL. Must be a public https:// git URL without credentials.")

    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError("Only https:// repository URLs are permitted.")
    if parsed.username or parsed.password or "@" in parsed.netloc:
        raise ValueError("Credentials in repository URLs are not permitted.")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname or hostname in {"localhost", "localhost.localdomain"}:
        raise ValueError("Localhost repository URLs are not permitted.")

    try:
        addr_infos = socket.getaddrinfo(hostname, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve host '{hostname}'") from exc

    for info in addr_infos:
        ip_str = info[4][0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ValueError(f"Host '{hostname}' resolves to a disallowed private or local address.")

    clean_path = parsed.path.rstrip("/")
    if clean_path.endswith(".git"):
        clean_path = clean_path[:-4]
    parts = [p for p in clean_path.split("/") if p]
    if len(parts) < 2:
        raise ValueError("Repository URL must include owner and repository path segments.")

    repo_name = f"{parts[-2]}/{parts[-1]}"
    return url.rstrip("/"), repo_name


def _directory_size_bytes(root: Path) -> int:
    total = 0
    for dirpath, _, filenames in os.walk(root, followlinks=False):
        for fname in filenames:
            fpath = Path(dirpath) / fname
            if fpath.is_symlink():
                continue
            try:
                total += fpath.stat().st_size
            except OSError:
                continue
    return total


def clone_repository(project_id: str, repo_url: str) -> Path:
    clean_url, _ = validate_repo_url(repo_url)
    parsed = urlparse(clean_url)
    host = (parsed.hostname or "").lower()

    WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)
    target_dir = (WORKSPACES_DIR / project_id).resolve()

    cmd = [
        "git",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "protocol.file.allow=never",
        "-c",
        "submodule.recurse=false",
    ]

    if GIT_TOKEN and host == "github.com":
        cmd.extend(["-c", f"http.extraheader=AUTHORIZATION: bearer {GIT_TOKEN}"])

    cmd.extend(
        [
            "clone",
            "--depth",
            "200",
            "--single-branch",
            "--no-tags",
            clean_url,
            str(target_dir),
        ]
    )

    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": "/tmp",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_ASKPASS": "echo",
    }

    try:
        proc = subprocess.run(
            cmd,
            env=env,
            capture_output=True,
            text=True,
            timeout=90,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("Repository clone timed out after 90 seconds.") from exc

    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip()
        if GIT_TOKEN:
            stderr = stderr.replace(GIT_TOKEN, "[REDACTED]")
        raise RuntimeError(f"git clone failed: {stderr[:300] or 'unknown git error'}")

    repo_bytes = _directory_size_bytes(target_dir)
    if repo_bytes > MAX_REPO_BYTES:
        raise RuntimeError("Repository exceeds the 300 MB size cap.")

    return target_dir


def _detect_file_language(rel_posix: str, filename: str) -> str | None:
    lower = filename.lower()
    if lower in LOCKFILES or lower.endswith(".min.js") or lower.endswith(".min.css") or lower.endswith(".map"):
        return None

    if lower == "dockerfile" or lower.startswith("dockerfile."):
        return "dockerfile"

    if lower == ".env" or lower.startswith(".env."):
        return "env"

    if lower in MANIFEST_NAMES:
        return "manifest"

    ext = Path(lower).suffix
    if ext == ".json":
        if lower in {"tsconfig.json", "docker-compose.json"} or "config" in lower:
            return "manifest"
        return None

    return EXT_TO_LANGUAGE.get(ext)


def index_workspace(project_id: str, root: Path) -> RepoContext:
    root_resolved = root.resolve()
    candidates: list[dict] = []

    for dirpath, dirnames, filenames in os.walk(root_resolved, followlinks=False):
        dirnames[:] = [
            d
            for d in sorted(dirnames)
            if d not in IGNORED_DIRS and not (Path(dirpath) / d).is_symlink()
        ]

        for fname in sorted(filenames):
            fpath = Path(dirpath) / fname
            if fpath.is_symlink():
                continue
            try:
                resolved = fpath.resolve()
                if root_resolved not in resolved.parents:
                    continue
                stat = resolved.stat()
            except OSError:
                continue

            if stat.st_size > MAX_FILE_BYTES:
                continue

            rel_posix = resolved.relative_to(root_resolved).as_posix()
            lang = _detect_file_language(rel_posix, fname)
            if not lang:
                continue

            try:
                raw = resolved.read_bytes()
            except OSError:
                continue

            if b"\x00" in raw[:8192]:
                continue

            text = raw.decode("utf-8", errors="replace")
            loc = text.count("\n") + (1 if text and not text.endswith("\n") else 0)
            top_dir = rel_posix.split("/", 1)[0] if "/" in rel_posix else "."

            candidates.append(
                {
                    "path": rel_posix,
                    "language": lang,
                    "loc": max(1, loc),
                    "size": stat.st_size,
                    "top_dir": top_dir,
                }
            )

    code_files = [f for f in candidates if f["language"] not in NON_CODE_LANGUAGES]
    if not code_files:
        raise ValueError("No supported source code found")

    total_loc_all = sum(f["loc"] for f in candidates)
    truncated = False

    if len(candidates) > MAX_FILES or total_loc_all > MAX_LOC:
        truncated = True
        selected: list[dict] = []
        selected_paths: set[str] = set()
        running_loc = 0

        # Keep manifests and Dockerfiles first so dependency/infra analysis always works
        priority = [f for f in candidates if f["language"] in {"manifest", "dockerfile", "prisma", "sql"}]
        for item in priority:
            if len(selected) >= MAX_FILES or running_loc + item["loc"] > MAX_LOC:
                break
            selected.append(item)
            selected_paths.add(item["path"])
            running_loc += item["loc"]

        # Group remaining files by top_dir and pick highest-LOC round-robin for diversity
        buckets: dict[str, list[dict]] = defaultdict(list)
        for item in candidates:
            if item["path"] in selected_paths:
                continue
            buckets[item["top_dir"]].append(item)

        for b_list in buckets.values():
            b_list.sort(key=lambda x: (-x["loc"], x["path"]))

        bucket_keys = sorted(buckets.keys())
        made_progress = True
        while made_progress and len(selected) < MAX_FILES and running_loc < MAX_LOC:
            made_progress = False
            for key in bucket_keys:
                b_list = buckets[key]
                while b_list:
                    nxt = b_list.pop(0)
                    if len(selected) < MAX_FILES and running_loc + nxt["loc"] <= MAX_LOC:
                        selected.append(nxt)
                        selected_paths.add(nxt["path"])
                        running_loc += nxt["loc"]
                        made_progress = True
                        break
                if len(selected) >= MAX_FILES:
                    break

        candidates = sorted(selected, key=lambda x: x["path"])

    languages: dict[str, dict[str, int]] = {}
    cleaned_files: list[dict] = []
    for item in candidates:
        lang = item["language"]
        cleaned_files.append(
            {
                "path": item["path"],
                "language": lang,
                "loc": item["loc"],
                "size": item["size"],
            }
        )
        if lang not in non_counted_languages():
            entry = languages.setdefault(lang, {"files": 0, "loc": 0})
            entry["files"] += 1
            entry["loc"] += item["loc"]

    if not languages:
        for item in cleaned_files:
            lang = item["language"]
            entry = languages.setdefault(lang, {"files": 0, "loc": 0})
            entry["files"] += 1
            entry["loc"] += item["loc"]

    return RepoContext(
        project_id=project_id,
        root=root_resolved,
        files=cleaned_files,
        languages=languages,
        truncated=truncated,
    )


def non_counted_languages() -> set[str]:
    return {"manifest", "markdown", "env"}
