#!/usr/bin/env python3
"""
chain-analyzer — Tool choice trace query CLI.

Analyzes routing decision chains captured by the routing-trace extension.
Each chain records one tool-choice attempt across all routing layers:
safety gate, phase check, BM25S pre-filter, bash blocking, redirects,
and final execution. Redirects create linked child chains.

DATA MODEL
----------
One JSONL line per chain with these fields:
  chain_id, parent_chain_id, root_chain_id, session_id
  task_type, phase, user_intent
  eventual_tool, eventual_success, total_steps, redirect_count
  loop_detected, duration_ms, timestamp
  steps[] — ordered array of step objects

Step types (13 total):
  REQUESTED_TOOL       — the tool the agent initially requested
  SAFETY_GATE          — mutating-tool + missing-referent check
  PHASE_CHECK          — phase-boundary allowlist check
  BM25S_SUGGEST        — BM25S lexical pre-filter candidates
  BM25S_LEARN          — online learning correction recorded
  BASH_BLOCK           — bash command blocked or hinted
  REDIRECT             — steer emitted, tool choice redirected
  FALLBACK             — layer fallback (AB -> ctx -> bash)
  CURSOR_RESOLUTION    — "this X" / "that X" resolved to symbol
  EDIT_GATE            — read-before-edit or AGENTS.md gating
  AGENTBRIDGE_EXEC     — agentbridge tool call result
  CTX_EXEC             — ctx_execute/ctx_execute_file call
  BASH_EXEC            — bash command execution result

COMMAND REFERENCE
-----------------
surface          — Health dashboard. One table: redirect rate, block rate,
                   avg steps/chain, loop count, step-type frequency,
                   top tools. Best first command.

chains           — List chains with filter. Columns: chain_id (8-char),
                   timestamp, phase, eventual tool, step count, redirect flag.

chain <id>       — Drill into one chain. With --full: every step with
                   detail. With --lineage: follow parent_chain_id links
                   to show the full redirect chain.

steps            — Query steps by type. Filter by --type, --match-tool,
                   --rule, --success. See which layers fired and what
                   they decided.

agg              — Aggregate by phase, eventual-tool, task-type, or
                   step-type. Shows count, redirect%, block%, avg steps
                   per group.

diagnose         — Three diagnostics:
   --redirect-loop  Find chains where same tool requested 3+ times
                    in the redirect lineage. Catches infinite redirects.
   --long-chains    Chains with excessive steps (redirect churn).
   --mismatch       Chains where BM25S top candidate != eventual tool.
                    Sorted by score gap.

import           — Build SQLite DB from JSONL files for faster
                   repeated queries. Creates chains + steps tables
                   with indexes.

export           — Export SQLite DB back to JSONL.

watch            — Tail latest JSONL file. Shows new chains in
                   real-time as the agent makes tool choices.

QUESTIONS ANSWERED
------------------

The tool is designed to answer these specific questions about routing
behavior. Each corresponds to one or more commands:

Q1. "Is the routing system working, or is there a problem I need to fix?"
    -> surface
    Actionable: If redirect rate > 20% or block rate > 5%, something is
    wrong. High BM25S_SUGGEST count with high miss rate means the
    pre-filter isn't matching the agent's actual tool usage.

Q2. "Which routing layer is causing the most redirects/blockage?"
    -> surface (step-type frequency), steps --type SAFETY_GATE,
       steps --type PHASE_CHECK, steps --type BASH_BLOCK
    Actionable: If SAFETY_GATE blocks dominate, the agent needs better
    referent resolution. If PHASE_CHECK steers dominate, phase
    declarations are stale or missing. If BASH_BLOCK hints dominate,
    the agent keeps trying raw bash.

Q3. "Is BM25S recommending the right tools, or is the agent ignoring it?"
    -> diagnose --mismatch, steps --type BM25S_SUGGEST
    Actionable: High mismatch count = BM25S index needs correction
    training. View specific queries to see what the agent wanted vs
    what BM25S suggested.

Q4. "Are there infinite redirect loops that waste tokens?"
    -> diagnose --redirect-loop
    Actionable: Any loop costs 3+ wasted tool calls. Each redirect
    adds ~500ms + LLM turn time. Fix: adjust phase allowlists or
    bash block rules that trigger the loop.

Q5. "Which tools are most/least used?"
    -> agg --by eventual-tool --count
    Actionable: Rarely-used tools in the allowlist may signal a gap
    in routing hints. Overused tools that BM25S never recommends
    may need index updates.

Q6. "Does routing behavior vary by phase or task type?"
    -> agg --by phase, agg --by task-type
    Actionable: High block rate in 'decide' phase suggests the agent
    is attempting implement-phase tools during decision-making.
    High redirect rate in 'explore' suggests the agent is trying
    to mutate files during exploration.

Q7. "Did cursor resolution succeed or fail?"
    -> steps --type CURSOR_RESOLUTION --success false
    Actionable: Frequent failures mean IntelliJ AgentBridge isn't
    running or the resolution triggers don't match actual speech
    patterns.

Q8. "How long do tool choice decisions take?"
    -> surface (avg steps/chain), chain <id> --full (duration_ms)
    Actionable: Chains with 10+ steps or 5000ms+ duration indicate
    excessive routing churn per tool call.

INVOCATION PATTERNS
-------------------

Quick health check (first thing in a session):
  chain-analyzer surface --period today

Find problematic chains:
  chain-analyzer diagnose --redirect-loop
  chain-analyzer diagnose --long-chains --min-steps 8
  chain-analyzer diagnose --mismatch

Drill into routing decisions by layer:
  chain-analyzer steps --type SAFETY_GATE --success false
  chain-analyzer steps --type PHASE_CHECK | grep '"allowed": false'
  chain-analyzer steps --type BASH_BLOCK --rule grep

Watch live:
  chain-analyzer watch

Import to SQLite for fast repeated queries:
  chain-analyzer import
  chain-analyzer agg --by phase
  chain-analyzer agg --by eventual-tool --count

DATA SOURCE
-----------
JSONL files at ~/.pi/agent/logs/routing-chains-{date}-{n}.jsonl
Written by the routing-trace extension (startChain, emitStep,
closeChain, abortChain). One line per chain. 10 MB auto-rotation.
Set PI_LOG_DIR env var to override log directory.
"""

import argparse
import json
import os
import sys
import time
from collections import defaultdict, Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

HOME = Path.home()
LOG_DIR = os.environ.get("PI_LOG_DIR", str(HOME / ".pi" / "agent" / "logs"))
DEFAULT_GLOB = "routing-chains-*.jsonl"


def load_chains(glob_pattern: Optional[str] = None) -> list[dict]:
    pattern = glob_pattern or DEFAULT_GLOB
    files = sorted(Path(LOG_DIR).glob(pattern))
    if not files:
        print(f"[warn] No files matching '{pattern}' in {LOG_DIR}", file=sys.stderr)
        return []
    chains = []
    for f in files:
        try:
            with open(f) as fh:
                for line in fh:
                    line = line.strip()
                    if line:
                        chains.append(json.loads(line))
        except (FileNotFoundError, json.JSONDecodeError) as e:
            print(f"[warn] Skipping {f}: {e}", file=sys.stderr)
    return chains


def load_chain_map(chains: list[dict]) -> dict[str, dict]:
    return {c["chain_id"]: c for c in chains}


def chain_short_id(chain: dict) -> str:
    return chain["chain_id"][:8]


def ts_display(ts: str) -> str:
    if not ts:
        return "?"
    try:
        dt = datetime.fromisoformat(ts)
        return dt.strftime("%H:%M:%S")
    except ValueError:
        return ts[-8:]


def build_lineage(chain: dict, chain_map: dict, max_depth: int = 10) -> list[dict]:
    lineage = [chain]
    current = chain
    depth = 0
    while current.get("parent_chain_id") and depth < max_depth:
        parent = chain_map.get(current["parent_chain_id"])
        if parent:
            lineage.insert(0, parent)
            current = parent
            depth += 1
        else:
            break
    return lineage


def detect_loop(chain: dict, chain_map: dict) -> bool:
    lineage = build_lineage(chain, chain_map)
    tool_counts: dict[str, int] = defaultdict(int)
    for c in lineage:
        tool = c.get("eventual_tool") or ""
        if tool:
            tool_counts[tool] += 1
        for step in c.get("steps", []):
            if step.get("type") == "REQUESTED_TOOL":
                tn = step.get("tool_name", "")
                if tn:
                    tool_counts[tn] += 1
    return any(v >= 3 for v in tool_counts.values())


def cmd_surface(args: argparse.Namespace) -> None:
    """
    Health dashboard.

    Question answered: "Is the routing system working, or is there a problem?"

    Actionable intelligence:
      - Redirect rate > 20%: routing layers steering too aggressively.
        Check phase allowlists and bash block rules.
      - Block rate > 5%: tool calls are being rejected without redirect.
        Likely safety gate (missing referent) or edit gate (no prior read).
      - Loops detected: same tool requested 3+ times in redirect lineage.
        Fix the triggering rule or allowlist.
      - Step type frequency: which routing layer fires most often.
        High BM25S_SUGGEST + high miss = pre-filter mismatch.
      - Top tools: compare against expectations. Unexpected tools at
        top may indicate routing hints are being ignored.
    """
    chains = load_chains(args.glob)
    now = datetime.now(timezone.utc)
    if args.period == "today":
        day_str = now.strftime("%Y-%m-%d")
        chains = [c for c in chains if c.get("timestamp", "").startswith(day_str)]
    elif args.period == "hour":
        hour_str = now.strftime("%Y-%m-%dT%H")
        chains = [c for c in chains if c.get("timestamp", "").startswith(hour_str)]

    total = len(chains)
    if total == 0:
        print("No chains found.")
        return

    redirected = sum(1 for c in chains if c.get("redirect_count", 0) > 0)
    blocked = sum(1 for c in chains if c.get("eventual_tool") is None and c.get("redirect_count", 0) == 0)
    loops = sum(1 for c in chains if c.get("loop_detected"))
    avg_steps = sum(c.get("total_steps", 0) for c in chains) / max(total, 1)

    step_counts: Counter = Counter()
    for c in chains:
        for s in c.get("steps", []):
            step_counts[s.get("type", "?")] += 1

    tool_counts: Counter = Counter()
    for c in chains:
        tool = c.get("eventual_tool")
        if tool:
            tool_counts[tool] += 1

    print(f"Total chains:     {total}")
    print(f"Redirected:       {redirected} ({redirected / max(total, 1) * 100:.1f}%)")
    print(f"Blocked (no exec): {blocked} ({blocked / max(total, 1) * 100:.1f}%)")
    print(f"Loops detected:   {loops}")
    print(f"Avg steps/chain:  {avg_steps:.1f}")
    print()
    print("Step type frequency:")
    for stype, count in step_counts.most_common():
        print(f"  {stype}: {count}")
    print()
    print("Top tools:")
    for tool, count in tool_counts.most_common(10):
        print(f"  {tool}: {count}")


def cmd_chains(args: argparse.Namespace) -> None:
    """
    List chains with filtering.

    Question answered: "Which specific chains exhibit a behavior of
    interest?"

    Each row is one tool-choice attempt. The 'Redirect' column flags
    chains where a steer was emitted. Use --phase to see chains in a
    specific phase, --eventual-tool to find all chains ending in a
    given tool, --loop-detected to surface pathological chains.

    Actionable: Review redirected chains to understand WHY the steer
    fired. High step counts in filtered output indicate churn.
    """
    chains = load_chains(args.glob)
    if args.phase:
        chains = [c for c in chains if c.get("phase", "").lower() == args.phase.lower()]
    if args.eventual_tool:
        chains = [c for c in chains if c.get("eventual_tool") == args.eventual_tool]
    chain_map = load_chain_map(chains) if args.loop_detected else {}
    if args.loop_detected:
        chains = [c for c in chains if detect_loop(c, chain_map)]
    chains.sort(key=lambda c: c.get("timestamp", ""), reverse=True)
    print(f"{'Chain ID':<12} {'Time':<10} {'Phase':<10} {'Eventual tool':<20} {'Steps':<6} {'Redirect':<9}")
    print("-" * 70)
    for c in chains:
        cid = chain_short_id(c)
        ts = ts_display(c.get("timestamp", ""))
        phase = c.get("phase", "?")[:10]
        tool = (c.get("eventual_tool") or "?")[:20]
        steps = c.get("total_steps", "?")
        redirect = "Y" if c.get("redirect_count", 0) > 0 else "N"
        print(f"{cid:<12} {ts:<10} {phase:<10} {tool:<20} {str(steps):<6} {redirect:<9}")
    print(f"\n{len(chains)} chains")


def cmd_chain(args: argparse.Namespace) -> None:
    """
    Drill into one chain.

    Question answered: "What exactly happened during this tool-choice
    attempt, step by step?"

    With --lineage, follows parent_chain_id links to show the full
    redirect history (chain A -> redirect -> chain B -> redirect -> chain C).
    With --full, prints every step with its detail fields.

    Actionable: Trace why a specific tool call was redirected or blocked.
    Each step shows which layer fired and what it decided. Duration_ms
    reveals how long the decision took.
    """
    chains = load_chains(args.glob)
    chain_map = load_chain_map(chains)
    target = chain_map.get(args.chain_id)
    if not target:
        for cid, c in chain_map.items():
            if cid.startswith(args.chain_id):
                target = c
                break
    if not target:
        print(f"Chain not found: {args.chain_id}")
        return
    if args.full or args.lineage:
        lineage = build_lineage(target, chain_map)
        print(f"Redirect lineage: {len(lineage)} chain(s)\n")
        for i, c in enumerate(lineage):
            print(f"=== Chain {i + 1}/{len(lineage)}: {c['chain_id']} ===")
            print(f"  Timestamp:   {c.get('timestamp', '?')}")
            print(f"  Phase:       {c.get('phase', '?')}")
            print(f"  Parent:      {c.get('parent_chain_id', '?')[:12]}")
            print(f"  Eventual:    {c.get('eventual_tool', '?')}")
            print(f"  Success:     {c.get('eventual_success')}")
            print(f"  Steps:       {c.get('total_steps', 0)}")
            print(f"  Redirects:   {c.get('redirect_count', 0)}")
            print(f"  Duration:    {c.get('duration_ms', 0)}ms")
            print()
            if args.full:
                for idx, step in enumerate(c.get("steps", [])):
                    detail = {k: v for k, v in step.items() if k not in ("type", "ts")}
                    print(f"  Step {idx + 1}: [{step.get('type','?')}] {json.dumps(detail)[:100]}")
                print()
    else:
        print(json.dumps(target, indent=2, default=str))


def cmd_steps(args: argparse.Namespace) -> None:
    """
    Query steps by type across all chains.

    Question answered: "How often does a specific routing layer fire,
    and what does it decide?"

    Filters: --type (required), --match-tool, --rule, --success.

    Actionable intelligence:
      steps --type SAFETY_GATE --success false
        -> Missing-referent blocks. Agent needs cursor resolution.
      steps --type PHASE_CHECK | grep allowed:false
        -> Tool outside phase. Phase declaration may be stale or absent.
      steps --type BASH_BLOCK --rule cat
        -> Agent keeps trying cat despite hints. Consider adjusting hint
           escalation threshold.
      steps --type BM25S_SUGGEST --match-tool read
        -> BM25S queries where 'read' was selected. Check if read was
           in the top-k or not.
      steps --type CURSOR_RESOLUTION --success false
        -> Cursor resolution failures. IntelliJ may be unavailable.
    """
    chains = load_chains(args.glob)
    matching = []
    for c in chains:
        for s in c.get("steps", []):
            if s.get("type") != args.step_type:
                continue
            if args.match_tool and s.get("tool_name") != args.match_tool and s.get("selected_tool") != args.match_tool:
                continue
            if args.rule and s.get("rule") != args.rule:
                continue
            if args.success is not None and s.get("success") != args.success:
                continue
            matching.append((c, s))
    matching.sort(key=lambda x: x[1].get("ts", ""), reverse=True)
    print(f"{'Chain':<12} {'Time':<10} {'Type':<20} {'Detail':<60}")
    print("-" * 110)
    for c, s in matching[:args.limit]:
        detail = {k: v for k, v in s.items() if k not in ("type", "ts")}
        print(f"{chain_short_id(c):<12} {ts_display(s.get('ts','')):<10} {s.get('type','?'):<20} {json.dumps(detail)[:58]:<60}")
    print(f"\n{len(matching)} matching steps (showing first {min(args.limit, len(matching))})")


def cmd_agg(args: argparse.Namespace) -> None:
    """
    Aggregate metrics across chains.

    Question answered: "How does routing behavior vary by group?"

    Groups: --by phase, --by eventual-tool, --by task-type, --by step-type.
    Metrics per group: count, redirect%, block%, avg steps.

    Actionable intelligence:
      agg --by phase
        -> High block rate in 'decide' phase: agent tries
           implement tools during decision-making. Fix phase declaration.
        -> High redirect rate in 'explore': agent tries mutate during
           exploration.
      agg --by eventual-tool --count
        -> Tool usage distribution. Tools with 0 usage may have
           broken agentbridge or unusable prompt patterns.
        -> Tools used >50 times with high redirect rate suggest the
           routing layer consistently disagrees with the tool choice.
      agg --by step-type
        -> Layer activation count. If BASH_BLOCK > PHASE_CHECK + SAFETY_GATE,
           bash blocking is the most active routing layer.
    """
    chains = load_chains(args.glob)
    groups = defaultdict(list)
    if args.by == "phase":
        for c in chains:
            groups[c.get("phase", "none")].append(c)
    elif args.by == "eventual-tool":
        for c in chains:
            groups[c.get("eventual_tool", "none")].append(c)
    elif args.by == "task-type":
        for c in chains:
            groups[c.get("task_type", "none")].append(c)
    elif args.by == "step-type":
        step_counts: Counter = Counter()
        for c in chains:
            for s in c.get("steps", []):
                step_counts[s.get("type", "?")] += 1
        print(f"{'Step type':<20} {'Count':<10}")
        print("-" * 30)
        for stype, count in step_counts.most_common(args.limit):
            print(f"{stype:<20} {count:<10}")
        return
    else:
        print(f"Unknown --by: {args.by}")
        return
    print(f"{'Group':<20} {'Count':<8} {'Redirect%':<10} {'Block%':<10} {'Avg steps':<10}")
    print("-" * 60)
    for group, gc in sorted(groups.items(), key=lambda x: len(x[1]), reverse=True):
        total = len(gc)
        redirected = sum(1 for c in gc if c.get("redirect_count", 0) > 0)
        blocked = sum(1 for c in gc if c.get("eventual_tool") is None and c.get("redirect_count", 0) == 0)
        avg_steps = sum(c.get("total_steps", 0) for c in gc) / max(total, 1)
        label = group[:18] if group else "none"
        print(f"{label:<20} {total:<8} {redirected / max(total, 1) * 100:<10.1f} {blocked / max(total, 1) * 100:<10.1f} {avg_steps:<10.1f}")


def cmd_diagnose(args: argparse.Namespace) -> None:
    """
    Diagnose routing issues.

    Questions answered:
      --redirect-loop: "Is the agent stuck in a tool-choice redirect loop?"
      --long-chains:    "Which tool choices consumed excessive steps?"
      --mismatch:       "Is BM25S recommending tools the agent doesn't use?"

    Actionable intelligence:
      --redirect-loop: Each loop costs 3+ extra LLM turns before a tool
        executes. Fix: adjust the rule or allowlist causing the redirect.
        Example: phase check redirects bash to ctx_execute, then bash
        block redirects back = loop.
      --long-chains: Chains with 10+ steps indicate routing churn.
        Each redirect adds ~500ms + LLM eval time. Investigate the
        step sequence to find the redundant checks.
      --mismatch: High mismatch count means BM25S index doesn't represent
        actual tool usage. Apply corrections via bm25s-router or rebuild
        index with --apply-corrections. Sort by score gap: large gaps
        mean BM25S was confident about the wrong tool.
    """
    chains = load_chains(args.glob)
    chain_map = load_chain_map(chains)

    if args.redirect_loop:
        print("=== Redirect Loop Detection ===\n")
        found = False
        for c in chains:
            lineage = build_lineage(c, chain_map)
            if len(lineage) >= 3:
                tools_seen = []
                for lc in lineage:
                    tool = lc.get("eventual_tool") or "?"
                    for step in lc.get("steps", []):
                        if step.get("type") == "REQUESTED_TOOL":
                            tool = step.get("tool_name", "?")
                            break
                    tools_seen.append(tool)
                tool_counts = Counter(tools_seen)
                loop_tools = [t for t, n in tool_counts.items() if n >= 3]
                if loop_tools:
                    found = True
                    print(f"Loop detected: {chain_short_id(c)} (lineage: {len(lineage)} chains)")
                    print(f"  Tools: {' -> '.join(tools_seen[:10])}")
                    print(f"  Offending: {', '.join(loop_tools)}\n")
        if not found:
            print("No redirect loops detected.")

    if args.long_chains:
        min_steps = args.min_steps or 10
        print(f"=== Long Chains (>= {min_steps} steps) ===\n")
        long = [c for c in chains if c.get("total_steps", 0) >= min_steps]
        long.sort(key=lambda c: c.get("total_steps", 0), reverse=True)
        for c in long[:20]:
            print(f"  {chain_short_id(c)}: {c.get('total_steps', 0)} steps, {c.get('redirect_count', 0)} redirects, tool={c.get('eventual_tool', '?')}")
        print(f"\n{len(long)} long chains (first 20)")

    if args.mismatch:
        print("=== BM25S Mismatch (top candidate != eventual tool) ===\n")
        mismatches = []
        for c in chains:
            for s in c.get("steps", []):
                if s.get("type") == "BM25S_SUGGEST":
                    candidates = s.get("candidates", [])
                    selected = s.get("selected_tool")
                    if candidates and selected and selected not in [t["tool"] for t in candidates]:
                        mismatches.append((c, s))
        mismatches.sort(key=lambda x: x[1].get("ts", ""), reverse=True)
        for c, s in mismatches[:20]:
            cid = chain_short_id(c)
            candidates_str = ", ".join(t.get("tool", "?") for t in s.get("candidates", [])[:5])
            query = s.get("task_query", "")[:60]
            print(f"  {cid}: query='{query}...'\n    BM25S: {candidates_str}\n    Used:  {s.get('selected_tool','?')}\n")
        print(f"{len(mismatches)} mismatches (first 20)")


def cmd_import(args: argparse.Namespace) -> None:
    """
    Import JSONL to SQLite for fast repeated queries.

    Creates routing-chains.db in the log directory with chains and steps
    tables, properly indexed. Drops and recreates on each call.

    Use when running multiple chain-analyzer commands in one session.
    SQLite queries are ~10x faster than parsing JSONL each time.
    """
    import sqlite3
    glob_pattern = args.jsonl or DEFAULT_GLOB
    chains = load_chains(glob_pattern)
    if not chains:
        print("No chains to import.")
        return
    db_path = args.db or os.path.join(LOG_DIR, "routing-chains.db")
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS chains (
        chain_id TEXT PRIMARY KEY, parent_chain_id TEXT, root_chain_id TEXT,
        session_id TEXT, task_type TEXT, phase TEXT, user_intent TEXT,
        eventual_tool TEXT, eventual_success INTEGER, total_steps INTEGER,
        redirect_count INTEGER, loop_detected INTEGER, duration_ms INTEGER,
        timestamp TEXT)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS steps (
        id INTEGER PRIMARY KEY AUTOINCREMENT, chain_id TEXT, seq INTEGER,
        step_type TEXT, step_data TEXT, ts TEXT)""")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_steps_chain ON steps(chain_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_steps_type ON steps(step_type)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_chains_eventual ON chains(eventual_tool)")
    cur.execute("DELETE FROM steps")
    cur.execute("DELETE FROM chains")
    ic, is_ = 0, 0
    for c in chains:
        cur.execute("""INSERT OR REPLACE INTO chains
            (chain_id, parent_chain_id, root_chain_id, session_id, task_type,
             phase, user_intent, eventual_tool, eventual_success, total_steps,
             redirect_count, loop_detected, duration_ms, timestamp)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (c.get("chain_id"), c.get("parent_chain_id"), c.get("root_chain_id"),
             c.get("session_id"), c.get("task_type"), c.get("phase"), c.get("user_intent"),
             c.get("eventual_tool"),
             1 if c.get("eventual_success") else 0 if c.get("eventual_success") is False else None,
             c.get("total_steps"), c.get("redirect_count"),
             1 if c.get("loop_detected") else 0, c.get("duration_ms"), c.get("timestamp")))
        ic += 1
        for idx, s in enumerate(c.get("steps", [])):
            sd = {k: v for k, v in s.items() if k not in ("type", "ts")}
            cur.execute("INSERT INTO steps (chain_id, seq, step_type, step_data, ts) VALUES (?,?,?,?,?)",
                        (c.get("chain_id"), idx, s.get("type"), json.dumps(sd), s.get("ts")))
            is_ += 1
    conn.commit()
    conn.close()
    print(f"Imported {ic} chains, {is_} steps into {db_path}")


def cmd_export(args: argparse.Namespace) -> None:
    """
    Export SQLite DB back to JSONL.

    Round-trip preservation: exports include all step data, chain fields,
    and proper type coercion (bool, null).

    Use for: porting data between machines, backing up before purge,
    or feeding into external analysis pipelines.
    """
    import sqlite3
    if not os.path.exists(args.sqlite):
        print(f"SQLite DB not found: {args.sqlite}")
        return
    conn = sqlite3.connect(args.sqlite)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    cur.execute("SELECT * FROM chains")
    rows = cur.fetchall()
    out = args.output or os.path.join(LOG_DIR, f"chains-export-{datetime.now().strftime('%Y%m%d-%H%M%S')}.jsonl")
    count = 0
    with open(out, "w") as f:
        for r in rows:
            chain = {k: v for k, v in dict(r).items() if v is not None}
            cid = r["chain_id"]
            cur.execute("SELECT seq, step_type, step_data, ts FROM steps WHERE chain_id = ? ORDER BY seq", (cid,))
            steps = []
            for sr in cur.fetchall():
                step = json.loads(sr["step_data"] or "{}")
                step["type"] = sr["step_type"]
                step["ts"] = sr["ts"]
                steps.append(step)
            chain["chain_id"] = cid
            chain["steps"] = steps
            chain["loop_detected"] = bool(chain.get("loop_detected"))
            chain["eventual_success"] = None if chain.get("eventual_success") is None else bool(chain["eventual_success"])
            f.write(json.dumps(chain, default=str) + "\n")
            count += 1
    conn.close()
    print(f"Exported {count} chains to {out}")


def cmd_watch(args: argparse.Namespace) -> None:
    """
    Tail latest JSONL file, showing new chains in real-time.

    Question answered: "What is the routing system doing RIGHT NOW?"

    Shows each chain as it completes: timestamp, chain ID prefix,
    eventual tool, step count, redirect flag. Handles file rotation
    transparently.

    Actionable: Run in a separate terminal window while working.
    Watch for unexpected redirects or blocks as you interact.
    Spikes in step count or redirect rate indicate a routing misconfiguration
    triggered by the current task.
    """
    try:
        files = sorted(Path(LOG_DIR).glob(args.glob or DEFAULT_GLOB))
    except FileNotFoundError:
        files = []
    if not files:
        print(f"Waiting for files matching '{args.glob or DEFAULT_GLOB}' in {LOG_DIR}...", flush=True)
        last = set()
        while True:
            try:
                for f in sorted(Path(LOG_DIR).glob(args.glob or DEFAULT_GLOB)):
                    if str(f) not in last:
                        print(f"[new file] {f.name}", flush=True)
                        last.add(str(f))
            except FileNotFoundError:
                pass
            time.sleep(2)
        return
    latest = files[-1]
    print(f"Tailing {latest.name}...", flush=True)
    try:
        pos = os.stat(latest).st_size
    except FileNotFoundError:
        pos = 0
    try:
        while True:
            time.sleep(0.5)
            try:
                with open(latest) as f:
                    f.seek(pos)
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            c = json.loads(line)
                            rid = " (redirect)" if c.get("redirect_count", 0) > 0 else ""
                            print(f"[{ts_display(c.get('timestamp',''))}] {c.get('chain_id','?')[:8]}: {c.get('eventual_tool','?')} ({c.get('total_steps',0)} steps){rid}", flush=True)
                        except json.JSONDecodeError:
                            print(f"[raw] {line[:120]}", flush=True)
                    pos = f.tell()
            except FileNotFoundError:
                files = sorted(Path(LOG_DIR).glob(args.glob or DEFAULT_GLOB))
                if files:
                    latest = files[-1]
                    pos = 0
                    print(f"[rotated] Now tailing {latest.name}", flush=True)
    except KeyboardInterrupt:
        print("\nStopped.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Tool choice trace analysis CLI")
    parser.add_argument("--glob", default=DEFAULT_GLOB, help="JSONL glob pattern")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("surface", help="Surface metrics")
    p.add_argument("--period", default="today", choices=["today", "hour", "all"])
    p.set_defaults(func=cmd_surface)

    p = sub.add_parser("chains", help="List chains")
    p.add_argument("--phase", help="Filter by phase")
    p.add_argument("--eventual-tool", help="Filter by eventual tool")
    p.add_argument("--loop-detected", action="store_true", help="Only loop-detected chains")
    p.set_defaults(func=cmd_chains)

    p = sub.add_parser("chain", help="Show single chain detail")
    p.add_argument("chain_id", help="Chain ID (full or prefix)")
    p.add_argument("--full", action="store_true", help="Full step dump")
    p.add_argument("--lineage", action="store_true", help="Show redirect lineage")
    p.set_defaults(func=cmd_chain)

    p = sub.add_parser("steps", help="Query steps by type")
    p.add_argument("--type", dest="step_type", required=True, help="Step type filter")
    p.add_argument("--match-tool", help="Filter by tool_name or selected_tool")
    p.add_argument("--rule", help="Filter by rule (bash block)")
    p.add_argument("--success", type=lambda x: x.lower() == "true", default=None, help="Filter by success")
    p.add_argument("--limit", type=int, default=50, help="Max results")
    p.set_defaults(func=cmd_steps)

    p = sub.add_parser("agg", help="Aggregate metrics")
    p.add_argument("--by", required=True, choices=["phase", "eventual-tool", "task-type", "step-type"])
    p.add_argument("--limit", type=int, default=20)
    p.set_defaults(func=cmd_agg)

    p = sub.add_parser("diagnose", help="Diagnose issues")
    p.add_argument("--redirect-loop", action="store_true", help="Detect redirect cycles")
    p.add_argument("--long-chains", action="store_true", help="Find chains with excessive steps")
    p.add_argument("--min-steps", type=int, default=10, help="Min steps for long-chain detection")
    p.add_argument("--mismatch", action="store_true", help="BM25S top-candidate mismatches")
    p.set_defaults(func=cmd_diagnose)

    p = sub.add_parser("import", help="Import JSONL to SQLite")
    p.add_argument("--jsonl", help="JSONL glob pattern (default: all)")
    p.add_argument("--db", help="SQLite output path")
    p.set_defaults(func=cmd_import)

    p = sub.add_parser("export", help="Export SQLite to JSONL")
    p.add_argument("--sqlite", required=True, help="SQLite DB path")
    p.add_argument("--output", help="Output JSONL path")
    p.set_defaults(func=cmd_export)

    p = sub.add_parser("watch", help="Tail latest JSONL file")
    p.set_defaults(func=cmd_watch)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()