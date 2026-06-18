# Forced Tool Selection Plan

Concise ref for agents. ~8 KB. Read this first; dive spokes for depth.

## Problem

Current system is advisory + post-hoc. Agent picks tool, hooks react. Agent
ignores steers ~30-50% of the time. BM25S never blocks. Need to FORCE correct
tool selection with minimal agency.

## Architecture: 3-Layer Forced Routing

```
User request
    │
    ├── Layer 1: Tool Pruning     (before_agent_start)
    │       pi.setActiveTools() → expose only phase+intent-appropriate tools
    │       Model physically cannot call unregistered tools
    │       STRONGEST MECHANISM — no tool_choice needed
    │
    ├── Layer 2: Classifier Gate  (before_agent_start + tool_call)
    │       Rules + BM25S + small model → picks best tool
    │       If confident (>0.85): prune to 1 tool + block all others
    │       If medium (0.5-0.85): prune to 2-3 tools
    │       If low (<0.5): phase allowlist only (current behavior)
    │
    └── Layer 3: Post-Hoc Block   (tool_call, existing)
            Safety gate, phase boundaries, bash block, read-before-edit
            Existing routing-hooks, unchanged
```

## What Changes

### New: Classifier Extension (`classifier-router/`)

New extension. Runs BEFORE agent sees the request.

**Input**: user prompt + conversation history + current phase
**Output**: { tool, confidence, fallback_set }

**Classifier options** (progressive):
1. **Rules + BM25S** (day 1): Tighten existing BM25S threshold.
   If score > 0.85 for one tool → lock to that tool.
   If score > 0.5 for 2-3 tools → prune to that set.
2. **Embedding classifier** (week 1): Pre-compute tool description embeddings.
   Cosine similarity with user query. ~20ms, better accuracy.
3. **Small fine-tuned model** (when corrections.jsonl hits 200+):
   Phi-3-mini or Qwen2-1.5B on corrections data. ~150ms local inference.

### Modified: `before_agent_start` handler

```typescript
pi.on("before_agent_start", async (event, ctx) => {
  const phase = detectPhase(ctx.sessionManager.getEntries());
  const task = event.prompt;

  // Run classifier
  const result = await classifier.classify(task, phase);

  if (result.confidence > 0.85) {
    // HIGH CONFIDENCE: prune to single tool
    pi.setActiveTools([result.tool, ...ALWAYS_ON_TOOLS]);
    return {
      message: {
        customType: "classifier-lock",
        content: `[classifier] Tool locked to: ${result.tool} (confidence: ${result.confidence})`,
        display: false,
      }
    };
  } else if (result.confidence > 0.5) {
    // MEDIUM: prune to fallback set
    pi.setActiveTools([...result.fallbackSet, ...ALWAYS_ON_TOOLS]);
  }
  // LOW: leave phase allowlist (existing behavior)
});
```

### Modified: `tool_call` handler (hardening)

```typescript
// After existing L1-L3 checks, add:
if (classifierResult) {
  const allowed = classifierResult.confidence > 0.85
    ? new Set([classifierResult.tool])
    : new Set(classifierResult.fallbackSet);

  if (!allowed.has(chosenTool)) {
    return {
      block: true,
      reason: `[classifier] Tool "${chosenTool}" blocked. ` +
              `Use: ${[...allowed].join(", ")} ` +
              `(confidence: ${classifierResult.confidence})`,
    };
  }
}
```

### Modified: Progressive Enforcement Levels

| Level | BM25S Threshold | Phase Boundary Scope | Classifier |
|-------|----------------|---------------------|------------|
| 0 (current) | Warn only (0.5) | AB tools only | None |
| 1 (day 1) | Block >0.85 | AB tools only | BM25S only |
| 2 (week 1) | Block >0.7 | All tools | BM25S + embeddings |
| 3 (week 2) | Block >0.5 | All tools | BM25S + embeddings |
| 4 (200+ corrections) | Block >0.5 | All tools | Fine-tuned small model |

## Implementation Phases

### Phase 1: Tighten BM25S (1-2 days)

Files: `template/agent/extensions/bm25s-router/index.ts`

- Change `MIN_SCORE` from 0.5 to 0.85
- Add `block: true` return when score > 0.85 and agent's choice not in top-1
- Keep warn behavior for scores 0.5-0.85
- Log accuracy: track block rate, false positive rate

### Phase 2: Tool Pruning via setActiveTools (3-5 days)

Files: new `template/agent/extensions/classifier-router/index.ts`

- Register `before_agent_start` handler
- Phase → tool set mapping (reuse PHASE_TOOLS from routing-hooks)
- BM25S query on user prompt
- Call `pi.setActiveTools()` based on confidence
- Store classifier result for tool_call validation

### Phase 3: Embedding Classifier (1 week)

Files: `scripts/tool_routing/embedding_classifier.py`, `classifier-router/index.ts`

- Pre-compute embeddings for all tool descriptions (tools.yaml)
- Store as numpy arrays or JSON
- Cosine similarity at query time (~20ms)
- Combine with BM25S score for better accuracy
- Accuracy gate: must beat BM25S-only on 20-pair test set

### Phase 4: Fine-Tuned Small Model (when data ready)

Files: `scripts/tool_routing/train_classifier.py`, classifier service

- Train Phi-3-mini or Qwen2-1.5B on corrections.jsonl
- Serve via llama.cpp or vLLM on localhost
- Extension calls local API (~150ms)
- Accuracy gate: must beat embeddings on held-out set

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Enforcement | Progressive | Calibrate before blocking. Prevent breakage. |
| Classifier start | BM25S + rules | Zero new infrastructure. Already deployed. |
| Training | Small model now | User wants to invest in accuracy early. |
| Tool pruning | setActiveTools | Strongest mechanism. Model can't call unregistered tools. |
| tool_choice | Not needed | setActiveTools is stronger — removes tools entirely. |

## Pi API Capabilities Used

| API | Purpose | Status |
|-----|---------|--------|
| `pi.setActiveTools()` | Dynamic tool pruning | Available, mid-session |
| `pi.registerTool()` | Dynamic tool registration | Available, after startup |
| `before_agent_start` | Pre-turn classification + pruning | Available |
| `tool_call` | Post-selection blocking | Available, existing |
| `before_provider_request` | Payload inspection (future) | Available, not needed yet |
| `pi.sendMessage()` | Classifier lock notification | Available |

## Files Affected

| File | Change |
|------|--------|
| `template/agent/extensions/classifier-router/index.ts` | NEW — classifier + pruning |
| `template/agent/extensions/classifier-router/package.json` | NEW — deps |
| `template/agent/extensions/bm25s-router/index.ts` | Modify — tighten threshold, add block |
| `scripts/tool_routing/embedding_classifier.py` | NEW — embedding classifier |
| `scripts/tool_routing/train_classifier.py` | NEW — fine-tune pipeline |
| `template/agent/AGENTS.md` | Update — document forced routing |

## Always-On Tools (never pruned)

These bypass all layers regardless of pruning:

| Tool | Reason |
|------|--------|
| agentbridge_scan | Recovery — MCP setup |
| read | Edit dependency |
| edit | Core tool |
| write | Core tool |
| mem_save / mem_search / mem_context | Memory — always needed |
| ctx_search / ctx_execute / ctx_execute_file | Context-mode — always needed |

## Accuracy Measurement

Track per-phase:
- **Block rate**: % of tool calls blocked by classifier
- **False positive rate**: % of blocks that were actually correct choices
- **Override rate**: user manually retries after block

Target: <5% false positive rate before tightening enforcement level.

## Risks

| Risk | Mitigation |
|------|-----------|
| False positives block correct tools | Progressive enforcement. Log + review overrides. |
| setActiveTools removes needed tools | Always-on bypass list. Phase allowlists are conservative. |
| Small model training data insufficient | Embeddings as intermediate step. BM25S as baseline. |
| Latency from classifier | BM25S: ~50ms (existing). Embeddings: ~20ms. All negligible. |

## Verification

- [ ] Phase 1: BM25S blocks at 0.85, test set accuracy maintained
- [ ] Phase 2: setActiveTools prunes correctly per phase
- [ ] Phase 3: Embedding classifier beats BM25S accuracy
- [ ] Phase 4: Small model beats embeddings accuracy
- [ ] All phases: false positive rate < 5%
- [ ] All phases: always-on tools never pruned
