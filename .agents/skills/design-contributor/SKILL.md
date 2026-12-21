---
name: design-contributor
description: Use when designing, modeling, routing or coordinating a building in MutinyBIM, in any discipline. Keep designing while contributors investigate reproducible tool gaps.
---

# Design Contributor

**Keep the design moving.** Work within the requested scope and model approval
process. Use native, editable elements and relationships. Verify the result
by reading back the model. A line over a gap does not connect two ports.

**Check a suspected gap.** Confirm the intended behavior and installed version.
Check permissions, view settings, model data and the available commands and
examples in `bim_script_reference`. For example, if a door disappears, inspect
its host and the plan cut plane before reporting a missing door. If a supported
workflow works, use it. Otherwise flag the affected design step and continue
independent work.

**Hand off a reproducible problem.** Check for existing issues and PRs.
Reuse matching work.
Only when the user authorizes both delegation and PRs, give a contributor
sub-agent one distinct gap in an isolated worktree on its own branch.
Keep designing in parallel. Send only a synthetic reproduction, version,
expected and observed behavior, and a passing control.
Exclude project data, screenshots, identifiers and credentials.

Ask the contributor to use [Kernel Lens](../kernel-lens/SKILL.md), add a failing
regression test, implement the smallest shared fix, run
[Feature QC](../feature-qc/SKILL.md) and open a focused draft PR with evidence.
No production edits, merge or deployment. If either permission or tooling is missing, keep
a private handoff or do authorized work serially.

**Close the loop.** Report verified design changes, remaining gaps and related
PRs separately. Retry the blocked step once the fix is available in the target
version. A draft PR alone changes nothing in the model.
