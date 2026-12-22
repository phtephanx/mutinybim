# MutinyBIM web app

The hosted MutinyBIM app: free accounts, a person's saved models (and the
ones shared with them), the full
Building Model editor in the browser, the model server those models sync
through, bring-your-own-AI settings, and the tool server outside assistants
(Claude, ChatGPT, Grok, Cursor) reach over the internet at `/mcp`.

It is one Node process with no framework: accounts live in a SQLite file
(`node:sqlite`), each model (Main and its history, every branch with its own
edits, every saved version) is kept as one file next to it, and models are
served in the same process through the sync protocol the model server speaks.
Every page is drawn with the MutinyBIM primitives and theme the editor uses
(`packages/bim-ui`), light, dark or the computer's setting.

```bash
npm ci
npm run web          # http://127.0.0.1:3100
```

Sign up with any email and password, make a model, open it. Make a second
account in a private window and share the model with it to edit together.

## What it does

| Page | What a person does there |
| --- | --- |
| `/` | Reads what this is; signs up or logs in. |
| `/signup`, `/login` | Email and password, or a configured sign-in provider ("Log in with …"). |
| `/forgot`, `/reset/<link>` | Getting back in without email: a linked sign-in, or a one-time link from the operator. |
| `/models` | Their models and the ones shared with them; makes one (blank or the sample); renames; deletes (asks first, and deletes the model's stored files with it). |
| `/models/<model>/share` | The owner shares with an existing account by email, to view or to edit; changes or removes it (asks first). |
| `/models/<model>/files` | The model's printed and issued drawing sets, newest first, each with a Download button. Anyone who can open the model sees the page and can download, view-only included. |
| `/m/<model>` | The editor. The bar above it has the way back, the theme toggle, **Ask AI** and **Connect an assistant**; "View only" on a model shared to view. |
| `/settings` | Their name; password; linking a sign-in provider; **Your AI**: their own provider key, kept only in their browser. |
| `/connect` | The address to paste into Claude, ChatGPT, Grok or Cursor (`<this app>/mcp`), the assistants they have signed in (and Sign out), and agent keys for a tool server on their own computer. |
| `/oauth/authorize` | "Let “<assistant>” use your models?": Allow or Don't allow. |
| `/approvals`, `/approvals/<id>` | Changes an assistant proposed when it couldn't ask the person itself: exactly what changes, Approve or Decline. The header's Approvals link counts what is waiting; every signed-in page and the editor show a notice with Approve / Decline while any wait (the editor and the header re-check `/api/hosted/approvals/waiting`, the signed-in person's own requests, every few seconds). |

### Bring your own AI

The app pays for no AI and has no AI account. Two ways to use one:

- **Ask AI** in the editor sends a question and a summary of the model from
  the person's browser straight to their provider (Anthropic, OpenAI, xAI,
  OpenRouter, or any OpenAI-style `https://` address) with the key they pasted
  in Settings, and shows the answer as it arrives (Stop cuts it short). The
  key is kept in that browser's storage only (`mutinybim.ai.v2`; a key saved
  under the older `mutinybim.ai.v1` is moved over on first read); it never
  reaches this server. The calls go through `@permitzip/bim-ai`, which picks
  the model's profile and turns vendor errors into plain words. The page's
  `connect-src ... https:` is what lets the browser reach any vendor address.
- **Connect an assistant** by address: paste `https://<this app>/mcp` into
  the assistant (below). Or run the tool server on your own computer with
  an agent key (`mbk_…`, shown once, stored as a digest):
  `node packages/bim-mcp/bin/mutinybim-mcp.mjs --model-server "wss://<this app>/sync?key=mbk_…" --model <model id>`.
  Every change the assistant proposes asks the person first.

### Outside assistants over the internet

`/mcp` is MCP Streamable HTTP with MCP's own sign-in, so an assistant connects
by address and the person signs in; there is no key to paste.

- **Tools.** `/mcp` lists only the core pack (the script tools, four reads
  and `bim_enable_pack`; ten at most). Every other family is opt-in:
  `/packs/<family>/mcp` is the core plus that family, or the assistant turns
  one on in the session with `bim_enable_pack` (the tool list changes with
  `notifications/tools/list_changed`). The core, the families and the
  switch come from `@permitzip/bim-mcp`; the app only hosts them.
- **Sign-in** (the MCP authorization spec): protected resource metadata at
  `/.well-known/oauth-protected-resource/mcp` (and per family), authorization
  server metadata at `/.well-known/oauth-authorization-server`, dynamic
  client registration at `/oauth/register` and client ID metadata documents
  (an https `client_id`, fetched only from public addresses), authorization
  code with PKCE (S256 only), the `resource` parameter checked, `iss` on every
  redirect. Public clients only; no client secrets. Access tokens last an
  hour; refresh tokens 30 days and rotate (using one twice ends the sign-in).
  Tokens are stored as digests and reach only the tool server.
- **Rights.** An assistant acts for the person who signed it in: their models
  and the ones shared with them, nothing else. A model shared view-only can
  be read and is refused for every change before the person is asked.
  The model owner's signed-in assistant can read the owner's already-visible
  internal notes through a model summary or script for that exact saved model
  or working copy. This does not grant access to a named copy. A personal or
  team view/edit grant still cannot reveal internal notes. External model
  exports do not include them.
- **Approval.** Every change asks the person: in the assistant's own approval
  box (MCP elicitation) when it has one; otherwise on `/approvals/<id>`
  (an assistant that can open links is asked to show it). The call waits
  about a minute; after that the change stays on the page for 30 minutes and
  lands the moment the person approves it. If the hosted script has visible
  plan linework, approval goes to that page even when the assistant has a
  text approval box. The person can toggle saved, proposed and overlay views
  of affected outlines from the exact checked model or copy revision. This
  view shows only supported 2D plan shapes, not a full model, 3D geometry, or
  every property change. Reading it saves no model change or file. A stale
  proposal asks for a fresh preview, and a proposal that lost its copy approval
  permission cannot be reopened. If the original script call timed out, the
  assistant must send the exact checked apply call again after approval. The
  same page can return the script for changes with a note and one optional
  plan pin. Returning closes that approval without changing the model or
  saving a file. The note is carried only by the original authorized MCP
  connection's waiting apply or exact retry, including after a server restart.
  A different connection never gets the note. The pin uses coordinates on
  the checked plan picture. The recipient also gets the approximate model
  coordinates on that level. A revised preview needs
  a fresh approval.
- **Scripts** run here (`bim_run_script`, `bim_check_output`,
  `bim_apply_output`, `bim_save_part_type`): a preview changes nothing, and
  its result lands only after the person approves it, as one undo step. Each
  run is in the sealed script box below. An assistant that runs the
  open-source kit itself can still send its output to `bim_apply_output`.
  A script is sent once: it is kept in the account database for 36 hours
  under a short id, so the assistant names the id to preview it, to fix it
  (exact replacements) and to land it, also after a restart. Only the
  person who sent it can use the id.
- **Pending saves.** Repeat the exact `apply_with.args` from a pending
  `bim_apply_output` to check its result. For an explicit model and branch
  or a direct copy ID, the same signed-in assistant can reconnect under
  the same grant and read the original result. Access is checked again.
  This applies to the native Web assistant, not CLI grants or linked servers.
  The running app retains up to 256 pending-call results for up to 24 hours.
  A restart clears this memory. Check the model before retrying after a
  restart, a new sign-in or a long delay.
- **Its name.** The assistant's changes, and the editor's list of who is
  here, carry the name it registered with ("Claude", "ChatGPT"), marked as an
  agent.
- **Restarts.** Sessions and waiting approvals are kept in the account
  database. After a restart an assistant carries on in the same session
  (the same agent run, the families it turned on), and a change approved
  after the restart still lands.

### The sealed script box

The scripts run by the open runner (`@permitzip/bim-script-runner`, the same
two files a host app and the local tool server use), each run inside a box on
this machine made with bubblewrap, a Linux sandbox that needs no root:

- **No network.** The box has a network of its own with no connections in
  it: a script can't reach the internet, this app, or anything else.
- **Nothing of ours.** It starts from an empty file system holding only the
  system's programs (`/usr`, read-only), the runner (read-only) and the one
  request (the script and the slice of the model it asked to read). The
  account database, model files, settings and this app's code aren't in it.
- **Nobody.** Its own user ("nobody"), process list and hostname, every
  privilege dropped, no settings or keys in its environment.
- **Limits.** The runner's caps (1 GB of JavaScript memory, 30 s, 2 MB of
  output), CPU time and open files capped, and the box goes first if the
  machine runs short of memory, so a script that hogs memory is stopped
  before the app is. Inside, Node's permission model also forbids file
  writes, child processes and workers, and the script sees only the kit.
- **Turns.** One run at a time per person, two at once on the machine
  (`MUTINYBIM_WEB_SCRIPT_RUNS`), two more waiting per person; past that the
  assistant is told to wait.
- **Checked first.** At start the app tries the box once: if it reaches a
  network, writes to the system folder, sees a setting or runs as the app's
  user, scripts are refused in words rather than run unsealed.

What the box shares with the app is the machine's kernel; a kernel flaw is
the one way out of it. With a [script machine](#script-machine) set, the same
box runs on a separate machine that holds no data, so it shares a kernel with
nothing but itself.

## Settings

All optional; read once at start.

| Variable | Default | What |
| --- | --- | --- |
| `MUTINYBIM_WEB_PORT` | `3100` | Port. |
| `MUTINYBIM_WEB_HOST` | `127.0.0.1` | Listen address (`0.0.0.0` in a container). |
| `MUTINYBIM_WEB_ORIGIN` | `http://127.0.0.1:<port>` | The public address, e.g. `https://app.example.com`. Cookies are `Secure` when it is https. |
| `MUTINYBIM_WEB_DATA` | `./mutinybim-web-data` | Folder for `accounts.sqlite`, `models/` and the editor build. Put it on a persistent disk. |
| `MUTINYBIM_WEB_MODEL_LIMIT` | `25` | Models one account may own. |
| `MUTINYBIM_WEB_SIGNUP` | `open` | `closed` stops new email sign-ups. |
| `MUTINYBIM_WEB_PROVIDERS` | none | JSON array of sign-in providers, below. |
| `MUTINYBIM_WEB_QUOTE` | none (off) | Optional quote link, below. Leave unset. |
| `MUTINYBIM_WEB_SCRIPTS` | `sealed` | Where outside assistants' scripts run: `sealed` (the box above; Linux with bubblewrap, as in the image), `off`, or `local` (plain processes on this computer; allowed only when the public address is a loopback address). |
| `MUTINYBIM_WEB_SCRIPT_RUNNER` | `/usr/local/lib/mutinybim/script-runner` | The runner's two built files (the image builds them there, root-owned). |
| `MUTINYBIM_WEB_SCRIPT_RUNS` | `2` | Scripts running at once on this machine; each may use about 1.2 GB. |
| `MUTINYBIM_WEB_LINK_KEY` | none (linked hosts off) | A secret of 32+ characters. The app keeps the passes linked hosts issue (below) encrypted under it (AES-256-GCM). Unset: linked hosts are off, and My models says so. |
| `MUTINYBIM_WEB_LINK_KEY_PREVIOUS` | none | The key before the current one, while a new key rolls in: passes kept under it still open, and are written back under the current key when read. |
| `MUTINYBIM_WEB_SUPABASE_URL` | none | Optional Supabase project URL (`https://<ref>.supabase.co`). Turns on Supabase Auth (email sign-up/login, password-reset emails, and Continue with Google). Leave unset for self-contained local email/SQLite mode. |
| `MUTINYBIM_WEB_SUPABASE_PUBLISHABLE_KEY` | none | Supabase publishable (or anon) key; required when `MUTINYBIM_WEB_SUPABASE_URL` is set. |
| `MUTINYBIM_WEB_SUPABASE_SECRET_KEY` | none | Optional Supabase secret (`service_role`) key. When set, stores app records (users, sessions, model metadata, shares, assistant grants) in Supabase Postgres. Apply the SQL files in `db/migrations/` in filename order before starting the new version. |
| `MUTINYBIM_WEB_SUPABASE_GOOGLE` | `1` | Set to `0` to hide the **Continue with Google** button when Supabase Auth is enabled. |
| `MUTINYBIM_WEB_TRUST_PROXY` | auto (`1` when `FLY_APP_NAME` is set) | Trusts `Fly-Client-IP` / `X-Forwarded-For` for sign-in and OAuth registration rate limits behind a reverse proxy. |
| `MUTINYBIM_WEB_MAIL` | `off` | `smtp` enables address confirmation emails and, in local-account mode, password reset emails. |
| `MUTINYBIM_WEB_MAIL_URL` | none | The SMTP server, with its sign-in: `smtps://user:password@smtp.example.com:465`, or `smtp://…:587`, which must upgrade with STARTTLS unless the server is this computer. It holds a password, so set it as a secret (for example `fly secrets set`), never in a file. Required when mail is on. |
| `MUTINYBIM_WEB_MAIL_FROM` | none | The sender, such as `MutinyBIM <no-reply@app.example.com>`. Required when mail is on. The startup log shows only its domain. |
| `MUTINYBIM_WEB_UPLOAD_BACKEND` | unset | Stable backend ID for [optional hosted uploads](#optional-hosted-uploads). |
| `MUTINYBIM_WEB_STORAGE` | `disk` | Set to `s3` for a [private bucket](#private-bucket). |
| `MUTINYBIM_WEB_RENDER_URL` | none (renders on this machine) | A [render machine](#render-machine) for presentation renders, such as `http://mutinybim-render.flycast`. |
| `MUTINYBIM_WEB_RENDER_SECRET` | none | The secret this app and its render machine share: 32+ random characters, set as a secret on both. With only one of the two set, every render is refused in words that say which is missing; the server still starts. |
| `MUTINYBIM_WEB_RENDER_FALLBACK` | `refuse` | `local` renders on this machine when the render machine can't be reached; `refuse` says so in words instead. |
| `MUTINYBIM_WEB_SCRIPT_URL` | none (scripts run in this machine's box) | A [script machine](#script-machine) for sealed scripts, such as `http://mutinybim-scripts.flycast`. Used only with `MUTINYBIM_WEB_SCRIPTS=sealed`. |
| `MUTINYBIM_WEB_SCRIPT_SECRET` | none | The secret this app and its script machine share: 32+ random characters, set as a secret on both. With only one of the two set, every script is refused in words that say which is missing; the server still starts. |
| `MUTINYBIM_WEB_SCRIPT_FALLBACK` | `refuse` | `local` runs the script in this machine's box when the script machine can't be reached; `refuse` says so in words instead. |
| `MUTINYBIM_BUILD` | none | The commit the image was built from (a Docker build argument). The app and its render and script machines refuse to work across different builds. |

### Supabase Auth & Google sign-in

Set `MUTINYBIM_WEB_SUPABASE_URL` and `MUTINYBIM_WEB_SUPABASE_PUBLISHABLE_KEY` to delegate email/password sign-up, password-reset emails, and **Continue with Google** (OAuth 2.0 PKCE) to a Supabase project:

1. If Postgres stores the app's accounts, apply each unapplied SQL file in `apps/mutinybim-web/db/migrations/` in filename order before updating the app.
   The handover migration adds the shared quota check, creation reservations and ownership offers. The next migration, `20261126000000_team_model_access.sql`, adds team grants and the queries used to open and list models.
   The sign-in code uses the account lookup and creation functions in `20261126040000_supabase_user_identity.sql`. The Files page reads and writes through `20261130000000_model_files.sql`. SQLite handles the update automatically.
2. In Supabase Auth → URL Configuration, add `<MUTINYBIM_WEB_ORIGIN>/auth/supabase/callback` to **Redirect URLs**.
3. Keep **Confirm email** on (Supabase Auth → Sign In / Providers → Email). With it off, Supabase treats every address as confirmed at sign-up.
4. In Supabase Auth → Providers → Google, enable Google and add your Google OAuth Client ID and Client Secret (with Google's authorized redirect URI set to `https://<project-ref>.supabase.co/auth/v1/callback`).
5. Optionally set `MUTINYBIM_WEB_SUPABASE_SECRET_KEY` (as a secret on your deployment host) to store all app metadata tables in Supabase Postgres instead of local SQLite. If migrating an existing deployment off SQLite, copy existing rows first with `node --import tsx apps/mutinybim-web/src/migrate-sqlite.ts` (supports `--dry-run`).

A first Google sign-in can link an existing MutinyBIM account when Supabase confirms the address, Google verifies that same address, and Google is the only linked provider. If those details are missing, use the existing account's password. Later sign-ins use the saved account link.

Finish every copy pass before enabling writes on Postgres. Replaying an older
SQLite snapshot can restore a share that someone removed on Postgres.

### Sign-in providers

`MUTINYBIM_WEB_PROVIDERS` is a JSON array of OIDC providers. Each entry takes `id`, `label`, and `issuer`, plus optional `clientId`, `scope`, `clientName`, `domains` (e.g. `["example.com"]` to show a one-time dismissible *"Link your Example account?"* prompt on My models when someone signs in with a matching email domain), and `models` (for linked hosts).

Any OAuth 2.1 / OpenID Connect server that publishes its metadata and a
UserInfo endpoint. The app is a public client (authorization code with PKCE,
no client secret). Without a `clientId` it registers itself with the
provider (RFC 7591) and remembers the id.

```bash
MUTINYBIM_WEB_PROVIDERS='[{"id":"example","label":"Log in with Example","issuer":"https://id.example.com","clientName":"MutinyBIM","scope":"identity"}]'
```

`scope` defaults to `openid email profile`. A provider that offers an
identity-only scope (name and email, no other access) should be given that
one, as above.

The provider's access token is used once, to ask UserInfo who signed in, and
then dropped; it is never stored or logged.

When a configured provider returns the JSON boolean `email_verified: true` in
UserInfo, the app records confirmation for the matching account email at sign-in
or when the person links that provider in Settings. Changing the account email
clears its confirmation. Older accounts can gain confirmation on their next verified sign-in.

### Linked hosts

A provider can also be a *linked host*: a service that keeps building models
of its own (a firm's project models) and lets the people who sign in with it
open them from here. Give the provider a `models` object
([docs/LINKED-HOSTS.md](../../docs/LINKED-HOSTS.md) is the contract the host
implements):

```bash
MUTINYBIM_WEB_PROVIDERS='[{"id":"example","label":"Log in with Example","issuer":"https://id.example.com","clientName":"MutinyBIM","scope":"identity",
  "models":{"label":"Example projects","scope":"models:open","list":"https://id.example.com/api/models","mcp":"https://id.example.com/api/mcp","token":"https://id.example.com/api/models/token","revoke":"https://id.example.com/oauth/revoke"}}]'
```

Right after someone's first sign-in with that provider, the app asks once
whether to show their projects too; yes sends them to the host to allow a
narrow pass (the `models.scope`) that opens building models only. My models
then lists the host's models under the person's own (each with Open in the
host, in a new tab), and assistants connected here can read them and propose
changes. The host decides on every call what the person may see and change;
changes ask the person here first, exactly as for their own models; scripts on
those models run on the host's machines; other tool families don't reach
them. Settings → Ways to log in turns it off (the pass is handed back). The
pass is kept only as ciphertext under `MUTINYBIM_WEB_LINK_KEY`; nothing from
the host is copied here but the list. Unlinking, or the host being down,
never touches the person's own models. A provider account whose email
already has a password account here is not merged silently: the person logs in
with the password and links the provider under Settings.

### Shared reviews (optional)

By default there is no Reviews button or outbound request. A deployment
can connect a trusted review service. A signed-in person opens **Reviews** to see **Shared
reviews** from a model to read summaries for its current saved revision.
Switching copies closes the old review. Refresh checks the saved revision
again. Reading a review never accepts a change or grants model access.

Set both server variables or leave both unset.

- `MUTINYBIM_WEB_REVIEWS_URL` is a fixed HTTPS endpoint on a separate origin.
  Local tests can use HTTP when both servers are on loopback.
- `MUTINYBIM_WEB_REVIEWS_KEY` is a dedicated service credential (32–512
  printable non-space ASCII characters). Keep it in the server secret store.
  Use a separate key for each deployment.

After checking access, the web server sends the service a JSON POST with
`Authorization: Bearer <service key>`. The request contains the hosted
account ID, base model ID, bare copy ID (null on Main) and saved revision.
The server also sends `X-Review-Session-Id`, the non-secret UUID of the
current browser sign-in. An embedded provider receives it as `sessionId`.
Use it to scope a lookup to one sign-in, even when the same account is open
twice. It grants no access by itself. The server never forwards the browser
cookie or a token hash. Legacy sessions without a UUID need a fresh sign-in.
Only configure a service trusted to receive these identifiers.

```json
{"userId":"example-user","modelId":"m-example","branch":null,"revision":7}
```

The service must authenticate its caller, resolve those identifiers in that
deployment and independently check the person's right to each summary.
Return HTTP 200 with an application/json response such as

```json
{"reviews":[{"title":"Roof clearance","firm":"River Workshop","summary":"Allow space above the ceiling.","revision":7}]}
```

Return an empty list only for a successful lookup with no visible reviews.
Return 403 or 404 when the sign-in cannot read this selection. Both show the
same access guidance. Use 503 for an outage so the person can try again. The reader allows
five seconds, 512 KiB and 50 reviews. Titles and firm names are limited to
160 characters each, summaries to 2,000. Use readable single-line text.
The app checks access and the saved revision again before displaying results.
For an embedded deployment, supply a typed `reviews` callback to
`createApp` instead. It returns the same array.

#### Optional firm choice

Set `MUTINYBIM_WEB_REVIEW_CONTEXT=1` only when the provider supports choosing
a firm. Leave it unset for a read-only provider. The editor displays names
and asks people to choose explicitly. A change applies to all tabs sharing
the same sign-in. It grants no model access.

The server appends `/context` to the review endpoint and posts the same
target and sign-in headers to list the current person's choices. For example,
the provider can respond with

```json
{"version":"v1","selected":null,"choices":[{"key":"east","name":"East Studio"}]}
```

Choosing a firm adds `"selection":{"key":"east","version":"v1"}` to the
context request. The provider must verify current membership, reject a stale
version with 409 and return the updated choices and a new version. Use unique
readable names. Keys and versions are opaque letters, digits, underscores
or hyphens up to 128 characters. The editor hides these references.

Until a firm is selected, no summaries are requested. For each read the
provider must check `X-Review-Context-Version` together with sign-in, model,
copy, revision and access. Reject a changed choice before returning any
summary. Embedded providers can implement `reviews.context` and check the
second argument of `reviews` for the same version.

#### Optional shared sheet marks

With firm choice enabled, set `MUTINYBIM_WEB_REVIEW_DETAILS=1` to offer
**Open review** on individual reviews. For a sheet, the editor shows only the
selected marks on a blank page. It never loads the drawing or its other
markups. Existing summary-only providers need no changes.

When `X-Review-Details: 1` accompanies the versioned list request, a
provider can include a unique opaque `detailKey` on a card. Use the same
character limits as firm keys. Bind it to this publication, sheet, person,
sign-in, firm choice, model, copy and revision. Replace it whenever the
published content changes. Never treat a key as permission.

On opening the card, the server checks the current firm and list, then
posts the same target with `detailKey` to the endpoint suffixed by
`/detail`. The same sign-in, context version and details headers apply.
The provider must recheck access and the exact publication before
returning just that projection. For example,

```json
{"detailKey":"plan-east","revision":7,"sheet":{"name":"Lobby plan","width":1000,"height":600},"markups":[{"shape":"rect","x1":240,"y1":100,"x2":760,"y2":300}]}
```

Use a readable sheet name of up to 160 characters. Page width and height
are integers from 1 to 1000. Supply 1 to 32 nonempty lines (`line`) or
rectangles (`rect`). Each endpoint is an integer measured from the top
left within the page. Return 403 or 404 for unavailable material and 409
for a stale selection. The server checks the firm, sign-in and saved
revision again before display. Embedded providers implement
`reviews.detail(target, contextVersion, detailKey)`. By default this is
an on-demand read.

#### Keep a shared sheet open only while access is confirmed

With firm choice and shared sheet marks enabled, set
`MUTINYBIM_WEB_REVIEW_WATCH=1` to require a live access check. The editor
first opens a same-origin POST to the review route suffixed by `/watch`.
The server calls the provider at `/watch` with the same target, detail key
and sign-in headers as `/detail`. Embedded providers implement
`reviews.watch(target, contextVersion, detailKey, signal)` and return a
streaming Response. Stop the stream and release resources on abort.

The provider must confirm the current sign-in, membership, firm choice,
model, copy, revision and exact publication before each pulse. Send HTTP
200 and `application/octet-stream`. Flush one byte of value 1 immediately
and every 15 seconds while access is valid. End the stream as soon as
access changes or cannot be checked. Disable caching, transformation and
buffering. The first pulse permits the editor to request the marks,
which still require a fresh authorization check. A disconnect, invalid
pulse or 30 seconds of silence (including startup) clears the open sheet.
The user can refresh to start again. There is no automatic retry.

#### Keep a review list open only while access is confirmed

Set `MUTINYBIM_WEB_REVIEW_LIST_WATCH=1` in addition to all three review
options above. The server asks the provider for a versioned list with
`X-Review-List-Watch: 1`. Include an opaque 43-character base64url
`listKey` beside `reviews` for each nonempty result. Bind it to this
sign-in, firm version, model, copy, revision and the entire visible list.
Change the key whenever any visible review or its access changes. A key
identifies a snapshot and never grants access.

The editor initially receives just the firm context, saved revision and
list reference. It opens one `/watch` stream for the list. The provider
receives the same list header and target with `listKey` instead of a
sheet key. Check the whole snapshot before every pulse and end the stream
on a change. After the first pulse, the editor posts the same reference,
version and revision to its own `/list` endpoint for a freshly authorized
read. A changed snapshot or firm discards the result. Empty lists require
no stream. Opening a sheet replaces the list watch. Returning to reviews
starts over with the current list. Embedded hosts implement both
`reviews.listWatch.read` and `reviews.listWatch.watch`.

#### Publish a recorded review

An embedded host can opt in with `reviews.publication(target, input, current)`
and `reviews.context`. The HTTP reader cannot enable publication. A selected
firm may publish even when it receives no reviews. For this reason the
editor can offer the publication controls when the inbox is unavailable.
The presence of the controls grants no rights.

The editor posts to `/api/hosted/models/:modelId/reviews/publication` using
the existing session, current firm version and optional working copy.
Send `X-Review-Firm` with `encodeURIComponent` of the displayed selected
name on each request. A renamed firm invalidates the stale screen even if
the version is unchanged. The provider still resolves the actual signer.

- `list` returns up to 12 distinguishable choices for this revision. Show
  the project, title and summary. Keep keys out of visible text.
- `preview` takes the selected key and revision. Return the same choice,
  its sheet and marks, the named audience of up to 50 firms, who may
  propose an alternative and a confirmation bound to that session and preview.
  The confirmation screen cannot display a `comparison`, so previews that
  include one are rejected. Published review details may still include one.
- `publish` takes that key, revision and confirmation. Recheck the exact
  review, signer, firm, permissions, audience and contents under the write
  lock. Bind the confirmation to all of them and the original session.
  Await `current()` before commit and roll back unless it returns true.
  Return `{ published: true }` only after durable success. Make retries safe.
  If the reply is lost, **Retry publication** sends the identical request
  only when the person clicks it. Recheck access and the entire confirmation
  on every attempt. Publish once if the first attempt never arrived, or
  acknowledge the matching publication without repeating delivery. Reject
  changed contents or recipients. Closing the dialog discards the retry.

The provider issues 43-character base64url keys and confirmations.
Never accept the browser’s own recipient list or markup as authority.

#### Invite a firm to propose an alternative

An embedded host can supply `reviews.alternative(target, input, current)` to
`createApp` alongside firm choice, sheet detail and a live sheet watch.
The HTTP reader alone cannot enable submissions. Keep its credentials
read-only. The editor offers **Propose an alternative** only for a watched
sheet whose firm matches the current selection and whose provider permits
a response. A sketch leaves the model unchanged.

Each call carries a context version, detail key and revision. The host
must check the current login, firm, invitation, model, working copy,
revision and publication on every call, including at commit. Await
`current()` after any waits inside the transaction, before committing a
write. Roll back unless it returns true. This callback rechecks the
original sign-in, model share, working copy and revision. Keep the
provider’s own firm, invitation and publication checks in place.

- `read` returns the saved alternative or `null` for an invited firm
  without a submission. Deny an uninvited firm with `ReviewAccessDenied`.
- `preview` returns the checked proposal and a short-lived, opaque
  confirmation bound to that exact content and context. Only **Submit
  alternative** confirms the summary and marks the person reviewed.
- `submit` must reject stale or altered previews and return the saved
  alternative. Make retries safe. If the reply is lost, **Check submission**
  reads the saved result without submitting again. A differing result
  is shown as a conflict.

### Quote link (off)

Unset, there is no quote button, page or wording anywhere, and nothing turns
it on by default. The code stays for a deployment that later decides to ask a
services firm for quotes: `MUTINYBIM_WEB_QUOTE` takes a JSON object with
`label`, `provider`, `url` and an optional `blurb` (see `QuoteConfig` in
`src/config.ts`). Set it only on purpose.

## Sharing

The owner of a model invites people by email to **Can edit** (edit, make
branches, save versions) or **View only** (the model server refuses their
edits). Inviting never looks up whether an account uses the address, so the
reply is the same either way. Nothing is shared until an account whose
**confirmed** address matches accepts, from a card on **My models** or from
the invitation's link. The invitation works for 7 days, only while its inviter
still owns the model. Only its link's digest is stored.

- **With mail on**, the invitation is emailed. Each address gets at most three
  invitation emails an hour.
- **With mail off**, the owner sees the link once, right after inviting, and
  sends it themselves. The link only points at the invitation: sending it to
  someone else shares nothing. Without a sign-in provider, the person's address
  is confirmed by the operator (see Confirmed addresses).
- The Share page lists open invitations by address. The owner can cancel one,
  and inviting the same address again replaces it.
- Shares made before invitations keep working. Changing a share's role needs
  no invitation.

When a personal share changes, the app rechecks that person's open editors and
disconnects any whose role changed. Only the model owner shares, renames or
deletes. Invitations apply to native hosted models only; a linked host's
models keep that host's own sharing.

For hosted models, the model owner is the model manager. Only the owner
can change the firm and project check rules stored in that model. Shared
editors can read the settings and switch checks on or off for their own
session. Assistants use the role of the person they act for.

For a private working copy, use **Manage → Copies → New copy** and choose
**Private option**. Its creator can use **Private copies** in the hosted
editor bar to name model members by their confirmed email. A share gives that
person view or edit access to that copy, not to Main or a sibling. They still
need their existing model access. The creator can change or remove their copy
access. The hosted app disconnects affected copy sessions so the new access
applies immediately. Main stays open. Work they already saved stays on the copy.

Script exports from a copy are listed under that copy's **Saved copy exports**,
not in Main's Files. A script proposing edits shows an export manifest but
cannot produce a download until the exact edit is approved and saved. A
read-only script can export the copy's saved revision directly. The download
link does not give access by itself. Each request must still come from
someone who can open that copy: a signed-in browser, or the bearer token of
an assistant or CLI grant that reaches the copy. Issuing or filing drawing sets from a
restricted copy still does not publish to Main.

**Publish notes** in My models lets a model owner review exact public wording
for an internal determination note they authored on Main. The approval is for
the saved revision and note shown. The original stays in internal history,
while the reviewed wording becomes the determination's public note. Older
notes without verified authorship remain internal. This path does not grant
internal-note access to ordinary shared roles or publish notes from copies.

The hosted stores resolve personal and team grants together. A person with
personal view and team edit can edit. Shared models appear once in **My
models** and the assistant's model list, with the names of the teams through
which the person has access. Team owners, managers and ordinary members use
the role granted to their team. Each model counts toward its individual
owner's limit. The roster and team-sharing forms are a following feature.

Run the access matrix with `npm test -- --runInBand --runTestsByPath apps/mutinybim-web/__tests__/team-access.test.ts`.
To exercise the same cases on a migrated disposable PostgREST stack, set
`MUTINYBIM_TEST_TEAM_SUPABASE_URL` and `MUTINYBIM_TEST_TEAM_SUPABASE_KEY`
to its gateway URL and test service key. The fixture creates synthetic records.

Under **Transfer ownership**, choose a direct viewer or editor and the access
you want to keep. The recipient has 14 days to accept in **My models**.
Acceptance uses one of their model slots. If their account is full, they
can free a slot and accept the same offer before it expires. The model ID,
history and other people's shares stay with the model. Removing the
recipient's share ends the offer.

## Stored files

When an assistant prints or issues a model's drawing set (`bim_print_set_pdf`,
`bim_issue_set`), the app stores the PDF and adds a row to the
`model_files` table: which model it belongs to, who made it, its kind
(`printed_set` or `issued_set`), size, SHA-256 and the model revision it was
drawn from. The model's **Files** page (linked from **My models**) lists those
rows, issued sets first and then printed sets, each list newest first. Each
set names its sheets (read from the record stored beside the PDF), and
pointing at its kind label says what the kind means. A download is checked
against the same access as the model itself:
the owner, personal shares and team shares, view-only included. Anyone else
gets the same "not here" answer as for a file that doesn't exist. The link the
tools return (`<this app>/files/<id>`) is that same checked address, so an
assistant can hand it to the person.

For a GLB or IFC export marked `download_auth`, the assistant or CLI can
fetch `download_url` using the tool server's `Authorization: Bearer` header.
Send that header only to the tool server's own origin, never to an external
redirect. Other formats, printed and issued sets and their manifests require
a browser session. A `models` grant reaches the models its person can open.
A CLI grant must name the exact model or copy. A `cli:branch` grant reaches
only the named proposal or private copy. The app checks the token and the
person's access again after opening the file. A bearer request never falls back to the browser's cookie. An
expired or revoked token gets 401, and a file outside the grant gets the same
404 as a missing file. Apps that verify the browser session per request
(`withVerifiedSession`) take no bearer token on these routes.

- By default, PDFs live under `<data>/assistant-files/<account>/sets/`. Only the row goes in the database.
- Sets stored before the table existed are listed once, at the first start
  with this version. The log line `stored sets listed for their models' Files
  pages` gives the count.
- Deleting a model deletes its rows and its stored sets. The model's own
  snapshot is still only set aside, as before.

### Private bucket

Before switching, copy `assistant-files/` to the same prefix in the bucket. This moves drawing sets, exports and copy receipts. Models still need disk.

Set `MUTINYBIM_WEB_STORAGE=s3` and configure these variables with the prefix `MUTINYBIM_WEB_STORAGE_`.

| Setting | Value |
| --- | --- |
| `BUCKET`, `ENDPOINT` | Private bucket name and HTTPS service URL. The app needs ListObjectsV2, HEAD, GET, PUT and DELETE. Startup verifies conditional writes. |
| `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY` | Set both as secrets. Use a dedicated key limited to the app's bucket and `assistant-files/` prefix. Signed links include the key ID. Disabling the old key during rotation invalidates its outstanding links. |
| `REGION`, `PATH_STYLE` | Region defaults to `us-east-1`. Set `PATH_STYLE=1` if the bucket name goes in the path. |
| `DOWNLOADS` | Defaults to `stream` through the app. Use `signed` only if the service honors attachment headers. Anyone with the link can download for five minutes, even after access is revoked. |

### Optional hosted uploads

Leave `MUTINYBIM_WEB_UPLOAD_BACKEND` unset to keep the existing library and
drawing-set configuration. A host can also supply its own optional `WebStorage.uploads`
implementation. An embedded host remains responsible for admission, quotas,
retention and removal in its own backend.

#### Managed storage and IFC references

The hosted Fly configuration sets `MUTINYBIM_WEB_UPLOAD_BACKEND=managed-v1`.
Apply the web migrations through `20261218000001_ifc_references.sql` before
deploying. Configure Supabase Postgres and Auth as above. The server uses its
existing Supabase secret to provision and verify a private `mutinybim-files`
bucket at startup and retry on first write. No client receives this secret. Do not grant direct
access through Storage policies. File transfers pass through the authenticated
host in 6 MiB parts with create-only REST writes. Allow at least 16 MiB per
object for library assets. Existing issued files keep their original backend.
If a disk library index exists, the host retains that library and logs a
warning until its objects, catalog and uploader claims have been migrated.

Open **Display → Linked models → Link** on Main to upload an IFC. The source
remains in Files even if conversion fails. The converter runs in a separate
process with a ten-minute timeout, one conversion at a time. Only successful
conversions update the shared reference. A model can have 50 references and
50 versions per reference. All branches see the same references. Unlinking
clears converted views while retaining the uploaded sources.

Hosted floor and reflected ceiling plans use the current IFC source at its
saved placement. Choose a linked storey in **View properties → Linked models**
if the level is ambiguous. The sheet canvas and hosted Main script previews
use the same plan cutter. To compare an existing plan sheet in a script, run

```ts
documents.renderSheet(ctx, "M-101", { linkedModels: true });
documents.renderSheet(ctx, "M-101", { linkedModels: false });
```

A previous upload and a hidden reference are excluded. When a source cannot
be read, inspect the linked model status before printing. Hosted cuts use at
most eight links, 150 MiB of visible IFC files and two concurrent requests.
Section drawings and fabrication clearance checks use separate paths.

A script that reads linked geometry (`reads: { linked: true }`) gets what the
link's current version states, read from its converted file on each run:
a room's number (IfcSpace `Name`), name (`LongName`), storey, occupancy and
own outline, and a wall's, door's or window's name, type, `IsExternal`,
thermal transmittance and solar heat gain. Nothing is kept between runs, so a
link made before these were read needs no action. One thing does come from
the conversion: the wall a door or window is cut into. A link converted
before openings were kept reports the wall found round the opening in plan
(`hostSource: "geometry"`). Choose **Upload a new version…** with the same
IFC to convert it again; after that the file's own relation is used
(`hostSource: "ifc"`). A whole property set is never handed to a script, only
those values. A thermal transmittance is read only when the file's unit for it
is the SI one, W/(m²·K).

With managed IFC references, a signed-in assistant can use the built-in
Web script on `/mcp`. Get examples with
`bim_script_reference({topic:"ifc-placement"})`. Use a native model on Main.

```js
const target = {
  model_id, branch: "main", script: { key: "host.ifc-placement", version: "1" },
};
await bim_check_output(target);
const { references } = await bim_run_script(target);
const link = references.find(r => r.referenceId === chosenReferenceId);
const preview = await bim_run_script({
  ...target,
  values: {
    referenceId: link.referenceId,
    expectedVersionId: link.currentVersionId,
    expectedReferenceRevision: link.referenceRevision,
    ...link.adjustment, z: link.adjustment.z + 0.15,
  },
});
```

The example raises a selected link by 150 mm. Inputs are absolute XYZ
translations in metres after rotation in degrees around the file's +Z axis.
Show the person `preview.before` and `preview.after`. Only editors can request
the change. Send `preview.apply_with.args` unchanged to `bim_apply_output` for
approval. Refresh the model to check the result. Placement is shared across
copies and persists through **Update file** on the same link. Check alignment
again if the replacement has a different origin. To revert, preview the old
values against the current link revision and request approval again.

For personal storage, configure the linked-host encryption key. Under
**Settings → Storage → Bring your own bucket**, connect a private AWS S3,
Cloudflare R2 or Supabase S3 bucket. Grant read, write and delete within
`uploads/` and allow browser PUT from your web origin with Content-Type
and If-None-Match. The connection test requires create-only writes and byte
ranges. Arbitrary endpoints are disabled. Personal buckets cover model files.
Library uploads use the included store. Earlier destinations remain readable
while their credentials work. For rotation, keep the previous link key until
all records including inactive destinations have been re-sealed. The cleanup
timer processes up to 100 stale keys per minute.

#### Operator-configured S3 uploads

To try direct signed uploads on a **fresh, disposable** installation:

1. Apply the [web migrations](db/migrations) in order and configure Supabase
   records and a private S3 bucket as above. Use an endpoint that enforces
   create-only PUTs, signed Content-Length, and byte ranges. Startup refuses
   a service that ignores conditional writes. Test the specific provider
   before switching. Local Supabase Storage v1.67.20 failed that check over S3.
   Supabase Postgres and the bucket can be from different providers.
2. In addition to `assistant-files/`, grant the host access to `uploads/`
   and `library-blobs/`. Keep public access off. Allow browser PUT from the
   exact web origin with `Content-Type` and `If-None-Match` in bucket CORS.
   Set provider size limits to match the files you plan to accept.
3. Set `MUTINYBIM_WEB_UPLOAD_BACKEND=included-v1`. Use a unique, permanent
   ID for that bucket. Start the app, open a model's Files page, upload a
   small OGG file, seek through it, download it and check Settings → Storage.
   The default host resolves one backend ID. Hosts retaining multiple stores
   can pass earlier bindings to `createUploads`. Never reuse an ID for a
   different location.
4. Before any existing deployment switches, copy and verify its objects,
   migrate its JSON library catalog and uploader entitlements, and rehearse
   rollback. There is no automatic import. Removing the option hides uploaded
   files and returns to the disk catalog. Keep the database and bucket together.

A model owner or editor spends their own quota. Readers can download only
while they have access to the model. Private copies have separate file lists.
The account is created on the first reservation. Each account starts with
10 GiB. Uploaded IFC files are limited to 150 MiB and other model files to
512 MiB. Personal library blobs use the same balance, once per uploader and
hash, with their existing format and size checks. Native models, versions,
branches, issued sheets and generated exports are outside this allowance.
These limits do not change the disk-only library policy.

The browser posts `{name, size}` to `/api/models/<model>/uploads`, PUTs a Blob
to the returned URL with the returned headers and posts to
`/api/models/<model>/uploads/<id>/commit`. The signed URL is private and
expires in 15 minutes. The host rechecks length and access before publishing.
A cancelled PUT can finish, so cancellation prevents publication immediately
and the reservation expires after 30 minutes. A periodic worker releases
expired reservations and deletes stale model objects after a grace period.
Deleting a model removes its upload rows and releases their charges. Library
objects are shared by hash and have separate retention.

GET the collection with `?page=0` for the first 100 entries and a `more`
flag. The stable URL for playback is `/api/models/<model>/uploads/<id>`.
Use `?download` for an attachment. An IFC upload preserves the source file.
Conversion and linking are separate operations. The CAD dialog can read
drawings up to 150 MiB from the most recent page through its vector parser.
Saving a render to model files is opt-in. Sharing it grants all current model
readers access.

Run the database checks against a disposable database with the migrations
applied, from the repository root:

```sh
psql -X -v ON_ERROR_STOP=1 -f apps/mutinybim-web/db/tests/hosted-uploads.sql
```

Run the provider contract with the test endpoint and disposable credentials
from the [CI service configuration](../../.github/workflows/ci.yml). It
creates a temporary test bucket. Give the provider enough file descriptors
for the existing 1,001-object pagination check.

```sh
npx jest --runInBand apps/mutinybim-web/__tests__/{uploads,model-files}.test.ts
```

### Agent and CLI file access

On an upload-enabled host, open **Files** on the model and upload a drawing.
In the editor, search for **Spaces**, choose **Add drawing**, then choose a file
in **Link CAD / Vector PDF**. Pick a level or plane, check units or scale, and
link. To refresh a link, upload a new revision and choose **Reload** in the same
dialog. The model keeps the vector drawing, source id and original file digest.
It never follows a changing file path. A reload keeps the existing position
and scale and refuses a stale digest, different units, format or PDF page.
A replacement cannot erase linework with an empty or text-only scan. A
drawing without labels still works, and a text-only underlay can receive
revised text. Check parser warnings for omitted or truncated content.
References to other files in a CAD drawing are not opened.

For hosted IFCs, the linked models panel can offer **Download source IFC**.
Its `sourceIfcDownloadPath` uses the original upload, with the reference ID
and selected version checked again on download. Switching versions or
unlinking invalidates that menu link. The model's **Files** page retains its
usual access to individual uploads. Source files keep their original coordinates.
The viewer's Fragments endpoint serves converted geometry.

For hosted IFCs, use `mutiny auth login --model "$MODEL" --links` to authorize
immediate reference management on this model. Use `files put` first, then
`mutiny files ifc-link "$FILE" --model "$MODEL"`. Supply `--reference "$REF"`
to add a version. Use `files ifc-list` to inspect reference and version IDs,
`files ifc-update "$REF" --patch '{"currentVersionId":"..."}'` to switch
versions, or `files ifc-unlink "$REF"` to unlink. Include `--model "$MODEL"`
on every command. The host-side `@permitzip/bim-script/model-files` client
exposes `linkedIfc`, `linkIfc`, `updateIfc`, `unlinkIfc` and `fragments`.
Use `updateIfc` with `adjustment: {x, y, z, rotationDeg}` in metres and degrees.
Keep file access tokens outside the isolated script. Reference changes are
shared host operations. Native drawing edits still go through approval.

On hosted Main models, the core assistant can check linked IFC geometry
with `bim_model_summary`, `ctx.model.linkedWalls()`, `ctx.model.linkedElements()`
and clash reports. The host projects the current viewer fragments into
axis-aligned bounds in model millimetres. Read `linked_note` for coverage.
These bounds omit property sets, space boundaries and wall cuts. Verify
actual clearances in the viewer. Missing, changed or oversized references
leave the linked check unverified. The host accepts up to eight references,
128 MiB of fragments and 50,000 indexed items in one read.

An open proposal reads the same geometry from Main's links, for edits and
reports alike. It may be made from Main or from another open proposal, as
long as every copy up to Main is an open proposal. The assistant needs edit
access to the proposal and current access to Main. A script declares
`reads: { linked: true }` and needs no revisions copied by hand. Its preview
returns `linked_revisions`, `apply_with.args` carries them, and
`bim_apply_output` refuses and names the current revisions when a file,
version or placement changed after the preview. The check runs again after
the person approves. To hold a run to one registration, put the complete
array from `branch-ifc-revisions` in `reads.linkedRevisions`. A private
working copy, a copy below a closed or private one, and a CLI grant receive
no projected geometry through this provider.

A CLI file grant covers a single Main model. It permits downloads and, with
edit access, immediate uploads shared with model readers. Each model edit still
needs approval. Ordinary read, member, branch and assistant grants have no
access to the upload endpoints. For GLB and IFC download permissions,
see Stored files. Revoke access from **Connect an assistant**.
For a self-hosted server set `MUTINYBIM_SERVER` to its origin first.

```sh
mutiny auth login --model "$MODEL" --files
mutiny files put plan.dxf --model "$MODEL" --json
mutiny files list --model "$MODEL" --page 0 --json
# Use the id returned by put for FILE.
mutiny files get "$FILE" --model "$MODEL" --out original.dxf --json
mutiny files link "$FILE" --model "$MODEL" --level "Level 1" --unit mm
# Review the preview, then request application using the same options and --apply.
mutiny files link "$FILE" --model "$MODEL" --level "Level 1" --unit mm --apply
# Use the current underlay id and sourceFileDigest from documents.underlays(ctx).
mutiny files reload "$REVISION_FILE" --model "$MODEL" --underlay "$UNDERLAY" --expected "$DIGEST" --unit mm
```

For vector PDFs use `--page 1 --scale 1:100` instead of a CAD unit when linking.
When approval is pending, approve the exact proposal and repeat the same
command. A script may link to other planes with `documents.linkCad`. See the
runnable `cad-file-link` example in `bim_script_reference`. The CLI parses files
locally and refuses a generated script larger than 200,000 characters. The
runner's slice, output and time budgets also apply. Use the editor for larger
drawings. Upload and download work for every supported file type.

Trusted automation can import `modelFiles` from `@permitzip/bim-script/model-files`.
Call `modelFiles(origin, modelId, token)` with the scoped file grant, then
`list(page)`, `metadata(id)`, `upload(name, blob)` or `download(id)`. The last
returns a streaming Response. Run this code on the client. The sealed script
receives only the parsed drawing and its reference. Keep credentials, storage
URLs and network access outside the script. The host checks file access.
A source id or digest reported inside a script is a provenance claim and
does not prove the script's vectors were derived from those bytes.

## Getting back in

With `MUTINYBIM_WEB_MAIL` off (the default), the app sends no email, so it
has no emailed reset link. Two ways back:

- **A linked sign-in.** Log in with the linked provider; for ten minutes after
  that, Settings → Password sets a new password without the old one.
- **The operator.** On the server, `npm run web:reset-password -- person@example.com`
  prints a link that sets a new password once, within an hour (only its digest
  is stored). Using it signs the person out everywhere else.

**With mail on** (`MUTINYBIM_WEB_MAIL=smtp`), Forgot password emails that same
one-hour link to the account's address. The reply is the same whether or not
an account uses the address, and the lookup and send happen after it. Each
address gets at most three reset emails an hour; a request past that changes
nothing, so the last link sent keeps working. Links and tokens are never
logged. A send that fails or times out is logged by its error code only, and
the reply doesn't change. The operator command keeps working. Supabase mode
keeps sending its own reset emails.

### Confirmed addresses

Each account records when its email address was confirmed (`email_confirmed_at`).
Accepting an invitation needs a confirmed address; shares that already exist
keep working. An address is confirmed by:

- a configured sign-in provider whose UserInfo returns `email_verified: true` for
  that address (see Sign-in providers);
- a Google sign-in through Supabase, when the Supabase user signs in only through
  Google and Google reports that address verified;
- a Supabase sign-up link opened in the same browser that signed up;
- with mail on, **Settings → Send confirmation link**. The link works once, for
  24 hours, and only while logged in to the account that asked for it. Only its
  digest is stored. For a Supabase account with an unconfirmed address, log in
  with the account password before using the mailed link;
- the operator, on the server: `npm run web:confirm-email -- person@example.com`.
  Run it once you know the person controls that inbox. It's the way to confirm
  an address on a server with no email and no sign-in provider, so its
  invitations can be accepted.

A Supabase password sign-up confirms nothing by itself: with "Confirm email" off,
Supabase marks every address confirmed. Changing an account's address clears
its confirmation.

## Deploying

`Dockerfile` builds an image of this app from the repository root:

```bash
docker build -f apps/mutinybim-web/Dockerfile -t mutinybim-web .
docker run -p 3100:3100 -v mutinybim-web-data:/data -e MUTINYBIM_WEB_ORIGIN=http://localhost:3100 mutinybim-web
```

It needs a long-running server with WebSockets and a persistent disk (a VM or
a container platform with volumes), not a serverless host. One process serves
everything; run one copy per data folder. The script box needs a Linux kernel
that lets an ordinary user make namespaces (Fly.io machines are expected to; the start-up log says either way. Docker's
default seccomp profile doesn't, so a plain `docker run` reports scripts off).
Size the machine for the app (3 GB) plus about 1.2 GB per script running at
once: 8 GB for the default two.

Model creation stages and flushes the starter file before publishing a
hard link on the same volume. Linux also syncs the staging and model
directories. For local Windows development, Node cannot sync directory
handles, so the app flushes the file again through its final name before
marking the model ready. A failed flush leaves the reservation pending for
retry. The Windows path does not guarantee directory metadata survives a
power loss. Use a persistent Linux volume for the hosted server.

The image starts as root only to give the mounted `/data` to its own user
(`docker-entrypoint.sh`), then runs the app as that user.

Before it listens, the server builds the sample starter (the Showcase) once
and keeps a copy, so the first model made from it does not hold up other
requests; the start-up log gives the time as `starterTemplatesMs` (several
seconds; Fly's health check allows 30). The **Start from** cards on My models
never build it: they show the levels and sheets the Showcase seed declares
(`SHOWCASE_OUTLINE` in `@permitzip/bim-first-party/seed`, checked against the
real build by `packages/bim-first-party/__tests__/showcase-outline.test.ts`).

### Optional web host adapter

A site operator can keep a trusted web integration across image upgrades.
With `MUTINYBIM_WEB_HOST_SHA256` unset, the web server starts normally and
ignores any adapter files. This setting applies only to the web process.

1. Review a single, self-contained ES module. It must use only Node built-ins
   and export `startWebAppV1({ createApp, config, options })`. Call the supplied
   factory with the current config and the original options plus your providers.
   Return the app or a promise for it. The server calls `listen()` and `close()`.
2. Compute the lowercase SHA-256 digest of those exact bytes before copying
   them. Store the module as `host-<digest>.mjs` at the root of the persistent
   web data directory, readable only by the web service user.
3. Set `MUTINYBIM_WEB_HOST_SHA256` to that digest in the operator environment,
   independently of the data directory. Restart the web process and check
   the integration through its ordinary signed-in workflow.

The adapter runs with the full privileges of the web server. Treat it as
server code. Never take a digest from a request, an upload or the data
directory. The server checks a regular file of at most 64 MiB and loads
only the verified bytes. A missing, changed or incompatible selection stops
startup. Keep the previous file to roll back by restoring its digest.
Disable the setting only when the ordinary app can safely run on its own.

### Fly.io

`fly.toml` is the deployment at `https://app.mutinybim.com`: one machine, one
volume on `/data`, scripts pinned to `sealed`. The sign-in providers and the
link key (`MUTINYBIM_WEB_LINK_KEY`, and `_PREVIOUS` while a new key rolls in)
are Fly secrets set on the app; the operator's own secret tooling should write
the link key. From the repository root:

```bash
fly apps create mutinybim-web
fly volumes create mutinybim_web_data --app mutinybim-web --region iad --size 10 --yes
fly deploy . --config apps/mutinybim-web/fly.toml --dockerfile apps/mutinybim-web/Dockerfile --ha=false
fly logs --app mutinybim-web --no-tail | grep "script box"   # must say "the script box is sealed"
fly certs add app.mutinybim.com --app mutinybim-web
```

Always pass `--ha=false`: a second machine would start with an empty volume.
Operator commands run as the app's user:
`fly ssh console --app mutinybim-web --user mutinybim -C "sh -c 'cd /app && HOME=/tmp MUTINYBIM_WEB_DATA=/data MUTINYBIM_WEB_ORIGIN=https://app.mutinybim.com npm run web:reset-password -- person@example.com'"`.

### Diagnosing web timeouts

The web process checks its own event loop once a second after it starts listening.
If a tick runs at least two seconds late, look for `[mutinybim-web] event loop delayed`
in the web logs. The warning appears **when the loop resumes**. Compare the interval
ending at that timestamp with failed health checks and request timeouts.

- `elapsedMs` is the whole interval between ticks. `delayMs` is the excess over one second.
- `cpuMs` is process CPU time across threads for the interval. It can exceed elapsed time.
- `rssMiB` and `heapUsedMiB` are resident memory and used JavaScript heap at recovery.

Check machine CPU and memory charts alongside those readings. A delayed tick alone
cannot identify a slow request or prove memory exhaustion. A process that never
resumes cannot write this warning. Check machine exits and proxy errors too.

### Sheet and view pictures, and PDFs

`documents.renderView` and `documents.renderSheet` pictures, the PDFs of
`documents.exportModel` and everything the opt-in drawing tools draw (pictures,
view and sheet PDFs, whole sets to print or issue) are drawn on this machine, in a process of their own (`packages/bim-mcp/src/render/views.ts`),
never in the web process. Drawing a busy 3D view is seconds of solid work, and
the rasterizer is native code: in the web process it would stop every editor,
fail the health check, and take the whole app down if it crashed or ran out of
memory.

- **Limits** (`VIEW_RENDER_LIMITS`): 30 s for one run's pictures, waiting
  included; 1.5 GB of JavaScript heap and 2 GB in all per process; two runs
  drawing at once and six waiting. Past a limit the process is ended, the
  finished pictures and the script's other results still come back, and
  `render_note` says in words what wasn't drawn and what to try.
- **PDFs** share those processes and that memory, with 120 s for one run's
  PDFs (32 sheets at most) and one print drawing at a time, so pictures always
  have a turn. The heaviest 32 Showcase sheets take 12 to 19 s and 1.2 GB; in
  the web process they held up every request for 6 s, past the 5 s health
  check. A print past a limit writes no file, and `export_note` says so in
  words. A run still printing after 35 s answers `pending`, as a render does.
- **Whole sets** (`bim_print_set_pdf`, `bim_issue_set` and the print check in
  `bim_set_issue_status`) have no sheet cap, so past 32 sheets each one adds 2
  s, up to 10 minutes. All 175 Showcase sheets take 34 to 67 s to print and 1.4
  GB, and get 406 s. In the web process the print check alone held up every
  request for 14 to 23 s. They are prints too: one draws at a time, so another
  print can run out of time waiting for a long set, and says so. MCP clients
  often give up after 60 s, and a print whose caller has gone stops: a long set
  needs a client with more time, or fewer sheets at once. Past a limit nothing
  is stored or recorded and the tool says so in words. An approved issue isn't
  refused because others are drawing, and its wait for them doesn't count. Its
  revision row is saved before the sheets that print it are drawn: if the
  drawing is then stopped, the answer says the row is saved, and issuing again
  with the same details finishes it.
- **Pictures placed on sheets** are read here, as the caller, when the drawing
  meets them, and handed to its process.
- **Access** is checked here, in the web process: before linked plans are
  read, and again before each file is stored. A cancelled run stops its
  drawing. An export the person approved carries on.
- **Memory.** At most 4 GB for drawings beside the web process's own 3 GB
  heap on the 8 GB machine, and only while two heavy runs draw at once (the
  whole Showcase campus in 3D takes about 0.9 GB). If the machine still runs
  short, Linux ends a drawing's process before the web process.
- **Between runs** a process stays loaded for two minutes, because loading
  takes about 3 s. It is given the model for one job and none of the app's
  secrets.

### Render machine

Presentation renders (`rendering.renderStill`, `rendering.renderFlythrough`)
path trace on the CPU for up to 180 s. On the app's own shared-CPU machine a
large one uses up its burst, Fly then throttles the whole machine, and the
editor and everyone's scripts slow down with it. `fly.render.toml` is a
second Fly app, `mutinybim-render`, that runs the same image with another
command (`src/render-server.ts`): the same render job, on 8 dedicated
processors, with no volume and nothing kept.

- **What crosses.** The app sends the saved revision it renders (the
  outside-reader projection, as JSON, gzipped) and the request; the render
  machine sends back the file and its description. The Showcase is 4.6 MB of
  JSON, 0.7 MB sent. The file is the same, byte for byte, as a render on the
  app's machine.
- **Who can reach it.** It has no public address: only a private (flycast)
  one on the organization's network, and no `http_service`. Every request is
  signed with HMAC-SHA-384 under the shared secret, which never crosses the
  wire, and checked in constant time; every answer is signed back. Model data
  stays on Fly's private network and is never logged.
- **How much.** Two renders at once (as `MUTINYBIM_WEB_SCRIPT_RUNS`), four
  threads each, two more waiting; any more are refused in words ("busy …
  Render again in a minute"). A request takes at most 64 MB gzipped and
  256 MB of JSON. A render ends by the 180 s the app allows, counted from
  when the app asked.
- **When idle.** Fly stops the machine when no request is open and starts it
  on the next one, so it costs money only while it renders (plus its disk
  while stopped). A cold start took 8.4 s to listen locally (2.3 s with the
  TypeScript cache warm), plus Fly's start of a stopped machine; the app keeps
  sending the same job for up to a minute meanwhile, and a long call answers
  `pending` until the file is ready.
- **Modeled parts.** The render job loads the solid geometry engine before
  it takes the scene, and the render machine starts loading it as it starts
  (its log says `solid geometry engine loaded in N ms`), so modeled parts are
  traced from their solids, not their bounding boxes. If the engine can't
  load, each render's warnings say so.
- **When it can't be reached.** The render is refused in words, and nothing
  renders on the app's machine: rendering there would load the very machine
  the render machine exists to spare, and would hide an outage. Set
  `MUTINYBIM_WEB_RENDER_FALLBACK=local` on `mutinybim-web` to render there
  instead.

From the repository root, once (no secret value is typed or shown):

```bash
fly apps create mutinybim-render
fly ips allocate-v6 --private --app mutinybim-render        # http://mutinybim-render.flycast
secret="$(openssl rand -hex 32)"
fly secrets set --stage --app mutinybim-render MUTINYBIM_RENDER_SECRET="$secret"
fly secrets set --stage --app mutinybim-web MUTINYBIM_WEB_RENDER_SECRET="$secret" MUTINYBIM_WEB_RENDER_URL=http://mutinybim-render.flycast
unset secret
```

Then on every release, both apps from the same commit, the render machine
first:

```bash
build="$(git rev-parse HEAD)"
fly deploy . --config apps/mutinybim-web/fly.render.toml --dockerfile apps/mutinybim-web/Dockerfile --ha=false --no-public-ips --build-arg MUTINYBIM_BUILD="$build"
fly deploy . --config apps/mutinybim-web/fly.toml --dockerfile apps/mutinybim-web/Dockerfile --ha=false --build-arg MUTINYBIM_BUILD="$build"
fly ips list --app mutinybim-render                          # one private address, no public one
fly logs --app mutinybim-web --no-tail | grep "renders"      # "render machine at mutinybim-render.flycast"
fly logs --app mutinybim-render --no-tail | grep "solid geometry"   # "solid geometry engine loaded in N ms" once the machine has started
```

To rotate its secret with zero downtime, park the outgoing secret in
`MUTINYBIM_RENDER_SECRET_PREVIOUS` on `mutinybim-render` first, then set the
new `MUTINYBIM_RENDER_SECRET` on `mutinybim-render` (which accepts both keys
and signs each reply with whichever matched), and finally set
`MUTINYBIM_WEB_RENDER_SECRET` on `mutinybim-web`. To stop
using it, `fly secrets unset --app mutinybim-web MUTINYBIM_WEB_RENDER_URL MUTINYBIM_WEB_RENDER_SECRET`:
renders run on the app's machine again.

### Script machine

An outside assistant's scripts (`bim_run_script` previews, the run
`bim_apply_output` repeats before it saves, clash and other check scripts,
part previews and catalog lookups) run in [the sealed script box](#the-sealed-script-box).
On the app's own shared-CPU machine a heavy one (a clash check across a large
model) uses up the burst balance; Fly then throttles the whole machine, the
editor slows down, and the next scripts run past their 30 s and stop.
`fly.scripts.toml` is a third Fly app, `mutinybim-scripts`, that runs the same
image with another command (`src/script-server.ts`): the same box, on two
dedicated processors, with no volume and nothing kept.

- **What crosses.** The app still decides who may run what, reads the model
  and cuts the slice the script's manifest declares and the person may read.
  It sends the script, its values and that slice, gzipped; nothing else in a
  request is read (no limits, no flags). The script machine has no database,
  no model files and no setting but its secret, so a script there can never
  read more of a model than the app sent. It sends back the run's answer,
  which the app checks again exactly as it checks its own box's: the result's
  shape, then the kit's output parser. Applying, approvals and the model
  server stay on the app.
- **The same limits.** The box there is the box here: no network, nothing but
  the request, nobody's user, 1 GB of JavaScript memory, 30 s, 2 MB of
  output, set by the script machine itself. The 30 s stays wall-clock time,
  as everywhere the runner contract holds; on dedicated processors that
  never throttle, a script's 30 s is its own work rather than time lost
  waiting for a throttled processor. CPU time stays capped too, at 45 s.
- **Turns.** One run at a time per person and two at once
  (`MUTINYBIM_WEB_SCRIPT_RUNS`) are still kept on the app, so a person's place
  in line is the same wherever the box is. The script machine takes two at
  once and two waiting (`MUTINYBIM_SCRIPT_RUNS`, `MUTINYBIM_SCRIPT_QUEUE`);
  a run that can't get a turn within 30 s, and any past those, are refused in
  words ("busy … Run the script again in a minute").
- **Who can reach it.** No public address, only a private (flycast) one, and
  no `http_service`. Every request is signed with HMAC-SHA-384 under the
  shared secret, which never crosses the wire, and checked in constant time;
  every answer is signed back and an unsigned one is never believed. Signed
  texts start with the protocol's name, so a request signed for the render
  machine is never taken here. Scripts and model data are never logged.
- **When idle.** Fly stops the machine when no request is open and starts it
  on the next one; the app keeps handing over the same run for up to a
  minute meanwhile, and a retried send never runs twice. A run's status reads
  stay open while it runs, so the proxy never stops it mid-run.
- **When it can't be reached.** The script is refused in words, and nothing
  runs on the app's machine: running there would load the very machine the
  script machine exists to spare, and would hide an outage. Set
  `MUTINYBIM_WEB_SCRIPT_FALLBACK=local` on `mutinybim-web` to run in its own
  box instead.

From the repository root, once (no secret value is typed or shown):

```bash
fly apps create mutinybim-scripts
fly ips allocate-v6 --private --app mutinybim-scripts       # http://mutinybim-scripts.flycast
secret="$(openssl rand -hex 32)"
fly secrets set --stage --app mutinybim-scripts MUTINYBIM_SCRIPT_SECRET="$secret"
fly secrets set --stage --app mutinybim-web MUTINYBIM_WEB_SCRIPT_SECRET="$secret" MUTINYBIM_WEB_SCRIPT_URL=http://mutinybim-scripts.flycast
unset secret
```

Then on every release, all apps from the same commit, the script machine
before the app:

```bash
build="$(git rev-parse HEAD)"
fly deploy . --config apps/mutinybim-web/fly.scripts.toml --dockerfile apps/mutinybim-web/Dockerfile --ha=false --no-public-ips --build-arg MUTINYBIM_BUILD="$build"
fly deploy . --config apps/mutinybim-web/fly.toml --dockerfile apps/mutinybim-web/Dockerfile --ha=false --build-arg MUTINYBIM_BUILD="$build"
fly ips list --app mutinybim-scripts                         # one private address, no public one
fly logs --app mutinybim-scripts --no-tail | grep "script box" # "the script box is sealed", else why it isn't
fly logs --app mutinybim-web --no-tail | grep "scripts"      # "sealed, on the script machine at mutinybim-scripts.flycast"
```

To rotate its secret with zero downtime, park the outgoing secret in
`MUTINYBIM_SCRIPT_SECRET_PREVIOUS` on `mutinybim-scripts` first, then set the
new `MUTINYBIM_SCRIPT_SECRET` there (it takes both and signs each reply with
whichever matched), then set `MUTINYBIM_WEB_SCRIPT_SECRET` on `mutinybim-web`,
and finally unset the previous one. To stop using it,
`fly secrets unset --app mutinybim-web MUTINYBIM_WEB_SCRIPT_URL MUTINYBIM_WEB_SCRIPT_SECRET`:
scripts run in the app's own box again.

## Embedded storage backends

An embedded host can also supply `records: (config) => WebStore` independently
of its login provider. Prepare an asynchronous backend before `createApp`, then
return it from this synchronous factory. The app passes that exact store to
the storage factory and closes it after storage cleanup, including failed
cleanup. Omitting `records` retains the existing configured Supabase or local
SQLite choice. The host must enforce the records backend’s identity and access
contract; this option does not provide shared model authority by itself.

A host that needs the verified native session during backend calls can opt into
`withVerifiedSession(session, action)`. The app looks up the existing cookie in
its records store for browser requests, and rechecks the exact bound native
session before each socket message. The callback receives only its persisted
session ID and account ID, or `null` for anonymous, agent-key or assistant access;
it receives no bearer or cookie. Run `action` inside the host's explicit verified
context and independently check its authorization. Cleanup does not require a
live session. Assistant requests run without consulting the browser account.
If the records store cannot verify a native socket session, the app closes the
connection and discards queued messages. Omitting the callback keeps existing
request and socket behavior.

An embedded host can pass a `storage` factory to `createApp`. It receives
`{ config, db }` and returns one complete `WebStorage` bundle: `models`,
`creator`, `files`, `library`, and `close`. The structural contracts live in
`src/web-storage.ts`; the model publication capability needs only Main's
sequencer reads and submit operation, plus confirmation that the model saved.

Omitting the factory keeps the existing local constructors, paths and model
durability. An injected factory supplies every component; there are no
per-component local fallbacks. Prepare asynchronous connections before calling
`createApp`. A backend with open-ended retries should supply `beginShutdown`
to wake those operations and end retries without releasing resources. Forward
that hook when wrapping local storage. The app then drains active requests,
tool calls and background work before calling the
bundle's `close`, then closes the app-owned records store, including when bundle
cleanup fails. A bundle must not close that shared records store itself.

This extension point does not make a backend safe for multiple replicas.
The host must provide shared model ownership, durable creation/fork recovery,
exact branch access, consistent file/library storage and appropriate metadata
transactions. In particular, `hubFor` must reach the shared model owner rather
than create a competing local authority. App authentication and route checks
still apply; backend methods must preserve their documented scope checks.

The bundle covers these web stores, not every local output in the process.
Assistant tools still use a local drawing-tools host for some non-set outputs,
and script work directories and the editor build remain local. Shared storage,
restart, recovery and replica behavior need their own integration evidence.

## Hosted library writes

The hosted app allows signed-in users to save personal assets and materials.
Omit `id` on creation (201). To update your own entry, include its returned
`id` and the complete replacement fields (200). An unknown or inaccessible
ID returns 404. Saves cannot transfer ownership or change scope. Model team
membership does not imply library publishing rights. The hosted app denies
firm and community saves until it has a verified library publishing policy.
Existing community entries remain visible. Firm entries require a matching
verified team, including for download counters.

The single-process disk store limits new blobs to 128 MiB per account and
1 GiB in total, charging at least 64 KiB per unique file. It keeps 1 GiB of
disk headroom on admission. Repeated content does not add a charge. Accounting
uses the persisted library index, including previously uploaded blobs. Limit
responses are 413 (account) and 507 (volume or total). Each account can make
60 library writes per minute, including at most 12 upload attempts. At most
four uploads can be in flight per process. Busy clients receive 429.

## Limits today

- One machine. Each model is written to disk within a second of each change,
  whole (Main with its history, branches, saved versions), so very long-lived
  models grow their file; a deployment that outgrows that points the editor at
  a model server with a Postgres commit store.
- Sharing is by invitation to an email address on the same server. Someone
  without an account signs up with that address and confirms it before they
  can accept.
- The editor screens that need hosted storage (firm part libraries, stored
  drawings, linked models (IFC or Revit), code studies, file storage) say in words that
  they are not available here; the rest of the editor works.
- The editor's Export IFC, Print set and Issue set show disabled, with the
  reason as their tooltip, because this app doesn't serve them to the editor.
  A connected assistant prints and issues sets and exports IFC with a script
  (`documents.exportModel`, format `"ifc"`); the files land on the model's
  Files page.
- Saving a code of record (Manage › Codes) saves it in the model. This app
  keeps no sign-off log, so there is nobody to tell and no error is shown.
- Local sign-up leaves the address unconfirmed. When SMTP is enabled, the account holder can request a confirmation link in Settings; otherwise the operator confirms it with `npm run web:confirm-email`.
- A tool call that was waiting for the person when the server restarted
  ends; the request stays on the approvals page and lands if approved.
- The Files page lists printed and issued sets. A single printed sheet or
  view (`bim_print_sheet_pdf`, `bim_print_view_pdf`) is still kept under the
  data folder per person with no page to download it: its path doesn't say
  which model it came from.

## Files

| File | What |
| --- | --- |
| `src/server.ts` | Starts the app. |
| `src/app.ts` | Routes, forms, sessions, sharing, the editor routes and the model server socket. |
| `src/admin.ts` | Operator commands (`npm run web:reset-password`, `npm run web:confirm-email`). |
| `src/mailer.ts` | The `Mailer` interface, the fixed plain-text email templates and the SMTP transport (Nodemailer). |
| `src/config.ts` | The settings above. |
| `src/db.ts` | Accounts, sessions, models, shares, reset links, agent keys and assistant sign-ins (SQLite). |
| `src/assistant-auth.ts` | The assistants' sign-in: metadata, registration, PKCE codes, tokens. |
| `src/assistant-tools.ts` | `/mcp` and `/packs/<family>/mcp`: the bim-mcp tool server hosted per person, with rights and approvals. |
| `src/assistant-approvals.ts` | Asking the person before a change lands (kept in the database). |
| `src/script-sandbox.ts` | The sealed script box and its queue. |
| `src/models.ts` | Serving and saving models (bim-sync's in-memory host, saved whole to one file per model). |
| `src/model-files.ts` | The `model_files` table: one row per stored file of a model (SQLite; the Postgres side is in `db/migrations/`). |
| `src/model-file-store.ts` | Where printed and issued sets are stored: writes the row when a set lands, lists earlier sets once, removes a deleted model's sets. |
| `src/oauth.ts` | "Log in with …" (OAuth 2.1 with PKCE, dynamic registration, UserInfo). |
| `src/linked-hosts.ts` | Linked hosts: the narrow pass (kept encrypted), the host's list, and assistants' calls sent to the host's tool server. |
| `src/secrets.ts` | Password hashing, random tokens and their digests. |
| `src/pages.tsx`, `src/ui.tsx` | The server-rendered pages, drawn with `@permitzip/bim-ui` components and theme. |
| `styles/app.css` | Tailwind over the same primitives; no colors of its own. |
| `tsconfig.runtime.json` | What tsx reads to run the app (automatic JSX for server rendering). |
| `client/entry.tsx` | The editor page: the editor plus the hosted bar and Ask AI. |
| `client/ai.ts`, `client/settings.ts` | Bring-your-own-AI in the browser. |
| `public/confirm.js` | The confirm-before-delete script. |

A host may additionally include `comparison` in an authorized `ReviewDetail`.
It is an opt-in, read-only published projection: a title, summary and up to 32
named part changes with a rationale and selected placement/parameter fields.
It contains no private branch, commands, documents or type catalog. The host
must independently authorize these selected fields for that exact publication,
recipient, sign-in, firm, model/copy and revision, including on every watch pulse.
Merely supplying a model ID or an element ID does not authorize publication.

Only a native-preview-capable client sends `previewComparison: true`; sheet-only
preview requests still refuse comparison geometry and its confirmation.
When a publication preview includes a comparison, the seller opens the same
native Before/After view, marked **Publication preview — Not yet published**.
The preview frames the existing and proposed geometry together, including
new parts outside the saved model. Returning requires a live 3D canvas and
geometry for every selected part. The preview continues checking its exact
scope while that view is open. Returning
to the named audience enables a separate explicit Publish action; it does not
publish automatically. A changed preview retires the comparison and consent.
The publish request includes `includeComparison: true` only for this reviewed
comparison. Providers must require that explicit flag for sealed model changes,
so an older client that ignores comparison fields cannot confirm unseen geometry.

The existing editor supplies the surrounding model, type definitions, levels,
phases and sheets from its normal authorized connection. It overlays only the
published fields using the existing native proposal/sheet renderer; missing
context, a changed revision/copy, disconnection or a lost review watch closes
the comparison. Before/After and Open in model do not apply a proposal or grant
access to a private branch. Unsupported element kinds are withheld. This path
does not enable the development proposal queue or its apply/rebase endpoints.

### Export a saved sheet from the core script tools

On Main, use `bim_script_reference({ example: "export-sheet-pdf" })`. The example
prints Showcase M-101. For another sheet, set its number explicitly in the script.

```ts
documents.exportModel(ctx, { format: "pdf", scope: { sheet: "M-101" } });
```

This writes one review PDF per request in **Files → Sheet PDFs**. Download it
while signed in to the model. No revision or issue mark is added. For a script
that edits the model, the export follows the approved save.

For a saved sheet on an open proposal, run `branch-ifc-revisions` on Main
first. With edit access to the proposal, use the complete revision array as
`reads.linkedRevisions` on the branch. The proposal may be made from Main or
from another open proposal. A read-only script can call
`documents.renderSheet` or export a sheet PDF. The web assistant reads the
saved proposal views, cuts Main's current IFC and keeps the PDF with the
proposal. A pinned script may edit the model instead. Export the sheet in a
separate script after the edit is saved. Other exports also require a
separate script. Refresh the revisions if a file or placement changes: the
refusal names the current ones.

Plan and reflected ceiling plan viewports use the same authorized IFC cuts as
the web plan renderer. A missing or ambiguous storey must be resolved before
printing. Check the returned linked plan count and print notes. Section and 3D
viewports print native geometry only. Keep the original sheet and linked
sources for coordination. The legacy single-sheet pack tool stores a local
file and does not use this route.
