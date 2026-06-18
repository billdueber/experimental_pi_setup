This repository contains files needed for an automated
setup for the pi.dev agent harness.

Do not be confused when asked to edit files in this repo based
on behavior you're seeing from code running in ~/.pi/agent. Files
in ~/.pi/agent are generally the result of running bin/install-pi
in this repo, and thus many (but not all) of the files in
~/.pi/agent will be identical to files in template/agent.

Relative paths are, absent other context, relative to the root of this repo.

Always only edit files in this repo unless told otherwise. Never sync files
between this repo and ~/.pi without getting
explicit permission.

## Plans consistency

When you add, modify, or archive any file under `plans/automatic_tool_routing/`
(including ADRs and spokes), verify that `ROADMAP.md` reflects the current state
before ending the session. Specifically:
- ADR index in ROADMAP.md lists the new or changed ADR
- Master action register statuses match any tasks you modified
- Spoke links in ROADMAP.md match the actual set of spoke files
- Any archived file is noted in the archive index section

This applies regardless of whether the change was requested or self-initiated.



