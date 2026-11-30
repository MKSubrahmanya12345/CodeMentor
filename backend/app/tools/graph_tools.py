import json
import posixpath
import re
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any
from agents import RunContextWrapper, function_tool
from ..config import cap_output
from ..context import RepoContext, safe_path
from ..db import list_project_findings

_KNOWN_FRAMEWORKS: dict[str, str] = {
    "express": "Express",
    "fastify": "Fastify",
    "@nestjs/core": "NestJS",
    "next": "Next.js",
    "nuxt": "Nuxt",
    "react": "React",
    "vue": "Vue",
    "svelte": "Svelte",
    "@angular/core": "Angular",
    "koa": "Koa",
    "hono": "Hono",
    "fastapi": "FastAPI",
    "django": "Django",
    "flask": "Flask",
    "starlette": "Starlette",
    "aiohttp": "aiohttp",
    "tornado": "Tornado",
    "sqlalchemy": "SQLAlchemy",
    "celery": "Celery",
    "spring-boot": "Spring Boot",
    "org.springframework.boot": "Spring Boot",
    "gin-gonic/gin": "Gin",
    "gofiber/fiber": "Fiber",
    "labstack/echo": "Echo",
    "rails": "Ruby on Rails",
    "sinatra": "Sinatra",
    "laravel/framework": "Laravel",
    "symfony/framework-bundle": "Symfony",
    "actix-web": "Actix Web",
    "axum": "Axum",
    "rocket": "Rocket",
}

_JS_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"]


def detect_languages_data(rctx: RepoContext) -> dict[str, dict[str, int]]:
    table: dict[str, dict[str, int]] = {}
    for f in rctx.files:
        lang = f["language"]
        entry = table.setdefault(lang, {"files": 0, "loc": 0})
        entry["files"] += 1
        entry["loc"] += f["loc"]
    return dict(sorted(table.items(), key=lambda kv: -kv[1]["loc"]))


def parse_manifests_data(rctx: RepoContext) -> dict[str, Any]:
    if rctx.manifests is not None:
        return rctx.manifests

    ecosystems: dict[str, list[dict[str, str]]] = defaultdict(list)
    frameworks: set[str] = set()
    manifest_files: list[str] = []

    for f in rctx.files:
        rel = f["path"]
        name = rel.rsplit("/", 1)[-1]
        lower = name.lower()

        if lower not in {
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
        }:
            continue

        try:
            content = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue

        manifest_files.append(rel)

        if lower == "package.json":
            try:
                pkg = json.loads(content)
                for sec in ("dependencies", "devDependencies"):
                    deps = pkg.get(sec) or {}
                    if isinstance(deps, dict):
                        for dep_name, ver in deps.items():
                            ecosystems["npm"].append({"name": dep_name, "version": str(ver), "file": rel})
                            if dep_name in _KNOWN_FRAMEWORKS:
                                frameworks.add(_KNOWN_FRAMEWORKS[dep_name])
            except json.JSONDecodeError:
                pass

        elif lower == "requirements.txt":
            for raw_line in content.splitlines():
                line = raw_line.split("#", 1)[0].strip()
                if not line or line.startswith("-"):
                    continue
                m = re.match(r"^([A-Za-z0-9_.-]+)\s*(.*)$", line)
                if m:
                    pkg_name, ver = m.group(1).lower(), m.group(2).strip() or "*"
                    ecosystems["pypi"].append({"name": pkg_name, "version": ver, "file": rel})
                    if pkg_name in _KNOWN_FRAMEWORKS:
                        frameworks.add(_KNOWN_FRAMEWORKS[pkg_name])

        elif lower == "pyproject.toml":
            for m in re.finditer(r'["\']([A-Za-z0-9_.-]+)\s*([<>=!~^][^"\']*)?["\']', content):
                pkg_name = m.group(1).lower()
                ver = (m.group(2) or "").strip()
                if pkg_name in _KNOWN_FRAMEWORKS:
                    frameworks.add(_KNOWN_FRAMEWORKS[pkg_name])
                if ver:
                    ecosystems["pypi"].append({"name": pkg_name, "version": ver, "file": rel})

        elif lower == "go.mod":
            for raw_line in content.splitlines():
                line = raw_line.strip()
                m = re.match(r"^([A-Za-z0-9_./-]+)\s+(v[0-9][^\s]*)", line)
                if m:
                    mod_name, ver = m.group(1), m.group(2)
                    ecosystems["go"].append({"name": mod_name, "version": ver, "file": rel})
                    for key, label in _KNOWN_FRAMEWORKS.items():
                        if key in mod_name:
                            frameworks.add(label)

        elif lower == "cargo.toml":
            in_deps = False
            for raw_line in content.splitlines():
                line = raw_line.strip()
                if line.startswith("["):
                    in_deps = "dependencies" in line
                    continue
                if in_deps and "=" in line:
                    crate, rest = line.split("=", 1)
                    crate_name = crate.strip()
                    ecosystems["cargo"].append({"name": crate_name, "version": rest.strip()[:60], "file": rel})
                    if crate_name in _KNOWN_FRAMEWORKS:
                        frameworks.add(_KNOWN_FRAMEWORKS[crate_name])

        elif lower == "pom.xml":
            try:
                xml_clean = re.sub(r'xmlns="[^"]+"', "", content, count=1)
                root = ET.fromstring(xml_clean)
                for dep in root.findall(".//dependency"):
                    gid = (dep.findtext("groupId") or "").strip()
                    aid = (dep.findtext("artifactId") or "").strip()
                    ver = (dep.findtext("version") or "managed").strip()
                    coord = f"{gid}:{aid}".strip(":")
                    if coord:
                        ecosystems["maven"].append({"name": coord, "version": ver, "file": rel})
                        for key, label in _KNOWN_FRAMEWORKS.items():
                            if key in coord:
                                frameworks.add(label)
            except ET.ParseError:
                pass

        elif lower in {"build.gradle", "build.gradle.kts"}:
            for m in re.finditer(r"['\"]([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+(?::[^'\"]+)?)['\"]", content):
                coord = m.group(1)
                parts = coord.split(":")
                name_part = ":".join(parts[:2])
                ver = parts[2] if len(parts) > 2 else "managed"
                ecosystems["gradle"].append({"name": name_part, "version": ver, "file": rel})
                for key, label in _KNOWN_FRAMEWORKS.items():
                    if key in name_part:
                        frameworks.add(label)

        elif lower == "gemfile":
            for m in re.finditer(r"^\s*gem\s+['\"]([^'\"]+)['\"](?:\s*,\s*['\"]([^'\"]+)['\"])?", content, re.M):
                gem_name = m.group(1)
                ver = m.group(2) or "*"
                ecosystems["rubygems"].append({"name": gem_name, "version": ver, "file": rel})
                if gem_name in _KNOWN_FRAMEWORKS:
                    frameworks.add(_KNOWN_FRAMEWORKS[gem_name])

        elif lower == "composer.json":
            try:
                comp = json.loads(content)
                for sec in ("require", "require-dev"):
                    deps = comp.get(sec) or {}
                    if isinstance(deps, dict):
                        for k, v in deps.items():
                            ecosystems["composer"].append({"name": k, "version": str(v), "file": rel})
                            if k in _KNOWN_FRAMEWORKS:
                                frameworks.add(_KNOWN_FRAMEWORKS[k])
            except json.JSONDecodeError:
                pass

    result = {
        "manifest_files": manifest_files,
        "ecosystems": {k: v[:120] for k, v in ecosystems.items()},
        "frameworks": sorted(frameworks),
    }
    rctx.manifests = result
    return result


def find_entrypoints_data(rctx: RepoContext) -> list[str]:
    if rctx.entrypoints is not None:
        return rctx.entrypoints

    found: list[str] = []
    entry_names = {
        "main.py",
        "app.py",
        "server.py",
        "wsgi.py",
        "asgi.py",
        "manage.py",
        "index.js",
        "index.ts",
        "server.js",
        "server.ts",
        "app.js",
        "app.ts",
        "main.ts",
        "main.js",
        "main.go",
        "main.rs",
        "main.java",
        "application.java",
        "program.cs",
    }

    for f in rctx.files:
        rel = f["path"]
        base = rel.rsplit("/", 1)[-1]
        lower = base.lower()
        if lower in entry_names or rel.startswith("cmd/"):
            found.append(rel)
        elif lower == "dockerfile" or lower.startswith("dockerfile."):
            try:
                txt = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace")
                for m in re.finditer(r"^\s*(?:CMD|ENTRYPOINT)\s+(.+)$", txt, re.M):
                    found.append(f"{rel} -> {m.group(1).strip()[:100]}")
            except OSError:
                pass
        elif lower == "package.json":
            try:
                pkg = json.loads(safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace"))
                if isinstance(pkg.get("main"), str):
                    found.append(f"{rel}:main={pkg['main']}")
                scripts = pkg.get("scripts") or {}
                if isinstance(scripts, dict) and isinstance(scripts.get("start"), str):
                    found.append(f"{rel}:start={scripts['start'][:80]}")
            except (OSError, json.JSONDecodeError):
                pass

    deduped = list(dict.fromkeys(found))[:30]
    rctx.entrypoints = deduped
    return deduped


def build_import_graph_data(rctx: RepoContext) -> dict[str, Any]:
    if rctx.graph is not None:
        return rctx.graph

    file_set = {f["path"] for f in rctx.files}
    loc_by_file = {f["path"]: f["loc"] for f in rctx.files}

    # Indexes for suffix/stem matching across Python, Java, Go, Rust, C#, PHP
    by_no_ext: dict[str, str] = {}
    by_basename: dict[str, list[str]] = defaultdict(list)
    dir_to_files: dict[str, list[str]] = defaultdict(list)

    for p in file_set:
        stem_path = posixpath.splitext(p)[0]
        by_no_ext[stem_path] = p
        by_basename[posixpath.basename(p)].append(p)
        dir_to_files[posixpath.dirname(p)].append(p)

    edges: dict[str, list[str]] = {f["path"]: [] for f in rctx.files}
    fan_in: Counter[str] = Counter()
    external_counter: Counter[str] = Counter()
    file_externals: dict[str, list[str]] = defaultdict(list)

    for f in rctx.files:
        rel = f["path"]
        lang = f["language"]
        if lang in {"markdown", "yaml", "manifest", "env", "dockerfile"}:
            continue

        try:
            text = safe_path(rctx, rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue

        raw_specs = _extract_raw_imports(lang, text)
        resolved_targets: set[str] = set()
        ext_pkgs: set[str] = set()

        for spec in raw_specs:
            target = _resolve_import_target(rel, lang, spec, file_set, by_no_ext, by_basename, dir_to_files)
            if target and target != rel:
                resolved_targets.add(target)
            else:
                pkg = _clean_external_name(lang, spec)
                if pkg:
                    ext_pkgs.add(pkg)

        sorted_targets = sorted(resolved_targets)
        edges[rel] = sorted_targets
        for tgt in sorted_targets:
            fan_in[tgt] += 1
        for pkg in sorted(ext_pkgs):
            external_counter[pkg] += 1
            file_externals[rel].append(pkg)

    nodes: dict[str, dict[str, Any]] = {}
    for p in file_set:
        out_list = edges.get(p, [])
        nodes[p] = {
            "loc": loc_by_file.get(p, 0),
            "imports": out_list,
            "external_deps": file_externals.get(p, []),
            "fan_in": fan_in.get(p, 0),
            "fan_out": len(out_list),
        }

    cycles = _tarjan_scc(edges)
    graph = {
        "nodes": nodes,
        "edges_count": sum(len(v) for v in edges.values()),
        "cycles": cycles,
        "top_externals": external_counter.most_common(20),
    }
    rctx.graph = graph
    return graph


def _extract_raw_imports(lang: str, text: str) -> list[str]:
    specs: list[str] = []
    if lang in {"javascript", "typescript"}:
        for m in re.finditer(
            r"""(?:import\s+(?:[^'"]*?\s+from\s+)?|export\s+[^'"]*?\s+from\s+|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]""",
            text,
        ):
            specs.append(m.group(1))
    elif lang == "python":
        for m in re.finditer(r"^\s*from\s+([.\w]+)\s+import\s+([A-Za-z0-9_*, ]+)", text, re.M):
            specs.append(m.group(1))
        for m in re.finditer(r"^\s*import\s+([A-Za-z0-9_., ]+)", text, re.M):
            for part in m.group(1).split(","):
                tok = part.strip().split(" as ")[0].strip()
                if tok:
                    specs.append(tok)
    elif lang in {"java", "kotlin"}:
        for m in re.finditer(r"^\s*import\s+(?:static\s+)?([A-Za-z0-9_.*]+)\s*;?", text, re.M):
            specs.append(m.group(1))
    elif lang == "go":
        for m in re.finditer(r'^\s*import\s+"([^"]+)"', text, re.M):
            specs.append(m.group(1))
        for block in re.finditer(r"import\s*\(([\s\S]*?)\)", text):
            for m in re.finditer(r'"([^"]+)"', block.group(1)):
                specs.append(m.group(1))
    elif lang == "ruby":
        for m in re.finditer(r"^\s*require(?:_relative)?\s*\(?['\"]([^'\"]+)['\"]", text, re.M):
            specs.append(m.group(1))
    elif lang == "php":
        for m in re.finditer(r"^\s*use\s+([A-Za-z0-9_\\]+)\s*;", text, re.M):
            specs.append(m.group(1))
        for m in re.finditer(r"(?:require|include)(?:_once)?\s*\(?['\"]([^'\"]+)['\"]", text):
            specs.append(m.group(1))
    elif lang == "csharp":
        for m in re.finditer(r"^\s*using\s+([A-Za-z0-9_.]+)\s*;", text, re.M):
            specs.append(m.group(1))
    elif lang == "rust":
        for m in re.finditer(r"^\s*(?:pub\s+)?(?:use|mod)\s+([A-Za-z0-9_:]+)", text, re.M):
            specs.append(m.group(1))
    elif lang in {"c", "cpp"}:
        for m in re.finditer(r'^\s*#include\s+[<"]([^>"]+)[>"]', text, re.M):
            specs.append(m.group(1))
    return specs


def _resolve_import_target(
    from_file: str,
    lang: str,
    spec: str,
    file_set: set[str],
    by_no_ext: dict[str, str],
    by_basename: dict[str, list[str]],
    dir_to_files: dict[str, list[str]],
) -> str | None:
    cur_dir = posixpath.dirname(from_file)

    if lang in {"javascript", "typescript"}:
        if spec.startswith("."):
            joined = posixpath.normpath(posixpath.join(cur_dir, spec))
            stripped = re.sub(r"\.(js|mjs|cjs|jsx)$", "", joined)
            for sfx in _JS_EXTS:
                cand = joined + sfx
                if cand in file_set:
                    return cand
                ts_cand = stripped + sfx
                if ts_cand in file_set:
                    return ts_cand
        return None

    if lang == "python":
        if spec.startswith("."):
            dots = len(spec) - len(spec.lstrip("."))
            remainder = spec.lstrip(".").replace(".", "/")
            base_dir = cur_dir
            for _ in range(max(0, dots - 1)):
                base_dir = posixpath.dirname(base_dir)
            rel_mod = posixpath.normpath(posixpath.join(base_dir, remainder)) if remainder else base_dir
        else:
            rel_mod = spec.replace(".", "/")

        for cand in (f"{rel_mod}.py", f"{rel_mod}/__init__.py"):
            if cand in file_set:
                return cand
            for prefix in ("src/", "app/", "backend/", "backend/app/"):
                if prefix + cand in file_set:
                    return prefix + cand
        return None

    if lang in {"java", "kotlin"}:
        rel_path = spec.replace(".", "/")
        for suffix_ext in (".java", ".kt"):
            suffix = rel_path + suffix_ext
            for f in file_set:
                if f.endswith(suffix):
                    return f
        return None

    if lang == "go":
        parts = spec.split("/")
        if len(parts) >= 2:
            tail = "/".join(parts[-2:])
            for d, files in dir_to_files.items():
                if d == tail or d.endswith("/" + tail) or d == parts[-1]:
                    if files:
                        return files[0]
        return None

    if lang in {"c", "cpp"}:
        joined = posixpath.normpath(posixpath.join(cur_dir, spec))
        if joined in file_set:
            return joined
        base = posixpath.basename(spec)
        if base in by_basename:
            return by_basename[base][0]
        return None

    if lang == "rust":
        cleaned = spec.replace("crate::", "").replace("self::", "").split("::")[0]
        for cand in (
            posixpath.normpath(posixpath.join(cur_dir, f"{cleaned}.rs")),
            f"src/{cleaned}.rs",
            f"src/{cleaned}/mod.rs",
        ):
            if cand in file_set:
                return cand
        return None

    if spec.startswith("."):
        joined = posixpath.normpath(posixpath.join(cur_dir, spec))
        if joined in file_set:
            return joined
        if joined in by_no_ext:
            return by_no_ext[joined]
    return None


def _clean_external_name(lang: str, spec: str) -> str | None:
    if not spec or spec.startswith(".") or spec.startswith("/"):
        return None
    if lang in {"javascript", "typescript"}:
        if spec.startswith("node:"):
            return None
        if spec.startswith("@"):
            parts = spec.split("/")
            return "/".join(parts[:2])
        return spec.split("/")[0]
    if lang == "python":
        root = spec.split(".")[0]
        stdlib = {
            "os", "sys", "re", "json", "time", "math", "pathlib", "typing", "collections",
            "asyncio", "subprocess", "threading", "logging", "datetime", "functools",
            "itertools", "hashlib", "hmac", "uuid", "sqlite3", "urllib", "http", "socket",
            "dataclasses", "abc", "io", "shutil", "tempfile", "unittest", "enum", "copy",
        }
        return None if root in stdlib else root
    if lang in {"java", "kotlin"}:
        if spec.startswith(("java.", "javax.", "kotlin.")):
            return None
        parts = spec.split(".")
        return ".".join(parts[:2]) if len(parts) >= 2 else spec
    if lang == "go":
        if "." not in spec.split("/")[0]:
            return None
        parts = spec.split("/")
        return "/".join(parts[:3]) if len(parts) >= 3 else spec
    return spec.split("/")[0].split("::")[0]


def _tarjan_scc(edges: dict[str, list[str]]) -> list[list[str]]:
    index = 0
    indices: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    cycles: list[list[str]] = []

    def strongconnect(v: str) -> None:
        nonlocal index
        indices[v] = index
        lowlink[v] = index
        index += 1
        stack.append(v)
        on_stack.add(v)

        for w in edges.get(v, ()):
            if w not in indices:
                strongconnect(w)
                lowlink[v] = min(lowlink[v], lowlink[w])
            elif w in on_stack:
                lowlink[v] = min(lowlink[v], indices[w])

        if lowlink[v] == indices[v]:
            scc: list[str] = []
            while True:
                w = stack.pop()
                on_stack.remove(w)
                scc.append(w)
                if w == v:
                    break
            if len(scc) > 1:
                cycles.append(list(reversed(scc)))

    for node in sorted(edges.keys()):
        if node not in indices:
            strongconnect(node)
    return cycles


def _file_to_module(rel_path: str, has_root_src: bool) -> str:
    parts = [p for p in rel_path.split("/") if p]
    if len(parts) <= 1:
        return "root"
    if has_root_src and parts[0] == "src":
        return f"src/{parts[1]}" if len(parts) >= 3 else "src"
    if parts[0] in {"backend", "frontend", "apps", "packages", "services"} and len(parts) >= 3:
        return f"{parts[0]}/{parts[1]}"
    return parts[0]


def compute_module_view_data(rctx: RepoContext) -> dict[str, Any]:
    graph = build_import_graph_data(rctx)
    nodes = graph["nodes"]
    has_root_src = any(p.startswith("src/") for p in nodes)

    mod_counts: Counter[str] = Counter()
    file_mod: dict[str, str] = {}
    for p in nodes:
        m = _file_to_module(p, has_root_src)
        file_mod[p] = m
        mod_counts[m] += 1

    ordered = mod_counts.most_common()
    if len(ordered) > 25:
        kept = {m for m, _ in ordered[:24]}
    else:
        kept = {m for m, _ in ordered}

    def norm_mod(m: str) -> str:
        return m if m in kept else "other"

    final_counts: Counter[str] = Counter()
    for m, cnt in ordered:
        final_counts[norm_mod(m)] += cnt

    mod_edges: dict[str, set[str]] = {m: set() for m in final_counts}
    for p, info in nodes.items():
        src_m = norm_mod(file_mod[p])
        for tgt in info["imports"]:
            if tgt in file_mod:
                dst_m = norm_mod(file_mod[tgt])
                if src_m != dst_m:
                    mod_edges[src_m].add(dst_m)

    edge_map = {m: sorted(targets) for m, targets in mod_edges.items()}
    mod_cycles = _tarjan_scc(edge_map)

    return {
        "modules": [{"name": m, "files": cnt} for m, cnt in final_counts.items()],
        "edges": edge_map,
        "module_cycles": mod_cycles,
        "top_externals": graph["top_externals"][:8],
        "has_root_src": has_root_src,
    }


def generate_mermaid_diagram(rctx: RepoContext, highlight_files: list[str] | None = None) -> str:
    mv = compute_module_view_data(rctx)
    modules = mv["modules"]
    edges = mv["edges"]
    has_root_src = mv["has_root_src"]
    known_mods = {m["name"] for m in modules}

    def map_file_mod(path_str: str) -> str:
        raw = _file_to_module(path_str, has_root_src)
        if raw in known_mods:
            return raw
        return "other" if "other" in known_mods else raw

    mod_sev: dict[str, str] = {}
    sev_rank = {"critical": 4, "high": 3, "medium": 2, "low": 1}

    db_findings = list_project_findings(rctx.project_id)
    for f in db_findings:
        m = map_file_mod(f["file"])
        if m not in known_mods:
            continue
        cur = mod_sev.get(m)
        if not cur or sev_rank.get(f["severity"], 0) > sev_rank.get(cur, 0):
            mod_sev[m] = f["severity"]

    for hf in highlight_files or []:
        m = map_file_mod(hf)
        if m in known_mods and m not in mod_sev:
            mod_sev[m] = "medium"

    cycle_pairs: set[tuple[str, str]] = set()
    for cyc in mv["module_cycles"]:
        cyc_set = set(cyc)
        for a in cyc:
            for b in edges.get(a, []):
                if b in cyc_set:
                    cycle_pairs.add((a, b))

    def clean_id(prefix: str, s: str) -> str:
        sanitized = re.sub(r"[^A-Za-z0-9_]", "_", s).strip("_") or "node"
        return f"{prefix}_{sanitized}"

    def clean_label(s: str) -> str:
        return re.sub(r"""["'\[\](){}<>|;`\\]""", "", s).strip()

    lines = ["flowchart LR"]
    mod_ids: dict[str, str] = {}
    for idx, m in enumerate(modules, start=1):
        mid = clean_id(f"m{idx}", m["name"])
        mod_ids[m["name"]] = mid
        lbl = clean_label(f"{m['name']} - {m['files']} files")
        lines.append(f'  {mid}["{lbl}"]')

    top_ext = mv["top_externals"]
    ext_ids: dict[str, str] = {}
    if top_ext:
        lines.append('  subgraph External["External"]')
        for idx, (pkg, count) in enumerate(top_ext, start=1):
            eid = clean_id(f"ext{idx}", pkg)
            ext_ids[pkg] = eid
            lbl = clean_label(f"{pkg} x{count}")
            lines.append(f'    {eid}(["{lbl}"])')
        lines.append("  end")

    link_idx = 0
    cycle_link_indices: list[int] = []
    for src, targets in edges.items():
        src_id = mod_ids[src]
        for dst in targets:
            dst_id = mod_ids[dst]
            if (src, dst) in cycle_pairs:
                lines.append(f"  {src_id} -.-> {dst_id}")
                cycle_link_indices.append(link_idx)
            else:
                lines.append(f"  {src_id} --> {dst_id}")
            link_idx += 1

    # Connect modules to top external packages (bounded to 14 links for readability)
    if ext_ids and rctx.graph:
        ext_links_added = 0
        seen_ext_edges: set[tuple[str, str]] = set()
        for fpath, node_info in rctx.graph["nodes"].items():
            m = map_file_mod(fpath)
            if m not in mod_ids:
                continue
            for pkg in node_info.get("external_deps", []):
                if pkg in ext_ids and (m, pkg) not in seen_ext_edges and ext_links_added < 14:
                    seen_ext_edges.add((m, pkg))
                    lines.append(f"  {mod_ids[m]} --> {ext_ids[pkg]}")
                    link_idx += 1
                    ext_links_added += 1

    for mod_name, mid in mod_ids.items():
        sev = mod_sev.get(mod_name)
        if sev in {"critical", "high"}:
            lines.append(f"  style {mid} fill:#7f1d1d,stroke:#ef4444,color:#fecaca,stroke-width:2px")
        elif sev == "medium":
            lines.append(f"  style {mid} fill:#7c2d12,stroke:#f97316,color:#fed7aa,stroke-width:2px")
        else:
            lines.append(f"  style {mid} fill:#1e293b,stroke:#475569,color:#e2e8f0")

    for idx in cycle_link_indices:
        lines.append(f"  linkStyle {idx} stroke:#ef4444,stroke-width:2px")

    mermaid_str = "\n".join(lines)
    rctx.mermaid = mermaid_str
    return mermaid_str


@function_tool
def detect_languages(ctx: RunContextWrapper[RepoContext]) -> str:
    """Return language -> file count and LOC breakdown for the repository."""
    return cap_output(json.dumps(detect_languages_data(ctx.context), indent=2))


@function_tool
def parse_manifests(ctx: RunContextWrapper[RepoContext]) -> str:
    """Parse package/dependency manifests across ecosystems and detect frameworks."""
    return cap_output(json.dumps(parse_manifests_data(ctx.context), indent=2))


@function_tool
def build_import_graph(ctx: RunContextWrapper[RepoContext]) -> str:
    """Build and cache the multi-language import dependency graph; return summary metrics."""
    g = build_import_graph_data(ctx.context)
    summary = {
        "total_nodes": len(g["nodes"]),
        "total_edges": g["edges_count"],
        "cycle_count": len(g["cycles"]),
        "top_external_packages": g["top_externals"],
    }
    return cap_output(json.dumps(summary, indent=2))


@function_tool
def graph_metrics(ctx: RunContextWrapper[RepoContext], top: int = 15) -> str:
    """Return highest fan-in/fan-out files and god modules (fan-in+fan-out >= 12 or LOC > 600)."""
    g = build_import_graph_data(ctx.context)
    limit = max(1, min(40, int(top)))
    items = [
        {
            "file": path,
            "loc": info["loc"],
            "fan_in": info["fan_in"],
            "fan_out": info["fan_out"],
            "degree": info["fan_in"] + info["fan_out"],
        }
        for path, info in g["nodes"].items()
    ]
    by_fan_in = sorted(items, key=lambda x: (-x["fan_in"], -x["loc"]))[:limit]
    by_fan_out = sorted(items, key=lambda x: (-x["fan_out"], -x["loc"]))[:limit]
    god_modules = [
        x for x in sorted(items, key=lambda x: (-x["degree"], -x["loc"]))
        if x["degree"] >= 12 or x["loc"] > 600
    ][:limit]
    return cap_output(
        json.dumps(
            {
                "highest_fan_in": by_fan_in,
                "highest_fan_out": by_fan_out,
                "god_modules": god_modules,
            },
            indent=2,
        )
    )


@function_tool
def find_cycles(ctx: RunContextWrapper[RepoContext]) -> str:
    """Find circular dependency cycles (Tarjan strongly connected components of size > 1)."""
    g = build_import_graph_data(ctx.context)
    return cap_output(
        json.dumps({"cycle_count": len(g["cycles"]), "cycles": g["cycles"][:25]}, indent=2)
    )


@function_tool
def module_view(ctx: RunContextWrapper[RepoContext]) -> str:
    """Collapse files into top-level modules (max 25) with inter-module edges and counts."""
    mv = compute_module_view_data(ctx.context)
    return cap_output(json.dumps(mv, indent=2))


@function_tool
def generate_mermaid(ctx: RunContextWrapper[RepoContext], highlight_files_json: str = "[]") -> str:
    """Generate and store the Mermaid architecture flowchart LR from module dependencies and findings."""
    try:
        parsed = json.loads(highlight_files_json) if highlight_files_json else []
        highlights = [str(x) for x in parsed] if isinstance(parsed, list) else []
    except json.JSONDecodeError:
        highlights = []
    diagram = generate_mermaid_diagram(ctx.context, highlights)
    return cap_output(diagram)


@function_tool
def find_entrypoints(ctx: RunContextWrapper[RepoContext]) -> str:
    """Locate main application entrypoints, server bootstraps, Dockerfile CMD/ENTRYPOINT, and start scripts."""
    return cap_output(json.dumps(find_entrypoints_data(ctx.context), indent=2))
