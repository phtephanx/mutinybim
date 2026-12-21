# Contributing to MutinyBIM

Thank you for helping. MutinyBIM is built by software people and by licensed
professionals in every building trade. You do not need to be both.

This guide covers sign-off, setup, tests, the rules every change follows, how
issues are claimed, and how pull requests are reviewed.

## Skills for contributors

Read these guides directly or use them with a coding agent in this checkout.

- [Design Contributor](.agents/skills/design-contributor/SKILL.md) helps you
  keep modeling while a contributor investigates a reproducible tool gap.
  Delegation and opening draft PRs each require user authorization.
- [Kernel Lens](.agents/skills/kernel-lens/SKILL.md) helps you decide where
  a rule belongs before you write code. Start with the
  [MutinyBIM layer guide](.agents/skills/kernel-lens/references/mutiny-os.md).
- [Feature QC](.agents/skills/feature-qc/SKILL.md) walks you through
  [local MCP, Showcase and editor checks](.agents/skills/feature-qc/references/mutiny-bim.md).
  Use the [evidence template](.agents/skills/feature-qc/references/evidence.md)
  to link what you actually tested on the reviewed commit.

In Codex CLI or the IDE, invoke `$design-contributor`, `$kernel-lens` or
`$feature-qc`. Other clients can read the linked files without a plugin.

[MutinyBIM Review](plugins/mutinybim-review/plugin.json) loads these
guides from a single commit on main at the start of a task.
The plugin adds no model connection. Only the entry points are packaged.
Build the archive from a reviewed commit with the following command.

```sh
git archive --format=zip -o mutinybim-review.zip HEAD:plugins/mutinybim-review
```

## Sign your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org)
(DCO) instead of a contributor license agreement. Every commit must carry a
`Signed-off-by` line with your real name and an email you can be reached at:

```text
Signed-off-by: Your Name <you@example.com>
```

Git adds it for you:

```bash
git commit -s -m "fix(sheets): keep title block text inside its box"
```

By signing off you certify, in short, that:

1. you wrote the change, or have the right to submit it under the project's
   open-source license;
2. if it is based on earlier work, that work is under a compatible open-source
   license and you have the right to submit it with your changes;
3. or someone who can certify (1) or (2) gave it to you and you have not
   changed it; and
4. you understand the contribution and your sign-off are public and kept
   permanently.

Read the full text at <https://developercertificate.org>. A check on every
pull request fails if a commit is not signed off. To fix the last commit, run
`git commit --amend -s`. To fix several, run `git rebase --signoff main` and
force-push your branch.

Contributions are licensed under the Apache License 2.0, the same as the
project.

## Set up

You need Node 22 or newer and Git.

```bash
git clone https://github.com/permitzip/mutinybim.git
cd mutinybim
npm install
npm run demo             # default Arch + MEP showcase editor at http://localhost:3095
npm run demo:arch        # architecture-only 2-story pavilion showcase
npm run demo:electrical  # commercial electrical power, lighting, controls & one-line showcase
npm run demo:enlarged    # enlarged plans, sections & elevations callout showcase
npm run demo:mechanical  # legacy mechanical duct fixture (f-a-demo)
```

The demo keeps the model in memory. It needs no database, no Docker and no
accounts or keys. To work against the real model server and its Postgres
store, run `docker compose up --build` instead (see the README).

## Test

```bash
npm test               # unit tests (Jest)
npm run typecheck      # TypeScript for packages
npm run typecheck:web  # Web server, client and tests
npm run typecheck:fast # Packages, web and model server with TypeScript 7
npm run lint           # TypeScript, React Hooks, boundaries and licenses
```

Run `npm run check:quality` for the lint and TypeScript checks together.
Fetch `origin/main` first. Local checks compare with the common ancestor of
your branch and `origin/main`. CI uses the base of the PR or merge group.
Run `npm run typecheck:authority` separately for the model server.

While you work, run `npm run typecheck:fast`. It checks all three projects with
TypeScript 7, much faster than the TypeScript 5.9 checks, and stops at the
first project with errors. Run `npm ci` in `services/bim-authority` once first,
or that project reports missing modules. CI runs the fast check too.
TypeScript 5.9 remains the authoritative check, so run the commands above
before you open a pull request.

Mark class members that override a base member with `override`. In product
TypeScript, use `unknown` for untyped inputs and narrow them before use.
ESLint checks hook order and dependencies in TSX files and in TypeScript
files in the UI packages and web client.

Narrow nullable values before use. Check replies, files and parsed JSON with a
schema before treating them as a domain type (see "Data from outside" in
[AGENTS.md](AGENTS.md)) and avoid double casts through `unknown`. ESLint records existing
exceptions in `eslint-suppressions.json` by file and rule. The two cast checks
share one count. New paths start at zero, including renamed files.
When you remove a violation, run
`npx eslint packages services apps --prune-suppressions` and commit the
decrease. CI rejects increases even if you regenerate the file. Only the pull
request that adds a rule to `eslint.config.mjs` can record counts for it.

Run one package's tests while you work, for example:

```bash
npx jest packages/bim-pack-civil
```

CI runs the same checks on every pull request. It uses no secrets and calls no
AI model. A pull request that touches the kernel, sync, viewers, editor or
model server also runs the **Perf gate** (`npm run perf:bim:ci` and
`npm run perf:suites`; see [docs/PERFORMANCE.md](docs/PERFORMANCE.md)), and
every pull request runs the **proof-pack** check on its commits.
The merge queue runs the same required checks again on the squashed commit
it would land. Because the squash folds a pull request into one commit, a
change that touches both the kernel and a proof pack's code lands the kernel
change in its own pull request first.

Model server tests that need Postgres run against a throwaway local database.
See `services/bim-authority/README.md`.

### Check the script reference and tool budgets

Run `npm run reference:budget` on your branch. The full response to
`bim_script_reference({})` must stay below 7,000 characters. The ten core tools
together must fit in 4,300 estimated tokens (serialized characters divided by
four, rounded up). The report shows which hints and titles fit, the largest
sections, and each tool's description and schema sizes in characters.
The report also measures the opt-in guide and listing. To use that mode,
start the MCP server with `MUTINYBIM_REFERENCE_INDEX=programmable` and call
`bim_script_reference({})`. For example, pass
`{ discover: "kit => kit.list('routes.').names.slice(0, 5).map(n => [n, kit.signature(n)])" }`
to read five signatures in one call. Discovery reads only the kit catalog.
Each query gets 16 reads, 2.5 seconds after runner startup and 128 MB of V8
old space. Use plain arrays. Binary buffers are unavailable because their
storage falls outside that heap limit. Repeat the query with
`offset` set to `next_offset` to fetch another 6,000-character page.

Use `npm run --silent reference:budget -- --json` for machine-readable output.
The report only reads the current checkout. The cap tests enforce the limits.

Changes that fit separately can overflow together. From a clean working tree,
run `git fetch origin`, then `git merge --no-commit --no-ff origin/main`.
Run the report again on the combined result. If a merge is in progress, run
`git merge --abort` to return to your branch.

## The bedrock rule: build on the kernel, never beside it

MutinyBIM serves every trade from one shared kernel. Every change follows
these rules.

- **Find the general idea first.** Before you add something for one trade, ask
  what shared concept sits under it. Schedules, tags, loads, connections,
  systems, sizing, checks and units are shared. An electrical panel, a gas
  load and a plumbing fixture are instances of them. Build the shared concept
  once, then express the trade as configuration, catalog data or an add-on.
- **Trade logic goes in add-ons.** The kernel names no trade. Add-ons plug into
  versioned extension points through `@permitzip/bim-pack`. An add-on never
  reaches into kernel internals, and the kernel never imports an add-on.
- **If the kernel cannot support it, fix the kernel.** Generalize the shared
  concept in the same pull request, then build the trade on top. Do not work
  around a gap in an add-on or a tool. Label the issue `kernel gap`.
- **Typed units everywhere.** Quantities carry a unit kind from
  `@permitzip/bim-units`. No bare numbers cross a package boundary.
- **Performance is a feature.** Name the hot path your change touches and its
  budget at 250,000 and 1,000,000 elements. Use incremental updates and
  indexed reads. No full-model scans on hot paths. Measure before and after.
  Never raise a budget to get a green build.
- **Ratchets only go down.** Some tests keep counts: trade words in the
  kernel, import cycles, layer violations. A count may fall. It may never
  rise. When yours falls, lower the baseline in the same pull request.
- **Open value lists.** Stored ids stay open strings: readers keep values they
  do not know, writers are strict. A newer server must never break an older
  browser.

## Boundary rules

- **Licenses.** Every package carries a `LICENSE` file and
  `"license": "Apache-2.0"` in its `package.json`. Lint enforces this.
- **Dependencies.** Do not add a dependency on closed-source code or on
  copyleft code (GPL, AGPL, LGPL and similar). File-level copyleft such as
  MPL-2.0 is allowed only as an unmodified dependency, and it must be listed
  in `NOTICE`. Add any new third-party notice to `NOTICE` in the same pull
  request.
- **No copied text.** Do not paste code, tables or text from standards,
  manufacturer catalogs or other software unless its license allows it and
  you say where it came from. Write formulas and citations in your own words.
- **No client data.** Never commit a real project, client, address, drawing or
  model. Use synthetic buildings ("Sample Warehouse", `demo-site`). Exception:
  benchmarks under `benchmarks/` may use public-tender buildings under an open
  data license, with the public source linked, no copied tender sheets, and a
  "not for construction / not an as-built record" notice.
- **No secrets.** Never commit keys, tokens or passwords. Secret scanning runs
  on every push.

## One look: the shared theme and components

Every screen, in the editor and in every app under `apps/`, is drawn with the
components and theme in `packages/bim-ui`: `Button`, `Card`, `Input`,
`Badge`, `Alert` and the rest, colored only by the `--mutiny-*` theme
variables (light, dark and the computer's setting). No hand-rolled controls,
no hex colors or inline color styles, no stylesheet with its own palette. If
a screen needs a primitive bim-ui lacks, add it to bim-ui in the same pull
request. Check light and dark before review. Printed sheets stay black on
white. Details for coding agents: [AGENTS.md](AGENTS.md).

## Engineering calculations get a courtesy licensed review

A change that adds or changes an engineering calculation, a code rule, a
sizing method or a design default gets the `needs licensed review` label.
The label invites a licensed professional in that discipline to look it over
and give input before it merges. The invitation is not a gate: a maintainer
decides when the pull request can proceed, with or without a response, and
gives the reviewer a fair chance to answer first. It is a courtesy technical
review:

- it is not a seal, a stamp, a certification or a sign-off;
- nobody who reviews takes on professional responsibility for the code, a
  model, or any project that uses it;
- the change rests on its cited sources and its tests, not on who reviewed it.

Sealing applies only to issued record drawings, formal calculations and
engineering reports, never to code, models or pull requests (see
[AGENTS.md](AGENTS.md)). Every calculation must:

- name the method or code clause it rests on;
- carry units on every input and output;
- label built-in values that need checking for permit work;
- include a worked example in its tests.

## Pull requests

1. Open an issue first for anything larger than a small fix, so we can agree
   on the shape. For kernel changes this saves a lot of rework. To work on an
   existing issue, comment `/claim` on it (see [Claiming an issue](#claiming-an-issue)).
2. Keep pull requests small and focused. One idea per pull request.
3. **Open pull request limit:** The default is **3 ready for review**, **3 drafts**
   and **5 total** per contributor. **Founding Contributors** can have **12 ready
   for review**, **12 drafts** and **20 total** each. Their eligible pull requests
   appear first in the daily GitHub and Discord review lists, oldest first within
   each group. Maintainers manage membership in `limits.extended.logins` in
   [PR governance](.github/pr-governance.json). Adding someone there grants
   queue capacity and review priority only.
   Both sets of limits exclude drafts opened before 7 December
   2026 at 00:00 UTC while they remain drafts. Maintainers and bots are exempt.
   Queue limits do not change review or merge permissions. Keep speculative or
   stacked work-in-progress branches on your fork until earlier pull requests land.
   New pull requests opened above this limit are closed automatically with a note
   so the review queue stays manageable.
4. Fill in the pull request template, including screenshots/clips for UI/3D/sheet
   changes or verification output for script/calculation changes.
5. Before marking a pull request **Ready for review**, make sure:
   - every commit is signed off (`git commit -s`);
   - local checks pass (`npm run typecheck`, `npm run typecheck:web`, `npm test`, `npm run lint`);
   - you added or updated tests that fail without your change;
   - you named any performance budget your change touches;
   - feature pull requests wire the capability into the Showcase project (`npm run demo`; after adding or renaming a Showcase sheet or level, `npm run showcase:outline`), unify it with `@permitzip/bim-script` (`npm run docs`), and exercise the script API against a locally running `bim-devserver` and local `mutinybim-mcp` server to verify end-to-end behavior.

   A useful regression test proves the bug and guards against false positives. The missing-wall-base tests in `packages/bim-lint/__tests__/wall-junctions.test.ts` (in the `describe` block "explicit wall base attachments in default lint (#561)") are one example: they build a wall on Level 2 with an explicit slab support (`baseSurface: { to: "floor", elementId: "slab" }`), next to a wall whose base is selected automatically. The control assertion expects no findings at all, so automatic base selection and a valid cross-storey target stay clear:

   ```ts
   const m = buildBase();
   expect(check(m.head)).toEqual([]);
   ```

   Then the test deletes the explicit support and expects exactly one warning on that wall, at the wall start, without the wall itself moving:

   ```ts
   m.ok({ type: "delete_elements", ids: ["slab"], policy: "disconnect" });
   expect(check(m.head)).toEqual([
     expect.objectContaining({
       rule: "wall-junction-base-target",
       severity: "warning",
       elementIds: ["slab", "wall"],
     }),
   ]);
   ```

   Run just that file while you work:

   ```bash
   npx jest --runInBand packages/bim-lint/__tests__/wall-junctions.test.ts
   ```

   (Abbreviated from the tests in that file; the full version also asserts the wall element itself is unchanged after the delete, and the finding's position.)
   Note: fast DCO and proof-pack checks run on drafts, while heavy CI jobs
   (unit tests, Docker builds, perf gate) run automatically once a pull request
   is marked **Ready for review**.
6. **Two-stage review:** Once CI is green on a ready pull request, a trusted
   reviewer, domain owner, or discipline lead reviews it (see
   [GOVERNANCE.md](GOVERNANCE.md) and `.github/pr-governance.json`). Their
   approval moves the pull request to `ready-to-merge` for final maintainer
   review and merge (or direct peer merge for scoped benchmark domains owned in
   `.github/CODEOWNERS`).
   Note on fork pull requests: GitHub runs `pull_request_review` with a
   read-only token on PRs from forks, so `needs-review` may not flip to
   `ready-to-merge` immediately after you submit an approval. Check that your
   review appears on the PR, covers the latest commit, and CI is green — the
   label syncs on the next sweep (or immediately if an eligible reviewer
   comments `/ready`). Do not submit a duplicate review just to change the
   label.
7. **Stale pull requests:** Pull requests with no activity for 7 days receive a
   check-in notice and the `stale` label. Draft pull requests close 7 days after
   that notice (14 days total idle); ready pull requests close 23 days after that
   notice (30 days total idle). Pull requests labelled `ready-to-merge`,
   `needs licensed review`, or `keep-open` are exempt.
8. Maintainers merge. We use squash merges and keep a linear history. The
   one exception is the proof rule: a commit that changes the Civil add-on's
   code changes nothing in `packages/bim-kernel`. Put a kernel change the
   add-on needs in its own pull request first (or its own earlier commit,
   merged with a rebase rather than a squash).

## Labels

| Label | Meaning |
| --- | --- |
| `good first issue` | A well-scoped starting task. |
| `help wanted` | We would welcome a contributor here. |
| `claimed` | Someone is working on this. Comment `/claim` to take an open issue. |
| `needs check-in` | A claimed issue is waiting on a progress update. |
| `needs-review` | Ready-for-review pull request waiting on a reviewer. |
| `changes-requested` | Reviewer requested changes; waiting on the author. |
| `ready-to-merge` | CI green and reviewer approved; waiting on final maintainer merge. |
| `wip-limit` | Author is above the per-contributor open pull request limit. |
| `stale` | Pull request has had no recent activity and will close unless updated. |
| `keep-open` | Exempts a pull request from automated stale sweeps. |
| `needs licensed review` | Invites a courtesy review from a licensed professional in the discipline. Not a seal or a sign-off. |
| `kernel gap` | Must be fixed in the shared kernel, not worked around in an add-on. |
| `discipline: architecture` · `structural` · `civil` · `fire protection` · `mechanical` · `electrical` · `plumbing` | Which trade it serves. |
| `area: kernel` · `add-on` · `scripting` · `sheets` · `viewer` · `model-server` · `docs` · `perf` · `benchmarks` | Which part of the code it touches. |

## Claiming an issue

You do not need to be added to this repository to work on an issue. Fork the
repo, open a pull request, and mention the issue (`Closes #123`).

If you want the issue assigned to you so other people know it is in progress:

1. Leave a comment that includes `/claim` or `/take` as its own word (for
   example `/claim I'll take this`, `happy to /take this`, or `I can do it
   /claim`). A GitHub Action will assign you and add the `claimed` label. A
   bare `take` (the whole comment, nothing else) also works; in longer prose
   it is ignored so "take a look" does not claim. Commands inside code
   spans, fenced code blocks or quoted reply lines (`> …`) are ignored, and
   a path like `foo/claims` does not count. If a comment has both a claim
   and a release (`/unclaim` / `/release`), the bot asks you to clarify and
   does nothing.
2. Open a draft pull request within a week, or comment with a short check-in
   (what you have done and when you expect a PR).
3. If a week passes with no check-in and no open pull request linked to the
   issue, a bot comments to ask how it is going and adds `needs check-in`.
   Three days after that, if there is still no check-in or linked PR, the bot
   unassigns you and opens the issue again.

Please claim at most two issues at a time. If you cannot continue, comment
`/unclaim` (or `/release`) so someone else can take it — those commands may
also appear anywhere in the comment, with the same code/quote rules.

An issue that already has an assignee stays with that person unless they
unclaim it or a maintainer reassigns it. Maintainers may assign or unassign
at any time.

A `/claim` comment is enough for GitHub to allow the assignment even if you
are not a collaborator. Being assigned does not grant write access; you still
work from a fork.

## Docs

Two kinds, kept apart:

- **Written by hand:** the guides in `docs/`. Edit them like any other file.
- **Generated from the code:** the reference in `docs/reference/` and
  `llms.txt` (the script kit, edit commands, calcs, pack reads, add-ons and
  tool server tools). Never edit these by hand. Change the code they read,
  then run `npm run docs` and commit the result. The `docs-current` test fails
  when they are stale.

`tools/docs-site` builds the docs site from both (`npm install && npm run
build` in that folder). It has its own dependencies and lockfile, apart from
the engine's.

## Writing style

Error messages, labels and docs speak to the person using the software. Say
what happened and what to do next, in plain words. "Leg 3 is 0.5 ft long, but
the elbow there needs 1.2 ft" is better than "invalid geometry".

## Questions

Open a discussion or an issue.
