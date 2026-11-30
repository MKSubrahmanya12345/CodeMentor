import fnmatch
import json
import re
from collections import defaultdict
from agents import RunContextWrapper, function_tool
from ..config import cap_output
from ..context import RepoContext, safe_path

_FUNC_PATTERNS = [
    re.compile(r"^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)"),
    re.compile(r"^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>"),
    re.compile(r"^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\("),
    re.compile(r"^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z0-9_]+)\s*\("),
    re.compile(r"^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*[<(]"),
    re.compile(
        r"^\s*(?:public|private|protected|internal|static|final|synchronized|abstract|\s)+[\w<>\[\], ?]+\s+([A-Za-z0-9_]+)\s*\("
    ),
]

_BRANCH_RE = re.compile(r"\b(if|elif|else\s+if|for|while|case|catch|except|\?\s*[^:]|&&|\|\|)\b")


def _wrap_file_tag(rel_path: str, content: str) -> str:
    safe_rel = rel_path.replace('"', "")
    escaped = content.replace("</file>", "<\\/file>")
    return f'<file path="{safe_rel}">\n{escaped}\n</file>'


@function_tool
def list_tree(ctx: RunContextWrapper[RepoContext], subdir: str = ".", depth: int = 3) -> str:
    """List the filtered repository directory tree with LOC per file."""
    rctx = ctx.context
    target = safe_path(rctx, subdir)
    prefix = "" if target == rctx.root else target.relative_to(rctx.root).as_posix()
    max_depth = max(1, min(8, int(depth)))

    lines: list[str] = [f"Tree under '{prefix or '.'}' (depth={max_depth}, total indexed files={len(rctx.files)}):"]
    dir_counts: dict[str, int] = defaultdict(int)

    for f in rctx.files:
        p = f["path"]
        if prefix and not (p == prefix or p.startswith(prefix + "/")):
            continue
        rel = p[len(prefix) + 1 :] if prefix and p != prefix else p
        parts = [seg for seg in rel.split("/") if seg]
        if len(parts) <= max_depth:
            indent = "  " * (len(parts) - 1)
            lines.append(f"{indent}{rel} ({f['loc']} LOC, {f['language']})")
        else:
            collapsed = "/".join(parts[:max_depth])
            dir_counts[collapsed] += 1

    for collapsed, extra_count in sorted(dir_counts.items()):
        lines.append(f"  {collapsed}/ ... (+{extra_count} files)")

    if rctx.truncated:
        lines.append("\n[Note: large repository capped at 600 files / 100k LOC]")

    return cap_output("\n".join(lines))


@function_tool
def read_file(ctx: RunContextWrapper[RepoContext], path: str, start: int = 1, end: int = 400) -> str:
    """Read lines from a repository file with 1-based line numbers (max 400 lines per call)."""
    rctx = ctx.context
    resolved = safe_path(rctx, path)
    if not resolved.is_file():
        return f"Error: file '{path}' does not exist."

    rel_posix = resolved.relative_to(rctx.root).as_posix()
    if resolved.name == ".env" or resolved.name.startswith(".env."):
        if not resolved.name.endswith((".example", ".sample", ".template")):
            return f"File '{rel_posix}' exists on disk; contents withheld because it is a live .env file."

    text = resolved.read_text(encoding="utf-8", errors="replace")
    all_lines = text.splitlines()
    total = len(all_lines)

    s = max(1, int(start))
    e = min(total, max(s, min(int(end), s + 399)))

    numbered = [f"{line_no:4d}| {all_lines[line_no - 1]}" for line_no in range(s, e + 1)]
    header = f"# {rel_posix} (lines {s}-{e} of {total})\n"
    wrapped = _wrap_file_tag(rel_posix, header + "\n".join(numbered))
    return cap_output(wrapped)


@function_tool
def search_code(
    ctx: RunContextWrapper[RepoContext],
    pattern: str,
    glob: str = "*",
    max_results: int = 40,
) -> str:
    """Regex search across indexed repository files; returns file:line: text."""
    rctx = ctx.context
    cap = max(1, min(80, int(max_results)))
    try:
        regex = re.compile(pattern)
    except re.error as exc:
        return f"Invalid regex pattern: {exc}"

    hits: list[str] = []
    for f in rctx.files:
        rel = f["path"]
        if f["language"] == "env":
            continue
        if glob and glob != "*" and not (
            fnmatch.fnmatch(rel, glob) or fnmatch.fnmatch(rel.rsplit("/", 1)[-1], glob)
        ):
            continue

        try:
            full = safe_path(rctx, rel)
            lines = full.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue

        for idx, line in enumerate(lines, start=1):
            if regex.search(line):
                snippet = line.strip()[:180]
                hits.append(f"{rel}:{idx}: {snippet}")
                if len(hits) >= cap:
                    return cap_output("\n".join(hits))

    if not hits:
        return "No matches found."
    return cap_output("\n".join(hits))


@function_tool
def find_files(ctx: RunContextWrapper[RepoContext], name_glob: str) -> str:
    """Find indexed files matching a filename or path glob such as 'Dockerfile', '*.sql', '*.env*', '*config*'."""
    rctx = ctx.context
    matches: list[str] = []
    for f in rctx.files:
        rel = f["path"]
        name = rel.rsplit("/", 1)[-1]
        if fnmatch.fnmatch(name, name_glob) or fnmatch.fnmatch(rel, name_glob) or fnmatch.fnmatch(name.lower(), name_glob.lower()):
            matches.append(f"{rel} ({f['language']}, {f['loc']} LOC)")
    if not matches:
        return f"No files matched '{name_glob}'."
    return cap_output("\n".join(matches[:150]))


@function_tool
def file_stats(ctx: RunContextWrapper[RepoContext], path: str) -> str:
    """Return LOC, language, byte size, approximate function count, and cyclomatic complexity estimate for a file."""
    rctx = ctx.context
    resolved = safe_path(rctx, path)
    if not resolved.is_file():
        return f"Error: file '{path}' not found."

    rel = resolved.relative_to(rctx.root).as_posix()
    meta = next((f for f in rctx.files if f["path"] == rel), None)
    text = resolved.read_text(encoding="utf-8", errors="replace")
    lines = text.splitlines()

    fn_names: list[str] = []
    for line in lines:
        for pat in _FUNC_PATTERNS:
            m = pat.search(line)
            if m:
                fn_names.append(m.group(1))
                break

    branches = sum(len(_BRANCH_RE.findall(line)) for line in lines)
    info = {
        "file": rel,
        "language": meta["language"] if meta else "unknown",
        "loc": len(lines),
        "bytes": resolved.stat().st_size,
        "function_count": len(fn_names),
        "sample_functions": fn_names[:20],
        "estimated_complexity": 1 + branches,
    }
    return cap_output(json.dumps(info, indent=2))
