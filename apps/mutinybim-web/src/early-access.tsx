/** @jsxRuntime automatic */
import { Button, Card, Field, Input, Label, NativeSelect, Textarea } from "@permitzip/bim-ui";
import type { UserRow } from "./db";
import type { WebConfig } from "./config";
import { page, waitingApprovalsOf } from "./ui";

type Profile = { name: string; email: string; firm: string; role: string; interest: string; workshopReady: boolean };
type Status = { state: "invite" | "later" | "declined" } | { state: "joined"; profile: Profile };
type Choice = { action: "join"; profile: Profile } | { action: "later" | "decline" | "withdraw" };
type Offer = {
  name: string;
  organizer: string;
  description: string;
  benefit: string;
  workshop: string;
  requirements: string;
  roles: readonly string[];
};

/** A host's optional contact list. The only identity comes from the current web session. */
export interface EarlyAccessProvider {
  readonly offer: Offer;
  status(userId: string): Promise<Status>;
  respond(userId: string, choice: Choice): Promise<void>;
}

/** An optional invitation must never stall the model list. */
export async function invitationStatus(provider: EarlyAccessProvider | undefined, userId: string) {
  if (!provider) return;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      provider.status(userId),
      new Promise<undefined>(resolve => { timeout = setTimeout(() => resolve(undefined), 750); }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

export function readChoice(form: URLSearchParams, user: UserRow, offer: Offer): Choice | null {
  const action = form.get("action");
  if (form.get("account") !== user.id) return null;
  if (action === "later" || action === "decline" || action === "withdraw") return { action };
  if (action !== "join" || !user.email_confirmed_at || form.get("email") !== user.email || form.get("consent") !== "yes") return null;
  const name = form.get("name")?.trim();
  const firm = form.get("firm")?.trim();
  const role = form.get("role");
  const interest = form.get("interest")?.trim() ?? "";
  if (!name || name.length > 120 || !firm || firm.length > 120 || !role || !offer.roles.includes(role) ||
      interest.length > 500 || [name, firm, interest].some(value => value.includes("\0"))) return null;
  return { action, profile: { name, firm, role, email: user.email, interest, workshopReady: form.get("workshopReady") === "yes" } };
}

function ModelDrawing() {
  return (
    <svg aria-hidden="true" className="hidden w-52 shrink-0 self-center md:block" viewBox="0 0 240 216" fill="none" stroke="currentColor" strokeLinejoin="round">
      <g strokeDasharray="3 4" opacity=".38">
        <path d="M12 84l215 107M11 131l146 73M17 194L223 91M18 146L212 49M30 54v111M206 62v111M122 74v130M113 9v115" />
      </g>
      {[88, 45, 2].map((y, i) => (
        <g key={y} transform={`translate(113 ${y + 13})`}>
          <path fill="var(--mutiny-surface)" d="M-83 42v6L9 94l84-42v-6" />
          <g transform="matrix(1 .5 -1 .5 0 0)">
            <path fill={i === 2 ? "var(--mutiny-accent)" : "var(--mutiny-surface)"} d="M0 0H92V83H0Z" />
            <path strokeWidth="2.5" d="M4 4h84v75H4zM4 40h35m12 0h37M37 4v36m23 0V4M35 79V53h11m12 0h30M67 53v26" />
            <path d="M39 40V28a12 12 0 0 1 12 12M46 53v12a12 12 0 0 0 12-12M9 46h15v26H9Z M9 51h15M9 56h15M9 61h15M9 66h15" />
          </g>
        </g>
      ))}
      <path d="M24 40h12m-6-6v12M200 33h12m-6-6v12M197 183h12m-6-6v12" />
    </svg>
  );
}

function Actions({ user, skip = false }: { user: UserRow; skip?: boolean }) {
  return (
    <form method="post" action="/early-access" className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="account" value={user.id} />
      <Button asChild variant={skip ? "outline" : "default"}><a href="/early-access">Join the list</a></Button>
      <Button type="submit" name="action" value="later" variant="ghost">Remind me later</Button>
      {skip ? <Button type="submit" name="action" value="decline" variant="outline">Yes, decline</Button>
        : <Button asChild variant="ghost"><a href="/early-access?skip=1">No thanks</a></Button>}
    </form>
  );
}

export function EarlyAccessInvite({ user, offer }: { user: UserRow; offer: Offer }) {
  return (
    <Card className="flex flex-row items-center gap-5 bg-(--mutiny-accent-subtle) p-6">
      <div className="flex flex-col items-start gap-3">
        <span className="text-xs font-semibold uppercase tracking-widest text-(--mutiny-selection)">Early access</span>
        <h2 className="text-2xl leading-tight">Join the {offer.name}</h2>
        <p className="text-sm/relaxed">{offer.description}</p>
        <p className="text-sm/relaxed font-medium">{offer.benefit}</p>
        <Actions user={user} />
      </div>
      <ModelDrawing />
    </Card>
  );
}

function Signup({ user, offer, profile }: { user: UserRow; offer: Offer; profile?: Profile }) {
  return (
    <form method="post" action="/early-access" className="flex flex-col gap-4">
      <input type="hidden" name="account" value={user.id} />
      <input type="hidden" name="email" value={user.email} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field><Label htmlFor="name">Your name</Label><Input name="name" id="name" autoComplete="name" required maxLength={120} defaultValue={profile?.name ?? user.display_name} /></Field>
        <Field><Label htmlFor="firm">Firm or studio</Label><Input name="firm" id="firm" autoComplete="organization" required maxLength={120} defaultValue={profile?.firm} /></Field>
      </div>
      <Field>
        <Label htmlFor="role">Your role</Label>
        <NativeSelect id="role" name="role" required defaultValue={profile?.role ?? ""}>
          <option disabled value="">Choose your role</option>
          {offer.roles.map(role => <option key={role}>{role}</option>)}
        </NativeSelect>
      </Field>
      <Field>
        <Label htmlFor="interest">What would you like to work on together? (optional)</Label>
        <Textarea id="interest" name="interest" rows={2} maxLength={500} defaultValue={profile?.interest} placeholder="Keep project and client details private." />
      </Field>
      <div className="flex flex-col gap-2 rounded-lg bg-(--mutiny-accent-subtle) p-4 text-sm/relaxed">
        <h2 className="text-lg">Free design workshops</h2>
        <p>{offer.benefit} {offer.workshop}</p>
        <p>{offer.requirements} You can join the list either way.</p>
        <label className="flex items-start gap-2 font-medium">
          <input type="checkbox" name="workshopReady" value="yes" defaultChecked={profile?.workshopReady} className="mt-1 shrink-0 accent-(--mutiny-selection)" />
          I have a qualifying plan and can set aside four hours. (optional)
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm/relaxed">
        <input type="checkbox" name="consent" value="yes" required className="mt-1 shrink-0 accent-(--mutiny-selection)" />
        <span className="min-w-0 wrap-anywhere">{offer.organizer} may use these details to email me at <strong>{user.email}</strong> about early access and workshop invitations.</span>
      </label>
      <p className="text-sm text-(--mutiny-muted)">This signs up only you. Joining won’t change model access or enroll your firm. Leave the list anytime in Settings.</p>
      <div className="flex gap-2">
        <Button type="submit" name="action" value="join">{profile ? "Save changes" : "Join the list"}</Button>
        <Button asChild variant="ghost"><a href={profile ? "/early-access" : "/models"}>Cancel</a></Button>
      </div>
    </form>
  );
}

export function earlyAccessPage(config: WebConfig, user: UserRow, offer: Offer, status: Status, query: URLSearchParams) {
  const joined = status.state === "joined";
  const skip = !joined && query.get("skip") === "1";
  const manage = joined && (!user.email_confirmed_at || query.get("edit") !== "1");
  const changedEmail = joined && status.profile.email.toLowerCase() !== user.email.toLowerCase();
  const title = skip ? "Are you sure you want to skip early access?" : manage ? "You’re on the list" :
    joined ? "Update your details" : "Join the early access list";
  return page(
    <Card className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-6">
      <div className="text-xs font-semibold uppercase tracking-widest text-(--mutiny-selection)">{offer.name} · Early access</div>
      <h1 className="text-2xl leading-tight">{title}</h1>
      {skip ? (
        <>
          <p className="text-base/relaxed">{offer.benefit} If you decline, we won’t consider you for a workshop unless you join the list later.</p>
          <p className="text-sm text-(--mutiny-muted)">You can always join in Settings. “Remind me later” brings this invitation back in two weeks.</p>
          <Actions user={user} skip />
        </>
      ) : manage ? (
        <>
          {!user.email_confirmed_at ? (
            <p>Invitations are paused. <a href="/settings">Confirm your email in Settings</a>, then check your signup details.</p>
          ) : changedEmail ? (
            <p className="min-w-0 wrap-anywhere">Invitations are paused because your account email changed. Edit your details and save them to receive invitations at <strong>{user.email}</strong>.</p>
          ) : (
            <p className="min-w-0 wrap-anywhere">{offer.organizer} will use <strong>{status.profile.email}</strong> for early access and workshop invitations. We’ll be in touch if there’s a match.</p>
          )}
          <p className="text-sm text-(--mutiny-muted)">Joining doesn’t reserve a seat or share any models. You can manage your details in Settings.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild><a href="/models">Back to my models</a></Button>
            {user.email_confirmed_at && <Button asChild variant="outline"><a href="/early-access?edit=1">Edit details</a></Button>}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer">Leave the list</summary>
            <form method="post" action="/early-access" className="mt-3 flex flex-col items-start gap-3">
              <input type="hidden" name="account" value={user.id} />
              <p>This removes your signup details and stops invitations from this list.</p>
              <Button type="submit" name="action" value="withdraw" variant="outline">Remove my details</Button>
            </form>
          </details>
        </>
      ) : !user.email_confirmed_at ? (
        <p><a href="/settings">Confirm your email in Settings</a> before joining the list.</p>
      ) : (
        <>
          <p className="text-sm/relaxed">{offer.description}</p>
          <Signup user={user} offer={offer} profile={joined ? status.profile : undefined} />
        </>
      )}
      {!manage && (skip || !user.email_confirmed_at) && <a className="self-start text-sm" href="/models">Back to my models</a>}
    </Card>,
    { title, user: { displayName: user.display_name, email: user.email, scheme: user.color_scheme, waitingApprovals: waitingApprovalsOf(user.id) }, quote: config.quote },
  );
}
