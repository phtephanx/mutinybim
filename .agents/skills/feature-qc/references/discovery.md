# Worked review — can an agent find grouped lengths?

A script that creates the right window can still be hard to find. Test the
search separately from execution. The fixture is ten ordinary phrases about
parsing dimensions, making a window and reading its width from a schedule.
Each phrase has one target. For this example the reviewer chose the first
three results as the acceptable range before the replay. This is a diagnostic,
not a new CI requirement.

## Replay

Use Node 22 and the installed repository dependencies. Start the
[two local servers](mutiny-bim.md) on the documented ports, with the default
pack and no custom add-ons. From the repo root run this single read-only check.

```sh
node .agents/skills/feature-qc/scripts/replay-discovery.mjs
```

The [client](../scripts/replay-discovery.mjs) calls the real local MCP
endpoint. It prints one JSON record per query. Exit 0 means every target
was in range, 1 means a completed run had misses, and 2 means the replay
could not finish. A future fix may legitimately change the results.

## Filled evidence

[Review #1015](https://github.com/permitzip/mutinybim/pull/1015), 2026-12-12
22:02 UTC. The server ran from a clean checkout of the reviewed head
`f433302653e747cfb19d38006e995adb65a51050`, containing target `main`
at `90978f22541b2e53adc8fe9c0d48c1c8cd2f9adb`. Tested Git tree
`29c80d6c8c4926dda62e36969494e1dacaf5d609`. The client ran outside that
tree before being added to the PR. Its SHA-256 was
`204f7b25a1ceb3093971df198f9b84fa80f17134fd480040352e855e36ff25b3`.
Local Showcase, Streamable HTTP, approval mode `ask`. No writes requested.

| Must-find query | Expected name | First result | Expected name's rank | Status |
| --- | --- | --- | --- | --- |
| grouped lengths | grouped-lengths | grouped-lengths | 1 | Verified |
| metric window width | building.window | building.window | 1 | Verified |
| parse length | units.parse | units.parse | 1 | Verified |
| feet and inches | units.parse | documents.proofSheet | 7 | Failed |
| grouped numbers | grouped-lengths | building.room | absent | Failed |
| schedule rows | documents.scheduleRows | Read a schedule's numbers | 2 | Verified |
| window schedule | documents.scheduleRows | Performance curves, operating schedules & composable part sections | absent | Failed |
| create a window | building.window | Walls, doors and windows | 2 | Verified |
| length units | units.ft | units.ft | 1 | Verified |
| convert units | units.in_ | units.in_ | 1 | Verified |

**Result — 3 misses in 10 queries, exit 1.** The control “grouped lengths”
found the example first. “Grouped numbers” returned a room function first
and omitted the example. Transport worked. Discovery failed the chosen
criterion. Preserve the control when improving ranking and repeat all ten
queries after changes to examples, indexing or search.

This row covers discovery only. Model writes, approval, actor isolation,
editor picking and PDF layout require their own evidence for any feature
claim. Close the client and stop only the two servers started for the run.
