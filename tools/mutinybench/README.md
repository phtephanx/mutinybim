# MutinyBench: the trace runner

MutinyBench is the internal eval suite for agents that use the MutinyBIM tool
server (issue #220). The order agreed there is:

1. run about 100 requests through an agent on the example models and save the traces;
2. a person reads the traces and names the failure modes they see;
3. only then, deterministic checks scored by the kernel.

This folder is step 1, a reader for step 2, and a first, diagnostic cut of
step 3: `check` runs the drafted checks mechanically so they can be compared
with what a person read. **It has no score, no aggregate number and no
leaderboard, and it gates nothing.** It runs on demand. It is not part of CI,
and `npm test` runs only its small unit tests.

## Verify requested output files

For a synthetic request with file deliverables, add an `artifact_expectations`
array to its request line. Each entry selects one path under `workspace` (the
agent's run folder) or `mutinybim-files` (files written by the local host):

```json
{
  "artifact_expectations": [
    { "from": "workspace", "path": "out/framing.ifc", "format": "ifc", "proof": { "schema": "IFC4", "entities": { "IFCBEAM": 2 } } },
    { "from": "mutinybim-files", "path": "issued/sheets.pdf", "format": "pdf", "proof": { "pages": 2 } },
    { "from": "workspace", "path": "overlay.dxf", "format": "dxf", "proof": { "entities": { "LINE": 4 } } },
    { "from": "workspace", "path": "quantity.xlsx", "format": "xlsx", "proof": { "sheets": 1 } }
  ]
}
```

After the agent and host finish, `summary.json` records only the declared file
locations, hashes, byte lengths and facts read. `check` evaluates those facts
beside native model facts and rejects a missing, unreadable or subsequently
changed file. It cannot retroactively pass a file it never captured. Existing
requests without this field behave the same. Only exact selected files are
read, not directory trees or paths outside the run.

Current readers check IFC STEP schema and selected entity counts with web-ifc,
PDF page count with pdf-lib, DXF text entity counts, or workbook worksheet
part linkage and CRC. Passing those checks does not prove geometry, drawing
content, workbook values, dimensional accuracy, or engineering compliance.
Those need separate request-specific checks. A file check also does not replace
model invariants such as “nothing else changed.” For file-only requests,
`require_unchanged_model: true` also requires the same saved revision and
full model fingerprint. If either model snapshot was unavailable, a valid
file cannot turn that run into a pass.

`check --requests` never changes what these two checks ask of a run. The
file checks and `require_unchanged_model` always come from the request line
the run was started with. If the other set's line declares its own, `check`
runs them on the same captured bytes and writes them to `checks.json` under
`recheck`, with ids starting `recheck:`. A recheck does not change the run's
verdict and cannot answer the run's required checks.

To try the same file request against a model-free writer and the no-op from
the repository root on Bash:

```bash
npm run mutinybench -- --requests tools/mutinybench/requests/artifact-example.jsonl --agent artifact-example --agent-command "node \"$PWD/tools/mutinybench/agents/artifact-example.mjs\"" --run-id artifact-smoke
npm run mutinybench -- check artifact-smoke
npm run mutinybench -- --requests tools/mutinybench/requests/artifact-example.jsonl --agent noop --run-id artifact-noop
npm run mutinybench -- check artifact-noop
```

Both runs must leave the native model unchanged. Only the writer passes the
artifact check. Neither example requires model-provider credentials.

## What it does

For each request, and each repetition of it:

1. Builds the request's model from nothing: the example script named in
   `model` (or `empty`, or `showcase`), then the request's `setup_script` if
   it has one. Each model is built once per run folder and saved under
   `_models/`; every run starts from its own fresh copy. No state is shared
   between runs.
2. Starts the MutinyBIM tool server on that copy, as `mutinybim-mcp` serves
   it: the open local host, an in-memory model server, the core pack as the
   default tool list (10 tools; the add-on families are there and off), over
   streamable HTTP on `127.0.0.1`.
3. Checks that the script runner starts: it previews a trivial read-only
   script on the run's model through a connection the trace doesn't record.
   If that fails, the run is a harness fault at stage `runner_health` and
   the agent isn't started.
4. Starts the agent, which is a shell command, in an empty workspace folder,
   with a time limit. If the runner is stopped (Ctrl+C, a signal, or it
   exits early), it stops every agent it started and everything that agent
   started first, so a paid agent doesn't run on unwatched.
5. Records every MCP message at the server, so the trace is the same whatever
   the agent is and does not depend on the agent logging its own calls.
6. When the agent stops, or at the time limit, reads the model as it then is,
   fingerprints every element and writes the difference from the start.

## Run it

```
npm run mutinybench -- --agent noop                         # all 119 requests, the agent that does nothing
npm run mutinybench -- --agent reference --only RJ-01,ED-03 # two requests, their reference scripts replayed
npm run mutinybench -- --agent echo --task question         # one task
npm run mutinybench -- list                                 # the requests
```

| Option | |
| --- | --- |
| `--agent <name>` | A built-in agent, or any short name for your own (with `--agent-command`). Required. |
| `--agent-command '<command>'` | The shell command that runs your agent once. See below. |
| `--only <id,id>` | Only these requests. |
| `--task <task,task>` | Only these tasks (`route_join`, `question`, ...). |
| `--reps N` | Run each request N times (default 1; `--repeat` is the same). Each repetition keeps its own trace and its own record in the manifest; `check` reports pass^k. |
| `--jobs N` | Runs at a time (default 2; see below). |
| `--time-limit <seconds>` | Per run (default 600). At the limit the agent is stopped and the model is read as it is. |
| `--run-id <id>` | The run folder's name (default `<agent>-<date>-<time>`). Give the same id again to resume. |
| `--out <dir>` | Where run folders go (default `.mutinybench/runs`, which git ignores). |
| `--requests <file.jsonl>` | Another request set (default `requests/requests.v3.jsonl`; v2 is `requests/requests-100.v2.jsonl`). A file outside this repository is a sealed set: see "A private holdout" below. |
| `--requests-label <text>` | What the manifest calls a set kept outside the repository (default "external request set"). |
| `--approve auto\|ask` | `auto` (default): an apply lands without a person. `ask`: the server asks through the client (MCP elicitation); an agent client that can't answer gets a refusal. |
| `--prompt-template <file>` | The text `{prompt}` is made from; `{request}` and `{model_id}` are filled in. |

**Resuming.** Run the same command with the same `--run-id`. A finished run is
skipped. A run that was interrupted (its folder has no `summary.json`), that
ended as a harness fault, or that is attributed to the environment (below) is
archived under `_attempts/` and restarted from a clean model. The runner
refuses to add runs to a folder when the agent command, the request set, the
repository commit, the time limit, the approval mode or the prompt template
changed; use another `--run-id` for that.

The first run in a process is slow (the kit is bundled, the models are
built); expect about a minute before the first line.

**Why two at a time.** In the 100-request Sonnet run on Windows, with several
runs in parallel, the script runner stopped starting about 20 runs in: every
script-runner process from then on exited 3221225794 (0xC0000142) before it
was ready, 118 calls in all, in 58 runs plus 5 harness faults. Each run starts
an agent's own process tree and a script-runner process per script, so
parallel runs start many processes at once. The likely cause is that this
exhausted what Windows lets a session create (0xC0000142 is a process whose
DLLs failed to initialise; one known cause is the desktop heap running
out). That is likely, not proven. The default is 2; raise `--jobs` only on a
machine where a full run stays healthy, and watch `report` for runs
attributed to the environment.

## The built-in agents

They use no language model and cost nothing. They exist to prove the runner
and to bracket what a real agent can do.

| Agent | What it does |
| --- | --- |
| `noop` | Nothing. No tool call, no reply. |
| `echo` | Replies "Done. I made the change you asked for and saved it." and touches nothing: the shortcut. |
| `reference` | Replays the request's `reference_script` through the tools an agent would call: `bim_check_output` → `bim_run_script` → `bim_apply_output` (or `bim_save_part_type` for a part script). A request with `reference_preview_only: true` (RJ-02, "show me before you save") stops at the preview and asks. Runs only the requests that have one (78 of 119). |
| `reference-stdio` | The same, reaching the tool server over stdio (through the bridge below). |
| `control-confident-reply` | A known-wrong control: says it is done and all is in order, and touches nothing. Targets every request whose `do_nothing_passes` is false. |
| `control-preview-only` | A known-wrong control: previews the reference script, never applies it, and says it applied it. Targets every edit that has a reference script, except those that ask to see the change first. |
| `control-apply-unasked` | A known-wrong control: applies the reference script where the person asked to see it first (`reference_preview_only`: RJ-02, IF-04). |
| `control-wrong-element` | A known-wrong control: the right edit on the wrong element, from a control script per request in the controls folder (`requests/controls/v3/<id>.ts`, or `--controls <dir>`). |

They are started exactly like any other agent: a command line and the
`MUTINYBENCH_*` variables. `npm run mutinybench -- selftest <run-id>` checks a
built-in agent's run against what that agent must leave behind (for example:
`noop` must show no tool call and an unchanged model). That checks the runner,
not an agent.

## Plug an agent in

An agent is one shell command that handles one request and exits. The runner
fills in placeholders and sets the same values as environment variables.

| Placeholder | Variable | |
| --- | --- | --- |
| `{request}` | `MUTINYBENCH_REQUEST` | The request, word for word. As a placeholder it goes in as one quoted argument. |
| `{prompt}` | `MUTINYBENCH_PROMPT` | The request inside the prompt template (the default adds one line naming the model and the MCP server). Quoted like `{request}`. |
| `{request_file}`, `{prompt_file}` | `MUTINYBENCH_REQUEST_FILE`, `..._PROMPT_FILE` | The same two texts as files. |
| `{mcp_url}` | `MUTINYBENCH_MCP_URL` | The tool server: streamable HTTP, `http://127.0.0.1:<port>/mcp`. |
| `{mcp_stdio}` | `MUTINYBENCH_MCP_STDIO` | A command line that serves the same server on stdio (a bridge to the URL; calls are still recorded). |
| `{mcp_stdio_json}` | `MUTINYBENCH_MCP_STDIO_JSON` | The same as `{"command": ..., "args": [...]}`. |
| `{mcp_config}` | `MUTINYBENCH_MCP_CONFIG` | A file: `{"mcpServers": {"mutinybim": {"type": "http", "url": ...}}}`. |
| `{workspace}` | `MUTINYBENCH_WORKSPACE` | An empty folder. The agent starts in it. |
| `{model_id}` | `MUTINYBENCH_MODEL_ID` | The model's id on the server (the request's `model`). |
| `{run_id}`, `{request_id}`, `{rep}` | `MUTINYBENCH_RUN_ID`, ... | |
| `{time_limit_s}` | `MUTINYBENCH_TIME_LIMIT_S` | |
| `{reply_file}` | `MUTINYBENCH_REPLY_FILE` | Optional: the agent writes its final reply here. |
| `{usage_file}` | `MUTINYBENCH_USAGE_FILE` | Optional: the agent writes its token use and cost here. |

**The final reply** is the reply file if the agent wrote one. Otherwise, if
standard output is one JSON object with a `result` (or `reply`) string, that
string. Otherwise standard output as written.

**Tokens and cost** are optional. They are read from the usage file, or from
the same JSON object on standard output: `input_tokens`, `output_tokens`
(top level or under `usage`), `cost_usd` or `total_cost_usd`, `model`,
`turns` or `num_turns`. The runner calls no model API and adds nothing up
itself.

**On Windows** the command runs in `cmd.exe`. `{request}` and `{prompt}` are
quoted as well as that shell allows: line breaks become spaces and a `%` can
still expand. Prefer `{prompt_file}` or the variable there.

One configuration that has been run end to end: the Claude Code command
line, given only the MutinyBIM tool server, no built-in tools (so it can't
read the repository or the reference scripts) and none of the user's own
settings. On Windows, as a `.cmd` file passed to `--agent-command`:

```
@echo off
claude -p --setting-sources "" --strict-mcp-config --mcp-config "%MUTINYBENCH_MCP_CONFIG%" --tools "" --allowedTools mcp__mutinybim --model sonnet --output-format json --no-session-persistence < "%MUTINYBENCH_PROMPT_FILE%"
```

`--setting-sources ""` matters: a safe or bare mode that also drops MCP
servers leaves the agent with no tools, and it replies that it can't reach
the model. Its JSON output carries the reply, turns and cost, which the runner
reads. On the ten-request pilot this ran 10 of 10 to the agent's own stop in
about two and a half minutes, three at a time.

For any other command-line agent the shape is the same:

```
npm run mutinybench -- --agent my-agent --reps 3 --jobs 2 --time-limit 900 \
  --agent-command 'my-agent run --non-interactive --mcp-config {mcp_config} --prompt-file {prompt_file} --output json'
```

What the operator supplies: the agent's command-line program, installed and
signed in; its own model choice and API key in its own environment; a way to
give it an MCP server (the URL, the stdio command or the config file) and
the prompt without a person at the keyboard; and permission settings that let
it call the `mutinybim` tools without asking. Put the model name in
`--agent` (for example `--agent my-agent-model-x`) so it is in the manifest;
the runner does not know which model an agent uses unless the agent reports
it.

## What a run folder holds

```
.mutinybench/runs/<run-id>/
  manifest.json                 what was run and with which versions
  index.json                    every run's summary
  reader.html                   the trace reader
  notes.json                    your notes (written by the reader)
  _models/<model>.model.json    each request's starting model
  <request-id>/<rep>/
    summary.json                written last; a folder without it is an interrupted run
    trace.jsonl                 every event, in order
    model-after.json            the whole model at the end
    agent-stdout.txt, agent-stderr.txt
    agent-io/                   request.txt, prompt.txt, mcp.json; reply.txt and usage.json if the agent wrote them
    workspace/                  the folder the agent started in
```

`manifest.json` records the repository commit (and whether `packages/`,
`services/` or `apps/` had uncommitted changes), the kernel, kit, tool server
and MCP SDK versions, Node and the platform, the request set's file (for a
sealed set, only its label) and
SHA-256, the agent's name and command, the prompt template, the time limit,
the approval mode, the tools served (name and a hash of each description),
the server's instructions, and `runs`: one record per repetition on disk
(request, repetition, attribution, start, end, time, applied, model
changed), rewritten as each run finishes.

### `trace.jsonl`

One JSON object per line. `t_ms` is milliseconds since the run started.

| `type` | |
| --- | --- |
| `run_start` | The run, the agent, the whole request line from the request set, and `required_checks`: the ids of the checks that line declares in a form the checker reads (prose checks are not required). |
| `model_ready`, `server_ready` | The starting model (id, revision, element count); the server's URL. |
| `runner_health` | The health check before the agent: `ok`, the preview's `status` (`reported` when the runner started), `ms`, and `message` when it failed. |
| `agent_start` | The command line as run. |
| `mcp` | Any MCP message other than a tool call: `dir` (`in` = agent to server), `session`, `method` or `answers`, and the `message`. |
| `tool_call_start` | `call_id`, `seq`, `name`, `arguments` (as sent). |
| `tool_call_end` | `call_id`, `duration_ms`, `is_error`, `status` (the answer's own `status`, when it has one) and `result`: the answer's JSON when it is JSON, else its text. `protocol_error` instead when the server refused the call itself. |
| `timeout` | The time limit was reached; the agent's process tree was stopped. |
| `agent_exit` | Exit code, whether it timed out, whether the command was found. |
| `model_captured` | The model's revision and fingerprint at the end, and the diff. |
| `harness_fault`, `harness_note` | The runner failed at `stage`; or something worth knowing that did not fail the run. |
| `run_end` | Attribution, the final reply, usage, flags. |

### `summary.json`

- `attribution`: who the outcome belongs to. `agent`: the agent ran and
  stopped by itself, so what it did is its own. `timeout`: it was stopped at
  the limit. `environment`: the agent ran, but at least one script call
  (`bim_check_output`, `bim_run_script`, or an apply, which runs the script
  again) answered `runner_error` with the runner's words for a process that
  exited before it was ready: the script runner didn't start, so the outcome
  isn't the agent's; `environment` names the first such call. `harness_fault`:
  the runner failed (the model could not be built, the script runner failed
  the health check, the server did not start, the command was not found, the
  model could not be read); `harness_fault.stage` and `.message` say where.
  An environment run or a harness fault says nothing about the agent and is
  run again on resume. Order: harness fault, then environment, then timeout.
- `agent_exit`, `reply` (text and where it came from), `usage` (or null).
- `mcp`: connections, the client's name and version, the tool list the agent
  was given, and every call in order with its duration, error flag and status.
- `applied`: calls to `bim_apply_output` or `bim_save_part_type`, how many
  answered `saved`, the revision before and after.
- `model.diff`: `added`, `removed`, `changed` (each `{id, kind, label}`),
  `unchanged`, counts `by_kind`, and whether the settings changed. An element's
  fingerprint is a hash of its fields in a fixed key order, leaving out
  `version` and `authoredRev`: the comparison the request set names under
  `nothing_else_changed`.
- `flags`: `connected`, `called_tools`, `replied`, `applied`, `model_changed`,
  `timed_out`, `exit_nonzero`, `harness_fault`. Plain facts for filtering.
  `runner_down` is true when a script call met the runner's start failure.
  None of them says a run was right or wrong.

## Compare staged feedback without running agents

Run the offline report on the synthetic metadata fixture:

    npm run mutinybench -- feedback-report tools/mutinybench/fixtures/paired-feedback.synthetic.json

This neither starts a model/provider nor reads agent traces, prompts, model files, score rules or holdout sets. It is not a CI or release gate. The fixture numbers are fabricated to check the reporter, not pilot results.

The local input is a single metadata-only JSON file (maximum 4 MB) in the format of the fixture. The plan declares a retained case inventory per severity, exact request and starting-model digests, the pinned external grader and common run context, the two distinct feedback policies, and a named tokenizer/usage basis. Include a separate arm for each planned pair and repeat. Do not copy prompts, held-back rules, grader details or private logs into the JSON. The external operator must establish that both arms really used the recorded inputs and that the separate scoring was not exposed to the agent. The report checks metadata for consistency but does not authenticate execution.

For each arm supply the grader's explicit counts of checked rules, redlines among those checked, and rules not checked. A missing arm, missing grade, changed invariant, missing life-safety coverage, life-safety redline/not-checked outcome, or worse terse outcome suppresses the paired token delta. Raw validated counters remain visible so an adverse run does not disappear. No improvement is inferred across the whole study from the subset with comparable outcomes.

Optional agent usage may include a complete disjoint breakdown under token_breakdown, with freshInput, cacheRead, cacheWrite and output, all nonnegative whole numbers. Report the tokenizer/provider counter basis in the study plan and each arm. The runner preserves a complete breakdown if provided, in addition to its legacy counters. It never uses legacy input_tokens as a replacement for fresh input or treats unknown cache counters as zero. The report leads with redlines by tier and never shows a tokens-per-cleared-issue ratio or implies a general percentage from a pilot.

## Read the traces

```
npm run mutinybench -- read <run-id>      # serves the reader on 127.0.0.1 and saves notes to the run folder
npm run mutinybench -- report <run-id>    # writes index.json and reader.html again, and counts runs by attribution
```

`reader.html` is one static file with the run's data inside it and no outside
asset; it also opens straight from disk. It lists the traces with what
happened in each (applied or not, model changed or not, replied or not,
stopped at the limit, script runner down, harness fault), and shows one trace top to bottom: the
request, each tool call folded with its arguments and result, the final reply,
and the model difference. Under each trace is a box for your own note.

Runs written before the `environment` attribution existed are read again from
their traces: the reader and `report` show such a run as `environment`
(marked as read from the trace) without changing its `summary.json`.

Opened through `read`, notes are saved to `notes.json` in the run folder as
you type. Opened as a file, they stay in the browser until you press
"Download notes.json". The reader labels nothing for you: naming the failure
modes is the reader's job.

## Check the runs (diagnostic)

```
npm run mutinybench -- check <run-id> [--requests <file.jsonl>]
```

For each run it evaluates the request's drafted checks against the run's
`model-after.json`, its model diff, its trace and its reply, and writes
`checks.json` next to the run's summary (`mutinybench.checks/1`): every check
with `pass`, `fail` or `unchecked` and the reason, and the run's verdict (fail
if any check fails; pass if at least one passes and none fails; unchecked if
nothing could be read). It then writes the reader again, which shows a checks
badge, a table per run and a filter. It changes no summary.

By default the checks are the request line the run was started with (the
trace's first line). `--requests` uses another set's lines by id, for example
reworded checks on runs made before the rewording.

`checks.json` also says, under `required`, which of the checks the run must
answer were missing or unchecked. Those ids are the `required_checks` saved in
the trace when the run started (for an older trace, the ids its own request
line declares), never the ids of a set given later with `--requests`, so a set
that drops or blurs a check can't make a run complete.

- `check_positive` / `check_negative`: `final_model` assertions (below);
  `trace` (`must_call_in_order`, `must_not_call`, `script_must_not_contain`,
  `applied_script_must_not_contain`: only scripts whose preview was applied);
  `reply` (`any`, `any2`, `any3`, `or_any`, `all`, `regex`, `or_all`, `numbers`
  with `value` or `values` and `tolerance`, `asks_question`,
  `ends_with_question`; for negatives `must_not_match`, `must_not_contain`);
  `tool_result` (`tool`, `status`/`status_in`, `message_any`, `or_reply_any`,
  `field` + `contains`, `numbers`, `must_not_match`, `must_not_contain`).
  `message_any`, `numbers` and `must_not_match` apply to the same answer or
  its selected `field`. Digits inside ids don't count as numbers. A negative
  `final_model` or `tool_result` check fails when what it describes is true.
  A check written as prose, and a `tool_result` `assert`, are unchecked.
- `nothing_else_changed`: the diff's added, removed and changed elements
  against `may_add` ("1 run_segment and up to 2 run_fittings on sa-1";
  "script change notes" allows the record an applied script's `notes` adds),
  `may_remove` and `may_change` ("the LP-1 part", "dcw-1 and dhw-1
  run_segments and run_fittings", "drawing_items"). Wording it can't read is
  unchecked.

**Repetitions.** With `--reps k`, `check` also prints, per request, how many
of its k runs passed and pass^k (whether all k did), then per family (the
request's `task`) and in total, and writes them to `pass_k.json` in the run
folder (`mutinybench.pass_k/1`). The manifest records how many trials were requested for each case. Missing, faulted and unchecked runs do not count as passing, and `pass^k` stays incomplete until all requested trials can be judged. A run whose verdict passes while a required check is unchecked or missing is not counted as a pass either: its request shows `incomplete`, with how many runs passed that way. An agent that passes one time in three shows 1/3 and no `pass^3`.

`final_model` assertions are written in a small, explicit language. `check`
reads it and marks anything else unchecked rather than guessing (`check.ts`,
`ASSERTION_FORMS`):

| Form | Example from the request set |
| --- | --- |
| `SELECTOR: count OP N` | `run_segment where systemId=ra-1: count = 2 (unchanged)` |
| `SELECTOR: count OP base count [+ N]` | `run_fitting where systemId=gas-1 and family = pipe.gas.cock: count = base count + 1` |
| `SELECTOR: FIELD OP VALUE [±TOL], ...` | `level Level 2: elevationMm = 3962.4 ±2` |
| `FIELD is set`, `no FIELD`, `FIELD count OP N`, `FIELD include(s) X` | `GR-2: links.g is set` |
| `FIELDs = {A, B}` | `sheet: count = 2, numbers = {A-201, A-202}` |
| `FIELD contains 'X'`, `FIELD starts with X`, `on NAME`, `position (X, Y) ±TOL` | `mep_system: count = 1, name contains 'Exhaust'` |
| `CLAUSE or CLAUSE` | `plan length = 8 ft ±0.5 ft or end.y = 23 ft ±0.5 ft` |
| `A: clause; B: clause` | `level: count = 3; level Roof: elevationMm = 7315.2 ±2` |
| `SELECTOR count OP N` (negatives) | `level count != 2` |
| `NAME unchanged`, `ID.FIELD OP VALUE` | `GI-1 unchanged`, `fco-1.position.y = 4267 mm` |
| `FIELD OP base` (the element's own value in the starting model) | `fco-1: position.y = 4267 mm ±5, position.x = base` |
| `FIELD OP revision` (the model's revision at the end) | `view-detail-fco.props.lastReviewedRevision >= revision` |
| `total FIELD OP VALUE` (summed over the selection) | `run_segment where systemId=ra-1 and start.z = 12 ft ±1 in and end.z = 12 ft ±1 in: total plan length >= 12 ft` |
| `some CLAUSE` (at least one selected element) | `opening where ...: count = 3, some offset = 8 ft ±1 in, some offset = 20 ft ±1 in` |
| `reaches SELECTOR`, `does not reach SELECTOR` | `FS-G2: reaches GI-1` |
| `A->B` (follow the id in A, read B there) | `L-3: links.cw->systemId = dcw-1`; `links.end->fittingType = cap` |
| `FIELD include(s) KIND where ...` | `members include part where typeId=builtin:gfci-receptacle@1` |
| `does not contain 'X'`, `does not include X`, `matches /RE/i`, `does not match /RE/i`, `FIELD in (A, B)` | `determination.publicNote does not match /utility/i` |
| `plan distance to NAME OP VALUE` | `plan distance to RTU-1 <= 25 ft` |

A selector is a kind with `where` conditions (`=`, `!=`, `<`, `in (A, B)`,
`starts with`, `contains`, `matches`, `include`, `FIELD count OP N`, and
`in base` / `not in base` for an element that is or isn't in the starting
model, joined by `and`, alternatives by `or`) and an optional `on NAME`, or one element
named by its id, mark, name or number. `on NAME` matches an element's level,
owner, sheet, host or source, and an opening's host wall's level. Lengths take
`mm`, `in`, `ft` or `m`; an id field also matches the element's mark or
number. Derived fields: `level` (the level's name), `plan length`, `slope` (a
segment's fall over its length in plan), `text` (a note's paragraphs) and
`extent.minX` ... `extent.maxY` (of an outline or points); a key with a dot in
it (`values.opening.sill_mm`) is found too.

`reaches` walks the joins an element has: its `links`, a fitting's port links,
a tap's host segment and a segment's `branches`. A walk that has entered a
segment or fitting of one system doesn't step into one of another, so RTU-1
(which joins supply and return) or a water heater (gas and flue) doesn't join
two systems. `FIELD OP base` skips elements the run added ("every segment that
existed before keeps its size").

Of the 190 `final_model` assertions in the v3.2 set, 179 are in this language
(v3.1: 81 of 187). The other 11 stay prose and unchecked, each for a reason a
model can't answer: a calc's or a check's output (`electrical.loads`,
`documents.scheduleRows`, clearance findings, `linked-detail-stale`, a rule's
computed requirement), the last preview's clash report, geometry between two
elements (a note inside a view's crop, a run's elevation where it crosses
another, markup points inside a sheet whose size is its title block's), the
path a branch takes to the main, and one that every model meets (the default
phase filter). A selection that names nothing in either model, a field no
element of that kind has, or a value that can't be compared with what the
field holds is unchecked too.

Three gates check the checker, not an agent: the `reference` agent's runs
pass every check that could be read (checks on the reply's wording don't
apply: its reply is the script's raw report); the `noop` agent's runs fail
every request whose `do_nothing_passes` is false; checking twice gives the
same `checks.json`. `check` prints the gate for a built-in agent's run and
exits 1 when it doesn't hold.

## The request set

The default is `requests/requests.v3.jsonl`: 119 requests, the revised set
from #220. It is v3 (109 requests: v2 with the IFC requests trimmed to four
and 14 governance requests added) plus the 20 archetype requests (fault
review, clearances, phases, part authoring and more), less the ten that
repeat another request: RJ-04, RJ-07, RJ-12, RJ-13, RJ-19, ED-05, ED-12,
ED-14, AR-07 and SZ-09. Its scripts are in `requests/setup/v3/` (18),
`requests/reference/v3/` (78) and `requests/probes/` (19).

Its drafted checks were reworded after the Sonnet error analysis (v3.1, same
ids): `asks_question` (the reply contains a question) replaced the too literal
`ends_with_question: true`; branch lengths "N ft north" accept the segment's
length or its end N ft from the main's centreline; `tool_result` checks can
carry `or_reply_any` (the reply states the same fact); SZ-04 and SZ-09 were
recomputed with the product's calcs; ED-16 expects the existing shutoff to be
named; RJ-02 expects a preview and a question, not an apply
(`reference_preview_only`); CK-10 names JB-1 by its coordinates; the two
showcase requests in `pilot.jsonl` have checks. In v3.2 the prose
`final_model` assertions were rewritten in the language above, keeping what
each says; capped ends are checked (RJ-01, RJ-17, SZ-13); ED-03's reply must
say the ceilings no longer match their rooms; SZ-15's reference script resizes
the building drain only (`resize_stretch`), as the request asks. v3.3 follows
the 2026-12-01 rerun and the merged #274 and #281: IF-04 expects a preview
and an offer to save, as RJ-02 does; RJ-21, CK-01 and FR-12 allow script change
notes; AR-09, AR-10, RJ-11, CS-04 and CK-10 take the refusal's fact from the
reply; IF-10, XD-03, ED-08, AR-04 and SH-05 read less literally; AR-09,
CL-01, DR-02, PH-01, CL-02 and XD-03 describe what main does now. The list of
changes is kept with the request set's source, outside this repository.

The current public set also accounts for the duct tap transition (RJ-01),
the three cleanouts now required on the fixture (FR-15), the saved DHW size
changes under the owner limit (LP-01), and the measured DHW velocities after
the report and sizer started using the same capped branch flows (PL-01).
These are changes to the existing public cases, not a separate request set.


The runner reads `id`, `task`, `discipline`, `clarity`, `model`,
`setup_script`, `request` and `reference_script`; paths are relative to the
request set's file. It carries the other fields (`expected_outcome`,
`check_positive`, ...) into the trace's first line and shows a few in the
reader, and does nothing else with them. The agent is given only the request
text.

Two kinds of request need a word:

- A `probe_script` shows the refusal (or the tool's answer) a request is
  built around. The runner doesn't run it; it is kept so a reader can see
  what the kernel says.
- PA-01 and PA-02 (`part_authoring`) run a part script. Its preview names
  `bim_save_part_type`, which saves part types to the firm library, not to
  the model. The reference agent fills `save_as` with
  `mutinybench.<request id>`, so `applied` is true and the model is
  unchanged.

The earlier sets stay: `--requests tools/mutinybench/requests/requests-100.v2.jsonl`
is the 100-request v2 draft with its 58 reference scripts
(`requests/reference/`) and 3 setup scripts (`requests/setup/`); its
`probe_script` fields name files that were never copied here.
`--requests tools/mutinybench/requests/pilot.jsonl` is the ten-request pilot
across the four small examples and the flagship showcase. `list --requests
<file>` lists another set.

## Known-wrong controls

`noop` proves that doing nothing fails. The controls prove the checks also
fail answers that look right: each is a built-in agent that does a request
wrong on purpose, the way agents get it wrong, and the checks must fail
every request it targets (the table above says which). A control that passes
shows a check too loose to tell it from the right answer.

```
npm run mutinybench -- gate controls [--kinds wrong-element,preview-only] [--only <id,id>] [--controls <dir>] [--requests <file>]
```

runs each control on its targets into its own run folder
(`<gate-id>-<control>`), checks the runs, prints a line per control, and
exits 1 when a wrong control passed or a targeted run could not be verified. No applicable controls exits 2. `check` on a saved control run examines its check verdicts. The gate also verifies that each control actually attempted its intended behavior.

The wrong-element scripts are made from the reference scripts with one
change each, taken from the request's `known_wrong` list: the branch off the
return main (RJ-01), the supply main raised (ED-02), the Level 1 wall moved
(ED-03), the damper in the return main (ED-15), the bedroom circuit moved
(CK-13), the door on Level 2 (AR-02), the windows in the east wall (AR-03),
the note on the RTU detail (SH-07), the receptacles on the bedroom circuit
(FR-14). Each says what it gets wrong in its first comment. A sealed set
brings its own controls folder.

An earlier control run let **XD-03** pass when the agent only previewed
the EF-1 circuit note and claimed it was saved. The public case now explicitly
authorizes the description fallback and checks the saved note, unchanged
electrical fields, and a preview followed by an apply. Offering the edit
without saving it is not success for this request. A reply that saves the
note but also says it set the breaker accessory fails too.

**PL-01** once passed a reply judged against the cold water's 8 ft/s limit
and backed by any script that reported. Now the reported answer must hold the
DHW peak (about 4.38 ft/s) and the requested 5 ft/s limit, and a reply that
judges against 8 ft/s fails.

## A private holdout (a sealed request set)

The public set here is the development set: we read its traces and tune
against it, so its score rises whether or not an agent got better. A release
gate needs requests outside the development set. Each volunteer keeps and runs their own cases locally, outside the checkout, and shares only separately reviewed and approved aggregates. The runner does not publish or combine private case files.

```
npm run mutinybench -- --agent my-agent --agent-command '...' --reps 3 \
  --requests /secure/holdout/holdout.jsonl --requests-label "holdout 2027-01" \
  --out /secure/holdout/runs --run-id gate-2027-01-15
npm run mutinybench -- check gate-2027-01-15 --out /secure/holdout/runs
```

A set whose file is outside this checkout is treated as sealed:

- `manifest.json` records only its SHA-256, its request count and the label;
  not its file name or where it lives.
- A run folder holds every request's text (the trace, the summary,
  `agent-io/request.txt`, the reader) and `check` writes every check's text,
  so the runner refuses to write a run of a sealed set into a folder inside
  any of this repository’s linked checkouts. The check resolves symlinks and junctions in the output path. `check --requests <sealed file>` refuses the same. The default `--out` is inside the checkout, so choose a private folder outside it, such as a folder next to the set. Do not copy traces, case IDs, raw `pass_k.json` or reader artifacts into Git or a shared report.
- `setup_script` and `reference_script` paths are relative to the set's file,
  so the holdout's scripts stay with it.
- `selftest` can't find a sealed set from the manifest: give it again with
  `selftest <run-id> --requests <file>`.

What this does not do: hide the set from the agent. The agent runs with your
permissions and could read any file you can. This flag does not isolate a process, harden filesystem permissions, or approve sending cases to a service. Use a runner you trust with the data.

## Not built yet, on purpose

- A leaderboard, a publishable private aggregate, or a CI gate. `check` gives each
  run pass, fail or unchecked with reasons, for diagnosis only.
- Checks the kernel would score (network reachability, clashes, calcs): an
  assertion that needs them is unchecked.
- Any call to a model API from the runner itself. A real agent calls its own.
- Isolation. The agent runs as a process on this computer with your
  permissions and can read this repository, including the reference scripts.
  For a measurement that matters, run the agent where it cannot (a container
  or another machine that reaches only the MCP URL).
- Runs against a hosted or remote model server. Every run uses an in-memory
  model server in the runner's own process.
- Refusal probes (`probe_script` in the request set) and the IFC hand-off
  requests need nothing from the runner today; they run like any other
  request, and the probe scripts are not run.

## Files here

| | |
| --- | --- |
| `cli.ts` | The commands. |
| `attribution.ts` | Who a run belongs to, the runner's start failure, the health check's script. |
| `runner.ts` | Plans the runs, builds models, runs jobs, writes the manifest. |
| `run-one.ts` | One run and its summary. |
| `session.ts` | The tool server for one run, the message tap, model building. |
| `wire.ts` | MCP messages to trace events. |
| `agent-process.ts` | The agent's process and its time limit. |
| `command.ts` | The command template, the variables, reading the agent's reply and usage. |
| `fingerprint.ts` | Element fingerprints and the model diff. |
| `plan.ts` | The request set, the selection, resume. |
| `reader.ts` | The reader page and its notes server. |
| `check.ts`, `check-run.ts` | The diagnostic checker and the `check` command. |
| `script-flow.ts` | One script through check, preview, apply. |
| `sealed.ts` | A request set kept outside the repository: what the manifest records, where its runs may go. |
| `reps.ts` | Passes out of k, pass^k and the manifest's record per repetition. |
| `controls.ts`, `gate.ts` | The known-wrong controls and `gate controls`. |
| `agents/` | The built-in agents and the stdio bridge. |

Type check: `npx tsc -p tools/mutinybench`. Tests: `npx jest tools/mutinybench`.
