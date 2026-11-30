from .fs_tools import file_stats, find_files, list_tree, read_file, search_code
from .graph_tools import (
    build_import_graph,
    detect_languages,
    find_cycles,
    find_entrypoints,
    generate_mermaid,
    graph_metrics,
    module_view,
    parse_manifests,
)
from .scan_tools import (
    complexity_hotspots,
    run_semgrep,
    scan_authz,
    scan_blocking_calls,
    scan_config_infra,
    scan_db_usage,
    scan_error_handling,
    scan_injection,
    scan_scalability,
    scan_secrets,
)
from .meta_tools import (
    count_markers,
    dependency_risk,
    git_history_stats,
    test_coverage_signal,
)
from .findings_tools import (
    grade_result,
    list_findings,
    merge_findings,
    record_finding,
    save_ladder,
    save_report,
    set_ranks,
)

CARTOGRAPHER_TOOLS = [
    list_tree,
    detect_languages,
    parse_manifests,
    find_entrypoints,
    build_import_graph,
    graph_metrics,
    find_cycles,
    git_history_stats,
    test_coverage_signal,
]

SECURITY_TOOLS = [
    scan_secrets,
    scan_injection,
    scan_authz,
    run_semgrep,
    search_code,
    read_file,
    dependency_risk,
    record_finding,
]

PERF_SCALABILITY_TOOLS = [
    scan_blocking_calls,
    scan_scalability,
    complexity_hotspots,
    graph_metrics,
    search_code,
    read_file,
    record_finding,
]

DATABASE_TOOLS = [
    scan_db_usage,
    search_code,
    read_file,
    find_files,
    record_finding,
]

RELIABILITY_TOOLS = [
    scan_error_handling,
    scan_config_infra,
    test_coverage_signal,
    count_markers,
    search_code,
    read_file,
    record_finding,
]

ARCHITECTURE_TOOLS = [
    graph_metrics,
    find_cycles,
    module_view,
    complexity_hotspots,
    git_history_stats,
    read_file,
    record_finding,
]

SYNTHESIZER_TOOLS = [
    list_findings,
    merge_findings,
    set_ranks,
    read_file,
]

REPORT_WRITER_TOOLS = [
    generate_mermaid,
    list_findings,
    save_report,
]

TUTOR_TOOLS = [
    read_file,
    save_ladder,
]

GRADER_TOOLS = [
    grade_result,
]

ALL_TOOLS = [
    list_tree,
    read_file,
    search_code,
    find_files,
    file_stats,
    detect_languages,
    parse_manifests,
    build_import_graph,
    graph_metrics,
    find_cycles,
    module_view,
    generate_mermaid,
    find_entrypoints,
    scan_secrets,
    scan_injection,
    scan_authz,
    scan_blocking_calls,
    scan_scalability,
    scan_db_usage,
    scan_error_handling,
    scan_config_infra,
    complexity_hotspots,
    run_semgrep,
    git_history_stats,
    count_markers,
    test_coverage_signal,
    dependency_risk,
    record_finding,
    list_findings,
    merge_findings,
    set_ranks,
    save_report,
    save_ladder,
    grade_result,
]

__all__ = [
    "CARTOGRAPHER_TOOLS",
    "SECURITY_TOOLS",
    "PERF_SCALABILITY_TOOLS",
    "DATABASE_TOOLS",
    "RELIABILITY_TOOLS",
    "ARCHITECTURE_TOOLS",
    "SYNTHESIZER_TOOLS",
    "REPORT_WRITER_TOOLS",
    "TUTOR_TOOLS",
    "GRADER_TOOLS",
    "ALL_TOOLS",
    "list_tree",
    "read_file",
    "search_code",
    "find_files",
    "file_stats",
    "detect_languages",
    "parse_manifests",
    "build_import_graph",
    "graph_metrics",
    "find_cycles",
    "module_view",
    "generate_mermaid",
    "find_entrypoints",
    "scan_secrets",
    "scan_injection",
    "scan_authz",
    "scan_blocking_calls",
    "scan_scalability",
    "scan_db_usage",
    "scan_error_handling",
    "scan_injection",
    "scan_scalability",
    "scan_secrets",
    "complexity_hotspots",
    "run_semgrep",
    "git_history_stats",
    "count_markers",
    "test_coverage_signal",
    "dependency_risk",
    "record_finding",
    "list_findings",
    "merge_findings",
    "set_ranks",
    "save_report",
    "save_ladder",
    "grade_result",
]
