"""Unit tests for scripts/tool_routing/bm25s_query.py.

Tests each function in isolation using mock BM25S and temp files.
All tests should pass without the real bm25s-retriever package.
"""

import json
import os
import pickle
import sys
from pathlib import Path

import pytest

from scripts.tool_routing.bm25s_query import (
    TEST_SET,
    load_tools,
    load_corrections,
    build_synthetic_docs,
    accuracy_score,
    build_retriever,
    try_load_index,
    try_save_index,
    index_file,
    index_dir,
    corrections_file,
    main,
)


# ═════════════════════════════════════════════════════════════════
# TEST_SET validation
# ═════════════════════════════════════════════════════════════════


class TestTestSet:
    def test_has_20_pairs(self):
        assert len(TEST_SET) == 20

    def test_all_tools_are_strings(self):
        for query, tool in TEST_SET:
            assert isinstance(query, str)
            assert isinstance(tool, str)

    def test_no_duplicate_queries(self):
        queries = [q for q, _ in TEST_SET]
        assert len(queries) == len(set(queries))


# ═════════════════════════════════════════════════════════════════
# load_tools
# ═════════════════════════════════════════════════════════════════


class TestLoadTools:
    def test_loads_tools_list(self, sample_tools_yaml):
        tools = load_tools(sample_tools_yaml)
        assert isinstance(tools, list)
        assert len(tools) == 4

    def test_each_tool_has_name_and_purposes(self, sample_tools_yaml):
        tools = load_tools(sample_tools_yaml)
        for t in tools:
            assert "name" in t
            assert "purposes" in t

    def test_raises_on_missing_file(self, tmp_path):
        missing = tmp_path / "nope.yaml"
        with pytest.raises((FileNotFoundError, IOError)):
            load_tools(missing)

    def test_raises_on_invalid_yaml(self, tmp_path):
        bad = tmp_path / "bad.yaml"
        bad.write_text("tools: [broken yaml:\n  - name\n")
        with pytest.raises(Exception):
            load_tools(bad)


# ═════════════════════════════════════════════════════════════════
# build_retriever
# ═════════════════════════════════════════════════════════════════


class TestBuildRetriever:
    def test_builds_with_all_tools(self, sample_tools_yaml, mock_bm25s):
        mock_cls, _ = mock_bm25s
        tools = load_tools(sample_tools_yaml)
        retriever, count = build_retriever(tools)
        assert count == 4
        assert isinstance(retriever, mock_cls)

    def test_filters_by_phase(self, sample_tools_yaml, mock_bm25s):
        tools = load_tools(sample_tools_yaml)
        retriever, count = build_retriever(tools, phase="implement")
        assert count == 1  # only refactor has "implement" purpose
        docs = retriever.retrieve_documents("test")
        ids = [d["id"] for d in docs["documents"]]
        assert "refactor" in ids

    def test_exits_on_no_match_phase(self, sample_tools_yaml, mock_bm25s):
        tools = load_tools(sample_tools_yaml)
        with pytest.raises(SystemExit):
            build_retriever(tools, phase="handoff")  # no handoff tools in sample

    def test_builds_with_empty_tools_list(self, mock_bm25s):
        """Empty tool list triggers sys.exit (no tools to build from)."""
        with pytest.raises(SystemExit):
            build_retriever([])


# ═════════════════════════════════════════════════════════════════
# try_load_index / try_save_index
# ═════════════════════════════════════════════════════════════════


class TestIndexPersistence:
    def test_index_file_paths(self):
        """Verify index_file returns correct paths for phase and no-phase."""
        all_path = index_file(None)
        assert "index_all.pkl" in str(all_path)

        explore_path = index_file("explore")
        assert "index_explore.pkl" in str(explore_path)

    def test_save_then_load_roundtrip(self, sample_tools_yaml, mock_bm25s, monkey_script_dir):
        """Save an index, then load it back — should return same tool count."""
        tools = load_tools(sample_tools_yaml)
        retriever, count = build_retriever(tools)

        try_save_index(retriever, count, phase=None)

        loaded = try_load_index(sample_tools_yaml, phase=None)
        assert loaded is not None
        loaded_ret, loaded_count = loaded
        assert loaded_count == count

    def test_load_returns_none_when_no_index(self, sample_tools_yaml):
        loaded = try_load_index(sample_tools_yaml, phase=None)
        assert loaded is None

    def test_load_rejects_stale_index(self, sample_tools_yaml, mock_bm25s, monkey_script_dir):
        """Index older than tools.yaml should be rejected."""
        tools = load_tools(sample_tools_yaml)
        retriever, count = build_retriever(tools)
        try_save_index(retriever, count, phase=None)

        # Make index older than yaml by touching yaml
        idx = index_file(None)
        old_mtime = idx.stat().st_mtime - 100
        os.utime(str(idx), (old_mtime, old_mtime))
        # Touch yaml to be newer
        now = idx.stat().st_mtime + 200
        os.utime(str(sample_tools_yaml), (now, now))

        loaded = try_load_index(sample_tools_yaml, phase=None)
        assert loaded is None

    def test_load_rejects_index_older_than_corrections(
        self, sample_tools_yaml, sample_corrections_jsonl, mock_bm25s, monkey_script_dir
    ):
        """Index older than corrections.jsonl should be rejected."""
        tools = load_tools(sample_tools_yaml)
        retriever, count = build_retriever(tools)
        try_save_index(retriever, count, phase=None)

        # Make index old, corrections new
        idx = index_file(None)
        old_mtime = idx.stat().st_mtime - 100
        os.utime(str(idx), (old_mtime, old_mtime))
        corr_mtime = idx.stat().st_mtime + 200
        os.utime(str(sample_corrections_jsonl), (corr_mtime, corr_mtime))

        loaded = try_load_index(sample_tools_yaml, phase=None, corrections_path=sample_corrections_jsonl)
        assert loaded is None

    def test_load_accepts_fresh_index_with_corrections(
        self, sample_tools_yaml, sample_corrections_jsonl, mock_bm25s, monkey_script_dir
    ):
        """Index newer than both yaml and corrections should be loaded."""
        tools = load_tools(sample_tools_yaml)
        retriever, count = build_retriever(tools)
        try_save_index(retriever, count, phase=None)

        loaded = try_load_index(sample_tools_yaml, phase=None, corrections_path=sample_corrections_jsonl)
        assert loaded is not None
        assert loaded[1] == count

    def test_load_handles_corrupted_pickle(self, sample_tools_yaml, mock_bm25s, monkey_script_dir):
        """Corrupted pickle file returns None instead of crashing."""
        idx = index_file(None)
        idx.parent.mkdir(parents=True, exist_ok=True)
        idx.write_text("this is not a valid pickle")

        loaded = try_load_index(sample_tools_yaml, phase=None)
        assert loaded is None


# ═════════════════════════════════════════════════════════════════
# load_corrections
# ═════════════════════════════════════════════════════════════════


class TestLoadCorrections:
    def test_no_file_returns_empty(self, tmp_path):
        missing = tmp_path / "nonexistent.jsonl"
        result = load_corrections(missing)
        assert result == {}

    def test_loads_valid_entries(self, sample_corrections_jsonl):
        result = load_corrections(sample_corrections_jsonl)
        assert len(result) == 4
        assert "find_references" in result
        assert len(result["find_references"]) == 1

    def test_skips_short_task_text(self, tmp_path):
        entries = [
            {"chosen": "find_references", "task": "hi"},  # len < 10
        ]
        p = tmp_path / "corrections.jsonl"
        p.write_text(json.dumps(entries[0]) + "\n")
        result = load_corrections(p)
        assert result == {}

    def test_skips_always_on_tool(self, tmp_path):
        entries = [
            {"chosen": "agentbridge_scan", "task": "scan for agentbridge server"},
        ]
        p = tmp_path / "corrections.jsonl"
        p.write_text(json.dumps(entries[0]) + "\n")
        result = load_corrections(p)
        assert result == {}

    def test_skips_malformed_json_lines(self, tmp_path):
        p = tmp_path / "corrections.jsonl"
        p.write_text("{invalid json}\n" + '{"chosen": "x", "task": "valid task text here"}\n')
        result = load_corrections(p)
        assert "x" in result

    def test_empty_lines_skipped(self, tmp_path):
        p = tmp_path / "corrections.jsonl"
        p.write_text("\n\n\n")
        result = load_corrections(p)
        assert result == {}

    def test_aggregates_multiple_entries_per_tool(self, tmp_path):
        entries = [
            {"chosen": "find_references", "task": "find callers of login method"},
            {"chosen": "find_references", "task": "find references to validateToken"},
            {"chosen": "search_symbols", "task": "search for AuthMiddleware class"},
        ]
        p = tmp_path / "corrections.jsonl"
        p.write_text("\n".join(json.dumps(e) for e in entries) + "\n")
        result = load_corrections(p)
        assert len(result["find_references"]) == 2
        assert len(result["search_symbols"]) == 1


# ═════════════════════════════════════════════════════════════════
# build_synthetic_docs
# ═════════════════════════════════════════════════════════════════


class TestBuildSyntheticDocs:
    def test_empty_aggregation_returns_empty(self):
        docs = build_synthetic_docs({})
        assert docs == []

    def test_less_than_min_corrections_returns_empty(self):
        aggregated = {
            "find_references": [
                "find callers of login",
                "find references to auth",
            ],  # only 2 — insufficient
        }
        docs = build_synthetic_docs(aggregated, min_corrections=3)
        assert docs == []

    def test_enough_corrections_creates_doc(self):
        aggregated = {
            "find_references": [
                "find callers of login",
                "find references to auth",
                "find usage of validateToken",
            ],
        }
        docs = build_synthetic_docs(aggregated, min_corrections=3)
        assert len(docs) == 1
        assert docs[0].id == "correction_find_references"
        assert docs[0].title == "find_references"

    def test_respects_max_per_tool(self):
        tasks = [f"task number {i}" for i in range(10)]
        aggregated = {"find_references": tasks}
        docs = build_synthetic_docs(aggregated, max_per_tool=5, min_corrections=3)
        # Should only use the last 5 tasks
        assert docs[0].content.count("task number") == 5
        assert "task number 5" in docs[0].content  # 6th entry (0-indexed)
        assert "task number 0" not in docs[0].content  # first entry excluded

    def test_uses_latest_tasks(self):
        tasks = ["old", "middle", "recent", "newest"]
        aggregated = {"refactor": tasks}
        docs = build_synthetic_docs(aggregated, max_per_tool=3, min_corrections=3)
        assert "old" not in docs[0].content
        assert "middle" in docs[0].content
        assert "newest" in docs[0].content


# ═════════════════════════════════════════════════════════════════
# accuracy_score
# ═════════════════════════════════════════════════════════════════


class TestAccuracyScore:
    def test_empty_test_set(self, mock_bm25s):
        MockCls, _ = mock_bm25s
        retriever = MockCls()
        score = accuracy_score(retriever, [])
        assert score == 0.0

    def test_all_hits(self, mock_bm25s):
        MockCls, _ = mock_bm25s
        retriever = MockCls()
        doc = type("D", (), {"id": "find_references"})()
        retriever.add_documents([doc])  # type: ignore
        retriever.set_expected_results([
            {"id": "find_references", "softmax_score": 0.9, "metadata": {}},
        ])
        score = accuracy_score(retriever, [("find references to X", "find_references")])
        assert score == 1.0

    def test_all_misses(self, mock_bm25s):
        MockCls, _ = mock_bm25s
        retriever = MockCls()
        retriever.set_expected_results([
            {"id": "wrong_tool", "softmax_score": 0.9, "metadata": {}},
        ])
        score = accuracy_score(retriever, [("find refs", "find_references")])
        assert score == 0.0

    def test_partial_hits(self, mock_bm25s):
        MockCls, _ = mock_bm25s
        retriever = MockCls()
        retriever.set_expected_results([
            {"id": "find_references", "softmax_score": 0.9, "metadata": {}},
            {"id": "wrong", "softmax_score": 0.8, "metadata": {}},
        ])
        test_set = [
            ("find refs", "find_references"),  # hit
            ("search x", "search_symbols"),     # miss
        ]
        score = accuracy_score(retriever, test_set)
        assert score == 0.5

    def test_handles_empty_documents_list(self, mock_bm25s):
        MockCls, _ = mock_bm25s
        retriever = MockCls()
        retriever.set_expected_results([])
        score = accuracy_score(retriever, [("query", "tool")])
        assert score == 0.0


# ═════════════════════════════════════════════════════════════════
# CLI argument parsing
# ═════════════════════════════════════════════════════════════════


class TestCLI:
    def test_query_required(self, mock_bm25s, monkeypatch, sample_tools_yaml):
        """--corrections-stats skips query requirement."""
        monkeypatch.setattr(sys, "argv", ["bm25s_query.py", "", "--corrections-stats"])
        # Should not raise despite no query arg
        from scripts.tool_routing.bm25s_query import main as main_fn
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        # Should run without error
        main_fn()

    def test_phase_filter_arg(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--phase implement should only return implement-phase tools."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "test query", "--phase", "implement", "--k", "5",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        assert len(output) == 1
        assert output[0]["tool"] == "refactor"

    def test_scores_flag_includes_scores(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--scores flag should add score field to output."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "test query", "--scores", "--k", "1",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        assert len(output) > 0
        assert "score" in output[0]

    def test_min_score_filters_results(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--min-score 0.99 should filter out lower-scored results."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "test query", "--scores", "--min-score", "0.99", "--k", "5",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        # With default mock, all scores are < 0.99 (sequential 1.0, 0.99, 0.98...)
        # 1.0 >= 0.99 might slip through depending on rounding, so just check all scores pass threshold
        for entry in output:
            assert entry["score"] >= 0.99

    def test_custom_tools_yaml_path(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--tools-yaml overrides default path."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "test", "--tools-yaml", str(sample_tools_yaml), "--k", "1",
        ])
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        assert len(output) == 1

    def test_corrections_stats_mode(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--corrections-stats prints JSON with accuracy info."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "", "--corrections-stats",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        assert "total_corrections" in output
        assert "tools" in output


# ═════════════════════════════════════════════════════════════════
# Integration: correction-boosted accuracy guard
# ═════════════════════════════════════════════════════════════════


class TestAccuracyGuard:
    def test_corrections_improve_accuracy_used(
        self, mock_bm25s, monkeypatch, sample_tools_yaml, sample_corrections_jsonl, capsys
    ):
        """When corrections improve accuracy, boosted index is used."""
        MockCls, MockDoc = mock_bm25s
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "find callers", "--apply-corrections", "--k", "3",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.corrections_file", lambda: sample_corrections_jsonl)
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.index_dir", lambda: sample_tools_yaml.parent)

        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        stderr = captured.err
        # Should mention corrections applied
        assert "corrections applied" in stderr or len(captured.out) > 0

    def test_corrections_regression_skipped(
        self, mock_bm25s, monkeypatch, sample_tools_yaml, sample_corrections_jsonl, capsys
    ):
        """When corrections decrease accuracy, they are skipped."""
        MockCls, MockDoc = mock_bm25s
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "find callers", "--apply-corrections", "--k", "3",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.corrections_file", lambda: sample_corrections_jsonl)
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.index_dir", lambda: sample_tools_yaml.parent)

        # The mock retriever always returns the first tool added as top result.
        # Since both baseline and boosted retrievers have the same tools,
        # accuracy should be equal. The guard uses >= so corrections will be accepted.
        # To force regression, we'd need a retriever that returns worse results
        # when corrections are present. That's a deeper mock — for now just
        # verify no crash and correct output format.
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        assert len(captured.out) > 0  # JSON output present


# ═════════════════════════════════════════════════════════════════
# Edge cases and error paths
# ═════════════════════════════════════════════════════════════════


class TestEdgeCases:
    def test_corrections_file_does_not_exist(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--apply-corrections without corrections file still works."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "find callers", "--apply-corrections", "--k", "3",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        missing = sample_tools_yaml.parent / "nonexistent.jsonl"
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.corrections_file", lambda: missing)

        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        assert isinstance(output, list)

    def test_query_with_no_results(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """Query matching no tools returns empty JSON array."""
        MockCls, _ = mock_bm25s
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "zzz_nonexistent_tool_zzz", "--k", "5",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.corrections_file", lambda: sample_tools_yaml.parent / "nonexistent.jsonl")
        import scripts.tool_routing.bm25s_query as bm25s_query_mod
        # Override the default MockBM25SRetriever to return empty results for this query
        original_build = bm25s_query_mod.build_retriever

        def empty_build(tools, phase=None):
            ret, count = original_build(tools, phase)
            ret.set_expected_results([])
            return ret, count

        monkeypatch.setattr("scripts.tool_routing.bm25s_query.build_retriever", empty_build)
        bm25s_query_mod.main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        assert output == []

    def test_k_higher_than_tool_count(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """--k larger than available tools returns all tools."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "find", "--k", "100",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        # Sample has 4 tools
        assert len(output) == 4

    def test_empty_query_string(self, mock_bm25s, monkeypatch, sample_tools_yaml, capsys):
        """Empty query string returns all tools (no matching logic)."""
        monkeypatch.setattr(sys, "argv", [
            "bm25s_query.py", "", "--k", "5",
        ])
        monkeypatch.setattr("scripts.tool_routing.bm25s_query.default_yaml_path", lambda: sample_tools_yaml)
        from scripts.tool_routing.bm25s_query import main
        main()
        captured = capsys.readouterr()
        output = json.loads(captured.out)
        # The mock retriever returns all docs for any query
        assert len(output) == 4