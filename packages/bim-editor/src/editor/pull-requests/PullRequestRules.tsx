import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Input, Label, NativeSelect } from '@permitzip/bim-ui'
import type { PullRequestPort, PullRequestResult, PullRule } from '@permitzip/bim-sync'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { personChoices } from './presentation'

function People({ candidates, selected, onChange, merge = false }: {
  candidates: PullRequestResult['candidates']
  selected: readonly string[]
  onChange: (ids: string[]) => void
  merge?: boolean
}) {
  const ids = new Set(selected)
  const people = personChoices(candidates, selected)
  if (!people.length) return <p className="text-muted-foreground">No other editors available.</p>
  return <div className="grid gap-3 sm:grid-cols-2">{people.map(({ id, name }) =>
    <Label className="flex items-center gap-2" key={id}>
      <Checkbox checked={ids.has(id)} aria-label={merge ? 'Allow ' + name + ' to merge' : name}
        onCheckedChange={checked => onChange(checked === true ? [...selected, id] : selected.filter(key => key !== id))} />
      <bdi className="min-w-0 break-words">{name}</bdi>
    </Label>)}</div>
}

/** Edit a single target at a time. Carry the version of the entire rule set
 * seen when editing started, so a simultaneous save cannot be overwritten. */
export function PullRequestRules({ port, result, onChange, branches }: {
  port: PullRequestPort
  result: PullRequestResult
  onChange: (next: PullRequestResult) => void
  branches: readonly { id: string; name: string }[]
}) {
  const [target, setTarget] = useState('main')
  const [edit, setEdit] = useState<{ rule: PullRule; version: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const rules = result.rules
  if (!result.canConfigure || !rules) return null
  const override = target && Object.hasOwn(rules.branches, target) ? rules.branches[target] : undefined
  const rule = edit?.rule ?? override ?? rules.defaults
  const name = target === 'main' ? 'Main' : branches.find(b => b.id === target)?.name ?? 'Project defaults'
  const stale = edit && edit.version !== rules.version
  function change(patch: Partial<PullRule>) {
    setEdit({ rule: { ...rule, ...patch }, version: edit?.version ?? rules!.version })
    setNotice('')
    setError('')
  }
  async function save(inherit: boolean) {
    if (!rules || busy || stale) return
    setBusy(true)
    setNotice('')
    setError('')
    const next = { ...rules.branches }
    if (inherit) delete next[target]
    else if (target) next[target] = rule
    try {
      const saved = await port.request({ action: 'pullRules', rules: {
        version: rules.version, defaults: target ? rules.defaults : rule, branches: next,
      } })
      setEdit(undefined)
      setNotice(inherit ? name + ' now uses project defaults.' : 'Saved rules for ' + name + '.')
      onChange({ ...result, rules: saved.rules })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reload branch rules and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Branch protection" className="mx-auto max-w-2xl space-y-5 py-4">
      <h3 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="size-5" />Branch protection</h3>
      <p className="text-sm text-muted-foreground">These rules govern changes entering the selected branch. Project review does not grant editing rights or replace professional sign-off.</p>
      <fieldset disabled={busy} className="space-y-4 text-sm">
        <Label htmlFor="pr-target">Apply rules to</Label>
        <NativeSelect id="pr-target" value={target} disabled={!!edit} onChange={event => {
          setTarget(event.target.value)
          setNotice('')
          setError('')
        }}>
          <option value="">Project defaults</option>
          <option value="main">Main</option>
          {branches.filter(b => b.id !== 'main').map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </NativeSelect>
        <p className="text-muted-foreground">{!target ? 'Applies to every branch without its own rules, including new branches.'
          : override ? name + ' has its own rules.' : name + ' inherits project defaults. Saving creates an override for this branch.'}</p>
        {([
          ['blockDirectEdits', 'Block direct edits. Require a pull request to make changes.'],
          ['requireChecks', 'Require completed checks with no errors.'],
          ['requireResolved', 'Require all discussions to be resolved.'],
        ] as const).map(([key, label]) => (
          <Label key={key} className="flex items-center gap-2">
            <Checkbox checked={rule[key]} onCheckedChange={value => change({ [key]: value === true })} />{label}
          </Label>
        ))}
        <Label className="flex items-center gap-3">Minimum approvals from people other than the author
          <Input type="number" className="w-20" min={0} max={50} value={rule.minimumApprovals}
            onChange={event => change({ minimumApprovals: Number(event.target.value) })} />
        </Label>
        <div className="space-y-2 border-t pt-4">
          <h4 className="font-semibold">Required reviewers</h4>
          <p className="text-muted-foreground">Each selected reviewer must approve. The model owner must also approve.</p>
          <People candidates={result.candidates} selected={rule.reviewerIds} onChange={reviewerIds => change({ reviewerIds })} />
        </div>
        {rule.minimumApprovals >= result.candidates.length && rule.minimumApprovals > 0 &&
          <p role="alert">There may be too few independent editors to meet this minimum. Add reviewers or lower the number before merging.</p>}
        <div className="space-y-2 border-t pt-4">
          <h4 className="font-semibold">Who can merge</h4>
          <p className="text-muted-foreground">The author can merge by default. Everyone needs edit access to both branches. All required checks and approvals still apply.</p>
          <Label className="flex items-center gap-2">
            <Checkbox checked={rule.allowOwnerMerge ?? false} onCheckedChange={value => change({ allowOwnerMerge: value === true })} />
            Allow the model owner to merge
          </Label>
          <h5 className="pt-2 font-medium">Additional merge admins</h5>
          <p className="text-muted-foreground">This role adds no permission to approve changes or edit branch rules.</p>
          <People candidates={result.candidates.filter(person => person.id !== result.viewerId)}
            selected={rule.mergeAdminIds ?? []} onChange={mergeAdminIds => change({ mergeAdminIds })} merge />
        </div>
        {error && <p role="alert">{error}</p>}
        {stale && <p role="alert">These rules changed while you were editing. Discard your edits to see the new rules.</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!edit || !!stale} onClick={() => void save(false)}>Save rules</Button>
          {edit && <Button variant="ghost" onClick={() => { setEdit(undefined); setError('') }}>Discard edits</Button>}
          {override && !edit && <Button variant="outline" onClick={() => void save(true)}>Use project defaults</Button>}
        </div>
      </fieldset>
    </section>
  )
}
