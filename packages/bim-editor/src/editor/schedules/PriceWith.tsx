'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { HostLink as Link } from '@permitzip/bim-editor/host'
import { AlertTriangle, Calculator, CheckCircle2, GitCompare, ShieldCheck } from 'lucide-react'
import { formatMoney, money } from '@permitzip/bim-units'
import {
  auditPricingIntegrity,
  capturePricingBaseline,
  type BidLevelingComparison,
  type ModelState,
  type PricedTakeoff,
  type PricingBaseline,
  type PricingIntegrityAudit,
  type ScheduleDefinitionV2,
} from '@permitzip/bim-kernel'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Spinner } from '../../ui/spinner'
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../../ui/table'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { priceBooksApiFrom } from '../../contracts/bim/cost-source/client'
import { comparePriceBooks, priceBookCostSource, priceWithBook } from '../../contracts/bim/cost-source/cost-source'
import { PRICE_BOOK_BASIS_LABELS, type PriceBookSummary, type ReadablePriceBook } from '../../contracts/bim/cost-source/types'

/** True for a schedule laid out as the takeoff (grouped by cost code), the one Price with applies to. */
export function isTakeoffSchedule(definition: ScheduleDefinitionV2 | null): boolean {
  return definition?.groups?.[0]?.path === 'qto.code' && definition.columns.some((c) => c.kind === 'field' && c.path === 'qto.code')
}

type Books =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'ready'; readonly books: readonly PriceBookSummary[]; readonly hasCompany: boolean }

type Picked =
  | { readonly kind: 'none' }
  | { readonly kind: 'loading'; readonly id: string }
  | { readonly kind: 'error'; readonly id: string; readonly message: string }
  | { readonly kind: 'ready'; readonly readable: ReadablePriceBook }

type CompareState =
  | { readonly kind: 'closed' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'ready'; readonly readables: readonly ReadablePriceBook[] }

const NOT_PRICED = '__not_priced__'

function stageName(model: ModelState, stageId: string | null): string {
  if (stageId === null) return 'No stage'
  const el = model.elements[stageId]
  return el && el.kind === 'construction_stage' ? el.stage.name : stageId
}

function bookLabel(b: PriceBookSummary): string {
  return `${b.name} (${b.mine ? 'your company' : (b.owner.name ?? 'another company')})`
}

/**
 * Takeoff › Price with: multiply this model's quantities by any readable price book
 * (schematic UniFormat II, Engineer's Estimate CSI 2018, or GC Contractor Bids)
 * purely in the browser. Supports Material/Labor/Equipment/OH&P breakdown, side-by-side
 * Contractor Bid Leveling (flagging scope exclusions), and Pricing Integrity Audits.
 */
export function PriceWith({
  projectId,
  model,
  onShowInModel,
}: {
  readonly projectId: string
  readonly model: ModelState | null
  readonly onShowInModel?: (ids: readonly string[]) => void
}) {
  const costSource = useEditorHost().data.costSource
  const priceBooksApi = useMemo(() => priceBooksApiFrom(costSource), [costSource])
  const [books, setBooks] = useState<Books>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [picked, setPicked] = useState<Picked>({ kind: 'none' })
  const [compare, setCompare] = useState<CompareState>({ kind: 'closed' })
  const [baseline, setBaseline] = useState<PricingBaseline | null>(null)
  const retryBooks = useCallback(() => setAttempt((a) => a + 1), [])

  useEffect(() => {
    let live = true
    setBooks({ kind: 'loading' })
    priceBooksApi
      .list(projectId)
      .then((r) => live && setBooks({ kind: 'ready', books: r.books, hasCompany: r.companies.length > 0 }))
      .catch((err: unknown) => {
        console.error('[PriceWith] loading price books failed', err)
        if (live) setBooks({ kind: 'error', message: err instanceof Error ? err.message : 'The connection dropped.' })
      })
    return () => {
      live = false
    }
  }, [priceBooksApi, projectId, attempt])

  const pick = useCallback(
    (id: string) => {
      if (id === NOT_PRICED) return setPicked({ kind: 'none' })
      setPicked({ kind: 'loading', id })
      priceBooksApi
        .read(id, projectId)
        .then((readable) => setPicked((p) => (p.kind === 'loading' && p.id === id ? { kind: 'ready', readable } : p)))
        .catch((err: unknown) => {
          console.error('[PriceWith] loading the price book failed', err)
          setPicked((p) => (p.kind === 'loading' && p.id === id ? { kind: 'error', id, message: err instanceof Error ? err.message : 'The book did not load.' } : p))
        })
    },
    [priceBooksApi, projectId],
  )

  const toggleCompare = useCallback(() => {
    if (compare.kind !== 'closed') {
      setCompare({ kind: 'closed' })
      return
    }
    if (books.kind !== 'ready' || books.books.length < 2) return
    // Compare all non-schematic books when 2+ detailed/bid books exist, otherwise all books.
    const detailed = books.books.filter((b) => b.basisLevel !== 'schematic_assembly')
    const targets = detailed.length >= 2 ? detailed : books.books
    setCompare({ kind: 'loading' })
    Promise.all(targets.map((b) => priceBooksApi.read(b.id, projectId)))
      .then((readables) => setCompare({ kind: 'ready', readables }))
      .catch((err: unknown) => setCompare({ kind: 'error', message: err instanceof Error ? err.message : 'Could not load price books for comparison.' }))
  }, [books, compare.kind, priceBooksApi, projectId])

  const priced = useMemo((): { ok: true; value: PricedTakeoff } | { ok: false; message: string } | null => {
    if (picked.kind !== 'ready' || !model) return null
    try {
      return { ok: true, value: priceWithBook(model, picked.readable) }
    } catch (err) {
      console.error('[PriceWith] pricing the takeoff failed', err)
      return { ok: false, message: err instanceof Error ? err.message : 'The takeoff could not be priced.' }
    }
  }, [picked, model])

  const leveling = useMemo((): BidLevelingComparison | null => {
    if (compare.kind !== 'ready' || !model) return null
    try {
      return comparePriceBooks(model, compare.readables, compare.readables[0]?.book.id)
    } catch (err) {
      console.error('[PriceWith] comparing price books failed', err)
      return null
    }
  }, [compare, model])

  const integrityAudit = useMemo((): PricingIntegrityAudit | null => {
    if (!baseline || !model) return null
    try {
      if (picked.kind === 'ready') {
        const source = priceBookCostSource(picked.readable)
        return auditPricingIntegrity(model, baseline, { sources: [source], sourceId: source.id, reader: picked.readable.readerCompany.organizationId })
      }
      return auditPricingIntegrity(model, baseline)
    } catch (err) {
      console.error('[PriceWith] pricing integrity audit failed', err)
      return null
    }
  }, [baseline, model, picked])

  const pinBaseline = useCallback(() => {
    if (!model || !priced?.ok) return
    setBaseline(capturePricingBaseline(model, priced.value))
  }, [model, priced])

  const pickedId = picked.kind === 'none' ? NOT_PRICED : picked.kind === 'ready' ? picked.readable.book.id : picked.id

  return (
    <section className="mb-3 flex flex-col gap-2 rounded-md border p-3" aria-label="Price with" data-testid="price-with">
      <div className="flex flex-wrap items-center gap-2">
        <Calculator className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-sm font-medium">Price with</span>
        {books.kind === 'loading' && (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Loading the price books you can use here…
          </span>
        )}
        {books.kind === 'error' && (
          <>
            <span className="text-sm text-danger-700">Price books didn&apos;t load: {books.message}</span>
            <Button size="sm" variant="outline" onClick={retryBooks}>
              Retry
            </Button>
          </>
        )}
        {books.kind === 'ready' && books.books.length === 0 && (
          <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-testid="price-with-empty">
            {books.hasCompany ? 'Your company has no price books yet, and none are shared with it on this project.' : "You aren't part of a company with price books yet."}
            <Button asChild size="sm" variant="link" className="h-auto p-0">
              <Link href="/settings/price-books">Add one in Settings › Price books</Link>
            </Button>
          </span>
        )}
        {books.kind === 'ready' && books.books.length > 0 && (
          <>
            <Select value={pickedId} onValueChange={pick}>
              <SelectTrigger className="w-80" aria-label="Price book" data-testid="price-with-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={NOT_PRICED}>Not priced (quantities only)</SelectItem>
                  {books.books.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {bookLabel(b)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {books.books.length >= 2 && (
              <Button size="sm" variant={compare.kind !== 'closed' ? 'secondary' : 'outline'} onClick={toggleCompare} data-testid="price-with-compare-bids">
                <GitCompare className="mr-1.5 size-3.5" aria-hidden />
                {compare.kind !== 'closed' ? 'Hide bid leveling' : 'Compare bids'}
              </Button>
            )}
            {picked.kind === 'ready' && priced?.ok && (
              <Button size="sm" variant="outline" onClick={pinBaseline} data-testid="price-with-pin-baseline">
                <ShieldCheck className="mr-1.5 size-3.5" aria-hidden />
                {baseline ? 'Refresh pricing baseline' : 'Pin pricing baseline'}
              </Button>
            )}
          </>
        )}
        {(picked.kind === 'loading' || compare.kind === 'loading') && <Spinner aria-label="Loading price books" />}
      </div>
      <p className="text-xs text-muted-foreground">Prices are worked out here in your browser from each party&apos;s book. They are never saved to the model or shared without permission.</p>

      {integrityAudit && (
        <PricingIntegrityBanner
          audit={integrityAudit}
          onDismiss={() => setBaseline(null)}
          onShowInModel={onShowInModel}
        />
      )}

      {compare.kind === 'error' && (
        <Alert variant="destructive">
          <AlertTitle>Bid comparison didn&apos;t load</AlertTitle>
          <AlertDescription>{compare.message}</AlertDescription>
        </Alert>
      )}
      {leveling && <BidLevelingTable comparison={leveling} model={model} />}

      {picked.kind === 'error' && (
        <Alert variant="destructive">
          <AlertTitle>That book didn&apos;t load</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            {picked.message}
            <Button size="sm" variant="outline" onClick={() => pick(picked.id)}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {priced && !priced.ok && (
        <Alert variant="destructive">
          <AlertTitle>Not priced</AlertTitle>
          <AlertDescription>{priced.message}</AlertDescription>
        </Alert>
      )}
      {picked.kind === 'ready' && priced?.ok && model && <PricedTable model={model} readable={picked.readable} priced={priced.value} />}
    </section>
  )
}

function PricingIntegrityBanner({
  audit,
  onDismiss,
  onShowInModel,
}: {
  readonly audit: PricingIntegrityAudit
  readonly onDismiss: () => void
  readonly onShowInModel?: (ids: readonly string[]) => void
}) {
  const clean = audit.status === 'clean'
  const driftedIds = Array.from(
    new Set([
      ...audit.visualDiff.addedIds,
      ...audit.visualDiff.modifiedIds,
    ]),
  )
  return (
    <Alert variant={clean ? 'default' : 'destructive'} data-testid="pricing-integrity-banner">
      {clean ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
      <AlertTitle className="flex items-center justify-between gap-2">
        <span>
          {clean
            ? `Pricing integrity verified — 0 drifted elements since Rev ${audit.baselineRevision}`
            : `Pricing drift detected since Rev ${audit.baselineRevision} (${audit.counts.total} element${audit.counts.total === 1 ? '' : 's'} changed)`}
        </span>
        <div className="flex items-center gap-1">
          {!clean && onShowInModel && driftedIds.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              onClick={() => onShowInModel(driftedIds)}
              data-testid="pricing-integrity-inspect-3d"
            >
              Inspect {driftedIds.length} in 3D
            </Button>
          )}
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onDismiss}>
            Clear baseline
          </Button>
        </div>
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-1 text-xs">
        <span>
          Baseline digest <code>{audit.baselineDigest.slice(0, 16)}…</code> · Current Rev {audit.currentRevision}
          {audit.repriced && ` · Live cost delta: ${audit.repriced.costDelta.minor >= 0 ? '+' : ''}${formatMoney(money(audit.repriced.costDelta.minor, audit.repriced.costDelta.currency))}`}
        </span>
        {!clean && (
          <ul className="list-disc pl-4">
            {audit.findings.slice(0, 6).map((f) => (
              <li key={f.id}>
                <strong>{f.changeKind.toUpperCase()}</strong>: {f.message}
              </li>
            ))}
            {audit.findings.length > 6 && <li>…and {audit.findings.length - 6} more drifted elements</li>}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  )
}

export function BidLevelingTable({ comparison, model }: { readonly comparison: BidLevelingComparison; readonly model: ModelState | null }) {
  const fmt = (minor: number, currency: string) => formatMoney(money(minor, currency))
  const qty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 })
  const excluded = comparison.scopeGaps.filter((g) => g.missingInSources.length > 0).length
  const partly = comparison.scopeGaps.filter((g) => (g.partialInSources?.length ?? 0) > 0).length
  const gapWords = [
    ...(excluded > 0 ? [`${excluded} scope exclusion${excluded === 1 ? '' : 's'}`] : []),
    ...(partly > 0 ? [`${partly} scope${partly === 1 ? '' : 's'} priced only in part`] : []),
  ]
  return (
    <div className="flex flex-col gap-2 rounded-md border p-2.5" data-testid="bid-leveling-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Contractor Bid Leveling (Rev {comparison.revision} — Live Model Scope)
        </span>
        {comparison.scopeGaps.length > 0 && (
          <span className="text-xs font-medium text-danger-700" data-testid="bid-leveling-scope-gaps">
            {gapWords.join(', ')} flagged vs. contract drawings
          </span>
        )}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Cost code</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            {comparison.sources.map((s) => (
              <TableHead key={s.sourceId} className="text-right">
                {s.partyLabel}
              </TableHead>
            ))}
            <TableHead className="text-right">Spread</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {comparison.lines.map((line) => (
            <TableRow key={`${line.system}-${line.code}-${line.stageId ?? ''}-${line.measure}`}>
              <TableCell className="font-medium">{line.code}</TableCell>
              <TableCell>{model ? stageName(model, line.stageId) : (line.stageId ?? 'No stage')}</TableCell>
              <TableCell className="text-right tabular-nums">
                {qty(line.quantity)} {line.per}
              </TableCell>
              {comparison.sources.map((s) => {
                const cell = line.bySource[s.sourceId]
                const isLow = line.lowestSourceId === s.sourceId
                const partialQty = cell && Math.abs(cell.quantity - line.quantity) > 1e-6
                const rateTitle = cell
                  ? `${fmt(cell.unitRate.minor, cell.unitRate.currency)}/${line.per}${cell.isBlendedRate ? ' (blended avg)' : ''}`
                  : undefined
                return (
                  <TableCell key={s.sourceId} title={rateTitle} className={`text-right tabular-nums ${!cell ? 'text-danger-700 font-medium' : isLow ? 'font-semibold' : ''}`}>
                    {cell ? (
                      <>
                        <div>{fmt(cell.amount.minor, cell.amount.currency)}</div>
                        <div className="text-[11px] font-normal text-muted-foreground">
                          {fmt(cell.unitRate.minor, cell.unitRate.currency)}/{line.per}
                          {cell.isBlendedRate ? ' avg' : ''}
                        </div>
                        {partialQty && (
                          <div className="text-[11px] font-medium text-danger-700">
                            Only {qty(cell.quantity)} of {qty(line.quantity)} {line.per}
                          </div>
                        )}
                      </>
                    ) : (
                      'EXCLUDED'
                    )}
                  </TableCell>
                )
              })}
              <TableCell className="text-right tabular-nums text-muted-foreground">
                {line.spread ? fmt(line.spread.minor, line.spread.currency) : '—'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3} className="font-medium">
              Total Bid / Labor Hours
            </TableCell>
            {comparison.sources.map((s) => (
              <TableCell key={s.sourceId} className="text-right tabular-nums">
                <div className="font-semibold">{fmt(s.total.minor, s.total.currency)}</div>
                {s.breakdownTotals && <div className="text-[11px] font-normal text-muted-foreground">{s.breakdownTotals.laborHours.toLocaleString('en-US')} crew-hrs</div>}
                {s.missingScopeCodes.length > 0 && <div className="text-[11px] font-medium text-danger-700">Missing {s.missingScopeCodes.length} code(s)</div>}
                {s.partialScopeCodes.length > 0 && <div className="text-[11px] font-medium text-danger-700">{s.partialScopeCodes.length} code(s) priced only in part</div>}
              </TableCell>
            ))}
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  )
}

/**
 * Rates whose breakdown doesn't add up to their unit rate (#780): the amounts use the unit rate, so the
 * material, labor and markup shown beside them don't reach it. Says which rates and by how much; null when none.
 */
export function BreakdownGapsNotice({ gaps }: { readonly gaps: PricedTakeoff['breakdownGaps'] }) {
  if (!gaps || gaps.length === 0) return null
  return (
    <Alert data-testid="price-with-breakdown-gaps">
      <AlertTriangle className="size-4" aria-hidden />
      <AlertTitle>
        {gaps.length === 1 ? "A rate's breakdown doesn't add up to its unit rate" : `${gaps.length} rates' breakdowns don't add up to their unit rates`}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-1 text-xs">
        {gaps.map((g) => (
          <span key={`${g.system}-${g.code}-${g.measure}-${g.stageId ?? ''}-${g.typeId ?? ''}`} data-testid="price-with-breakdown-gap">
            {g.message}
          </span>
        ))}
      </AlertDescription>
    </Alert>
  )
}

function PricedTable({ model, readable, priced }: { readonly model: ModelState; readonly readable: ReadablePriceBook; readonly priced: PricedTakeoff }) {
  const { book } = readable
  const owner = book.owner.name ?? 'another company'
  const whose = `${book.name}, ${owner}'s ${PRICE_BOOK_BASIS_LABELS[book.basis].toLowerCase()} as of ${book.effectiveDate}`
  const fmt = (minor: number) => formatMoney(money(minor, book.currency))
  const hasBreakdown = priced.breakdownTotals !== undefined

  if (priced.lines.length === 0 && priced.noRate.length === 0 && priced.unpriced.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing in this model has a cost code from {book.name}&apos;s code lists yet. Set cost codes on types or elements, then price again.</p>
  }

  return (
    <div className="flex flex-col gap-2">
      <BreakdownGapsNotice gaps={priced.breakdownGaps} />
      {priced.breakdownTotals && (
        <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/30 p-2 text-xs sm:grid-cols-6" data-testid="price-with-breakdown-summary">
          <div>
            <div className="text-muted-foreground">Material</div>
            <div className="font-semibold tabular-nums">{fmt(priced.breakdownTotals.material.minor)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Labor</div>
            <div className="font-semibold tabular-nums">{fmt(priced.breakdownTotals.labor.minor)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Est. Labor Hours</div>
            <div className="font-semibold tabular-nums">{priced.breakdownTotals.laborHours.toLocaleString('en-US')} hrs</div>
          </div>
          <div>
            <div className="text-muted-foreground">Equipment</div>
            <div className="font-semibold tabular-nums">{fmt(priced.breakdownTotals.equipment.minor)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Indirects (GCs)</div>
            <div className="font-semibold tabular-nums">{fmt(priced.breakdownTotals.indirects.minor)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">OH&amp;P / Fee</div>
            <div className="font-semibold tabular-nums">{fmt(priced.breakdownTotals.markup.minor)}</div>
          </div>
        </div>
      )}
      <Table data-testid="price-with-table">
        <TableCaption>Prices from {whose}.</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Cost code</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            {hasBreakdown && <TableHead className="text-right">Material</TableHead>}
            {hasBreakdown && <TableHead className="text-right">Labor (hrs)</TableHead>}
            <TableHead className="text-right">Unit price</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {priced.lines.map((l) => (
            <TableRow key={l.takeoffKey} data-testid="price-with-line">
              <TableCell className="font-medium" title={l.description}>
                <div>{l.code}</div>
                {l.description && <div className="text-[11px] font-normal text-muted-foreground">{l.description}</div>}
              </TableCell>
              <TableCell>{stageName(model, l.stageId)}</TableCell>
              <TableCell className="text-right tabular-nums" title={`${l.quantityFrom.from}, ${l.quantityFrom.elementCount} element${l.quantityFrom.elementCount === 1 ? '' : 's'}`}>
                {l.quantity.toLocaleString('en-US', { maximumFractionDigits: 2 })} {l.per}
              </TableCell>
              {hasBreakdown && <TableCell className="text-right tabular-nums text-muted-foreground">{l.breakdown ? fmt(l.breakdown.material.minor) : '—'}</TableCell>}
              {hasBreakdown && (
                <TableCell className="text-right tabular-nums text-muted-foreground" title={l.breakdown?.crews?.join(', ')}>
                  {l.breakdown ? `${fmt(l.breakdown.labor.minor)} (${l.breakdown.laborHours.toLocaleString('en-US')}h)` : '—'}
                </TableCell>
              )}
              <TableCell className="text-right tabular-nums">{fmt(l.unitRate.minor)}</TableCell>
              <TableCell className="text-right tabular-nums" title={`From ${whose}`}>
                {fmt(l.amount.minor)}
              </TableCell>
            </TableRow>
          ))}
          {priced.noRate.map((l) => (
            <TableRow key={`no-rate-${l.system}-${l.code}-${l.stageId ?? ''}`} data-testid="price-with-no-price">
              <TableCell className="font-medium">{l.code}</TableCell>
              <TableCell>{stageName(model, l.stageId)}</TableCell>
              <TableCell className="text-right text-muted-foreground">
                {l.elementCount} element{l.elementCount === 1 ? '' : 's'}
              </TableCell>
              <TableCell colSpan={hasBreakdown ? 4 : 2} className="text-right text-muted-foreground">
                No price: {book.name} has no rate for {l.code}
              </TableCell>
            </TableRow>
          ))}
          {priced.unpriced.map((u) => (
            <TableRow key={`unpriced-${u.takeoffKey}`} data-testid="price-with-no-price">
              <TableCell className="font-medium">{u.code ?? u.groupLabel}</TableCell>
              <TableCell>{u.stageId !== undefined ? stageName(model, u.stageId) : ''}</TableCell>
              <TableCell className="text-right text-muted-foreground">
                {u.elementCount !== undefined ? `${u.elementCount} element${u.elementCount === 1 ? '' : 's'}` : u.measure.replace(/^qto\./, '').replace(/_/g, ' ')}
              </TableCell>
              <TableCell colSpan={hasBreakdown ? 4 : 2} className="text-right text-muted-foreground">
                No price: {u.reason}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={hasBreakdown ? 6 : 4}>
              {priced.coverage.status === 'unpriced'
                ? `Nothing priced (${owner}'s prices — no rates matched these elements)`
                : `Total of priced lines (${owner}'s prices${priced.noRate.length + priced.unpriced.length > 0 ? '; lines with no price are not included' : ''})`}
            </TableCell>
            <TableCell className="text-right font-semibold tabular-nums" data-testid="price-with-total">
              {priced.coverage.status === 'unpriced' ? 'No price' : fmt(priced.total.minor)}
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  )
}
