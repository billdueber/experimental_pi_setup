#!/usr/bin/env python3
"""
chain-analyzer — Tool choice trace query CLI.

Reads JSONL chain files from ~/.pi/agent/logs/routing-chains-*.jsonl
(or SQLite) and provides analysis commands.

Usage:
  chain-analyzer surface --period today
  chain-analyzer chains --phase explore
  chain-analyzer chains --eventual-tool find_references
  chain-analyzer chains --loop-detected
  chain-analyzer chain <chain_id> --full
  chain-analyzer steps --type BM25S_SUGGEST
  chain-analyzer agg --by phase --metric block-rate
  chain-analyzer diagnose --redirect-loop
  chain-analyzer diagnose --long-chains --min-steps 10
  chain-analyzer diagnose --mismatch
  chain-analyzer import --jsonl ~/.pi/agent/logs/routing-chains-*.jsonl
  chain-analyzer export --sqlite chains.db
  chain-analyzer watch --tail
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


# ── Load ────────────────────────────────────────────────────────────

def load_chains(glob_pattern: Optional[str] = None) -> list[dict]:
    """Load all JSONL chains from log directory matching glob."""
    pattern = glob_pattern or DEFAULT_GLOB
    search_path = os.path.join(LOG_DIR, pattern)
    files = sorted(Path(LOG_DIR).glob(pattern))

    if not files:
        print(f"[warn] No files matching '{pattern}' in {LOG_DIR}", file=sys.stderr)
        return []

    chains = []
    for f in files:
        try:
            with open(f, "r") as fh:
                for line in fh:
                    line = line.strip()
                    if line:
                        chains.append(json.loads(line))
        except (FileNotFoundError, json.JSONDecodeError) as e:
            print(f"[warn] Skipping {f}: {e}", file=sys.stderr)

    return chains


def load_chain_map(chains: list[dict]) -> dict[str, dict]:
    """Index chains by chain_id."""
    return {c["chain_id"]: c for c in chains}


# ── Helpers ─────────────────────────────────────────────────────────

def chain_short_id(chain: dict) -> str:
    return chain["chain_id"][:8]


def ts_display(ts: str) -> str:
    """Shorten ISO timestamp to HH:MM:SS."""
    if not ts:
        return "?"
    try:
        dt = datetime.fromisoformat(ts)
        return dt.strftime("%H:%M:%S")
    except ValueError:
        return ts[-8:]


def build_lineage(
    chain: dict, chain_map: dict, max_depth: int = 10
) -> list[dict]:
    """Walk parent_chain_id links to build full redirect lineage."""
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
    """Check if same tool_name appears 3+ times in lineage."""
    lineage = build_lineage(chain, chain_map)
    tool_counts: dict[str, int] = defaultdict(int)
    for c in lineage:
        tool = c.get("eventual_tool") or ""
        if tool:
            tool_counts[tool] += 1
        # Also count from REQUESTED_TOOL step
        for step in c.get("steps", []):
            if step.get("type") == "REQUESTED_TOOL":
                tn = step.get("tool_name", "")
                if tn:
                    tool_counts[tn] += 1
    return any(v >= 3 for v in tool_counts.values())


# ── Commands ────────────────────────────────────────────────────────

def cmd_surface(args: argparse.Namespace) -> None:
    chains = load_chains(args.glob)

    # Parse --period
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
    blocked = sum(
        1
        for c in chains
        if c.get("eventual_tool") is None
        and c.get("redirect_count", 0) == 0
    )
    loops = sum(1 for c in chains if c.get("loop_detected"))
    aborted = sum(
        1
        for c in chains
        if c.get("eventual_tool") is None
    )
    avg_steps = sum(c.get("total_steps", 0) for c in chains) / max(total, 1)

    # Step type frequency
    step_counts: Counter = Counter()
    for c in chains:
        for s in c.get("steps", []):
            step_counts[s.get("type", "?")] += 1

    # Tool frequency (eventual)
    tool_counts: Counter = Counter()
    for c in chains:
        tool = c.get("eventual_tool")
        if tool:
            tool_counts[tool] += 1

    print(f"Total chains:     {total}")
    print(f"Redirected:       {redirected} ({redirected / max(total, 1) * 100:.1f}%)")
    print(f"Blocked (no exec): {blocked} ({blocked / max(total, 1) * 100:.1f}%)")
    print(f"Aborted:          {aborted} ({aborted / max(total, 1) * 100:.1f}%)")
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
    chains = load_chains(args.glob)

    if args.phase:
        chains = [c for c in chains if c.get("phase", "").lower() == args.phase.lower()]
    if args.eventual_tool:
        chains = [c for c in chains if c.get("eventual_tool") == args.eventual_tool]

    chain_map = load_chain_map(chains) if args.loop_detected else {}

    if args.loop_detected:
        chains = [c for c in chains if detect_loop(c, chain_map)]

    # Sort by timestamp descending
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
    chains = load_chains(args.glob)
    chain_map = load_chain_map(chains)

    target = chain_map.get(args.chain_id)
    if not target:
        # Try prefix match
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
            print(f"  Task type:   {c.get('task_type', '?')}")
            print(f"  Parent:      {c.get('parent_chain_id', '?')[:12]}")
            print(f"  Root:        {c.get('root_chain_id', '?')[:12]}")
            print(f"  Eventual:    {c.get('eventual_tool', '?')}")
            print(f"  Success:     {c.get('eventual_success')}")
            print(f"  Steps:       {c.get('total_steps', 0)}")
            print(f"  Redirects:   {c.get('redirect_count', 0)}")
            print(f"  Duration:    {c.get('duration_ms', 0)}ms")
            print(f"  Loop:        {c.get('loop_detected', False)}")
            print()
            if args.full:
                for idx, step in enumerate(c.get("steps", [])):
                    stype = step.get("type", "?")
                    detail = {k: v for k, v in step.items() if k not in ("type", "ts")}
                    detail_str = json.dumps(detail)[:100]
                    print(f"  Step {idx + 1}: [{stype}] {detail_str}")
                print()
    else:
        # Compact output
        print(json.dumps(target, indent=2, default=str))


def cmd_steps(args: argparse.Namespace) -> None:
    chains = load_chains(args.glob)

    matching = []
    for c in chains:
        for s in c.get("steps", []):
            if s.get("type") != args.step_type:
                continue
            if args.match_tool:
                if s.get("tool_name") != args.match_tool and s.get("selected_tool") != args.match_tool:
                    continue
            if args.rule:
                if s.get("rule") != args.rule:
                    continue
            if args.success is not None:
                if s.get("success") != args.success:
                    continue
            matching.append((c, s))

    matching.sort(key=lambda x: x[1].get("ts", ""), reverse=True)

    print(f"{'Chain':<12} {'Time':<10} {'Type':<20} {'Detail':<60}")
    print("-" * 110)
    for c, s in matching[:args.limit]:
        cid = chain_short_id(c)
        ts = ts_display(s.get("ts", ""))
        detail = {k: v for k, v in s.items() if k not in ("type", "ts")}
        detail_str = json.dumps(detail)[:58]
        print(f"{cid:<12} {ts:<10} {s.get('type','?'):<20} {detail_str:<60}")
    print(f"\n{len(matching)} matching steps (showing first {min(args.limit, len(matching))})")


def cmd_agg(args: argparse.Namespace) -> None:
    chains = load_chains(args.glob)

    if args.by == "phase":
        groups = defaultdict(list)
        for c in chains:
            groups[c.get("phase", "none")].append(c)
    elif args.by == "eventual-tool":
        groups = defaultdict(list)
        for c in chains:
            groups[c.get("eventual_tool", "none")].append(c)
    elif args.by == "task-type":
        groups = defaultdict(list)
        for c in chains:
            groups[c.get("task_type", "none")].append(c)
    elif args.by == "step-type":
        # Count step types across all chains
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
    for group, group_chains in sorted(groups.items(), key=lambda x: len(x[1]), reverse=True):
        total = len(group_chains)
        redirected = sum(1 for c in group_chains if c.get("redirect_count", 0) > 0)
        blocked = sum(
            1
            for c in group_chains
            if c.get("eventual_tool") is None and c.get("redirect_count", 0) == 0
        )
        avg_steps = sum(c.get("total_steps", 0) for c in group_chains) / max(total, 1)

        label = group[:18] if group else "none"
        redir_pct = redirected / max(total, 1) * 100
        block_pct = blocked / max(total, 1) * 100
        print(f"{label:<20} {total:<8} {redir_pct:<10.1f} {block_pct:<10.1f} {avg_steps:<10.1f}")


def cmd_diagnose(args: argparse.Namespace) -> None:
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

                # Simple loop: same tool appears 3+ times
                tool_counts = Counter(tools_seen)
                loop_tools = [t for t, n in tool_counts.items() if n >= 3]
                if loop_tools:
                    found = True
                    print(f"Loop detected: {chain_short_id(c)} (lineage: {len(lineage)} chains)")
                    print(f"  Tools in lineage: {' -> '.join(tools_seen[:10])}")
                    print(f"  Offending tools: {', '.join(loop_tools)}")
                    print()
        if not found:
            print("No redirect loops detected.")

    if args.long_chains:
        min_steps = args.min_steps or 10
        print(f"=== Long Chains (>= {min_steps} steps) ===\n")
        long = [c for c in chains if c.get("total_steps", 0) >= min_steps]
        long.sort(key=lambda c: c.get("total_steps", 0), reverse=True)
        for c in long[:20]:
            cid = chain_short_id(c)
            steps = c.get("total_steps", 0)
            tool = c.get("eventual_tool", "?")
            redirects = c.get("redirect_count", 0)
            print(f"  {cid}: {steps} steps, {redirects} redirects, tool={tool}")
        print(f"\n{len(long)} long chains (showing first 20)")

    if args.mismatch:
        print("=== BM25S Mismatch (top candidate != eventual tool) ===\n")
        mismatches = []
        for c in chains:
            for s in c.get("steps", []):
                if s.get("type") == "BM25S_SUGGEST":
                    candidates = s.get("candidates", [])
                    selected = s.get("selected_tool")
                    if candidates and selected and selected not in [
                        t["tool"] for t in candidates
                    ]:
                        mismatches.append((c, s))
        mismatches.sort(key=lambda x: x[1].get("ts", ""), reverse=True)
        for c, s in mismatches[:20]:
            cid = chain_short_id(c)
            candidates_str = ", ".join(
                t.get("tool", "?") for t in s.get("candidates", [])[:5]
            )
            selected = s.get("selected_tool", "?")
            query = s.get("task_query", "")[:60]
            print(f"  {cid}: query='{query}...'")
            print(f"    BM25S: {candidates_str}")
            print(f"    Used:  {selected}")
            print()
        print(f"{len(mismatches)} mismatches (showing first 20)")


def cmd_import(args: argparse.Namespace) -> None:
    """Import JSONL into SQLite."""
    import sqlite3

    glob_pattern = args.jsonl or DEFAULT_GLOB
    chains = load_chains(glob_pattern)
    if not chains:
        print("No chains to import.")
        return

    db_path = os.path.join(LOG_DIR, "routing-chains.db")
    if args.db:
        db_path = args.db

    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS chains (
            chain_id TEXT PRIMARY KEY,
            parent_chain_id TEXT,
            root_chain_id TEXT,
            session_id TEXT,
            task_type TEXT,
            phase TEXT,
            user_intent TEXT,
            eventual_tool TEXT,
            eventual_success INTEGER,
            total_steps INTEGER,
            redirect_count INTEGER,
            loop_detected INTEGER,
            duration_ms INTEGER,
            timestamp TEXT
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS steps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chain_id TEXT,
            seq INTEGER,
            step_type TEXT,
            step_data TEXT,
            ts TEXT
        )
    """)
    cur.execute("CREATE INDEX IF NOT EXISTS idx_steps_chain ON steps(chain_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_steps_type ON steps(step_type)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_chains_eventual ON chains(eventual_tool)")

    # Clear existing
    cur.execute("DELETE FROM steps")
    cur.execute("DELETE FROM chains")

    inserted_chains = 0
    inserted_steps = 0

    for c in chains:
        cur.execute(
            """INSERT OR REPLACE INTO chains
               (chain_id, parent_chain_id, root_chain_id, session_id,
                task_type, phase, user_intent, eventual_tool,
                eventual_success, total_steps, redirect_count,
                loop_detected, duration_ms, timestamp)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                c.get("chain_id"),
                c.get("parent_chain_id"),
                c.get("root_chain_id"),
                c.get("session_id"),
                c.get("task_type"),
                c.get("phase"),
                c.get("user_intent"),
                c.get("eventual_tool"),
                1 if c.get("eventual_success") else 0 if c.get("eventual_success") is False else None,
                c.get("total_steps"),
                c.get("redirect_count"),
                1 if c.get("loop_detected") else 0,
                c.get("duration_ms"),
                c.get("timestamp"),
            ),
        )
        inserted_chains += 1

        for idx, s in enumerate(c.get("steps", [])):
            step_data = {k: v for k, v in s.items() if k not in ("type", "ts")}
            cur.execute(
                "INSERT INTO steps (chain_id, seq, step_type, step_data, ts) VALUES (?,?,?,?,?)",
                (c.get("chain_id"), idx, s.get("type"), json.dumps(step_data), s.get("ts")),
            )
            inserted_steps += 1

    conn.commit()
    conn.close()
    print(f"Imported {inserted_chains} chains, {inserted_steps} steps into {db_path}")


def cmd_export(args: argparse.Namespace) -> None:
    """Export SQLite to JSONL."""
    import sqlite3

    db_path = args.sqlite
    if not os.path.exists(db_path):
        print(f"SQLite DB not found: {db_path}")
        return

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    cur.execute("SELECT * FROM chains")
    chain_rows = cur.fetchall()

    out_path = args.output or os.path.join(LOG_DIR, f"chains-export-{datetime.now().strftime('%Y%m%d-%H%M%S')}.jsonl")
    count = 0

    with open(out_path, "w") as f:
        for chain_row in chain_rows:
            chain = dict(chain_row)
            chain_id = chain.pop("chain_id")
            # Cast fields back to original types
            chain = {k: v for k, v in chain.items() if v is not None}

            # Fetch steps
            cur.execute(
                "SELECT seq, step_type, step_data, ts FROM steps WHERE chain_id = ? ORDER BY seq",
                (chain_id,),
            )
            steps = []
            for step_row in cur.fetchall():
                step = json.loads(step_row["step_data"] or "{}")
                step["type"] = step_row["step_type"]
                step["ts"] = step_row["ts"]
                steps.append(step)

            chain["chain_id"] = chain_id
            chain["steps"] = steps
            chain["loop_detected"] = bool(chain.get("loop_detected"))
            chain["eventual_success"] = (
                None
                if chain.get("eventual_success") is None
                else bool(chain["eventual_success"])
            )

            f.write(json.dumps(chain, default=str) + "\n")
            count += 1

    conn.close()
    print(f"Exported {count} chains to {out_path}")


def cmd_watch(args: argparse.Namespace) -> None:
    """Tail the latest JSONL file and show new chains as they appear."""
    try:
        files = sorted(Path(LOG_DIR).glob(args.glob or DEFAULT_GLOB))
    except FileNotFoundError:
        print(f"{LOG_DIR} not found. Waiting...")
        files = []

    if not files:
        print(f"Waiting for files matching '{args.glob or DEFAULT_GLOB}' in {LOG_DIR}...")
        # Poll for new files
        seen = set()
        while True:
            try:
                files = sorted(Path(LOG_DIR).glob(args.glob or DEFAULT_GLOB))
                for f in files:
                    if str(f) not in seen:
                        print(f"[new file] {f.name}", flush=True)
                        seen.add(str(f))
            except FileNotFoundError:
                pass
            time.sleep(2)
        return

    latest = files[-1]
    print(f"Tailing {latest.name}...")

    # Get current size
    try:
        st = os.stat(latest)
        pos = st.st_size
    except FileNotFoundError:
        pos = 0

    try:
        while True:
            time.sleep(0.5)
            try:
                with open(latest, "r") as f:
                    f.seek(pos)
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            c = json.loads(line)
                            cid = c.get("chain_id", "?")[:8]
                            tool = c.get("eventual_tool", "?")
                            steps = c.get("total_steps", 0)
                            redirect = " (redirect)" if c.get("redirect_count", 0) > 0 else ""
                            print(f"[{ts_display(c.get('timestamp',''))}] {cid}: {tool} ({steps} steps){redirect}", flush=True)
                        except json.JSONDecodeError:
                            print(f"[raw] {line[:120]}", flush=True)
                    pos = f.tell()
            except FileNotFoundError:
                # File rotated, find new latest
                files = sorted(Path(LOG_DIR).glob(args.glob or DEFAULT_GLOB))
                if files:
                    latest = files[-1]
                    pos = 0
                    print(f"[rotated] Now tailing {latest.name}", flush=True)
    except KeyboardInterrupt:
        print("\nStopped.")


# ── Main ────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Tool choice trace analysis CLI"
    )
    parser.add_argument("--glob", default=DEFAULT_GLOB, help="JSONL glob pattern")

    sub = parser.add_subparsers(dest="command", required=True)

    # surface
    p_surface = sub.add_parser("surface", help="Surface metrics")
    p_surface.add_argument("--period", default="today", choices=["today", "hour", "all"])
    p_surface.set_defaults(func=cmd_surface)

    # chains
    p_chains = sub.add_parser("chains", help="List chains")
    p_chains.add_argument("--phase", help="Filter by phase")
    p_chains.add_argument("--eventual-tool", help="Filter by eventual tool")
    p_chains.add_argument("--loop-detected", action="store_true", help="Only loop-detected chains")
    p_chains.set_defaults(func=cmd_chains)

    # chain
    p_chain = sub.add_parser("chain", help="Show single chain detail")
    p_chain.add_argument("chain_id", help="Chain ID (full or prefix)")
    p_chain.add_argument("--full", action="store_true", help="Full step dump")
    p_chain.add_argument("--lineage", action="store_true", help="Show redirect lineage")
    p_chain.set_defaults(func=cmd_chain)

    # steps
    p_steps = sub.add_parser("steps", help="Query steps by type")
    p_steps.add_argument("--type", dest="step_type", required=True, help="Step type filter")
    p_steps.add_argument("--match-tool", help="Filter by tool_name or selected_tool")
    p_steps.add_argument("--rule", help="Filter by rule (bash block)")
    p_steps.add_argument("--success", type=lambda x: x.lower() == "true", default=None, help="Filter by success")
    p_steps.add_argument("--limit", type=int, default=50, help="Max results")
    p_steps.set_defaults(func=cmd_steps)

    # agg
    p_agg = sub.add_parser("agg", help="Aggregate metrics")
    p_agg.add_argument("--by", required=True, choices=["phase", "eventual-tool", "task-type", "step-type"])
    p_agg.add_argument("--metric", default="count", help="Metric (future)")
    p_agg.add_argument("--limit", type=int, default=20)
    p_agg.set_defaults(func=cmd_agg)

    # diagnose
    p_diag = sub.add_parser("diagnose", help="Diagnose issues")
    p_diag.add_argument("--redirect-loop", action="store_true", help="Detect redirect cycles")
    p_diag.add_argument("--long-chains", action="store_true", help="Find chains with excessive steps")
    p_diag.add_argument("--min-steps", type=int, default=10, help="Min steps for long-chain detection")
    p_diag.add_argument("--mismatch", action="store_true", help="BM25S top-candidate mismatches")
    p_diag.set_defaults(func=cmd_diagnose)

    # import
    p_imp = sub.add_parser("import", help="Import JSONL to SQLite")
    p_imp.add_argument("--jsonl", help="JSONL glob pattern (default: all)")
    p_imp.add_argument("--db", help="SQLite output path")
    p_imp.set_defaults(func=cmd_import)

    # export
    p_exp = sub.add_parser("export", help="Export SQLite to JSONL")
    p_exp.add_argument("--sqlite", required=True, help="SQLite DB path")
    p_exp.add_argument("--output", help="Output JSONL path")
    p_exp.set_defaults(func=cmd_export)

    # watch
    p_watch = sub.add_parser("watch", help="Tail latest JSONL file")
    p_watch.set_defaults(func=cmd_watch)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()