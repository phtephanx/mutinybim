# Notes for coding agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: sign-off, setup, tests, the
bedrock rule and the boundary rules apply to agents exactly as to people.

## What to run

**Run `npm run check:changed` before you commit finished work, however small.**
It runs the quick checks that apply and the related tests it has time for, then
lists what it left to CI.

| When | Run | Takes |
| --- | --- | --- |
| While working | `npm run typecheck` after changing TypeScript, and the tests nearest your change: `npx jest <file or folder>` | 20 s, plus tests |
| When the change is done | Add a test that fails without it. Run `npm run check:changed`, and say in the PR what you ran and what it left to CI. | 1 to 2 min |
| Leave to CI | The full `npm test`, Docker builds and performance. They skip draft PRs. | Over an hour |

| If you change | Also |
| --- | --- |
| The script kit, an example, a command, calc, model check, pack read, add-on or tool | Run `npm run docs` (10 s) and commit what it writes. Never edit `docs/reference/`, `llms.txt` or `*.generated.ts` by hand. |
| The script kit | Run an example that uses the change: `npm run example -- <name>` (12 s) |
| Which sheets or levels the Showcase has, or their names | Run `npm run showcase:outline` and commit the result |
| A new model check | [Prove it finds the problem](CONTRIBUTING.md#add-a-check), and run `npx jest packages/bim-lint` (1 min) |

If a test you didn't touch fails, look for an open "main is failing" issue.
If the model server reports missing modules, run
`npm ci --prefix services/bim-authority`.

## Skills

- [Design Contributor](.agents/skills/design-contributor/SKILL.md): for
  building design in any discipline.
- [Kernel Lens](.agents/skills/kernel-lens/SKILL.md): before cross-package
  design, review, bug fixes or performance changes. Report the layer decision
  and planned verification before editing.
- [Feature QC](.agents/skills/feature-qc/SKILL.md): before handing off a
  feature or opening a PR. Link the actual checks and report any gates still
  open. Use disposable local models, and leave production models and unrelated
  processes untouched.

## Tools: script-first, ten at most

The script API (`packages/bim-script`) is the product. We built 159 add-on
tools that no AI can use well, so:

- Never add an MCP tool for something a script can do. Add a kit function,
  documented in `bim_script_reference` with a worked example.
  [Scripting coverage](docs/SCRIPTING-COVERAGE.md) lists the gaps.
- Keep the default list (the core pack) at ten tools or fewer. Adding one needs
  the maintainer's approval.
- Only the core server (`/mcp`) is supported. Legacy tool families are
  deprecated and opt-in. Never make "all tools" the default anywhere: plugin
  bundle, hosted app, CLI.

To write a script, copy the closest one in `packages/bim-script/examples`.
Follow `bim_check_output` → `bim_run_script` → inspect the preview → get the
person's approval → `bim_apply_output`.

## Every feature and user-facing fix PR

1. **In the Showcase (mandatory).** Show the feature or fixed capability on a
   sheet in `packages/bim-first-party/src/seed/showcase.ts` (`npm run demo`).
2. **In the script API.** Expose every user-facing capability through
   `@permitzip/bim-script`: `kit-*.ts`, `reference.ts`, `reference-entries.ts`
   and a runnable example.
3. **Verified live.** Follow the
   [local runbook](.agents/skills/feature-qc/references/mutiny-bim.md) with the
   dev server and local MCP server on a disposable Showcase. Find it with
   `bim_script_reference`, then check, preview and apply as above. Read the
   result back from a fresh client.

## Data from outside

A server reply, a file, stored JSON or a child process can hold anything. Check
it once, where it comes in. A cast checks nothing, and lint catches only some.
Data the same code just wrote needs no schema.

- Write a Zod schema beside the type: `const thing: z.ZodType<Thing> = …`. Copy
  `packages/bim-editor/src/contracts/bim/signing/schemas.ts`.
- In the editor and web client, use `readAnswer(res, schema, "load the approvals")`
  from `@permitzip/bim-editor/contracts/read-answer`. Elsewhere, use
  `schema.safeParse(value)` and say which file or request was wrong.
- Use `z.looseObject`, and plain strings for open value lists, so a newer
  server doesn't break an older page. `z.object` silently drops unlisted fields.
- Never turn a damaged file into an empty one: the next save overwrites it.
- For a whole model, check the envelope (id, revision, that the lists are
  lists), never each element.

## Screens

Use the components and `--mutiny-*` variables from `packages/bim-ui`, never your
own controls or colors, and check light and dark. Tests catch little of this, so
read [the rules](CONTRIBUTING.md#one-look-the-shared-theme-and-components) first.

## Cryptography

Read [docs/CRYPTOGRAPHY.md](docs/CRYPTOGRAPHY.md) before touching signing, key
exchange, TLS, certificates or digests. Tests catch few mistakes here.

- Never add standalone `Ed25519`, `P-256` (`ES256`), `X25519`, `secp256k1`,
  `DSA` or `RSA-2048`, even where existing code uses them. Never accept `md5`
  or `sha1`.
- Use `ML-DSA-87` signatures, and `sha384` or `sha512` digests. Enforce TLS 1.3
  with `ML-KEM-1024` or an approved hybrid. The page lists the few exceptions.
- Professional seals apply only to issued record drawings, formal calculations
  and engineering reports, never to models, commits or PRs.
