## What this changes

<!-- What a person using MutinyBIM will notice, in a few plain sentences. Link the issue: "Closes #123". -->

## How it works

<!-- The approach, for reviewers. Name the packages it touches. -->

## Kernel-first check

<!-- Which shared kernel concept does this build on (element, type, parameter, space, network, service, schedule, calc, lint rule, add-on point…)?
     If the kernel could not express it, say how this pull request generalises the kernel. -->

## Performance

<!-- The hot path this touches, if any, and its budget at 250k and 1M elements. Before and after numbers when it matters. "None" is a fine answer. -->

## Evidence / verification

<!-- Say which checks you ran and what `npm run check:changed` left to CI. For UI, 3D or sheet changes: paste a screenshot or short clip (light and dark). For script/MCP or calc changes: paste the script snippet or verification output. -->

## Checklist

- [ ] Tests added or updated, and they fail without this change.
- [ ] `npm run check:changed` passes, and what it left to CI is listed above.
- [ ] Built on the shared kernel: trade logic is in an add-on, no kernel gap is worked around, and quantities carry units from `@permitzip/bim-units`.
- [ ] No ratchet count or performance budget was raised.
- [ ] No client, project, building or personal data, and no secrets.
- [ ] No new dependency on closed-source or copyleft code; any new third-party notice is in `NOTICE`.
- [ ] Messages and labels are in plain words that tell a person what to do next.
- [ ] Feature PRs are wired into the Showcase project (`npm run demo`), unified with `@permitzip/bim-script` (`npm run docs`), and exercised locally against a running `bim-devserver` + local `mutinybim-mcp` server.
- [ ] If this adds or changes an engineering calculation, code rule or design default: labelled `needs licensed review`, the method or clause is cited, and a worked example is in the tests.
