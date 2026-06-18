#!/usr/bin/env python3
"""BM25S pre-filter for AgentBridge tool routing.

Auto-detects pre-built index for fast loading. Falls back to runtime build.
Phase 4: Online learning — applies correction-boosted index from JSONL log.

Usage:
    python bm25s_query.py "find all callers of authenticate"
    python bm25s_query.py "rename PaymentService to BillingService" --phase implement --k 3
    python bm25s_query.py "check if the build passes" --k 5 --scores --min-score 0.3
    python bm25s_query.py "find callers" --apply-corrections
"""

import argparse
import json
import sys
import os
import pickle
import warnings
from pathlib import Path
from collections import defaultdict

import logging
logging.disable(logging.CRITICAL)
warnings.filterwarnings("ignore")
os.environ["BM25S_VERBOSE"] = "0"

import yaml
from bm25s_retriever import BM25SRetriever, Document

# ── Test set for accuracy guard ─────────────────────────────────
# 20 hand-labeled (task_query → expected_tool) pairs.
# Used to detect whether correction-boosted index regresses.

TEST_SET: list[tuple[str, str]] = [
    ("find all callers of authenticate", "find_references"),
    ("find implementations of UserService", "find_implementations"),
    ("search for class named AuthMiddleware", "search_symbols"),
    ("go to definition of validateToken", "go_to_declaration"),
    ("who calls the login method", "get_call_hierarchy"),
    ("show type hierarchy of PaymentService", "get_type_hierarchy"),
    ("what is the structure of auth.ts", "get_file_outline"),
    ("get docs for the authenticate method", "get_documentation"),
    ("rename UserService to AccountService", "refactor"),
    ("replace the body of the login method", "replace_symbol_body"),
    ("insert a new method before validateToken", "insert_before_symbol"),
    ("fix imports in auth.ts", "optimize_imports"),
    ("format the auth module", "format_code"),
    ("move auth.ts to src/services", "move_file"),
    ("check for compilation errors", "get_compilation_errors"),
    ("run the project build", "build_project"),
    ("what does the test coverage look like", "get_coverage"),
    ("show diff of current changes", "git_diff"),
    ("what is the git status", "git_status"),
    ("open auth.ts in the editor", "open_in_editor"),
]


def script_dir() -> Path:
    return Path(__file__).resolve().parent


def repo_root() -> Path:
    return script_dir().parent.parent


def default_yaml_path() -> Path:
    return repo_root() / "scripts" / "tool_routing" / "tools.yaml"


def index_dir() -> Path:
    return script_dir() / "bm25s_index"


def index_file(phase: str | None) -> Path:
    name = "index_all.pkl" if phase is None else f"index_{phase}.pkl"
    return index_dir() / name


def corrections_file() -> Path:
    """Path to the append-only correction journal (JSONL)."""
    return script_dir() / "corrections.jsonl"


def load_tools(yaml_path: Path):
    with open(yaml_path) as f:
        registry = yaml.safe_load(f)
    return registry["tools"]


def build_retriever(tools: list[dict], phase: str | None = None):
    filtered = [t for t in tools if phase is None or phase in t.get("purposes", [])]
    if not filtered:
        print(json.dumps({"error": f"No tools match phase '{phase}'"}))
        sys.exit(1)

    retriever = BM25SRetriever()
    docs = []
    for t in filtered:
        params = t.get("parameters", [])
        param_parts: list[str] = []
        for p in params:
            name = str(p.get("name", "")).strip()
            if not name:
                continue
            ptype = str(p.get("type", "")).strip()
            required = "required" if p.get("required") else "optional"
            values = p.get("values", [])
            values_txt = f" values {' '.join(str(v) for v in values)}" if values else ""
            param_parts.append(f"{name} {ptype} {required}{values_txt}".strip())
        param_text = "; ".join(param_parts)
        content = f"{t['name']} — {t['description']}"
        if param_text:
            content += f" Parameters: {param_text}"

        doc = Document(
            id=t["name"],
            title=t["name"],
            content=content,
            keywords=t.get("purposes", []),
            metadata={"name": t["name"], "purposes": t.get("purposes", [])},
        )
        docs.append(doc)

    retriever.add_documents(docs)
    return retriever, len(filtered)


def try_load_index(yaml_path: Path, phase: str | None, corrections_path: Path | None = None) -> tuple:
    """Try to load a pre-built index.

    Freshness checks:
    - Index must be newer than tools.yaml
    - If corrections_path exists, index must be newer than corrections file too
    Returns (retriever, tool_count) or None.
    """
    idx_file = index_file(phase)
    if not idx_file.exists():
        return None

    # Check freshness against tools.yaml
    yaml_mtime = yaml_path.stat().st_mtime
    idx_mtime = idx_file.stat().st_mtime
    if idx_mtime < yaml_mtime:
        return None  # stale index

    # Check freshness against corrections (if corrections exist)
    if corrections_path and corrections_path.exists():
        corr_mtime = corrections_path.stat().st_mtime
        if idx_mtime < corr_mtime:
            return None  # new corrections available, must rebuild

    try:
        with open(idx_file, "rb") as f:
            data = pickle.load(f)
        return data["retriever"], data["tool_count"]
    except Exception:
        return None


def try_save_index(retriever, tool_count: int, phase: str | None):
    """Persist the built index for next time."""
    try:
        idx_dir = index_dir()
        idx_dir.mkdir(parents=True, exist_ok=True)
        idx_path = index_dir() / f"index_{phase or 'all'}.pkl"
        with open(idx_path, "wb") as f:
            pickle.dump({"retriever": retriever, "tool_count": tool_count, "phase": phase}, f)
    except Exception:
        pass  # non-fatal


# ── Correction loading ──────────────────────────────────────────

def load_corrections(corr_path: Path) -> dict[str, list[str]]:
    """Read corrections.jsonl and aggregate task texts per chosen tool.

    Returns dict: {tool_name: [task_text, task_text, ...]}
    Filters out entries where chosen tool is an always-on bypass tool
    or task text is too short to be meaningful.
    """
    if not corr_path.exists():
        return {}

    aggregated: dict[str, list[str]] = {}
    with open(corr_path) as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue

            tool = entry.get("chosen", "")
            task = entry.get("task", "")

            # Skip entries with missing or too-short data
            if not tool or not task or len(task) < 10:
                continue

            # Skip always-on AB tools — they bypass BM25S anyway
            if tool in ("agentbridge_scan",):
                continue

            if tool not in aggregated:
                aggregated[tool] = []
            aggregated[tool].append(task)

    return aggregated


def build_synthetic_docs(aggregated: dict[str, list[str]], max_per_tool: int = 5, min_corrections: int = 3) -> list[Document]:
    """Create synthetic Document objects from correction aggregates.

    Each doc is a concatenation of raw task texts for that tool,
    serving as a lexical signal booster in BM25S scoring.
    """
    docs: list[Document] = []
    for tool, tasks in aggregated.items():
        if len(tasks) < min_corrections:
            continue
        # Take newest N (last N since JSONL is append-only)
        recent = tasks[-max_per_tool:]
        content = f"correction_{tool} — Used in tasks: {' '.join(recent)}"
        doc = Document(
            id=f"correction_{tool}",
            title=tool,
            content=content,
            keywords=[],
            metadata={"name": tool, "correction": True, "count": len(tasks)},
        )
        docs.append(doc)
    return docs


# ── Accuracy guard ──────────────────────────────────────────────

def accuracy_score(retriever, test_set: list[tuple[str, str]]) -> float:
    """Measure top-1 accuracy on hand-labeled test set.

    Returns hit rate (0.0 - 1.0): proportion of queries where
    the top-ranked document matches the expected tool.
    """
    hits = 0
    for query, expected in test_set:
        results = retriever.retrieve_documents(query)
        docs = results.get("documents", [])
        if docs and docs[0].get("id", "") == expected:
            hits += 1
    return hits / len(test_set) if test_set else 0.0


# ── Main ────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="BM25S AgentBridge tool router")
    parser.add_argument("query", help="Task description")
    parser.add_argument("--phase", help="Phase filter (explore, decide, implement, validate, handoff, archive)")
    parser.add_argument("--k", type=int, default=5, help="Results (default: 5)")
    parser.add_argument("--scores", action="store_true", help="Include scores")
    parser.add_argument("--min-score", type=float, default=0.0, help="Minimum softmax score threshold (default: 0.0)")
    parser.add_argument("--tools-yaml", default=None, help="Override tools.yaml path")
    parser.add_argument("--apply-corrections", action="store_true",
                        help="Apply online learning corrections from corrections.jsonl")
    parser.add_argument("--corrections-stats", action="store_true",
                        help="Print correction statistics and exit (no query)")
    args = parser.parse_args()

    yaml_path = Path(args.tools_yaml) if args.tools_yaml else default_yaml_path()
    corr_path = corrections_file()
    phase = args.phase

    # ── Correction stats mode ──
    if args.corrections_stats:
        aggregated = load_corrections(corr_path)
        total = sum(len(tasks) for tasks in aggregated.values())
        if total == 0:
            print(json.dumps({"total_corrections": 0, "tools": {}}))
        else:
            tools_summary = {t: {"count": len(tasks)} for t, tasks in aggregated.items()}
            out = {"total_corrections": total, "tools": tools_summary}
            # Attempt baseline accuracy
            tools = load_tools(yaml_path)
            baseline_ret, _ = build_retriever(tools, phase)
            out["accuracy_baseline"] = round(accuracy_score(baseline_ret, TEST_SET), 3)
            # Attempt boosted accuracy
            synthetic = build_synthetic_docs(aggregated)
            if synthetic:
                boosted_ret, _ = build_retriever(tools, phase)
                boosted_ret.add_documents(synthetic)
                out["accuracy_boosted"] = round(accuracy_score(boosted_ret, TEST_SET), 3)
            print(json.dumps(out, indent=2))
        return

    # ── Resolve correction path ──
    corr_path_arg = corr_path if args.apply_corrections and corr_path.exists() else None

    # Try loading pre-built index (correction-aware freshness check)
    loaded = try_load_index(yaml_path, phase, corr_path_arg)
    if loaded:
        retriever, tool_count = loaded
    else:
        tools = load_tools(yaml_path)
        retriever, tool_count = build_retriever(tools, phase)
        applied_corrections = False

        # Apply corrections if requested
        if corr_path_arg:
            aggregated = load_corrections(corr_path_arg)
            synthetic = build_synthetic_docs(aggregated)
            if synthetic:
                # Accuracy guard: check before and after
                baseline = accuracy_score(retriever, TEST_SET)
                # Clone by re-building and adding synthetics
                boosted_retriever, _ = build_retriever(tools, phase)
                boosted_retriever.add_documents(synthetic)
                boosted = accuracy_score(boosted_retriever, TEST_SET)

                if boosted >= baseline:
                    # Corrections improve or maintain accuracy — use boosted
                    retriever = boosted_retriever
                    applied_corrections = True
                    # Log to stderr so it doesn't pollute JSON output
                    print(f"[bm25s] corrections applied: {len(synthetic)} synthetic docs, "
                          f"accuracy {baseline:.1%}→{boosted:.1%}",
                          file=sys.stderr)
                else:
                    print(f"[bm25s] corrections SKIPPED: accuracy regression "
                          f"{baseline:.1%}→{boosted:.1%}",
                          file=sys.stderr)

        try_save_index(retriever, tool_count, phase)

    # ── Execute query ──
    results = retriever.retrieve_documents(args.query)

    items = results.get("documents", [])[: args.k]
    output = []
    for r in items:
        score = round(r.get("softmax_score", 0), 4)
        if score < args.min_score:
            continue  # below confidence threshold
        meta = r.get("metadata", {})
        entry = {
            "tool": r.get("id", ""),
            "purposes": meta.get("purposes", []),
        }
        if args.scores:
            entry["score"] = score
        output.append(entry)

    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()