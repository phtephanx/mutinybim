/** @jsxRuntime automatic */
/**
 * The app's pages, each a function of what it shows, drawn only with the
 * MutinyBIM primitives (packages/bim-ui). Every list has an empty state;
 * every form says what went wrong in words.
 */
import { EarlyAccessInvite, type EarlyAccessProvider } from "./early-access";
import type { HostedApprovalCard, HostedApprovalDetail, HostedApprovalSubmission } from "./hosted-approvals";
import type { ComponentProps, ReactNode } from "react";
import { randomUUID } from "node:crypto";
import { StorageCard, StorageLink, UploadCard } from "./upload-views";
import type { Usage, Upload } from "./uploads";
import { cliGrant } from "./cli-grant";
import { requestedPlanReview, returnedPlanReview } from "./approval-feedback";
import { ApprovalPlanView, type ApprovalPlanMode } from "./approval-plan-view";
import { approvalPlanEvidence, type ApprovalStanding } from "./approval-plan";
import { Alert, Badge, Button, buttonVariants, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, cn, Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, Field, FieldHint, Input, Label, NativeSelect, Separator, Textarea } from "@permitzip/bim-ui";
import type { OAuthProviderConfig, QuoteConfig, WebConfig } from "./config";
import { approvalTitle, type PendingApproval } from "./assistant-approvals";
import { ConsequencesCard } from "./consequences-card";
import { CONSEQUENCES_HEADING, readConsequenceLines } from "@permitzip/bim-script";
import type { ActiveSessionRow, AgentKeyRow, AssistantGrantRow, LinkedModelRow, ModelAccess, ModelCreation, ModelRow, SharedModelRow, ShareRow, UserRow } from "./db";
import type { LinkedProvider, LinkedView } from "./linked-hosts";
import { DEFAULT_STARTER, HOST_STARTER_ADDONS, previewsOfStarters, type ModelSummary, type PrivateCopySharing, type StarterPreview } from "./models";
import { fileGroups, fileKindHint, fileKindLabel, formatBytes, type ModelFile, type ModelFileDetail } from "./model-files";
import { INVITATION_DAYS, type Invitation, type InvitationCard } from "./model-invitations";
import type { Transfer } from "./model-transfers";
import type { PublishableNote } from "./note-publication";
import { formatWhen, page, waitingApprovalsOf, type Flash, type FrameUser } from "./ui";

function frameUser(user: UserRow): FrameUser {
  return { displayName: user.display_name, email: user.email, scheme: user.color_scheme, waitingApprovals: waitingApprovalsOf(user.id) };
}

function providerName(p: OAuthProviderConfig): string {
  return p.label.replace(/^Log in with /i, "");
}

function PageTitle({ children, lede }: { children: ReactNode; lede?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-3xl leading-tight">{children}</h1>
      {lede ? <p className="max-w-prose text-base/relaxed text-(--mutiny-muted)">{lede}</p> : null}
    </div>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="currentColor">
      <path d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.92 2.29-1.97 2.99v2.48h3.19c1.86-1.72 2.94-4.25 2.94-7.24 0-.42-.04-.83-.11-1.21h-.14Z" />
      <path d="M12.17 22c2.66 0 4.89-.88 6.52-2.38l-3.19-2.48c-.88.59-2.01.94-3.33.94-2.56 0-4.73-1.73-5.51-4.05H3.37v2.55A9.83 9.83 0 0 0 12.17 22Z" />
      <path d="M6.66 14.03a5.9 5.9 0 0 1 0-3.79V7.69H3.37a9.83 9.83 0 0 0 0 8.89l3.29-2.55Z" />
      <path d="M12.17 5.92c1.45 0 2.74.5 3.76 1.48l2.82-2.82C17.05 2.99 14.82 2 12.17 2a9.83 9.83 0 0 0-8.8 5.69l3.29 2.55c.78-2.32 2.95-4.05 5.51-4.32Z" />
    </svg>
  );
}

function GoogleAuthButton({ config, returnTo }: { config: WebConfig; returnTo: string }) {
  if (!config.supabase?.google) return null;
  return (
    <>
      <Button asChild size="lg" variant="outline" className="w-full">
        <a href={`/auth/supabase/google/start?return_to=${encodeURIComponent(returnTo)}`}>
          <GoogleMark />
          Continue with Google
        </a>
      </Button>
      <div className="flex items-center gap-3 text-xs text-(--mutiny-muted)">
        <Separator className="flex-1" />
        or with email
        <Separator className="flex-1" />
      </div>
    </>
  );
}

function OrgProviderButtons({ providers, returnTo, mode }: { providers: readonly OAuthProviderConfig[]; returnTo: string; mode: "login" | "signup" }) {
  if (providers.length === 0) return null;
  const heading = mode === "signup" ? "Already have an organization account?" : "or with an organization";
  const hint =
    mode === "signup"
      ? "Only for existing accounts on that platform — use the form above to create a free MutinyBIM account."
      : "For existing organization accounts only (not for new public sign-ups).";
  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex items-center gap-3 text-xs text-(--mutiny-muted)">
        <Separator className="flex-1" />
        {heading}
        <Separator className="flex-1" />
      </div>
      <p className="text-xs text-(--mutiny-muted)">{hint}</p>
      <div className="flex flex-col gap-2">
        {providers.map((p) => (
          <Button key={p.id} asChild size="default" variant="outline" className="w-full">
            <a href={`/auth/${p.id}/start?return_to=${encodeURIComponent(returnTo)}`}>{p.label}</a>
          </Button>
        ))}
      </div>
    </div>
  );
}

function TextField({ label, hint, ...input }: { label: string; hint?: string } & ComponentProps<typeof Input>) {
  const id = `f-${input.name ?? label}`;
  return (
    <Field>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...input} />
      {hint ? <FieldHint>{hint}</FieldHint> : null}
    </Field>
  );
}

function ConfirmForm({ action, question, children, className }: { action: string; question: string; children: ReactNode; className?: string }) {
  return (
    <form method="post" action={action} data-confirm={question} className={className}>
      {children}
    </form>
  );
}

export function landingPage(config: WebConfig): string {
  const points: readonly [string, string][] = [
    ["Your models, saved.", "Open them from any computer, with branches and saved versions kept."],
    ["Work together.", "Share a model with a colleague to view or edit, and see each other's changes live."],
    ["Your AI, your bill.", "Paste your own Claude, ChatGPT, Grok or OpenRouter key, or connect your assistant app. This app pays for no AI and never sees your key."],
    ["Open source.", "The same engine runs on your own computer with npm run demo."],
  ];
  return page(
    <div className="flex flex-col gap-8 py-6">
      <div className="flex flex-col items-start gap-5">
        <Badge variant="secondary">Free · open source · every trade</Badge>
        <h1 className="max-w-3xl text-4xl leading-tight sm:text-5xl">A building model you can open in a browser, free.</h1>
        <p className="max-w-2xl text-lg/relaxed text-(--mutiny-muted)">MutinyBIM is an open-source building model for every trade: plans, 3D, sheets and schedules, with several people editing the same model live. Bring your own AI assistant to work beside you.</p>
        <div className="flex flex-wrap gap-2">
          {config.signupOpen ? (
            <Button asChild size="lg">
              <a href="/signup">Create a free account</a>
            </Button>
          ) : null}
          <Button asChild size="lg" variant="outline">
            <a href="/login">Log in</a>
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {points.map(([title, text]) => (
          <Card key={title} className="gap-1.5 p-4">
            <CardTitle className="text-base">{title}</CardTitle>
            <CardDescription>{text}</CardDescription>
          </Card>
        ))}
      </div>
    </div>,
    { title: "Free building models", user: null, quote: null },
  );
}

export function loginPage(config: WebConfig, options: { email?: string; returnTo: string; flash?: Flash }): string {
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Log in</CardTitle>
        <CardDescription>Open your models and the ones shared with you.</CardDescription>
      </CardHeader>
      <CardContent>
        <GoogleAuthButton config={config} returnTo={options.returnTo} />
        <form method="post" action="/login" className="flex flex-col gap-3">
          <input type="hidden" name="return_to" value={options.returnTo} />
          <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={options.email ?? ""} />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" required minLength={8} />
          <Button type="submit" size="lg">
            Log in
          </Button>
        </form>
        <OrgProviderButtons providers={config.providers} returnTo={options.returnTo} mode="login" />
      </CardContent>
      <CardFooter className="justify-between text-sm text-(--mutiny-muted)">
        <a href="/forgot">Forgot your password?</a>
        {config.signupOpen ? <a href={options.returnTo === "/models" ? "/signup" : `/signup?return_to=${encodeURIComponent(options.returnTo)}`}>Create a free account</a> : null}
      </CardFooter>
    </Card>,
    { title: "Log in", user: null, quote: null, flash: options.flash ?? null, narrow: true },
  );
}

export function signupPage(config: WebConfig, options: { email?: string; name?: string; returnTo: string; flash?: Flash }): string {
  const loginHref = options.returnTo === "/models" ? "/login" : `/login?return_to=${encodeURIComponent(options.returnTo)}`;
  if (!config.signupOpen) {
    return page(
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Sign-ups are closed for now</CardTitle>
          <CardDescription>New accounts can't be made on this server right now.</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild>
            <a href={loginHref}>Log in to an existing account</a>
          </Button>
        </CardFooter>
      </Card>,
      { title: "Sign up", user: null, quote: null, narrow: true },
    );
  }
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Create a free account</CardTitle>
        <CardDescription>Free models, shared with whoever you choose.</CardDescription>
      </CardHeader>
      <CardContent>
        <GoogleAuthButton config={config} returnTo={options.returnTo} />
        <form method="post" action="/signup" className="flex flex-col gap-3">
          <input type="hidden" name="return_to" value={options.returnTo} />
          <TextField label="Your name" hint="People editing with you see it." name="name" autoComplete="name" required maxLength={80} defaultValue={options.name ?? ""} />
          <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={options.email ?? ""} />
          <TextField label="Password" hint="At least 8 characters." name="password" type="password" autoComplete="new-password" required minLength={8} />
          <label className="flex items-start gap-2 text-sm text-(--mutiny-muted)">
            <input type="checkbox" name="agree" value="1" required className="mt-1" />
            <span>
              I agree to the <a href="/terms">Terms of use</a> and the <a href="/privacy">Privacy notice</a>.
            </span>
          </label>
          <Button type="submit" size="lg">
            Create account
          </Button>
        </form>
        <OrgProviderButtons providers={config.providers} returnTo={options.returnTo} mode="signup" />
      </CardContent>
      <CardFooter className="text-sm text-(--mutiny-muted)">
        Already have one?&nbsp;<a href={loginHref}>Log in</a>
      </CardFooter>
    </Card>,
    { title: "Sign up", user: null, quote: null, flash: options.flash ?? null, narrow: true },
  );
}

/** A short legal page: a title and paragraphs, in the same narrow frame as the forms. */
function legalPage(title: string, paragraphs: ReactNode[]): string {
  return page(
    <div className="flex flex-col gap-4 text-sm/relaxed">
      <h1 className="text-2xl">{title}</h1>
      {paragraphs.map((text, i) => (
        <p key={i}>{text}</p>
      ))}
      <p className="text-(--mutiny-muted)">Last updated November 9, 2026.</p>
    </div>,
    { title, user: null, quote: null, narrow: true },
  );
}

/**
 * Terms of use. Short on purpose: the software is Apache-2.0, the hosted
 * service is provided as-is, and the person keeps their models.
 */
export function termsPage(): string {
  return legalPage("Terms of use", [
    "These terms cover the hosted MutinyBIM app at app.mutinybim.com, run by PermitZIP. The MutinyBIM software itself is open source under the Apache License 2.0: you can read, use and change the code from the public repository, and that license governs the code.",
    <>
      <strong>The service is provided as is.</strong> It is free and comes with no warranty of any kind, including that it will be available, error-free or fit for a particular purpose. To the fullest extent the law allows, PermitZIP is not liable for any loss or damage from using the service, including lost models or lost time. Nothing here limits liability the law does not let us limit.
    </>,
    "You own the models you make. You give us permission only to store them and to show them to the people you share them with. Don't upload anything you don't have the right to, and don't use the service to break the law or to attack the service or other people.",
    "You can stop using the service at any time, and you can ask us to delete your account and models. We may suspend or close an account that breaks these terms, and we may change or stop the service. If we change these terms, the date at the bottom changes and the new terms apply from then on.",
  ]);
}

/**
 * Privacy notice. What is stored, what never reaches the server (the AI key),
 * and how to ask for deletion.
 */
export function privacyPage(): string {
  return legalPage("Privacy notice", [
    "This notice covers the hosted MutinyBIM app at app.mutinybim.com, run by PermitZIP.",
    <>
      <strong>What we store:</strong> your name, your email address, a one-way hash of your password (never the password itself), your models, and who you share them with. We also keep a short server log of requests, which includes your IP address, so we can run and protect the service.
    </>,
    <>
      <strong>What we never see:</strong> your AI key. It stays in your browser and goes straight from there to your own AI provider. We don't receive it, store it or pay for your AI use.
    </>,
    "We use this information to run your account and your models, and for nothing else. We don't sell it and we don't use it for advertising. If you sign in with another provider, we receive only the name and email that provider shares.",
    "You can ask us to export or delete your account and models, and to correct your name or email. Email the address on the PermitZIP website and we'll do it. Some records, such as server logs, are kept only as long as we need them to run and secure the service.",
  ]);
}

/** Password recovery: sends a reset email through Supabase Auth or the app's own mail, otherwise explains local recovery. */
export function forgotPage(config: WebConfig, options: { email?: string; flash?: Flash; mail?: boolean } = {}): string {
  if (config.supabase || options.mail) {
    return page(
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Reset your password</CardTitle>
          <CardDescription>Enter the email address on your account and we'll send a one-time reset link.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" action="/forgot" className="flex flex-col gap-3">
            <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={options.email ?? ""} />
            <Button type="submit" size="lg">
              Send reset link
            </Button>
          </form>
          {config.supabase?.google ? (
            <p className="text-xs text-(--mutiny-muted)">
              Signed up with Google? You don't need a password — use <strong>Continue with Google</strong> on the log-in page.
            </p>
          ) : null}
        </CardContent>
        <CardFooter>
          <Button asChild variant="ghost">
            <a href="/login">Back to log in</a>
          </Button>
        </CardFooter>
      </Card>,
      { title: "Forgot your password", user: null, quote: null, flash: options.flash ?? null, narrow: true },
    );
  }
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Forgot your password?</CardTitle>
        <CardDescription>This server sends no email, so there are two ways back in.</CardDescription>
      </CardHeader>
      <CardContent>
        {config.providers.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p>
              <strong>If you linked {config.providers.map(providerName).join(" or ")}</strong> to your account, log in with it, then set a new password under Settings → Password. No old password is needed for ten minutes after that sign-in.
            </p>
            {config.providers.map((p) => (
              <Button key={p.id} asChild variant="outline" className="w-full">
                <a href={`/auth/${p.id}/start?return_to=%2Fsettings%23password`}>{p.label}</a>
              </Button>
            ))}
          </div>
        ) : null}
        <p>
          <strong>Otherwise, ask whoever runs this server</strong> for a reset link. They make one with <code>npm run web:reset-password -- you@example.com</code>; it works once, for one hour.
        </p>
      </CardContent>
      <CardFooter>
        <Button asChild variant="ghost">
          <a href="/login">Back to log in</a>
        </Button>
      </CardFooter>
    </Card>,
    { title: "Forgot your password", user: null, quote: null, flash: options.flash ?? null, narrow: true },
  );
}

/** What an invitation link shows the signed-in account. Nothing about the invitation shows unless the address matches and is confirmed. */
export function invitationPage(user: UserRow, view: { readonly state: "open"; readonly card: InvitationCard } | { readonly state: "unconfirmed"; readonly mail: boolean } | { readonly state: "unavailable" }): string {
  const frame = { title: "Invitation", user: frameUser(user), quote: null, flash: null, narrow: true };
  if (view.state === "unavailable") {
    return page(
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">This invitation doesn't work here</CardTitle>
          <CardDescription>
            It may be for a different address, cancelled, replaced by a newer invitation, already answered or expired. You're logged in as {user.email}. If it was meant for you, ask the model's owner to invite this address again.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild><a href="/models">My models</a></Button>
        </CardFooter>
      </Card>,
      frame,
    );
  }
  if (view.state === "unconfirmed") {
    return page(
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Confirm your email first</CardTitle>
          <CardDescription>
            {view.mail
              ? `Invitations open for a confirmed address. Check ${user.email} for a confirmation link, or send a new one in Settings. Confirm your email, then open this invitation again.`
              : `Invitations open for a confirmed address, and ${user.email} isn't confirmed yet. This server sends no email, so ask whoever runs this server to confirm it, or link a sign-in provider that vouches for it in Settings.`}
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild><a href="/settings">Go to Settings</a></Button>
        </CardFooter>
      </Card>,
      frame,
    );
  }
  const { card } = view;
  return page(
    <Card data-testid="invitation">
      <CardHeader>
        <CardTitle className="text-2xl">Join “{card.model_name}”?</CardTitle>
        <CardDescription>
          {card.inviter_name} invited {card.email} to {card.role === "edit" ? "edit" : "view"} this model. The invitation expires {formatWhen(card.expires_at)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex gap-2">
        <form method="post" action={`/invitations/${card.id}/accept`}>
          <Button type="submit" size="lg">Accept invitation</Button>
        </form>
        <form method="post" action={`/invitations/${card.id}/decline`}>
          <Button type="submit" size="lg" variant="outline">Decline</Button>
        </form>
      </CardContent>
    </Card>,
    frame,
  );
}

/** Confirms the signed-in account's address from a mailed link, with one button so nothing changes on a plain visit. */
export function confirmEmailPage(user: UserRow, options: { token: string; refused?: boolean }): string {
  const email = user.email;
  const confirmed = Boolean(user.email_confirmed_at);
  if (options.refused) {
    return page(
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">That confirmation link doesn't work here</CardTitle>
          <CardDescription>
            It may be for a different account, already used, more than a day old, or sent to an earlier address. You're logged in as {email}. Send a new link from Settings.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild>
            <a href="/settings">Go to Settings</a>
          </Button>
        </CardFooter>
      </Card>,
      { title: "Confirm your email", user: frameUser(user), quote: null, flash: null, narrow: true },
    );
  }
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Confirm your email</CardTitle>
        <CardDescription>
          {confirmed ? `${email} is already confirmed.` : `Confirm ${email} for the account you're logged in to.`}
        </CardDescription>
      </CardHeader>
      {confirmed ? null : (
        <CardContent>
          <form method="post" action={`/confirm/${encodeURIComponent(options.token)}`} className="flex flex-col gap-3">
            <Button type="submit" size="lg">
              Confirm {email}
            </Button>
          </form>
        </CardContent>
      )}
      <CardFooter>
        <Button asChild variant="ghost">
          <a href="/settings">Back to Settings</a>
        </Button>
      </CardFooter>
    </Card>,
    { title: "Confirm your email", user: frameUser(user), quote: null, flash: null, narrow: true },
  );
}

export function supabaseResetPage(options: { email: string; flash?: Flash }): string {
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Set a new password</CardTitle>
        <CardDescription>For {options.email}. You are signed out everywhere else once it is saved.</CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" action="/reset-password" className="flex flex-col gap-3">
          <TextField label="New password" hint="At least 8 characters." name="password" type="password" autoComplete="new-password" required minLength={8} />
          <Button type="submit" size="lg">
            Save and log in
          </Button>
        </form>
      </CardContent>
    </Card>,
    { title: "Reset your password", user: null, quote: null, flash: options.flash ?? null, narrow: true },
  );
}

export function resetPage(options: { token: string; email: string | null; flash?: Flash }): string {
  if (!options.email) {
    return page(
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">That reset link doesn't work</CardTitle>
          <CardDescription>It was already used, or it is more than an hour old. Ask for a new one.</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild>
            <a href="/forgot">Ways back in</a>
          </Button>
        </CardFooter>
      </Card>,
      { title: "Reset your password", user: null, quote: null, flash: options.flash ?? null, narrow: true },
    );
  }
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Set a new password</CardTitle>
        <CardDescription>For {options.email}. You are signed out everywhere else once it is saved.</CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" action={`/reset/${encodeURIComponent(options.token)}`} className="flex flex-col gap-3">
          <TextField label="New password" hint="At least 8 characters." name="password" type="password" autoComplete="new-password" required minLength={8} />
          <Button type="submit" size="lg">
            Save and log in
          </Button>
        </form>
      </CardContent>
    </Card>,
    { title: "Reset your password", user: null, quote: null, flash: options.flash ?? null, narrow: true },
  );
}

function ModelEmpty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Empty className="rounded-[calc(var(--mutiny-radius)*2)] border border-dashed border-(--mutiny-border) bg-(--mutiny-panel)">
      <EmptyHeader>
        <EmptyMedia>
          <img src="/assets/bim-ui/mutiny-icon.svg" alt="" width={44} height={44} />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function OwnModel({ m }: { m: ModelRow }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col">
        <a href={`/m/${m.id}?view=plan`} className="truncate font-semibold">
          {m.name}
        </a>
        <span className="text-xs text-(--mutiny-muted)">Changed {formatWhen(m.updated_at)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button asChild size="sm">
          <a href={`/m/${m.id}?view=plan`}>Open</a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={`/models/${m.id}/share`}>Share</a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={`/models/${m.id}/publish-notes`}>Publish notes</a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={`/models/${m.id}/files`}>Files</a>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href={`/models/${m.id}/fork`}>Fork</a>
        </Button>
        <details className="group relative">
          <summary data-slot="button" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "cursor-pointer list-none")}>
            Rename
          </summary>
          <form method="post" action={`/models/${m.id}/rename`} className="absolute right-0 z-10 mt-1 flex w-72 gap-1.5 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-panel) p-2 shadow-md">
            <Input name="name" required maxLength={120} defaultValue={m.name} aria-label="New name" className="h-8" />
            <Button type="submit" size="sm">
              Save
            </Button>
          </form>
        </details>
        <ConfirmForm action={`/models/${m.id}/delete`} question={`Delete “${m.name}”? People editing it are disconnected and lose access, and its printed and issued sets are deleted. This can't be undone from here.`}>
          <Button type="submit" size="sm" variant="ghost" className="text-(--mutiny-danger)">
            Delete
          </Button>
        </ConfirmForm>
      </div>
    </li>
  );
}

export function forkPage(config: WebConfig, user: UserRow, model: ModelRow, revision: number): string {
  return page(
    <Card>
      <CardHeader>
        <CardTitle>Fork “{model.name}”</CardTitle>
        <CardDescription>
          Create a separate model from saved revision {revision}. The design is copied without internal notes, sharing grants,
          history, or issued files. Edits to the new model do not affect the original.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" action={`/models/${model.id}/fork`} className="flex flex-col gap-4">
          <input type="hidden" name="creation_key" value={randomUUID()} />
          <input type="hidden" name="source_revision" value={revision} />
          <Field>
            <Label htmlFor="fork-model-name">New model name</Label>
            <Input id="fork-model-name" name="name" required maxLength={120} defaultValue={`${model.name} copy`.slice(0, 120)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit">Create fork</Button>
            <Button asChild variant="outline"><a href="/models">Cancel</a></Button>
          </div>
        </form>
      </CardContent>
    </Card>,
    { title: "Fork model", user: frameUser(user), quote: config.quote, flash: null, narrow: true },
  );
}

/** The models a person may open on their linked hosts, and the state of each host (models page). */
export interface LinkedModelsView {
  readonly sections: readonly LinkedView[];
  /** A provider is a linked host but the server has no link key (shown to people who use that provider). */
  readonly keyMissing: readonly OAuthProviderConfig[];
  /** Organization providers whose configured email domain matches the signed-in user and are not yet linked or dismissed. */
  readonly linkPrompts?: readonly OAuthProviderConfig[];
}

function LinkedRow({ row, host }: { row: LinkedModelRow; host: string }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2.5">
      <span className="min-w-0 flex-1 truncate font-semibold">{row.label}</span>
      <Badge variant={row.can_edit ? "default" : "secondary"}>{row.can_edit ? "Can edit" : "View only"}</Badge>
      {row.open_url ? (
        <Button asChild size="sm">
          <a href={row.open_url} target="_blank" rel="noopener noreferrer">
            Open in {host}
          </a>
        </Button>
      ) : (
        <span className="text-xs text-(--mutiny-muted)">Open it from {host}.</span>
      )}
    </li>
  );
}

function LinkedSection({ view }: { view: LinkedView }) {
  const { provider, state, rows } = view;
  const host = providerName(provider);
  const label = provider.models.label;
  const start = `/auth/${provider.id}/models/start?return_to=%2Fmodels`;
  return (
    <Card data-testid={`linked-${provider.id}`}>
      <CardHeader>
        <CardTitle>{label}</CardTitle>
        <CardDescription>Access and sharing are managed in {host}.</CardDescription>
      </CardHeader>
      <CardContent>
        {state === "not_linked" ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-sm">See your {label} here, beside your own models.</p>
            <Button asChild>
              <a href={start}>Show my {label}</a>
            </Button>
          </div>
        ) : state === "reconnect" ? (
          <div className="flex flex-wrap items-center gap-3" role="status">
            <p className="flex-1 text-sm">{host} needs you to reconnect. Nothing changed in your own models.</p>
            <Button asChild>
              <a href={start}>Reconnect</a>
            </Button>
          </div>
        ) : state === "down" ? (
          <div className="flex flex-wrap items-center gap-3" role="status">
            <p className="flex-1 text-sm">{host} can't be reached right now. Your own models are fine.</p>
            <Button asChild variant="outline">
              <a href="/models?fresh=1">Try again</a>
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <ModelEmpty title={`No ${label} to open`}>{host} lists only projects with a building model that you can open there.</ModelEmpty>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="linked-models">
            {rows.map((row) => (
              <LinkedRow key={row.alias_id} row={row} host={host} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ModelStarterPreview({ starter }: { readonly starter: StarterPreview }) {
  const sheetsShown = starter.sheets.slice(0, 3);
  const more = starter.sheets.length - sheetsShown.length;
  return (
    <Card className="gap-2 p-3" data-testid={`starter-preview-${starter.kind}`}>
      <CardTitle className="text-base">{starter.label}</CardTitle>
      <dl className="flex flex-col gap-2 text-sm">
        <div>
          <dt className="font-medium">Levels and datums</dt>
          <dd className="text-(--mutiny-muted)">{starter.levels.length
            ? starter.levels.map(({ name, datum }) => datum ? `${name} (datum)` : name).join(", ")
            : "None"}</dd>
        </div>
        <div>
          <dt className="font-medium">Sheets</dt>
          <dd className="text-(--mutiny-muted)" data-testid="starter-sheet-count">{starter.sheets.length === 0
            ? "None"
            : `${starter.sheets.length} included`}</dd>
          {sheetsShown.length > 0 && (
            <dd className="text-(--mutiny-muted)">
              {sheetsShown.map(({ number, title }) => `${number} ${title}`).join(" · ")}{more > 0 ? ` · ${more} more` : ""}
            </dd>
          )}
        </div>
        <div>
          <dt className="font-medium">Add-ons pinned by this starter</dt>
          <dd className="text-(--mutiny-muted)">{starter.pins.length ? starter.pins.map(({ id, version }) => `${id} ${version}`).join(", ") : "None"}</dd>
        </div>
      </dl>
    </Card>
  );
}

export function modelsPage(config: WebConfig, user: UserRow, models: readonly ModelRow[], shared: readonly SharedModelRow[], flash?: Flash, linked: LinkedModelsView = { sections: [], keyMissing: [] }, pending: readonly ModelCreation[] = [], inbox: readonly Transfer[] = [], invitations: readonly InvitationCard[] = [], usage?: Usage, offer?: EarlyAccessProvider["offer"]): string {
  const atLimit = models.length + pending.length >= config.modelLimit;
  const starters = atLimit ? [] : previewsOfStarters();
  return page(
    <>
      <PageTitle>My models</PageTitle>
      {offer && <EarlyAccessInvite user={user} offer={offer} />}
      {invitations.map((invite) => (
        <Card key={invite.id} data-testid="invitation">
          <CardHeader>
            <CardTitle>Join “{invite.model_name}”?</CardTitle>
            <CardDescription>
              {invite.inviter_name} invited {invite.email} to {invite.role === "edit" ? "edit" : "view"} this model. Nothing is shared until you accept. The invitation expires {formatWhen(invite.expires_at)}.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <form method="post" action={`/invitations/${invite.id}/accept`}>
              <Button type="submit">Accept invitation</Button>
            </form>
            <form method="post" action={`/invitations/${invite.id}/decline`}>
              <Button type="submit" variant="outline">Decline</Button>
            </form>
          </CardContent>
        </Card>
      ))}
      {inbox.map((offer) => (
        <Card key={offer.id}>
          <CardHeader>
            <CardTitle>Take ownership of {offer.model_name}?</CardTitle>
            <CardDescription>{offer.sender_name} offered you this model.{" "}
              {atLimit ? "Your model slots are full. Free one to accept this offer." : "Accepting uses one of your model slots."}
              {" "}{offer.retained === "none" ? "The sender gives up their personal access." : `The sender keeps ${offer.retained} access.`}
              {" "}The offer expires {formatWhen(offer.expires_at)}.</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <ConfirmForm action={`/transfers/${offer.id}/accept`} question={`Take ownership of “${offer.model_name}”?`}>
              <Button type="submit">Accept transfer</Button>
            </ConfirmForm>
            <form method="post" action={`/transfers/${offer.id}/decline`}>
              <Button type="submit" variant="outline">Decline</Button>
            </form>
          </CardContent>
        </Card>
      ))}
      {(linked.linkPrompts ?? []).map((p) => {
        const host = providerName(p);
        const domain = user.email.split("@")[1] ?? "";
        return (
          <Card key={p.id} data-testid={`link-prompt-${p.id}`}>
            <CardContent className="flex flex-wrap items-center gap-3 pt-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Link your {host} account?</p>
                <p className="text-sm text-(--mutiny-muted)">
                  You signed in with an <code>@{domain}</code> email. Link {host} to log in either way{p.models ? ` and reach your ${p.models.label} here` : ""}.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild size="sm">
                  <a href={`/auth/${p.id}/start?link=1&return_to=%2Fmodels`}>Link {host}</a>
                </Button>
                <form method="post" action={`/auth/${p.id}/link-prompt/dismiss`}>
                  <Button type="submit" size="sm" variant="ghost">
                    Not now
                  </Button>
                </form>
              </div>
            </CardContent>
          </Card>
        );
      })}
      <Card>
        <CardHeader>
          <CardTitle>Yours</CardTitle>
          <CardDescription>
            {models.length} of {config.modelLimit} on a free account.{usage && <StorageLink usage={usage} />}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {models.length === 0 ? (
            <ModelEmpty title="No models yet">Preview the available starters below before making your first model.</ModelEmpty>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="own-models">
              {models.map((m) => (
                <OwnModel key={m.id} m={m} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {shared.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Shared with you</CardTitle>
            <CardDescription>Models other people opened to you. Only they can share, rename or delete them.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2" data-testid="shared-models">
              {shared.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2.5">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <a href={`/m/${m.id}?view=plan`} className="truncate font-semibold">
                      {m.name}
                    </a>
                    <span className="text-xs text-(--mutiny-muted)">
                      {m.owner_name}'s{m.team_names.length > 0 && ` · via ${m.team_names.join(", ")}`} · changed {formatWhen(m.updated_at)}
                    </span>
                  </div>
                  <Badge variant={m.role === "edit" ? "default" : "secondary"}>{m.role === "edit" ? "Can edit" : "View only"}</Badge>
                  <Button asChild size="sm" variant="outline">
                    <a href={`/m/${m.id}?view=plan`}>Open</a>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a href={`/models/${m.id}/files`}>Files</a>
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {linked.sections.map((view) => (
        <LinkedSection key={view.provider.id} view={view} />
      ))}
      {linked.keyMissing.map((p) => (
        <Card key={p.id}>
          <CardDescription>Projects from {providerName(p)} can't be shown on this server yet: its operator hasn't set the key it keeps those connections under. Your own models are fine.</CardDescription>
        </Card>
      ))}
      {pending.map((request) => (
        <Card key={request.model_id}>
          <CardHeader><CardTitle>Creating {request.name}</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <form method="post" action="/models">
              <input type="hidden" name="creation_key" value={request.creation_key} />
              <input type="hidden" name="name" value={request.name} />
              <input type="hidden" name="start" value={request.starter} />
              <Button type="submit" size="sm">Resume creation</Button>
            </form>
            <form method="post" action="/models/creations/cancel">
              <input type="hidden" name="creation_key" value={request.creation_key} />
              <Button type="submit" size="sm" variant="outline">Cancel creation</Button>
            </form>
          </CardContent>
        </Card>
      ))}
      {atLimit ? (
        <Card>
          <CardDescription>{pending.length ? "Pending creations reserve model slots. Cancelling a pending creation frees its slot." : "All your model slots are in use. Delete a model to make room for another."}</CardDescription>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>New model</CardTitle>
          </CardHeader>
          {starters.length === 0 ? (
            <CardDescription>No model starters are available on this server right now.</CardDescription>
          ) : (
            <form method="post" action="/models" className="flex flex-col gap-4">
              <input type="hidden" name="creation_key" value={randomUUID()} />
              <TextField label="Name" name="name" required maxLength={120} placeholder="Sample Warehouse" />
              <Field>
                <Label htmlFor="model-starter">Start from</Label>
                <NativeSelect id="model-starter" name="start" aria-describedby="model-starter-hint"
                  defaultValue={starters.some(({ kind }) => kind === DEFAULT_STARTER) ? DEFAULT_STARTER : starters[0]?.kind}>
                  {starters.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
                </NativeSelect>
                <FieldHint id="model-starter-hint">Preview the starter contents below. Nothing is created until you press Make the model.</FieldHint>
              </Field>
              <section className="grid gap-3 sm:grid-cols-2" aria-label="Starter previews">
                {starters.map((starter) => <ModelStarterPreview key={starter.kind} starter={starter} />)}
              </section>
              <CardDescription>
                Every starter uses the host&apos;s built-in add-ons: {HOST_STARTER_ADDONS.map(({ name, version }) => `${name} ${version}`).join(", ")}.
                These are available to use and are not model-specific pins.
              </CardDescription>
              <div>
                <Button type="submit" size="lg">Make the model</Button>
              </div>
            </form>
          )}
        </Card>
      )}
    </>,
    { title: "My models", user: frameUser(user), quote: config.quote, current: "models", flash: flash ?? null, scripts: ["/static/confirm.js"] },
  );
}

/** Confidential text is shown only in the author's own protected review. */
export function notePublicationPage(config: WebConfig, user: UserRow, model: ModelRow, notes: readonly PublishableNote[]): string {
  return page(
    <>
      <PageTitle lede="Only verified determination notes you authored on Main are shown. Review the exact public wording before it becomes visible to anyone who can read the model.">Publish notes from “{model.name}”</PageTitle>
      {notes.length === 0 ? <ModelEmpty title="No notes you can publish">Older notes without a verified author stay internal.</ModelEmpty> : notes.map((note) => (
        <Card key={note.id}>
          <CardHeader>
            <CardTitle>{note.title}</CardTitle>
            <CardDescription>Reviewed against saved model Rev {note.revision} on Main.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="rounded-(--mutiny-radius) border border-(--mutiny-border) p-3">
              <strong>Current internal note</strong>
              <p className="whitespace-pre-wrap">{note.privateNote}</p>
            </div>
            {note.publicNote ? <div className="rounded-(--mutiny-radius) border border-(--mutiny-border) p-3">
              <strong>Current public note</strong>
              <p className="whitespace-pre-wrap">{note.publicNote}</p>
            </div> : null}
            <form method="post" action={`/models/${model.id}/publish-notes`} className="flex flex-col gap-3">
              <input type="hidden" name="note_id" value={note.id} />
              <input type="hidden" name="note_digest" value={note.digest} />
              <Field>
                <Label htmlFor={`public-note-${note.id}`}>Exact wording to make public</Label>
                <Textarea id={`public-note-${note.id}`} name="public_note" maxLength={1000} rows={4} required />
                <FieldHint>This replaces the public note on the determination. It does not publish the original internal text unless you include it.</FieldHint>
              </Field>
              <div><Button type="submit">Review publication</Button></div>
            </form>
          </CardContent>
        </Card>
      ))}
      <Button asChild variant="outline"><a href="/models">Back to My models</a></Button>
    </>,
    { title: "Publish my notes", user: frameUser(user), quote: config.quote, current: "models" },
  );
}

/** A model's stored files (#30): its printed and issued sets, for everyone who can open the model. */
export function filesPage(config: WebConfig, user: UserRow, model: ModelRow, access: ModelAccess, files: readonly ModelFile[], details: ReadonlyMap<string, ModelFileDetail> = new Map(), copy?: { readonly id: string; readonly name: string }, uploads?: { items: Upload[]; usage: Usage; page: number }): string {
  return page(
    <>
      <div className="flex flex-col gap-3">
        <nav aria-label="Where you are" className="flex flex-wrap items-center gap-2 text-sm text-(--mutiny-muted)" data-testid="files-trail">
          <a href="/models">My models</a>
          <span aria-hidden="true">›</span>
          <a href={`/m/${model.id}?view=plan${copy ? `&branch=${encodeURIComponent(copy.id)}` : ""}`} className="max-w-64 truncate">
            {copy ? `${model.name} · ${copy.name}` : model.name}
          </a>
          <span aria-hidden="true">›</span>
          <span aria-current="page" className="font-semibold text-(--mutiny-text)">
            Files
          </span>
        </nav>
        <PageTitle lede={uploads ? "Shared uploads and drawing sets for this model." : copy ? "Saved exports from this exact copy. Only people who can open the copy can download them." : access === "view" ? "This model’s printed and issued drawing sets. You can download them with view-only access." : "This model’s printed and issued drawing sets. Anyone the model is shared with can download them."}>Files of “{copy?.name ?? model.name}”</PageTitle>
      </div>
      {uploads && <UploadCard {...uploads} model={model.id} writable={access !== "view"} />}
      <Card>
        <CardHeader>
          <CardTitle>{copy ? "Saved copy exports" : "Drawing sets"}</CardTitle>
          <CardDescription>{files.length === 0 ? "Nothing stored yet." : `${files.length} ${files.length === 1 ? "file" : "files"}. ${copy ? "Newest first." : "Issued sets first, each list newest first."}`}</CardDescription>
        </CardHeader>
        <CardContent>
          {files.length === 0 ? (
            <ModelEmpty title={uploads ? "No drawing sets yet" : "No files yet"}>
              {copy ? "An export appears here once it has been prepared from a saved revision of this copy." : <>Sheets you draw in the editor stay in the model. A set is listed here once it is printed or issued, which an assistant connected to your account does for you. See <a href="/connect">Connect an assistant</a>.</>}
            </ModelEmpty>
          ) : (
            <div className="flex flex-col gap-6" data-testid="model-files">
              {fileGroups(files).map((group) => (
                <section key={group.kind} className="flex flex-col gap-2" data-testid="model-file-group">
                  <div className="flex flex-col">
                    <h3 className="text-base font-semibold">
                      {group.title} <span className="font-normal text-(--mutiny-muted)">({group.files.length})</span>
                    </h3>
                    {group.about ? <p className="text-xs text-(--mutiny-muted)">{group.about}</p> : null}
                  </div>
                  <ul className="flex flex-col gap-2">
                    {group.files.map((f) => {
                      const detail = details.get(f.id);
                      const sheets = detail?.sheets ?? [];
                      return (
                        <li key={f.id} className="flex flex-col gap-2 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2.5" data-testid="model-file">
                          <div className="flex flex-wrap items-center gap-3">
                            <div className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate font-semibold">{f.name}</span>
                              <span className="text-xs text-(--mutiny-muted)">
                                {f.revision === null ? "" : `Model Rev ${f.revision} · `}
                                <span title={`SHA-256 ${f.sha256}`}>{formatBytes(f.size_bytes)}</span>
                                {f.created_by_name ? ` · from ${f.created_by_name}’s assistant` : ""}
                                {f.created_by_name && detail?.madeWith ? ` (${detail.madeWith})` : ""} · {formatWhen(f.created_at)}
                              </span>
                            </div>
                            <Badge variant={f.kind === "issued_set" ? "outline" : "secondary"} className="cursor-help" title={fileKindHint(f)}>
                              {fileKindLabel(f.kind)}
                            </Badge>
                            <Button asChild size="sm">
                              <a href={copy ? `/models/${model.id}/files/copy/${encodeURIComponent(copy.id)}/${f.id}` : `/files/${f.id}`} download>
                                Download
                              </a>
                            </Button>
                          </div>
                          {sheets.length > 0 ? (
                            <details className="text-xs text-(--mutiny-muted)" data-testid="model-file-sheets">
                              <summary className="cursor-pointer">
                                {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"}: {sheets[0]?.number}
                                {sheets.length > 1 ? ` to ${sheets[sheets.length - 1]?.number}` : ""}
                              </summary>
                              <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                                {sheets.map((sheet, index) => (
                                  <li key={`${sheet.number}-${index}`} className="truncate">
                                    <span className="font-semibold text-(--mutiny-text)">{sheet.number}</span>
                                    {sheet.title ? ` ${sheet.title}` : ""}
                                    {sheet.revision ? ` (Rev ${sheet.revision})` : ""}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </CardContent>
        <CardFooter className="flex flex-wrap items-center gap-3">
          <Button asChild size="sm" variant="outline">
            <a href={`/m/${model.id}?view=plan`}>Open the model</a>
          </Button>
          <a href="/models">Back to my models</a>
        </CardFooter>
      </Card>
    </>,
    { title: `Files of ${model.name}`, scripts: uploads && access !== "view" ? ["/static/uploads.js"] : [], user: frameUser(user), quote: config.quote, current: "models" },
  );
}

/** The creator's private working copies, never the project or any other person's copies. */
export function copyAccessPage(config: WebConfig, user: UserRow, model: ModelRow, copies: readonly PrivateCopySharing[], people: ReadonlyMap<string, UserRow>, saved: boolean): string {
  return page(
    <>
      <PageTitle lede="Name people who already have access to the model. This changes only the selected private working copy, with no change to Main or to other copies.">Private copies of “{model.name}”</PageTitle>
      {saved ? <Alert>Copy access saved.</Alert> : null}
      {copies.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No private working copies created by you</EmptyTitle>
            <EmptyDescription>Open Copies in the model and choose Private option when you make a copy.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : copies.map((copy) => {
        const copyPath = `/models/${model.id}/copy-access/${copy.id}`;
        return (
          <Card key={copy.id}>
            <CardHeader>
              <CardTitle>{copy.name}</CardTitle>
              <CardDescription className="flex flex-wrap gap-3">
                <a className="underline" href={`/m/${model.id}?branch=${encodeURIComponent(copy.id)}`}>Open this copy</a>
                <a className="underline" href={`/models/${model.id}/files?branch=${encodeURIComponent(copy.id)}`}>Saved copy exports</a>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {copy.shares.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {copy.shares.map((share) => (
                    <li key={share.userId} className="flex flex-wrap items-center gap-2">
                      <span className="grow">{people.get(share.userId)?.email ?? "Former model member"}</span>
                      <Badge variant="outline">{share.capability === "edit" ? "Can edit" : "Can view"}</Badge>
                      <form method="post" action={copyPath}>
                        <input type="hidden" name="recipient" value={share.userId} />
                        <Button type="submit" name="copy_access" value="remove" variant="outline" size="sm">Remove share</Button>
                      </form>
                    </li>
                  ))}
                </ul>
              ) : <CardDescription>Only you can open this copy so far.</CardDescription>}
              {copy.open ? (
                <form method="post" action={copyPath} className="flex flex-wrap items-end gap-3">
                  <Field className="min-w-52 grow">
                    <Label htmlFor={`copy-email-${copy.id}`}>Model member email</Label>
                    <Input id={`copy-email-${copy.id}`} type="email" name="email" required maxLength={254} />
                  </Field>
                  <Field>
                    <Label htmlFor={`copy-access-${copy.id}`}>Access</Label>
                    <NativeSelect id={`copy-access-${copy.id}`} name="copy_access">
                      <option value="read">Can view</option>
                      <option value="edit">Can edit</option>
                    </NativeSelect>
                  </Field>
                  <Button type="submit">Save copy access</Button>
                </form>
              ) : <CardDescription>This copy is closed. Existing shares can be removed.</CardDescription>}
            </CardContent>
          </Card>
        );
      })}
      <Button asChild variant="outline"><a href={`/m/${model.id}`}>Back to Main</a></Button>
    </>,
    { title: "Private copy access", user: frameUser(user), quote: config.quote, current: "models" },
  );
}

export interface ShareOptions {
  readonly email?: string;
  readonly flash?: Flash;
  readonly offer?: Transfer | null;
  readonly invitations?: readonly Invitation[];
  /** Whether this server emails invitations. Without mail, the owner copies each link. */
  readonly mail?: boolean;
  /** A link to copy, shown once right after an invitation is saved with mail off. */
  readonly link?: { readonly email: string; readonly url: string };
}

export function sharePage(config: WebConfig, user: UserRow, model: ModelRow, shares: readonly ShareRow[], options: ShareOptions = {}): string {
  const invitations = options.invitations ?? [];
  const now = new Date().toISOString();
  return page(
    <>
      <PageTitle lede={`Invite people by email. They accept from their My models page, signed in with that address once it's confirmed, and then see the model under “Shared with you”. ${options.mail ? "This server emails each invitation." : "This server sends no email, so you send each invitation's link yourself."}`}>Share “{model.name}”</PageTitle>
      {options.link ? (
        <Card data-testid="invitation-link">
          <CardHeader>
            <CardTitle>Send this link to {options.link.email}</CardTitle>
            <CardDescription>
              It's shown only this once. It works for {INVITATION_DAYS} days, and only for an account whose confirmed address is {options.link.email}, so sending it to someone else shares nothing.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Field>
              <Label htmlFor="invitation-url">Invitation link</Label>
              <Input id="invitation-url" readOnly value={options.link.url} className="font-mono text-sm" />
            </Field>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Owner and personal shares</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2" data-testid="shares">
            <li className="flex items-center gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2">
              <span className="flex-1">
                <strong>{user.display_name}</strong> <span className="text-(--mutiny-muted)">({user.email})</span>
              </span>
              <Badge variant="outline">Owner</Badge>
            </li>
            {shares.map((s) => (
              <li key={s.user_id} className="flex flex-wrap items-center gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2">
                <span className="min-w-0 flex-1">
                  <strong>{s.display_name}</strong> <span className="text-(--mutiny-muted)">({s.email})</span>
                </span>
                <form method="post" action={`/models/${model.id}/share/${s.user_id}/role`} className="flex items-center gap-1.5">
                  <input type="hidden" name="grant_id" value={s.grant_id} />
                  <NativeSelect name="role" defaultValue={s.role} aria-label={`What ${s.display_name} can do`} className="h-8 w-auto">
                    <option value="view">View only</option>
                    <option value="edit">Can edit</option>
                  </NativeSelect>
                  <Button type="submit" size="sm" variant="outline">
                    Change
                  </Button>
                </form>
                <ConfirmForm action={`/models/${model.id}/share/${s.user_id}/delete`}
                  question={`Stop sharing “${model.name}” directly with ${s.display_name}? ` + (options.offer?.recipient_id === s.user_id
                    ? "This ends their ownership offer. Any team access still applies."
                    : "Any team access still applies.")}>
                  <Button type="submit" size="sm" variant="ghost" className="text-(--mutiny-danger)">
                    Remove
                  </Button>
                </ConfirmForm>
              </li>
            ))}
          </ul>
          {shares.length === 0 ? <p className="text-(--mutiny-muted)">No personal shares yet.</p> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Invitations</CardTitle>
          <CardDescription>Waiting for an answer. A new invitation to the same address replaces the old one.</CardDescription>
        </CardHeader>
        <CardContent>
          {invitations.length > 0 ? <ul className="flex flex-col gap-2" data-testid="invitations">
            {invitations.map((invite) => {
              const expired = invite.expires_at <= now;
              return (
                <li key={invite.id} className="flex flex-wrap items-center gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <strong>{invite.email}</strong>{" "}
                    <span className="text-(--mutiny-muted)">{expired ? "expired" : `expires ${formatWhen(invite.expires_at)}`}</span>
                  </span>
                  <Badge variant={expired ? "outline" : "secondary"}>{expired ? "Expired" : invite.role === "edit" ? "Can edit" : "View only"}</Badge>
                  <form method="post" action={`/models/${model.id}/invitations/${invite.id}/cancel`}>
                    <Button type="submit" size="sm" variant="ghost" className="text-(--mutiny-danger)">
                      {expired ? "Remove" : "Cancel"}
                    </Button>
                  </form>
                </li>
              );
            })}
          </ul> : <p className="text-(--mutiny-muted)">No invitations waiting.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Invite someone</CardTitle>
          <CardDescription>{user.email_confirmed_at
            ? "“Can edit” lets them change the model, make branches and save versions. A personal “View only” share can coexist with edit access through a team."
            : options.mail
              ? "Send a confirmation link from Settings to confirm your address before inviting someone."
              : "This server sends no email. Ask whoever runs it to confirm your address, or link a sign-in provider in Settings before inviting someone."}</CardDescription>
        </CardHeader>
        {user.email_confirmed_at ? <form method="post" action={`/models/${model.id}/share`} className="flex flex-wrap items-end gap-2">
          <Field className="min-w-60 flex-1">
            <Label htmlFor="share-email">Their email</Label>
            <Input id="share-email" name="email" type="email" required defaultValue={options.email ?? ""} placeholder="colleague@example.com" />
          </Field>
          <Field>
            <Label htmlFor="share-role">Can</Label>
            <NativeSelect id="share-role" name="role" defaultValue="edit">
              <option value="edit">Edit</option>
              <option value="view">View only</option>
            </NativeSelect>
          </Field>
          <Button type="submit" size="lg">
            Invite
          </Button>
        </form> : <CardContent><Button asChild><a href="/settings">Go to Settings</a></Button></CardContent>}
      </Card>
      {options.offer ? (
        <Card>
          <CardHeader>
            <CardTitle>Ownership offered to {options.offer.recipient_name}</CardTitle>
            <CardDescription>You own this model until they accept. The offer expires {formatWhen(options.offer.expires_at)}.</CardDescription>
          </CardHeader>
          <CardContent><form method="post" action={`/transfers/${options.offer.id}/cancel`}>
            <Button type="submit" variant="outline">Cancel offer</Button>
          </form></CardContent>
        </Card>
      ) : shares.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Transfer ownership</CardTitle>
            <CardDescription>The model and its history stay together. The recipient must accept.</CardDescription>
          </CardHeader>
          <CardContent>
            <ConfirmForm action={`/models/${model.id}/transfer`} question={`Send an ownership offer for “${model.name}”?`} className="flex flex-col gap-3">
              <Field><Label htmlFor="transfer-recipient">New owner</Label>
                <NativeSelect name="recipient" id="transfer-recipient" data-confirm-label="New owner" required defaultValue="">
                  <option value="" disabled>Choose someone with a share</option>
                  {shares.map((s) => <option key={s.user_id} value={s.user_id}>{s.display_name} ({s.email})</option>)}
                </NativeSelect>
              </Field>
              <Field><Label htmlFor="transfer-retained">Your personal access after transfer</Label>
                <NativeSelect name="retained" id="transfer-retained" data-confirm-label="Your personal access after transfer" defaultValue="edit">
                  <option value="edit">Can edit</option><option value="view">Can view</option><option value="none">None</option>
                </NativeSelect>
              </Field>
              <div><Button type="submit">Send ownership offer</Button></div>
            </ConfirmForm>
          </CardContent>
        </Card>
      )}
      <div>
        <Button asChild variant="ghost">
          <a href="/models">← Back to my models</a>
        </Button>
      </div>
    </>,
    { title: `Share ${model.name}`, user: frameUser(user), quote: config.quote, current: "models", flash: options.flash ?? null, scripts: ["/static/confirm.js"] },
  );
}

/** Each linked host's switch on the settings page: on, needs reconnecting, or off. */
export type LinkedSwitch = "on" | "reconnect" | "off";

function LinkedModelsSwitch({ provider, state }: { provider: LinkedProvider; state: LinkedSwitch }) {
  const label = provider.models.label;
  const start = `/auth/${provider.id}/models/start?return_to=%2Fsettings`;
  return (
    <div className="flex flex-wrap items-center gap-2 pl-4 text-sm">
      <span>Show {label}:</span>
      {state === "on" ? (
        <>
          <Badge>On</Badge>
          <ConfirmForm action={`/settings/linked/${provider.id}/off`} question={`Stop showing ${label} here? This app and your connected assistants stop seeing them at once. Nothing changes in ${providerName(provider)} or in your own models.`}>
            <Button type="submit" size="sm" variant="ghost" className="text-(--mutiny-danger)">
              Turn off
            </Button>
          </ConfirmForm>
        </>
      ) : state === "reconnect" ? (
        <>
          <Badge variant="destructive">Needs reconnecting</Badge>
          <Button asChild size="sm" variant="outline">
            <a href={start}>Reconnect</a>
          </Button>
        </>
      ) : (
        <>
          <Badge variant="secondary">Off</Badge>
          <Button asChild size="sm" variant="outline">
            <a href={start}>Show them</a>
          </Button>
        </>
      )}
    </div>
  );
}

export interface SettingsSessionItem extends ActiveSessionRow {
  /** Number of live WebSocket model tabs currently open on this server for this session. */
  readonly liveModels?: number;
}

function sessionViaLabel(via: string, providers: readonly OAuthProviderConfig[]): string {
  if (via === "password") return "Password";
  if (via === "reset" || via === "recovery") return "Password reset";
  if (via === "google") return "Google";
  if (via === "supabase") return "Email";
  const match = providers.find((p) => p.id === via);
  return match ? providerName(match) : via;
}

export function settingsPage(
  config: WebConfig,
  user: UserRow,
  linked: readonly string[],
  options: {
    flash?: Flash;
    usage?: Usage;
    earlyAccess?: string;
    passwordFree?: boolean;
    mail?: boolean;
    linkedModels?: readonly { readonly provider: LinkedProvider; readonly state: LinkedSwitch }[];
    sessions?: readonly SettingsSessionItem[];
  } = {},
): string {
  const canUnlinkProvider = Boolean(user.password_hash) || linked.length > 1;
  const activeSessions = options.sessions ?? [];
  const hasOtherSessions = activeSessions.some((s) => !s.current);
  return page(
    <>
      <PageTitle>Settings</PageTitle>
      <Card>
        <CardHeader>
          <CardTitle>Your account</CardTitle>
          {options.earlyAccess && <a className="text-sm" href="/early-access">{options.earlyAccess} early access</a>}
          <CardDescription className="flex flex-wrap items-center gap-2">
            <span>Email: {user.email}</span>
            {user.email_confirmed_at ? <Badge data-testid="email-confirmed">Confirmed</Badge> : <Badge variant="secondary" data-testid="email-unconfirmed">Not confirmed</Badge>}
          </CardDescription>
        </CardHeader>
        {user.email_confirmed_at ? null : options.mail ? (
          <form method="post" action="/settings/confirm-email" className="flex flex-wrap items-center gap-2">
            <p className="text-sm">Confirm that you can receive email at this address, so you can accept invitations sent to it.</p>
            <Button type="submit" variant="outline" size="sm">
              Send confirmation link
            </Button>
          </form>
        ) : (
          <p className="text-sm text-(--mutiny-muted)">This server sends no email. A sign-in provider that vouches for your address confirms it, or whoever runs this server can confirm it.</p>
        )}
        <form method="post" action="/settings/profile" className="flex flex-wrap items-end gap-2">
          <Field className="min-w-60 flex-1">
            <Label htmlFor="profile-name">Name</Label>
            <Input id="profile-name" name="name" required maxLength={80} defaultValue={user.display_name} />
          </Field>
          <Button type="submit" variant="outline" size="lg">
            Save name
          </Button>
        </form>
        {config.providers.length > 0 || linked.includes("google") ? (
          <>
            <Separator />
            <div className="flex flex-col gap-2">
              <h3 className="text-sm">Ways to log in</h3>
              <ul className="flex flex-col gap-2">
                {linked.includes("google") ? (
                  <li className="flex flex-wrap items-center gap-2 text-sm">
                    <strong>Google</strong>
                    <Badge>Linked</Badge>
                  </li>
                ) : null}
                {config.providers.map((p) => {
                  const isLinked = linked.includes(p.id);
                  const switchFor = isLinked ? options.linkedModels?.find((m) => m.provider.id === p.id) : undefined;
                  return (
                    <li key={p.id} className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <strong>{providerName(p)}</strong>
                        {isLinked ? (
                          <>
                            <Badge>Linked</Badge>
                            {canUnlinkProvider ? (
                              <form method="post" action={`/settings/identities/${p.id}/unlink`}>
                                <Button type="submit" size="sm" variant="outline">
                                  Unlink
                                </Button>
                              </form>
                            ) : (
                              <span className="text-xs text-(--mutiny-muted)">Set a password first to unlink</span>
                            )}
                          </>
                        ) : (
                          <>
                            <Badge variant="secondary">Not linked</Badge>
                            <Button asChild size="sm" variant="outline">
                              <a href={`/auth/${p.id}/start?link=1&return_to=%2Fsettings`}>Link it</a>
                            </Button>
                          </>
                        )}
                      </div>
                      {switchFor ? <LinkedModelsSwitch provider={switchFor.provider} state={switchFor.state} /> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        ) : null}
      </Card>
      <Card id="sessions">
        <CardHeader>
          <CardTitle>Active sessions</CardTitle>
          <CardDescription>
            Browsers signed in to your account. Ending a session signs out that browser and closes its open model tabs right away.
          </CardDescription>
        </CardHeader>
        {activeSessions.length === 0 ? (
          <p className="text-sm text-(--mutiny-muted)">No active browser sessions recorded.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <ul className="flex flex-col gap-2">
              {activeSessions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-(--mutiny-border) px-3 py-2 text-sm">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{s.label}</strong>
                      {s.current ? <Badge>This browser</Badge> : null}
                      {s.liveModels && s.liveModels > 0 ? (
                        <Badge variant="secondary">{s.liveModels === 1 ? "1 open model" : `${s.liveModels} open models`}</Badge>
                      ) : null}
                    </div>
                    <span className="text-xs text-(--mutiny-muted)">
                      Signed in via {sessionViaLabel(s.via, config.providers)} · started {formatWhen(s.created_at)} · last active {formatWhen(s.last_seen_at)}
                    </span>
                  </div>
                  <form method="post" action={`/settings/sessions/${encodeURIComponent(s.id)}/revoke`}>
                    <Button type="submit" size="sm" variant="outline">
                      {s.current ? "Sign out" : "Revoke"}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
            {hasOtherSessions ? (
              <div>
                <form method="post" action="/settings/sessions/revoke-others">
                  <Button type="submit" size="sm" variant="outline">
                    Sign out all other browsers
                  </Button>
                </form>
              </div>
            ) : null}
          </div>
        )}
      </Card>
      <Card id="password">
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>
            {config.supabase
              ? "Changing it signs out all other browsers, revokes all agent keys and AI assistant connections, and closes their open model sessions. Signed up with Google? Use Forgot your password to set an email password."
              : user.password_hash
                ? "Changing it signs out all other browsers, revokes all agent keys and AI assistant connections, and closes their open model sessions."
                : "You sign in through a linked account. Set a password to also log in with your email."}
          </CardDescription>
        </CardHeader>
        <form method="post" action="/settings/password" className="flex flex-col gap-3">
          {(config.supabase || user.password_hash) && !options.passwordFree ? <TextField label="Current password" name="current" type="password" autoComplete="current-password" required /> : null}
          {!config.supabase && user.password_hash && options.passwordFree ? <FieldHint>You just logged in with a linked account, so no current password is needed for the next few minutes.</FieldHint> : null}
          <TextField label="New password" hint="At least 8 characters." name="password" type="password" autoComplete="new-password" required minLength={8} />
          <div>
            <Button type="submit" variant="outline" size="lg">
              {config.supabase || user.password_hash ? "Change password" : "Set password"}
            </Button>
          </div>
        </form>
      </Card>
      {options.usage && <StorageCard usage={options.usage} />}
      <Card id="ai">
        <CardHeader>
          <CardTitle>Your AI</CardTitle>
          <CardDescription>
            This app pays for no AI. Paste a key from your own AI provider and the <strong>Ask AI</strong> button in the editor uses it. The key is kept <strong>only in this browser</strong>: never sent to this server, never saved in your account, never in our logs. Your browser sends your questions straight to the provider, and the provider bills you.
          </CardDescription>
        </CardHeader>
        <div id="ai-settings" className="group flex flex-col gap-3" data-state="loading">
          <p className="text-sm text-(--mutiny-muted) group-data-[state=ready]:hidden">Loading your AI settings…</p>
          <Field>
            <Label htmlFor="ai-provider">Provider</Label>
            <NativeSelect id="ai-provider" name="provider">
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="openai">OpenAI (ChatGPT models)</option>
              <option value="xai">xAI (Grok)</option>
              <option value="openrouter">OpenRouter (many vendors, one key)</option>
              <option value="compatible">Another provider with an OpenAI-style address</option>
            </NativeSelect>
          </Field>
          <Field className="hidden group-data-[provider=compatible]:flex">
            <Label htmlFor="ai-base">Address</Label>
            <Input id="ai-base" name="baseUrl" type="url" placeholder="https://api.example.com/v1" />
            <FieldHint>Starts with https:// and ends in /v1.</FieldHint>
          </Field>
          <Field className="group-data-[provider=compatible]:hidden">
            <Label htmlFor="ai-model-choice">Model</Label>
            <NativeSelect id="ai-model-choice" name="modelChoice" />
            <FieldHint>The models MutinyBIM knows for this provider. Pick “Another model” to type a name.</FieldHint>
          </Field>
          <Field className="hidden group-data-[model=other]:flex">
            <Label htmlFor="ai-model">Model name</Label>
            <Input id="ai-model" name="model" spellCheck={false} autoComplete="off" />
            <FieldHint>Type the name exactly as your provider writes it.</FieldHint>
          </Field>
          <FieldHint className="model-hint -mt-1" aria-live="polite" />
          <Field>
            <Label htmlFor="ai-key">API key</Label>
            <Input id="ai-key" name="key" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your key" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="button" data-action="save">
              Save in this browser
            </Button>
            <Button type="button" variant="outline" data-action="test">
              Test the key
            </Button>
            <Button type="button" variant="ghost" className="text-(--mutiny-danger)" data-action="forget">
              Forget the key
            </Button>
          </div>
          <p className="status text-sm text-(--mutiny-muted) data-[kind=error]:text-(--mutiny-danger) data-[kind=ok]:text-(--mutiny-text)" role="status" aria-live="polite" />
        </div>
        <CardDescription>
          Prefer your own assistant app (Claude Desktop, ChatGPT, Cursor)? <a href="/connect">Connect it to your models</a> instead.
        </CardDescription>
      </Card>
    </>,
    { title: "Settings", user: frameUser(user), quote: config.quote, current: "settings", flash: options.flash ?? null, scripts: ["/static/settings.js", "/static/confirm.js"] },
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded-(--mutiny-radius) bg-(--mutiny-subtle) px-1 py-0.5 text-[0.85em]">{children}</code>;
}

export interface ConnectView {
  readonly models: readonly ModelRow[];
  readonly keys: readonly AgentKeyRow[];
  readonly assistants: readonly AssistantGrantRow[];
  readonly newKey: string | null;
  /** Labels of the linked hosts' models this person has turned on (assistants see those too). */
  readonly linkedLabels?: readonly string[];
}

export function connectPage(config: WebConfig, user: UserRow, view: ConnectView, flash?: Flash): string {
  const { models, keys, assistants, newKey } = view;
  const mcpUrl = `${config.origin}/mcp`;
  const syncUrl = `${config.origin.replace(/^http/, "ws")}/sync`;
  const modelArgs = models.length > 0 ? models.slice(0, 5).map((m) => `--model ${m.id}`).join(" ") : "--model <model id>";
  const command = `node packages/bim-mcp/bin/mutinybim-mcp.mjs --http --model-server "${syncUrl}?key=${newKey ?? "<your agent key>"}" ${modelArgs}`;
  return page(
    <>
      <PageTitle lede="Claude, ChatGPT, Grok, Cursor or any assistant that speaks the Model Context Protocol (MCP) can read and change your models. Every change it proposes asks you first, and models shared with you to view stay view-only. You pay your AI provider; this app pays nothing and sees nothing of your AI account.">Connect your own assistant</PageTitle>
      {newKey ? (
        <Card className="border-(--mutiny-selection) bg-(--mutiny-accent-subtle)" role="status">
          <CardTitle className="text-base">Your new agent key</CardTitle>
          <code className="block overflow-x-auto rounded-(--mutiny-radius) bg-(--mutiny-field) p-2 text-sm" data-testid="new-agent-key">
            {newKey}
          </code>
          <CardDescription>Copy it now. It is shown once and only its fingerprint is kept. Anyone with it can edit your models and the ones shared with you for editing, so treat it like a password.</CardDescription>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Paste this address into your assistant</CardTitle>
          <CardDescription>Add MutinyBIM as a custom connector (an MCP server) and paste:</CardDescription>
        </CardHeader>
        <code className="block overflow-x-auto rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) p-3 text-base" data-testid="mcp-url">
          {mcpUrl}
        </code>
        <ul className="flex flex-col gap-2 text-sm">
          <li>
            <strong>Claude</strong> (claude.ai or Claude Desktop): Settings → Connectors → Add custom connector, paste the address, then Connect.
          </li>
          <li>
            <strong>ChatGPT:</strong> Settings → Apps &amp; Connectors → Create (developer mode), paste the address, choose OAuth, then Create.
          </li>
          <li>
            <strong>Grok:</strong> add a custom connector (MCP server) and paste the address.
          </li>
          <li>
            <strong>Claude Code:</strong> <Code>{`claude mcp add --transport http mutinybim ${mcpUrl}`}</Code>
          </li>
          <li>
            <strong>Cursor:</strong> add <Code>{`{ "mcpServers": { "mutinybim": { "url": "${mcpUrl}" } } }`}</Code> to <Code>~/.cursor/mcp.json</Code>
          </li>
        </ul>
        <CardDescription>
          Your assistant opens a MutinyBIM sign-in page: log in and press Allow. No key to copy. It starts with the core tools (ten at most): <strong>@permitzip/bim-script</strong> is the primary AI capability layer, and 138 of the 159 legacy pack tools are already covered by scripts. Legacy single-purpose MCP packs are being retired and no new MCP tools will be added.
        </CardDescription>
        <CardDescription>
          Only 21 tools remain genuine host steps (rendering view/sheet images, printing PDFs, issuing sets, firm and schedule libraries, Autodesk Docs, and lint settings). Turn on a family with <Code>bim_enable_pack</Code> only when you need one of those host steps — or, for clients that do not dynamically refresh tool lists (such as Claude remote connectors), connect directly to <Code>{`${config.origin}/packs/<family>/mcp`}</Code> (for example <Code>{`${config.origin}/packs/model/mcp`}</Code> for rendering/printing).
        </CardDescription>
        <CardDescription>
          When your assistant can't ask you itself, its changes wait on <a href="/approvals">Approvals</a> until you press Approve. Its scripts run here in a sealed box with no network; a script only previews until you approve what it does.
        </CardDescription>
        {view.linkedLabels && view.linkedLabels.length > 0 ? <CardDescription>Assistants you connect here also see your {view.linkedLabels.join(" and ")}.</CardDescription> : null}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Assistants signed in</CardTitle>
        </CardHeader>
        {assistants.length === 0 ? (
          <CardDescription>None yet. After you press Allow in your assistant, it is listed here, and you can sign it out.</CardDescription>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="assistant-list">
            {assistants.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <strong>{a.client_name}</strong> <span className="text-(--mutiny-muted)">signed in {formatWhen(a.created_at)} · {a.last_used_at ? `last used ${formatWhen(a.last_used_at)}` : "not used yet"}</span>
                </span>
                <ConfirmForm action={`/connect/assistants/${a.id}/delete`} question={`Sign out “${a.client_name}”? It loses access to your models at once.`}>
                  <Button type="submit" size="sm" variant="ghost" className="text-(--mutiny-danger)">
                    Sign out
                  </Button>
                </ConfirmForm>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Or run the tool server on your own computer</CardTitle>
          <CardDescription>For an assistant that only starts local tools. You need Node 22.13 or newer, the open-source repository and an agent key.</CardDescription>
        </CardHeader>
        {keys.length === 0 ? (
          <CardDescription>No agent keys yet.</CardDescription>
        ) : (
          <ul className="flex flex-col gap-2">
            {keys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-2 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-field) px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <strong>{k.label}</strong> <span className="text-(--mutiny-muted)">ending …{k.last4} · made {formatWhen(k.created_at)} · {k.last_used_at ? `last used ${formatWhen(k.last_used_at)}` : "never used"}</span>
                </span>
                <ConfirmForm action={`/connect/keys/${k.id}/delete`} question={`Turn off “${k.label}”? Assistants using it lose access at once.`}>
                  <Button type="submit" size="sm" variant="ghost" className="text-(--mutiny-danger)">
                    Turn off
                  </Button>
                </ConfirmForm>
              </li>
            ))}
          </ul>
        )}
        <form method="post" action="/connect/keys" className="flex flex-wrap gap-2">
          <Input name="label" required maxLength={60} placeholder="Claude on my laptop" aria-label="What the key is for" className="max-w-xs" />
          <Button type="submit" variant="outline">
            Make a key
          </Button>
        </form>
        <pre className="overflow-x-auto rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-canvas) p-3 text-xs/relaxed">
          <code>{`git clone https://github.com/permitzip/mutinybim.git\ncd mutinybim\nnpm install\n${command}`}</code>
        </pre>
        <CardDescription>
          That serves your assistant at <Code>http://127.0.0.1:3333/mcp</Code>, connected to your models here; leave out <Code>--http</Code> to let your assistant start it itself. Full guide: <a href="https://github.com/permitzip/mutinybim/blob/main/docs/CONNECT-AN-AGENT.md">Connect an AI assistant</a>.
        </CardDescription>
        {models.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm">
            {models.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-40">{m.name}</span>
                <Code>{m.id}</Code>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </>,
    { title: "Connect an assistant", user: frameUser(user), quote: config.quote, current: "connect", flash: flash ?? null, scripts: ["/static/confirm.js"] },
  );
}

/** What the sign-in approval for an outside assistant shows. */
export interface AssistantConsent {
  readonly scope?: string;
  readonly clientName: string;
  /** Where the person goes back to after answering (the assistant's address). */
  readonly backTo: string;
  /** The original request, posted back with the answer. */
  readonly request: string;
  readonly models: number;
  readonly shared: number;
}

export function assistantConsentPage(_config: WebConfig, user: UserRow, consent: AssistantConsent): string {
  const cli = cliGrant(consent.scope ?? "");
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Let “{consent.clientName}” use your models?</CardTitle>
        <CardDescription>
          <strong>{user.display_name}</strong> {user.email}<br />
          You'll return to <strong>{consent.backTo}</strong>.
        </CardDescription>
      </CardHeader>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
        {cli ? (
          <>
            <li>
              {cli.kind === "branch" ? "The CLI can read and download this copy."
                : cli.target ? "The CLI can read and download this model."
                : "The CLI can read and download any model you can access."}
              {cli.target && <code className="block break-all">{cli.target}</code>}
            </li>
            {cli.kind === "links" && <li>It can link, replace, reposition and unlink shared IFC references immediately, without further approval.</li>}
            {(cli.kind === "files" || cli.kind === "links") && <li>It can download model files and upload files using your storage allowance. Uploads are immediately shared with everyone on this model.</li>}
            <li>{cli.kind === "read" ? "It can’t make changes."
              : <>It can propose edits to {cli.kind === "branch" ? "this copy" : "Main"}. You approve each edit in your browser.</>}</li>
          </>
        ) : <>
        <li>
          It can read your {consent.models} model{consent.models === 1 ? "" : "s"}
          {consent.shared > 0 ? ` and the ${consent.shared} shared with you` : ""}.
        </li>
        <li>It can propose changes. Every change asks you first, and models shared with you to view stay view-only.</li>
        </>}
        <li>It can’t share or delete models. Your password, settings and AI keys stay private.</li>
        <li>Revoke access under <strong>Connect an assistant</strong>.</li>
      </ul>
      <CardDescription>{cli
        ? "Anyone can use this name. Only allow access if you ran the sign-in command."
        : "The name above is the one the assistant gave itself. Only allow it if you just asked your assistant to connect to MutinyBIM."}</CardDescription>
      <form method="post" action="/oauth/authorize" className="flex flex-wrap gap-2">
        <input type="hidden" name="request" value={consent.request} />
        <Button type="submit" name="decision" value="allow" size="lg">
          Allow
        </Button>
        <Button type="submit" name="decision" value="deny" size="lg" variant="outline">
          Don't allow
        </Button>
      </form>
    </Card>,
    { title: "Connect an assistant", user: frameUser(user), quote: null, narrow: true },
  );
}

const APPROVAL_STATE_WORDS: Record<PendingApproval["state"], string> = {
  waiting: "Waiting for you",
  approved: "Approved",
  declined: "Declined",
  landed: "Applied",
  failed: "Couldn't apply",
  expired: "Dropped",
};

function ApprovalBadge({ state, returned = false }: { state: PendingApproval["state"]; returned?: boolean }) {
  return <Badge variant={state === "waiting" ? "default" : !returned && (state === "failed" || state === "declined") ? "destructive" : "secondary"}>{returned ? "Returned for changes" : APPROVAL_STATE_WORDS[state]}</Badge>;
}

function ApprovalButtons({ item, stale = false }: { item: PendingApproval; stale?: boolean }) {
  if (item.state !== "waiting") return null;
  return (
    <form method="post" action={`/approvals/${item.id}`} className="flex flex-wrap gap-2">
      <Button type="submit" name="decision" value="approve" data-testid="approve" disabled={stale}>
        Approve
      </Button>
      <Button type="submit" name="decision" value="decline" variant="outline">
        Decline
      </Button>
    </form>
  );
}

export function approvalsPage(config: WebConfig, user: UserRow, items: readonly PendingApproval[], hosted: readonly HostedApprovalCard[] = [], unavailable = false): string {
  return page(
    <>
      <PageTitle lede="Review a request and its exact scope before choosing what happens next.">Approvals</PageTitle>
      {unavailable && <p role="alert">Project checkpoints are unavailable. <a href="/approvals">Reload approvals</a></p>}
      {items.length === 0 && hosted.length === 0 && !unavailable ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing waiting</EmptyTitle>
            <EmptyDescription>
              When an assistant you <a href="/connect">connected</a> proposes a change and can't ask you itself, it shows up here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <Card>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                    <a href={`/approvals/${item.id}`} className="min-w-0 break-words">
                      {approvalTitle(item)}
                    </a>{" "}
                    <ApprovalBadge state={item.state} returned={Boolean(returnedPlanReview(item.landing))} />
                  </CardTitle>
                  <CardDescription>
                    {item.clientName} · {formatWhen(new Date(item.createdAt).toISOString())}
                  </CardDescription>
                </CardHeader>
                {item.outcome ? <CardDescription>{item.outcome}</CardDescription> : null}
                {item.kind === "retry" && approvalPlanEvidence(item.landing) ? <Button asChild size="sm" variant="outline"><a href={`/approvals/${item.id}`}>Review before and after</a></Button> : <ApprovalButtons item={item} />}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {hosted.length ? <ul className="flex flex-col gap-3" aria-label="Project checkpoints">{hosted.map(item => <li key={item.id}><Card><CardHeader><CardTitle>{item.title}</CardTitle><CardDescription>{item.summary}</CardDescription></CardHeader><CardFooter><Button asChild variant="outline"><a href={`/approvals/${item.id}`}>Review request</a></Button></CardFooter></Card></li>)}</ul> : null}
    </>,
    { title: "Approvals", user: frameUser(user), quote: config.quote, current: "approvals" },
  );
}

/** Preserve the submitted operation after an uncertain response; never retry automatically. */
export function hostedApprovalUnavailablePage(config: WebConfig, user: UserRow, id: string, submission?: HostedApprovalSubmission): string {
  return page(<Card><CardHeader><CardTitle>Request unavailable</CardTitle><CardDescription>The current result could not be confirmed. The request may already have been recorded.</CardDescription></CardHeader>
    <CardContent className="flex flex-col gap-3">
      {submission ? <p>Check its status, or explicitly retry the same request. A retry keeps the original operation and cannot choose a different review.</p> : null}
      {submission ? <form method="post" action={`/approvals/${id}`}>
        <input type="hidden" name="action" value={submission.action} /><input type="hidden" name="operationId" value={submission.operationId} />
        <input type="hidden" name="confirmation" value={submission.confirmation} />
        {submission.selection ? <input type="hidden" name="selection" value={submission.selection} /> : null}
        <Button type="submit">Retry this exact request</Button>
      </form> : null}
    </CardContent><CardFooter><Button asChild variant="outline"><a href={`/approvals/${id}`}>Check request status</a></Button></CardFooter>
  </Card>, { title: "Request unavailable", user: frameUser(user), quote: config.quote, current: "approvals" });
}

/** A host supplies plain facts and opaque choices; the app never interprets approval policy. */
export function hostedApprovalPage(config: WebConfig, user: UserRow, item: HostedApprovalDetail): string {
  const model = item.model;
  const modelHref = model ? `/m/${encodeURIComponent(model.id)}${model.branchId ? `?branch=${encodeURIComponent(model.branchId)}` : ""}` : null;
  return page(<Card>
    <CardHeader><CardTitle>{item.title}</CardTitle><CardDescription>{item.summary}</CardDescription></CardHeader>
    <CardContent className="flex flex-col gap-5">
      {model && modelHref ? <p><a href={modelHref}>{model.name}</a> · Revision {model.revision}{model.branchId ? " · Working copy" : ""}</p> : null}
      <dl className="grid gap-3">{item.facts.map((fact, index) => <div key={index}><dt className="font-medium">{fact.label}</dt><dd className="whitespace-pre-wrap text-(--mutiny-muted)">{fact.value}</dd></div>)}</dl>
      {item.outcome ? <p role="status">{item.outcome}</p> : null}
      {item.actions.map(action => <form key={action.key} method="post" action={`/approvals/${item.id}`} className="flex flex-col gap-3">
        <input type="hidden" name="action" value={action.key} />
        <input type="hidden" name="operationId" value={action.operationId} />
        <input type="hidden" name="confirmation" value={action.confirmation} />
        {action.choices ? <Field><Label htmlFor={`choice-${action.key}`}>Choose an option</Label><NativeSelect id={`choice-${action.key}`} name="selection" required defaultValue=""><option value="" disabled>Choose an option</option>{action.choices.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}</NativeSelect></Field> : null}
        <Button type="submit">{action.label}</Button>
      </form>)}
    </CardContent>
    <CardFooter><Button asChild variant="outline"><a href="/approvals">All approvals</a></Button></CardFooter>
  </Card>, { title: item.title, user: frameUser(user), quote: config.quote, current: "approvals" });
}

function ApprovalWords({ lines, label }: { readonly lines: readonly string[]; readonly label: string }) {
  return (
    <pre className="max-h-80 overflow-auto rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-canvas) p-3 text-xs/relaxed whitespace-pre-wrap" aria-label={label}>
      <code>{lines.join("\n")}</code>
    </pre>
  );
}

export function approvalPage(config: WebConfig, user: UserRow, item: PendingApproval, mode: ApprovalPlanMode = "overlay", stale = false, standing?: ApprovalStanding): string {
  const title = approvalTitle(item);
  const review = item.kind === "retry" ? approvalPlanEvidence(item.landing) : undefined;
  const canReturn = !stale && item.state === "waiting" && Boolean(requestedPlanReview(item.landing));
  const [baseId, copyId] = item.modelId.split("~");
  const modelHref = baseId ? `/m/${encodeURIComponent(baseId)}${copyId ? `?branch=${encodeURIComponent(copyId)}` : ""}` : null;
  // The request word for word, as the assistant sent it, under the plain title.
  const details = item.summary === title ? item.details : [item.summary, ...item.details];
  // What the apply really does (read from its staged steps) is drawn as a card between the assistant's words and anything after.
  // Only the server's leading retry details carry computed consequences.
  // An assistant summary or a trailing free-text line cannot start a card.
  const read = item.kind === "retry" && item.details[0] === CONSEQUENCES_HEADING
    ? { ...readConsequenceLines(item.details), before: item.summary === title ? [] : [item.summary] }
    : { before: details, block: null, after: [] };
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-2xl">
          <span className="min-w-0 break-words">{title}</span> <ApprovalBadge state={item.state} returned={Boolean(returnedPlanReview(item.landing))} />
        </CardTitle>
        <CardDescription>
          {item.clientName} wants to make this change in {modelHref ? <a href={modelHref}>“{item.modelName}”</a> : item.modelName}, asked {formatWhen(new Date(item.createdAt).toISOString())}.
        </CardDescription>
      </CardHeader>
      {read.before.length > 0 ? <ApprovalWords lines={read.before} label={read.block ? "What the assistant sent" : "Exactly what changes"} /> : null}
      {read.block ? <ConsequencesCard block={read.block} /> : null}
      {read.after.length > 0 ? <ApprovalWords lines={read.after} label="Also" /> : null}
      {review ? <ApprovalPlanView id={item.id} review={review} mode={mode} canReturn={canReturn} /> : null}
      {item.state === "waiting" && standing?.state === "rebased" ? (
        <Alert role="status" data-testid="approval-rebased">
          Rebased onto Rev {standing.onto}. No tracked elements overlap with the {standing.later} later change{standing.later === 1 ? "" : "s"}. Your assistant will check the script again before saving.
        </Alert>
      ) : null}
      {stale && standing?.state === "conflict" ? (
        <Alert variant="destructive" role="status" data-testid="approval-conflict">
          Another edit affected {standing.ids.slice(0, 8).join(", ")}{standing.ids.length > 8 ? ", …" : ""}. Nothing was saved. Ask your assistant for a new preview.
        </Alert>
      ) : stale ? <Alert role="status">The saved revision changed since this proposal. Nothing changed from this request. Ask your assistant to preview it again.</Alert> : null}
      {item.outcome ? (
        <CardDescription role="status" data-testid="approval-outcome">
          {item.outcome}
        </CardDescription>
      ) : null}
      <ApprovalButtons item={item} stale={stale} />
      <CardFooter>
        <a href="/approvals">All approvals</a>
      </CardFooter>
    </Card>,
    { title: "Approve a change", user: frameUser(user), quote: config.quote, current: "approvals", narrow: !review, ...(canReturn ? { scripts: ["/static/approval-feedback.js"] } : {}) },
  );
}

export function quotePage(config: WebConfig, quote: QuoteConfig, user: UserRow, models: readonly ModelRow[], chosen: ModelRow | null, summary: ModelSummary | null): string {
  const target = new URL(quote.url);
  target.searchParams.set("source", "mutinybim");
  if (chosen) target.searchParams.set("model", chosen.name);
  target.searchParams.set("email", user.email);
  const kinds = summary
    ? Object.entries(summary.byKind)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`)
        .join(", ")
    : "";
  return page(
    <>
      <PageTitle lede={quote.blurb ?? `${quote.provider} can price the engineering for your project.`}>{quote.label}</PageTitle>
      <Card>
        {models.length === 0 ? (
          <CardDescription>You have no models yet; you can still ask for a quote.</CardDescription>
        ) : (
          <form method="get" action="/quote" className="flex flex-wrap items-end gap-2">
            <Field className="min-w-60 flex-1">
              <Label htmlFor="quote-model">Which project?</Label>
              <NativeSelect id="quote-model" name="model" defaultValue={chosen?.id}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Button type="submit" variant="outline" size="lg">
              Use this one
            </Button>
          </form>
        )}
        <Separator />
        <CardHeader>
          <CardTitle>What the quote form asks for</CardTitle>
        </CardHeader>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          <li>
            Your name and email (yours here: <strong>{user.display_name}</strong>, {user.email})
          </li>
          <li>
            The project{chosen ? <> (<strong>{chosen.name}</strong>)</> : null}, its size and what it needs
          </li>
        </ul>
        {summary ? (
          <CardDescription>
            This model has {summary.elements} elements ({kinds || "none yet"}) on {summary.levels.length} level{summary.levels.length === 1 ? "" : "s"}. Nothing from this model is sent; {quote.provider} asks you for drawings if they need them.
          </CardDescription>
        ) : null}
        <CardFooter>
          <Button asChild size="lg">
            <a href={target.toString()} target="_blank" rel="noopener" data-testid="quote-link">
              Open {quote.provider}'s quote form
            </a>
          </Button>
        </CardFooter>
        <CardDescription>
          The form opens in a new tab on {target.host}. It is told the request came from MutinyBIM, with this project's name and your email filled in, so {quote.provider} knows where it came from. {quote.provider} replies by email.
        </CardDescription>
      </Card>
    </>,
    { title: quote.label, user: frameUser(user), quote: config.quote, current: "quote" },
  );
}

/** Right after a sign-in with a linked host: one question, asked once. */
export function linkedOfferPage(config: WebConfig, user: UserRow, provider: LinkedProvider, returnTo: string): string {
  const host = providerName(provider);
  const label = provider.models.label;
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Show your {label} too?</CardTitle>
        <CardDescription>
          {host} can list the projects you can open there, here under your own models, and your connected assistants can work on them too. {host} asks you to allow it next.
        </CardDescription>
      </CardHeader>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
        <li>It opens building models only: nothing else in your {host} account.</li>
        <li>What you can see and change stays up to your role in {host}, checked every time.</li>
        <li>Nothing is copied here. Turn it off any time under Settings, or in {host}.</li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="lg">
          <a href={`/auth/${provider.id}/models/start?return_to=${encodeURIComponent(returnTo)}`}>Show them</a>
        </Button>
        <form method="post" action={`/auth/${provider.id}/models/offer`}>
          <input type="hidden" name="return_to" value={returnTo} />
          <Button type="submit" size="lg" variant="outline">
            Not now
          </Button>
        </form>
      </div>
    </Card>,
    { title: `Show your ${label}`, user: frameUser(user), quote: config.quote, narrow: true },
  );
}

export function messagePage(config: WebConfig, user: UserRow | null, title: string, words: string, action?: { href: string; label: string }): string {
  return page(
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">{title}</CardTitle>
        <CardDescription>{words}</CardDescription>
      </CardHeader>
      {action ? (
        <CardFooter>
          <Button asChild>
            <a href={action.href}>{action.label}</a>
          </Button>
        </CardFooter>
      ) : null}
    </Card>,
    { title, user: user ? frameUser(user) : null, quote: user ? config.quote : null, narrow: true },
  );
}
