import json
import os
import re
import subprocess
from collections import Counter
from agents import RunContextWrapper, function_tool
from ..config import cap_output
from ..context import RepoContext, safe_path
from .graph_tools import parse_manifests_data


@function_tool
def git_history_stats(ctx: RunContextWrapper[RepoContext]) -> str:
    """Gather git commit count, contributor count, last commit date, and top 10 most-changed files."""
    rctx = ctx.context
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "GIT_TERMINAL_PROMPT": "0"}

    def run_git(args: list[str]) -> str:
        try:
            res = subprocess.run(
                ["git", "-C", str(rctx.root), *args],
                capture_output=True,
                text=True,
                timeout=15,
                env=env,
                check=False,
            )
            return res.stdout.strip() if res.returncode == 0 else ""
        except (subprocess.TimeoutExpired, OSError):
            return ""

    commit_count_str = run_git(["rev-list", "--count", "HEAD"])
    last_commit = run_git(["log", "-1", "--format=%ci (%cr)"])
    authors_raw = run_git(["log", "--format=%ae"])
    changed_raw = run_git(["log", "--name-only", "--pretty=format:"])

    contributors = len({a.strip() for a in authors_raw.splitlines() if a.strip()})
    churn = Counter(line.strip() for line in changed_raw.splitlines() if line.strip())

    stats = {
        "commits_in_shallow_history": int(commit_count_str) if commit_count_str.isdigit() else 0,
        "contributors": contributors,
        "last_commit": last_commit or "unknown",
        "most_changed_files": [
            {"file": path, "touches": count} for path, count in churn.most_common(10)
        ],
    }
    return cap_output(json.dumps(stats, indent=2))


@function_tool
def count_markers(ctx: RunContextWrapper[RepoContext]) -> str:
    """Count TODO, FIXME, and HACK markers per file across the codebase."""
    rctx = ctx.context
    pat = re.compile(r"\b(TODO|FIXME|HACK|XXX)\b")
    per_file: list[dict] = []
    totals: Counter[str] = Counter()

    for f in rctx.files:
        if f["language"] == "env":
            continue
        rel = f["path"]
        try:
            text = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        matches = pat.findall(text)
        if matches:
            c = Counter(matches)
            totals.update(c)
            per_file.append({"file": rel, "count": len(matches), "breakdown": dict(c)})

    per_file.sort(key=lambda x: -x["count"])
    return cap_output(
        json.dumps({"totals": dict(totals), "top_files": per_file[:25]}, indent=2)
    )


@function_tool
def test_coverage_signal(ctx: RunContextWrapper[RepoContext]) -> str:
    """Estimate test hygiene from test file presence and test-LOC to source-LOC ratio (never executes tests)."""
    rctx = ctx.context
    test_files: list[str] = []
    test_loc = 0
    src_loc = 0

    test_re = re.compile(r"(?:^|/)(?:test|tests|__tests__|spec|specs)(?:/|$)|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_.*\.py$", re.I)

    for f in rctx.files:
        if f["language"] in {"markdown", "yaml", "manifest", "env", "dockerfile"}:
            continue
        rel = f["path"]
        if test_re.search(rel):
            test_files.append(rel)
            test_loc += f["loc"]
        else:
            src_loc += f["loc"]

    ratio = round(test_loc / max(1, src_loc), 3)
    return cap_output(
        json.dumps(
            {
                "has_tests": len(test_files) > 0,
                "test_file_count": len(test_files),
                "test_loc": test_loc,
                "source_loc": src_loc,
                "test_to_source_loc_ratio": ratio,
                "sample_test_files": test_files[:20],
            },
            indent=2,
        )
    )


@function_tool
def dependency_risk(ctx: RunContextWrapper[RepoContext]) -> str:
    """Check parsed manifests for unpinned versions, deprecated/risky packages, and dependency sprawl."""
    manifests = parse_manifests_data(ctx.context)
    ecosystems = manifests.get("ecosystems", {})

    unpinned: list[str] = []
    risky: list[str] = []
    counts: dict[str, int] = {}

    deprecated_or_risky = {
        "request": "Deprecated HTTP client with unpatched transitive deps",
        "event-stream": "Historically compromised package",
        "node-uuid": "Deprecated; replaced by uuid",
        "crypto": "Deprecated shadow npm package",
        "pycrypto": "Unmaintained and vulnerable; use pycryptodome or cryptography",
        "flask-script": "Unmaintained Flask extension",
        "log4j:log4j": "Legacy Log4j 1.x end-of-life security risk",
        "commons-collections:commons-collections": "Known deserialization gadget risk in 3.x",
        "dgrijalva/jwt-go": "Archived JWT library with known CVE; migrated to golang-jwt/jwt",
    }

    for eco, deps in ecosystems.items():
        counts[eco] = len(deps)
        for d in deps:
            name = d["name"]
            ver = d["version"].strip()
            file_ref = d["file"]
            if ver in {"*", "latest", "", "HEAD", "main", "master"} or ver.startswith("http") or ver.startswith("git+"):
                unpinned.append(f"{file_ref}: {name} ({ver or 'unpinned'})")
            lower_name = name.lower()
            for bad_key, reason in deprecated_or_risky.items():
                if lower_name == bad_key or lower_name.endswith("/" + bad_key):
                    risky.append(f"{file_ref}: {name} ({ver}) — {reason}")

    excessive = [f"{eco}: {cnt} direct dependencies" for eco, cnt in counts.items() if cnt > 80]

    return cap_output(
        json.dumps(
            {
                "dependency_counts": counts,
                "unpinned_or_floating": unpinned[:30],
                "known_risky_or_deprecated": risky[:20],
                "excessive_dependency_warnings": excessive,
            },
            indent=2,
        )
    )
