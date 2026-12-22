# Notes for coding agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: sign-off, setup, tests and the
bedrock rule apply to agents exactly as to people.

After changing TypeScript, run `npm run typecheck` (see
[Test](CONTRIBUTING.md#test)). It checks everything and is quick enough to run
after every change. If the model server reports missing modules, run
`npm ci --prefix services/bim-authority`.

## Developer workflows

For building design in any discipline, use
[Design Contributor](.agents/skills/design-contributor/SKILL.md) to keep
modeling while isolating reproducible tool gaps.

Use [Kernel Lens](.agents/skills/kernel-lens/SKILL.md) before cross-package
design, review, bug fixes or performance changes. Report the layer decision
and planned verification before editing. Consult the
[MutinyBIM layer guide](.agents/skills/kernel-lens/references/mutiny-os.md).

Use [Feature QC](.agents/skills/feature-qc/SKILL.md) and its
[local runbook](.agents/skills/feature-qc/references/mutiny-bim.md)
before handing off a feature or opening a PR. Link the actual checks in
the [evidence template](.agents/skills/feature-qc/references/evidence.md).
Keep earlier results distinct from checks on the current commit. Report
any gates still open.

In Codex CLI or the IDE, type `$design-contributor`, `$kernel-lens` or
`$feature-qc` from this checkout. In a browser, mention an installed skill
with `@` or ask the agent to read the linked file directly. Repository files
alone do not install a personal browser skill. Use disposable local models for QC.
Keep production models and unrelated processes untouched.

**Start here:** the example scripts in `packages/bim-script/examples`
(`bim_script_reference({ example: "<name>" })` serves them). Copy the closest
example. Follow `bim_check_output` → `bim_run_script` → inspect preview →
approved `bim_apply_output` for edits. For a quick example run use
`npm run example -- <name>`. `packages/bim-mcp/__tests__/examples-run.test.ts`
runs them all. Keep it green when you change the kit. For live proof,
exercise the feature through the local development MCP server.

## Tools: script-first, ten at most

The script API is the product. AI writes code: an agent acts on a model by
writing a script with the kit (`packages/bim-script`), checking it, previewing
it and applying it after the person approves. The tools only run, check and
apply scripts, plus a few reads.

- The default tool list (the core pack) is at most 10 tools.
- New capabilities go into the script API and `bim_script_reference`, with a
  worked example, never as new default tools.
- **All non-core MCP servers and legacy tool families are deprecated in favor
  of `@permitzip/bim-script`.** Only the core MCP server (`/mcp`) is supported
  going forward; legacy families remain opt-in only for backwards
  compatibility (`--packs <family,…>`, `/packs/<family>/mcp`, or
  `bim_enable_pack`).
- Never make "all tools" the default anywhere: plugin bundle, hosted app, CLI.
- Never add a tool to the core pack without the maintainer's approval.
  `packages/bim-mcp/__tests__/core-tool-budget.test.ts` enforces the limit.
- What a script does of each add-on tool, and what is still missing:
  `docs/SCRIPTING-COVERAGE.md`. Close a gap in the kit, not with a tool.
- `docs/reference/` and `llms.txt` are generated from the code. After a change
  to the kit, a command, a calc, a pack read, an add-on or a tool, run
  `npm run docs` and commit the result; never edit them by hand.

### Why

Nov 7, 2026: we spent several thousand dollars building 159 add-on MCP tools
that no AI can use well. Models get confused by long tool lists. AI writes
code: the script API is the product. Stop building new MCP tools for features.
Build script API functions, documented in `bim_script_reference` with a worked
example.

### Forbidden

- A new MCP tool for a feature a script can do.
- Making "all tools" the default anywhere.
- Growing the core pack past 10 tools.

## Every feature & user-facing fix PR: Showcase + Script API + Live Dev MCP Verification

Every feature or user-facing fix pull request in MutinyBIM must ship as one cohesive vertical slice — **every capability must live on the Showcase product demo and be unified with the scripting API**:

1. **In the Showcase project (mandatory):** Demonstrate the feature or fixed capability live on a Showcase sheet in `packages/bim-first-party/src/seed/showcase.ts` (served by `npm run demo`) so anyone reviewing the product demo on localhost sees it working immediately. After adding, renaming or removing a Showcase sheet or level, run `npm run showcase:outline` and commit the regenerated `showcase-outline.generated.ts`: hosts draw the sample starter card from it instead of building the Showcase in a request, and `showcase-outline.test.ts` fails while it is stale.
2. **Unified with `@permitzip/bim-script`:** Expose every user-facing capability through `@permitzip/bim-script` (`kit-*.ts`, `reference.ts`, `reference-entries.ts`, runnable examples under `packages/bim-script/examples/`, and regenerated `docs/reference/` + `llms.txt` via `npm run docs`), keeping the core MCP pack at ≤ 10 tools.
3. **Verified live via dev server + live dev MCP:** Follow the [local runbook](.agents/skills/feature-qc/references/mutiny-bim.md) on disposable Showcase. Search `bim_script_reference`, check the script with `bim_check_output`, inspect the `bim_run_script` preview, then use `bim_apply_output` only with the required approval. Read back independently from a fresh client.

## Data from outside

A server reply, a file, stored JSON or a child process can hold anything.
Check it once, where it comes in, before giving it a type. A cast such as
`body as Thing` checks nothing, and neither does a generic `readJson<Thing>()`
that casts inside.

- Write a Zod schema beside the type (`const thing: z.ZodType<Thing> = …`), so
  the compiler tells you when a required field of the type changes.
- In the editor and web client, read a reply with
  `readAnswer(res, schema, "load the approvals")` from
  `@permitzip/bim-editor/contracts/read-answer`. Everywhere else, use
  `schema.safeParse(value)` and say which file or request was wrong. Copy
  `contracts/bim/signing/schemas.ts`.
- Use `z.looseObject`, and plain strings for open value lists, so a newer
  server doesn't break an older page. `z.object` silently drops the fields it
  doesn't list.
- Never turn a damaged file into an empty one: the next save overwrites it.
- For a whole model, check the envelope (id, revision, that the lists are
  lists), never each element.

Data the same code just wrote needs no schema. The lint rule
`permitzip-mutinybim-data/no-unchecked-json` reports the casts.

## Every screen uses the shared theme and components

MutinyBIM has one look, defined once in `packages/bim-ui`:

- **Theme**: the `--mutiny-*` CSS variables (colors, fonts, radius) from
  `mutinyDefaultTheme` and `mutinyDarkTheme`. React screens get them from
  `MutinyThemeProvider`; server-rendered pages get the same variables from
  `themeStyleSheet()`. Light, dark and the computer's setting all come from
  there.
- **Components**: `Button`, `Badge`, `Alert`, `Empty`, `Separator`,
  `Spinner`, `Switch`, `Tooltip`, `ToggleGroup`, `ThemeToggle`, `Card`, `Input`,
  `Textarea`, `NativeSelect`, `Label`, `Field` and the brand marks, exported
  from `@permitzip/bim-ui`.

Rules for every screen, in the editor and in every app under `apps/`:

1. Draw controls with those components. Do not hand-roll a button, input,
   card, badge or alert.
2. Take every color, font and radius from a `--mutiny-*` variable. No hex
   colors, no inline `style` colors and no one-off stylesheets that pick their
   own palette. Layout utilities (flex, grid, gap, width) are fine.
3. Check the screen in light and in dark before you finish.
4. If a screen needs a primitive bim-ui lacks, add it to
   `packages/bim-ui/src/ui/` (colors from `--mutiny-*` only) in the same
   change, then use it. Never style a local copy instead.
5. Printed sheets and issued PDFs are the exception: paper stays black on
   white and never reads the theme.

## Post-Quantum Cryptography (PQC) — urgent policy (Dec 2026)

Aligned with **NSA Cybersecurity Advisory PP-26-4956** (*Immediate Actions to
Push Toward Post-Quantum*, Dec. 2026 Ver. 1.0, EO 14412) and **CNSS Policy 15
(CNSA 2.0 / CNSA 1.0)**, algorithms approved in neither CNSA 2.0 nor CNSA 1.0
(`P-256` / `ES256`, `Ed25519` / `EdDSA`, `X25519`, `DSA`, `RSA-2048`) are
**forbidden for new work**. See [`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md)
for the full inventory and migration plan.

- **No unapproved classical primitives:** Never introduce new standalone
  `Ed25519` (`EdDSA`), `P-256` (`ES256`), `X25519`, `secp256k1`, `DSA`, or
  `RSA-2048` signing, verification, or key-exchange paths.
- **Digital signatures (issued record drawings, formal calculations,
  engineering reports, add-on packages, and key-log checkpoints):** Target
  **CNSA 2.0 / NIST FIPS 204 `ML-DSA-87`** (plus NIST SP 800-208 `LMS`/`XMSS`
  for software/firmware signing, or `SLH-DSA`). Where browser/CA hardware cannot
  yet emit pure PQC, use **CNSA 1.0 interim fallback (`P-384` / `ES384` or
  `RSA-3072+`)** paired with server-side `ML-DSA-87` counter-signing.
  `SignatureEnvelope` (`packages/bim-kernel/src/authorship/envelope.ts`)
  already supports open algorithm IDs and 64 KB signatures.
- **PKI / CA roots & TLS 1.3 transport (PP-26-4956 Steps 2–3):** Enforce
  **TLS 1.3** with **FIPS 203 `ML-KEM-1024`** or **IETF RFC 10024** PQ/T hybrid
  key exchange (`SecP384r1MLKEM1024` / `X25519MLKEM768`), and verify
  **`RSA 3K` (≥ 3072-bit) or `P-384`** as the minimum base root size when
  standing up or engaging providers on PQC CAs.
- **Content digests / immutable pinning:** Keep digests algorithm-agile
  (`<alg>:<hex>` via `CONTENT_DIGEST_RE` / `parseDigest`). Prefer **`sha384` /
  `sha512`** (CNSA 2.0 Table I) alongside `sha256` legacy read compatibility;
  never accept `md5` or `sha1`.
- **Scope clarity:** Professional Engineer (PE) signing and sealing apply
  strictly to **issued record drawings, formal calculations, and engineering
  reports** — never to live/editable BIM models (engineers do not seal working
  models in practice) and never to Git commits or PRs (Git `Signed-off-by` is
  only the Apache-2.0 DCO contributor attestation). Model-level authorship and
  provenance records are internal design-history attribution only.
