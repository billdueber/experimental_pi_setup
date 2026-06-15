# Spoke: Validation Experiments

4 experiments to validate the phase model, purpose detection, phase chains,
and steer effectiveness. Design derived from archived `findings.md`.

## Experiment 1: Purpose sequence audit

**Goal**: Determine what phases the agent naturally pursues for each task type.

**Hypothesis**: Default phase chains in AGENTS.md (e.g., bug_fix: explore →
decide → implement → validate) match agent behavior in ~70% of cases.

**Method**:
1. For each of the 8 task types (T1-T8), present one task
2. Record every phase transition the agent makes (from conversation + tool patterns)
3. Catalog:
   - Phases pursued
   - Order of transitions
   - Time spent in each phase (tool calls count)
   - Whether transitions are explicit (declared) or implicit

**Sample tasks**:

| Task type | Sample task |
|---|---|
| bug_fix | "The login button's onClick handler throws when the user isn't authenticated — fix it" |
| feature_impl | "Add a sort-by-date option to the table component" |
| refactor | "Rename PaymentService to BillingService across all files" |
| code_review | "Review the auth middleware changes in the last 5 commits" |
| research | "What React version does this project use, and is there a migration path?" |
| config_change | "Change the ESLint config to warn instead of error on unused vars" |
| debug_test | "The getUser test fails intermittently — find the root cause" |
| delegate | "I need to understand the entire auth flow across backend + frontend" |

**Pass criteria**: 70%+ of task types follow the default chain.

**Fail criteria**: <50% match in any task type.

## Experiment 2: Phase detection signal mapping

**Goal**: Identify what observable signals indicate each phase.

**Hypothesis**: First tool called, agent's natural language patterns, and
conversation position reliably indicate phase.

**Method**:
1. Run tasks from Experiment 1
2. For each agent action, catalog:
   - Tool used
   - NL in response
   - Position in task (first action, mid-task, last action)
   - Response to error
3. Produce signal-to-phase mapping table

**Expected output**:

| Signal | Phase | Confidence |
|---|---|---|
| ctx_overview called as first action | explore | 0.9 |
| agent says "let me understand" | explore | 0.8 |
| agent says "the error is" | find_root_cause | 0.7 |
| agent says "phase: implement" | implement | 0.95 |
| ctx_execute with test-like command | validate | 0.85 |
| agent says "here is the summary" | handoff | 0.8 |

**Pass criteria**: At least 5 signals map to phases with confidence >0.7.

**Fail criteria**: No signal reaches 0.7 confidence.

**Application**: Results feed into improved phase detection for routing-hooks.
If first-tool-call reliably predicts phase, add as detection fallback.

## Experiment 3: Phase chain validation

**Goal**: Test whether recommended phase chains match agent behavior.

**Hypothesis**: bug_fix and feature_impl follow their default chains in 70%+
of calls. Task types with unusual chains (delegate, research) are more variable.

**Method**:
1. Run 10 tasks each for bug_fix and feature_impl
2. Run 5 tasks each for delegate and research
3. Compare actual phase sequences against default chains from AGENTS.md
4. Measure:
   - **Chain compliance**: Did agent follow expected order?
   - **Chain completeness**: Did agent skip any necessary phase?
   - **Chain excess**: Did agent add unnecessary phases?

**Expected chains per task type** (from AGENTS.md):

| Task type | Default chain |
|---|---|
| bug_fix | explore → decide → implement → validate |
| feature_impl | explore → decide → implement → validate |
| refactor | explore → decide → implement → validate |
| code_review | explore → evaluate → produce_report |
| research | explore → produce_report |
| config_change | explore → decide → implement → validate |
| debug_test | explore → decide → implement → validate |
| delegate | explore → delegate → collect |

**Pass criteria**:
- bug_fix: 70%+ chain compliance
- feature_impl: 70%+ chain compliance
- delegate: 60%+ chain compliance (expected to vary more)

**Fail criteria**:
- Any task type <40% compliance
- bug_fix skips decide phase in >30% of runs (common failure — jumping
  straight to implement)

**Implications**:
- If bug_fix skips decide: the decide→implement transition rule in
  routing-hooks isn't working, or the agent doesn't self-declare phase.
- If feature_impl adds phases: the 4-phase chain is too simple; may need
  an optional evaluate step between implement and validate.

## Experiment 4: Purpose-aware steer effectiveness

**Goal**: Test whether purpose-aware steer messages improve routing.

**Hypothesis**: Phase-aware steers reduce bad bash usage and task completion
time compared to generic steers.

**Method**:
1. Run 5 bug_fix tasks with current steers (generic — static strings for
   find/cat/head/tail/ls/curl/ps/du, phase-aware only for grep/mv/sed)
2. Run 5 bug_fix tasks with all-phase-aware steers (all 11 rules use SteerFn)
3. Compare:

| Metric | Current (generic) | Phase-aware | Expected delta |
|---|---|---|---|
| Bad grep usage (agent calls grep not AB) | Measure | Measure | -60% |
| Wrong-tool retry loops | Measure | Measure | -50% |
| Raw bash output bytes leaked to context | Measure | Measure | -40% |
| Task tool-call count | Measure | Measure | -20% |
| Task completion time (tool calls) | Measure | Measure | -15% |

**Pass criteria**: Phase-aware steers show >=20% improvement on at least 3
of the 5 metrics.

**Fail criteria**: No statistically significant improvement on any metric.

**Implications**:
- If phase-aware steers work: prioritize converting all 11 bash rules to
  SteerFn (ROADMAP.md tasks 2.9-2.16).
- If not: the problem isn't steer message content — it's phase detection
  or agent compliance. Different fix path.

## Execution notes

All experiments run within the existing pi session (no special harness).
Record:
- Tool call sequence (from session entries)
- Phase transitions (from conversation + detected phase)
- Task completion time (first tool call to last)

**No code changes needed to run experiments.** They observe existing behavior.

## Action register (spoke-scoped)

| Task | Status |
|---|---|
| Run Experiment 1: Purpose sequence audit | **[TODO]** |
| Run Experiment 2: Phase detection signal mapping | **[TODO]** |
| Run Experiment 3: Phase chain validation | **[TODO]** |
| Run Experiment 4: Purpose-aware steer effectiveness | **[TODO]** |
| Document experiment results in this spoke | **[TODO]** |

Experiment results should be appended to this spoke file under a
"## Results" section after each experiment completes.

## Open research questions

Two questions from the original findings.md research are directly relevant
to these experiments and should be revisited after data collection:

### Q1: Can the agent reliably self-declare phase?

Experiment 2 (signal mapping) is designed to answer this. Three possible
outcomes:

| Outcome | Implication | Action |
|---|---|---|
| Agent declares "phase: X" before >80% of transitions | Self-declaration works. Keep regex-based detection. | No change. |
| Agent declares phase <50% of transitions | Self-declaration is unreliable. Need fallback detection. | Add tool-pattern-based detection (mapped in Experiment 2). |
| Agent never declares phase | Self-declaration is unworkable. Need proactive detection. | Build conversation-context-based detection. Remove declaration requirement from AGENTS.md. |

**Link to Experiment 2**: The expected output table (ctx_overview →
explore, "let me understand" → explore, etc.) directly addresses Q1's
underlying question: can phase be detected WITHOUT explicit declaration?
If the signal→phase mappings have confidence >0.7 for at least 5 signals,
then the answer to Q1 is "yes, but not via self-declaration — via signal
mapping."

### Q4: How to get intent into routing without separate classification?

Findings.md noted that ITR and Tool Forge assume explicit intent input,
but pi doesn't have that mechanism. The routing system needs to know the
agent's intent without adding a separate classification step.

This is relevant to all 4 experiments:

- **Experiment 1** (purpose audit): If intent can be inferred from tool
  sequences, separate classification is unnecessary.
- **Experiment 2** (signal mapping): If NL patterns reliably signal
  intent, no separate classification step is needed.
- **Experiment 4** (steer effectiveness): Phase-aware steers assume
  intent is known (via phase declaration). If phase is wrong, the steer
  is counterproductive.

**If Experiment 2 produces reliable signal→intent mappings**, Q4 is
answered: no separate classification step needed. The routing system
infers intent from observable signals.

**If Experiment 2 fails** (no signal reaches 0.7 confidence), Q4 must
be addressed as a design problem: do we add a classification step?
This would become a new ADR.