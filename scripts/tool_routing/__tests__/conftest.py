"""Shared fixtures for bm25s_query.py tests.

Provides mock BM25SRetriever/Document classes so tests work
without the real bm25s-retriever package installed.
"""

import json
import sys
from pathlib import Path
from typing import Any

import pytest


# ── Mock bm25s_retriever ────────────────────────────────────────


class MockDocument:
    """Minimal Document replacement. Real Document only stores fields."""

    def __init__(
        self,
        id: str = "",
        title: str = "",
        content: str = "",
        keywords: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
    ):
        self.id = id
        self.title = title
        self.content = content
        self.keywords = keywords or []
        self.metadata = metadata or {}


class MockBM25SRetriever:
    """Mock retriever that stores documents and returns controlled results.

    By default returns results in insertion order with sequential scores.
    Call set_expected_results() to override retrieval output.
    """

    def __init__(self):
        self.documents: list[MockDocument] = []
        self._results: list[dict[str, Any]] | None = None

    def add_documents(self, docs: list[MockDocument]) -> None:
        self.documents.extend(docs)

    def retrieve_documents(self, query: str) -> dict[str, list[dict[str, Any]]]:
        if self._results is not None:
            return {"documents": self._results}

        # Default: return all documents with sequential scores
        docs = []
        for i, d in enumerate(self.documents):
            docs.append({
                "id": d.id,
                "softmax_score": 1.0 - (i * 0.01),
                "metadata": d.metadata,
            })
        return {"documents": docs}

    def set_expected_results(self, results: list[dict[str, Any]]) -> None:
        """Override what retrieve_documents returns."""
        self._results = results


@pytest.fixture
def mock_bm25s(monkeypatch):
    """Replace bm25s_retriever module with mocks."""
    import scripts.tool_routing.bm25s_query as bm25s_query

    monkeypatch.setattr(bm25s_query, "BM25SRetriever", MockBM25SRetriever)
    monkeypatch.setattr(bm25s_query, "Document", MockDocument)
    return MockBM25SRetriever, MockDocument


# ── Temp directories ───────────────────────────────────────────


@pytest.fixture
def tmp_script_dir(tmp_path):
    """Create a temp dir structure mimicking scripts/tool_routing/."""
    d = tmp_path / "scripts" / "tool_routing"
    d.mkdir(parents=True)
    return d


@pytest.fixture
def sample_tools_yaml(tmp_path):
    """Write a minimal tools.yaml to a temp path and return it."""
    yaml_content = """
tools:
  - name: find_references
    description: Find all usages of a symbol
    purposes: [explore, decide]
  - name: search_symbols
    description: Search for symbols by name
    purposes: [explore, decide]
  - name: refactor
    description: Rename or safe-delete a symbol
    purposes: [implement]
  - name: get_compilation_errors
    description: Check for compilation errors
    purposes: [validate]
"""
    p = tmp_path / "tools.yaml"
    p.write_text(yaml_content)
    return p


@pytest.fixture
def sample_corrections_jsonl(tmp_path):
    """Create corrections.jsonl with sample entries."""
    entries = [
        {"timestamp": "2026-01-01", "task": "find callers of login", "phase": "explore",
         "recommended": ["find_references"], "chosen": "find_references"},
        {"timestamp": "2026-01-02", "task": "search for AuthMiddleware class", "phase": "explore",
         "recommended": ["search_symbols"], "chosen": "search_symbols"},
        {"timestamp": "2026-01-03", "task": "rename UserService to AccountService", "phase": "implement",
         "recommended": ["refactor"], "chosen": "refactor"},
        {"timestamp": "2026-01-04", "task": "check if the build compiles", "phase": "validate",
         "recommended": ["get_compilation_errors"], "chosen": "get_compilation_errors"},
    ]
    p = tmp_path / "corrections.jsonl"
    p.write_text("\n".join(json.dumps(e) for e in entries) + "\n")
    return p


@pytest.fixture
def monkey_script_dir(monkeypatch, tmp_script_dir):
    """Monkey-patch script_dir() to return a temp dir."""
    import scripts.tool_routing.bm25s_query as bm25s_query
    monkeypatch.setattr(bm25s_query, "script_dir", lambda: tmp_script_dir)
    return tmp_script_dir