<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
  <img src="docs/images/wordmark-light.svg" alt="MUTINY" width="320">
</picture>

<h3>Open-source BIM that runs in your browser</h3>

<p>Model a building with the whole project team, print the drawings from it,<br>and let your own AI assistant help with the work.</p>

<p>
<a href="https://app.mutinybim.com"><img src="https://img.shields.io/badge/Open_the_free_app-D7E620?style=for-the-badge" alt="Open the free app"></a>
<a href="#run-it-on-your-computer"><img src="https://img.shields.io/badge/Run_it_locally-1C1E1B?style=for-the-badge" alt="Run it locally"></a>
<a href="https://docs.mutinybim.com"><img src="https://img.shields.io/badge/Read_the_docs-5C6B00?style=for-the-badge" alt="Read the docs"></a>
</p>

<p>
<a href="https://github.com/permitzip/mutinybim/stargazers"><img src="https://img.shields.io/github/stars/permitzip/mutinybim?style=flat&label=stars&color=5C6B00" alt="GitHub stars"></a>
<a href="https://github.com/permitzip/mutinybim/graphs/contributors"><img src="https://img.shields.io/github/contributors/permitzip/mutinybim?color=5C6B00" alt="Contributors"></a>
<a href="https://github.com/permitzip/mutinybim/commits/main"><img src="https://img.shields.io/github/commit-activity/w/permitzip/mutinybim?label=commits&color=5C6B00" alt="Commits per week"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-5C6B00" alt="License: Apache 2.0"></a>
</p>

<a href="https://mutinybim-site-six.vercel.app/model"><img src="docs/images/film.webp" alt="A two-storey studio building lifts apart into architecture, structure, ductwork, power and piping. Each trade settles onto its own drawing sheet, and the building comes back together." width="100%"></a>

<b><a href="https://mutinybim-site-six.vercel.app/model">Turn this building in your browser</a></b><br>
<sub>Switch the trades on and off or pull it apart. No account needed.</sub>

</div>

## What it is

MutinyBIM (Mutiny for short) is building information modeling software for
architects, engineers, contractors and owners. Several people can edit the same
model at once from a browser. Plans, sections, schedules and one-lines are
drawn from the model, so they update when it changes.

[PermitZIP](https://permitzip.com), an MEP engineering firm, maintains it and
uses it on its own projects. The code is free under the Apache 2.0 license. It
is under active development, and the [roadmap](ROADMAP.md) lists what is done
and what is next.

## What each trade gets

The sample project with one trade lit up at a time.

<table>
<tr>
<td width="33%" valign="top"><img src="docs/images/trade-architecture.webp" alt="The studio building turning, with its walls, windows, roof and furniture" width="100%"><br><b>Architecture</b><br><sub>Walls, doors, windows, floors, ceilings, roofs and stairs.</sub></td>
<td width="33%" valign="top"><img src="docs/images/trade-structural.webp" alt="Steel frame and footings lit up inside a ghosted building" width="100%"><br><b>Structural</b><br><sub>Steel and precast framing, footings, and the gravity load path.</sub></td>
<td width="33%" valign="top"><img src="docs/images/trade-civil.webp" alt="Trees, paving and buried storm, water, sewer and power lines around two ghosted buildings" width="100%"><br><b>Civil</b><br><sub>Grading, storm networks and runoff, and site utilities.</sub></td>
</tr>
<tr>
<td width="33%" valign="top"><img src="docs/images/trade-mechanical.webp" alt="Rooftop unit, ductwork and exhaust fan lit up inside a ghosted building" width="100%"><br><b>Mechanical</b><br><sub>Duct design and sizing, ventilation, hydronics, and load calculations through EnergyPlus.</sub></td>
<td width="33%" valign="top"><img src="docs/images/trade-electrical.webp" alt="Data hall busway, panels and lighting lit up inside a ghosted building, with the server racks in gray" width="100%"><br><b>Electrical</b><br><sub>Panels, circuits, feeders, fault current, one-lines and photometrics.</sub></td>
<td width="33%" valign="top"><img src="docs/images/trade-plumbing.webp" alt="Water, waste and vent piping lit up inside a ghosted building" width="100%"><br><b>Plumbing and gas</b><br><sub>Water, waste, vent and fuel gas, with sizing, risers and isometrics.</sub></td>
</tr>
</table>

There are also add-ons for fire protection systems, site constraints such as
setbacks and easements, and development pro formas. The
[repository map](docs/REPOSITORY-MAP.md) covers all of them.

## Follow one change through the app

An assistant has been asked for a standby cooling unit in Data Hall 01. The
demo opens with this request waiting for review, so you can do these steps
yourself.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/job-ask.webp" alt="Opening the review queue and picking the request for cooling unit CRAH-1B" width="100%"><br><b>1. The request arrives</b><br><sub>It sits in the review queue with a summary of what it adds and edits.</sub></td>
<td width="50%" valign="top"><img src="docs/images/job-see.webp" alt="The data hall in 3D, switching between before and after to show the new unit in green" width="100%"><br><b>2. Look at it in the model</b><br><sub>Switch between before and after to see the new unit and the one it backs up.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/job-sheet.webp" alt="Sheet M-152 with the new unit in green, and a slider wiping between the current and proposed sheet" width="100%"><br><b>3. Check it on the sheet</b><br><sub>New work is green and what it replaces is red. The other sheets it changes are listed beside it.</sub></td>
<td width="50%" valign="top"><img src="docs/images/job-approve.webp" alt="Clicking Approve and apply, and the request changing to approved" width="100%"><br><b>4. Approve it</b><br><sub>Or decline it, or send it back with a comment.</sub></td>
</tr>
<tr>
<td colspan="2" valign="top"><img src="docs/images/job-schedule.webp" alt="The equipment schedule gaining a row for CRAH-1B" width="100%"><br><b>5. The schedule has the new unit</b><br><sub>CRAH-1B is now a row on sheet M-152. Nobody typed it in.</sub></td>
</tr>
</table>

## Also in the app

<table>
<tr>
<td width="33%" valign="top"><img src="docs/images/pull-request.webp" alt="A pull request on a model with a reviewer asking about door clearance" width="100%"><br><b>Pull requests on a model</b><br><sub>Work on a branch, compare it in 2D or 3D, talk it over, and merge when the reviewers agree.</sub></td>
<td width="33%" valign="top"><img src="docs/images/sheet.webp" alt="Sheet E-101 with power plans and two panel schedules" width="100%"><br><b>Drawing sets</b><br><sub>Sheets go out as vector PDF, and the model exports to IFC 4.3.</sub></td>
<td width="33%" valign="top"><img src="docs/images/schedule.webp" alt="A Gantt schedule for the campus with the critical path marked" width="100%"><br><b>Project records</b><br><sub>Schedule, RFIs, submittals, change orders and decisions, kept with the model.</sub></td>
</tr>
</table>

## Run it on your computer

You need Git and [Node.js](https://nodejs.org/) 22.13 or newer. The demo needs no
database, Docker, account or keys.

```bash
git clone https://github.com/permitzip/mutinybim.git
cd mutinybim
npm ci
npm run demo
```

Open <http://127.0.0.1:3095/m/showcase-demo?view=plan>. The first start
takes about a minute. The demo
keeps its model in memory, so your edits are gone when you stop it.

To start a separate project that saves edits in Postgres, stop the demo with
Ctrl+C to free port 3095. Then run Docker Compose from the repository root.

```bash
docker compose up --build
```

Open <http://localhost:3095/m/demo?view=plan>.

[Run MutinyBIM on your computer](docs/RUNNING-LOCALLY.md) covers the smaller
demos, sign-in, the other commands and how to change ports. You can also
download a tagged version from [Releases](https://github.com/permitzip/mutinybim/releases).

## Use it with Claude, ChatGPT or Cursor

Add this address to your assistant as a custom connector (an MCP server), then
sign in with your Mutiny account:

```text
https://app.mutinybim.com/mcp
```

In Claude Code:

```bash
claude mcp add --transport http mutinybim https://app.mutinybim.com/mcp
```

Then ask for something, for example:

> Put a 10 ton rooftop unit on the roof, duct it down into the two classrooms,
> and add a mechanical plan with the ducts tagged.

The assistant writes a short script and shows you a preview. The model changes
after you approve it. The assistant can only open models you can open, and you
use your own AI account.

There are more than 250 [example scripts](packages/bim-script/examples) to
start from. This one builds that rooftop unit:

```bash
npm run example -- rooftop-unit
```

Setup for each assistant: [Connect Claude or another assistant](docs/guide/connect-claude.md).
To run the tool server yourself: [Connect an AI assistant](docs/CONNECT-AN-AGENT.md).

## How it is built

Mutiny is written in TypeScript. A shared kernel handles elements, units,
connected networks, sheets and commits. Trade add-ons provide specialized
parts, calculations and checks through a
[versioned contract](docs/ADD-ON-CONTRACT.md), and tests enforce that boundary.

Edits are sent as commands such as `route_run` or `create_level`. Your browser
previews the command, then the server runs it again on the current model,
checks for conflicts and saves it. Assistants send the same commands and go
through the same checks. CI holds [performance budgets](docs/PERFORMANCE.md) on
models with 250,000 elements.

| To learn about | Read |
| --- | --- |
| The layers and how an edit travels | [Architecture](docs/ARCHITECTURE.md) |
| The packages and what they do | [Repository map](docs/REPOSITORY-MAP.md) |
| Writing scripts | [Scripting](docs/SCRIPTING.md) |
| Adding a trade or a firm's own tools | [Your first add-on](docs/YOUR-FIRST-ADD-ON.md) |
| Everything else | [Docs index](docs/README.md) |

## Contributing

Engineers, architects, contractors and developers are all welcome, and you
don't need to write code to help. You can report what is wrong or missing for
your trade, or review a calculation if you are licensed in that discipline.

- Ask a question or share an idea in [Discussions](https://github.com/permitzip/mutinybim/discussions).
- Pick up a [good first issue](https://github.com/permitzip/mutinybim/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
- Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request. Commits need a sign-off (`git commit -s`), and there is no other paperwork.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md). [GOVERNANCE.md](GOVERNANCE.md) explains how decisions are made.

<a href="https://github.com/permitzip/mutinybim/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=permitzip/mutinybim" alt="People who have contributed to MutinyBIM">
</a>

## Engineering disclaimer

MutinyBIM is software, not engineering judgment. Built-in values and formulas
are labelled where they need checking for permit work, and licensed tables
(such as fitting loss databases) are not bundled. A licensed professional is
responsible for any design that relies on it.

## License and trademarks

Code is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE)
for third-party notices.

"MUTINY" is a trademark of Archingen, PLC (d/b/a PermitZIP). "Mutiny" and
"MutinyBIM" as used for this software, and the MUTINY logo, icon and
illustration, are also trademarks of Archingen, PLC, which controls their
use. The Apache-2.0 license does not grant trademark rights. See
[TRADEMARKS.md](TRADEMARKS.md).

Copyright 2026 PermitZIP.

<div align="center">
<img src="docs/images/ship.webp" alt="Woodcut of two sailors throwing a lime crate off a ship. It breaks open in the water and a building rises out of it." width="460">
</div>
