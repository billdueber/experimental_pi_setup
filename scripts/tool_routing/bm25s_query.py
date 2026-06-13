#!/usr/bin/env python3
"""BM25S pre-filter for AgentBridge tool routing.

Usage:
    python bm25s_query.py "find all callers of authenticate"
    python bm25s_query.py "rename PaymentService to BillingService" --phase implement --k 3
    python bm25s_query.py "check if the build passes" --k 5 --scores
"""

import argparse
import json
import sys
import os
import warnings
from pathlib import Path

import logging
logging.disable(logging.CRITICAL)
warnings.filterwarnings("ignore")
os.environ["BM25S_VERBOSE"] = "0"

import yaml
from bm25s_retriever import BM25SRetriever, Document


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
        doc = Document(
            id=t["name"],
            title=t["name"],
            content=f"{t['name']} — {t['description']}",
            keywords=t.get("purposes", []),
            metadata={"name": t["name"], "purposes": t.get("purposes", [])},
        )
        docs.append(doc)

    retriever.add_documents(docs)
    return retriever, len(filtered)


def main():
    parser = argparse.ArgumentParser(description="BM25S AgentBridge tool router")
    parser.add_argument("query", help="Task description")
    parser.add_argument("--phase", help="Phase filter (explore, decide, implement, validate, evaluate)")
    parser.add_argument("--k", type=int, default=5, help="Results (default: 5)")
    parser.add_argument("--scores", action="store_true", help="Include scores")
    parser.add_argument("--tools-yaml", default=None, help="Override tools.yaml path")
    args = parser.parse_args()

    if args.tools_yaml:
        yaml_path = Path(args.tools_yaml)
    else:
        script_dir = Path(__file__).resolve().parent  # scripts/tool_routing/
        repo_root = script_dir.parent.parent  # repo root
        yaml_path = repo_root / "scripts" / "tool_routing" / "tools.yaml"

    tools = load_tools(yaml_path)
    retriever, tool_count = build_retriever(tools, args.phase)

    results = retriever.retrieve_documents(args.query)

    items = results.get("documents", [])[: args.k]
    output = []
    for r in items:
        meta = r.get("metadata", {})
        entry = {
            "tool": r.get("id", ""),
            "purposes": meta.get("purposes", []),
        }
        if args.scores:
            entry["score"] = round(r.get("softmax_score", 0), 4)
        output.append(entry)

    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()