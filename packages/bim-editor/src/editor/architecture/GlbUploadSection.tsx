'use client'

import { visualAssetRowProblems, type VisualAssetDef } from '@permitzip/bim-kernel'
import { Box, CircleAlert, FileUp, Upload, X } from 'lucide-react'
import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select'
import { Separator } from '../../ui/separator'
import { Spinner } from '../../ui/spinner'

export type GlbUploadScope = 'personal' | 'firm' | 'community'

export type GlbAssetDomain =
  | 'architecture'
  | 'electrical'
  | 'mechanical'
  | 'plumbing'
  | 'civil'
  | 'structural'

export type GlbAssetLicense =
  | 'CC0-1.0'
  | 'CC-BY-4.0'
  | 'Apache-2.0'
  | 'Proprietary-Firm'

export interface GlbAssetSubmission {
  readonly scope: GlbUploadScope
  readonly asset: VisualAssetDef
  readonly bytes: Uint8Array
  readonly filename: string
}

export interface GlbUploadSectionProps {
  /** Default storage/publish scope (defaults to `'personal'`). */
  readonly defaultScope?: GlbUploadScope
  /** Default trade discipline domain (defaults to `'architecture'`). */
  readonly defaultDomain?: GlbAssetDomain
  /** Disable file selection and upload controls (e.g. read-only mode). */
  readonly disabled?: boolean
  /**
   * Optional async uploader for raw `.glb` bytes returning a safe URI (`https://` or `/...`).
   * When omitted, the validated `.glb` is encoded client-side as a `data:model/gltf-binary;base64,...` URI.
   */
  readonly onUploadGlbBlob?: (bytes: Uint8Array, filename: string) => Promise<string>
  /** Called with the validated `VisualAssetDef`, raw `.glb` bytes, filename, and target scope. */
  readonly onUploadAsset?: (submission: GlbAssetSubmission) => void | Promise<void>
  /** Optional container className. */
  readonly className?: string
}

export const MAX_GLB_UPLOAD_BYTES = 16 * 1024 * 1024

interface DomainOption {
  readonly id: GlbAssetDomain
  readonly label: string
}

interface ScopeOption {
  readonly id: GlbUploadScope
  readonly label: string
}

interface LicenseOption {
  readonly id: GlbAssetLicense
  readonly label: string
}

interface StagedGlbFile {
  readonly filename: string
  readonly sizeBytes: number
  readonly bytes: Uint8Array
}

const DOMAIN_OPTIONS: readonly DomainOption[] = [
  { id: 'architecture', label: 'Architecture' },
  { id: 'electrical', label: 'Electrical' },
  { id: 'mechanical', label: 'Mechanical' },
  { id: 'plumbing', label: 'Plumbing' },
  { id: 'civil', label: 'Civil' },
  { id: 'structural', label: 'Structural' },
]

const SCOPE_OPTIONS: readonly ScopeOption[] = [
  { id: 'personal', label: 'Personal' },
  { id: 'firm', label: 'Firm Library' },
  { id: 'community', label: 'Community Catalog' },
]

const LICENSE_OPTIONS: readonly LicenseOption[] = [
  { id: 'CC0-1.0', label: 'CC0-1.0 (Public Domain)' },
  { id: 'CC-BY-4.0', label: 'CC-BY-4.0 (Attribution)' },
  { id: 'Apache-2.0', label: 'Apache-2.0' },
  { id: 'Proprietary-Firm', label: 'Proprietary-Firm' },
]

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * Verify the 4-byte binary glTF 2.0 magic header (`0x67 0x6C 0x54 0x46`, ASCII `"glTF"`).
 */
export function isValidGlbMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x67 &&
    bytes[1] === 0x6c &&
    bytes[2] === 0x54 &&
    bytes[3] === 0x46
  )
}

function isGlbDomain(value: string): value is GlbAssetDomain {
  return DOMAIN_OPTIONS.some((opt) => opt.id === value)
}

function isGlbScope(value: string): value is GlbUploadScope {
  return SCOPE_OPTIONS.some((opt) => opt.id === value)
}

function isGlbLicense(value: string): value is GlbAssetLicense {
  return LICENSE_OPTIONS.some((opt) => opt.id === value)
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof (value as { readonly then?: unknown }).then === 'function'
  )
}

function slugifyAssetName(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return slug.length > 0 ? slug : 'asset'
}

function defaultNameFromFilename(filename: string): string {
  const stem = filename.replace(/\.glb$/i, '').trim()
  if (stem.length === 0) return ''
  return stem
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function parseCommaTags(raw: string): readonly string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(',')) {
    const clean = part.trim().toLowerCase()
    if (clean.length > 0 && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  const len = bytes.length
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0
    const b1 = i + 1 < len ? (bytes[i + 1] ?? 0) : 0
    const b2 = i + 2 < len ? (bytes[i + 2] ?? 0) : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f] ?? ''
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f] ?? ''
    out += i + 1 < len ? (BASE64_ALPHABET[(triple >> 6) & 0x3f] ?? '') : '='
    out += i + 2 < len ? (BASE64_ALPHABET[triple & 0x3f] ?? '') : '='
  }
  return out
}

function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then((buf) => new Uint8Array(buf))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (result instanceof ArrayBuffer) {
        resolve(new Uint8Array(result))
      } else {
        reject(new Error('Could not read file bytes'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'))
    reader.readAsArrayBuffer(file)
  })
}

function errorMessageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback
}

/**
 * Compact `.glb` visual asset upload section with drag-and-drop dropzone,
 * client-side `glTF` magic-byte and 16 MB size validation, and trade/catalog metadata.
 */
export function GlbUploadSection({
  defaultScope = 'personal',
  defaultDomain = 'architecture',
  disabled = false,
  onUploadGlbBlob,
  onUploadAsset,
  className,
}: GlbUploadSectionProps): ReactNode {
  const [stagedFile, setStagedFile] = useState<StagedGlbFile | null>(null)
  const [dragging, setDragging] = useState(false)
  const [readingFile, setReadingFile] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [assetName, setAssetName] = useState('')
  const [domain, setDomain] = useState<GlbAssetDomain>(defaultDomain)
  const [category, setCategory] = useState('')
  const [scope, setScope] = useState<GlbUploadScope>(defaultScope)
  const [license, setLicense] = useState<GlbAssetLicense>('CC0-1.0')
  const [tagsInput, setTagsInput] = useState('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const busy = disabled || readingFile || submitting

  const ingestFile = async (file: File) => {
    if (file.size > MAX_GLB_UPLOAD_BYTES) {
      setStagedFile(null)
      setError(
        `File "${file.name}" exceeds the 16 MB maximum size (${formatFileSize(file.size)}).`,
      )
      return
    }

    setError(null)
    setReadingFile(true)
    try {
      const bytes = await readFileBytes(file)
      if (bytes.byteLength > MAX_GLB_UPLOAD_BYTES) {
        setStagedFile(null)
        setError(
          `File "${file.name}" exceeds the 16 MB maximum size (${formatFileSize(bytes.byteLength)}).`,
        )
        return
      }
      if (!isValidGlbMagic(bytes)) {
        setStagedFile(null)
        setError(
          `File "${file.name}" is not a valid binary .glb file (missing glTF magic header).`,
        )
        return
      }

      setStagedFile({
        filename: file.name,
        sizeBytes: file.size > 0 ? file.size : bytes.byteLength,
        bytes,
      })
      setAssetName((prev) => (prev.trim().length > 0 ? prev : defaultNameFromFilename(file.name)))
    } catch (err: unknown) {
      setStagedFile(null)
      setError(errorMessageOf(err, 'Could not read the selected .glb file.'))
    } finally {
      setReadingFile(false)
    }
  }

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || busy) return
    void ingestFile(file)
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!busy && !dragging) setDragging(true)
  }

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!busy) setDragging(true)
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    if (busy) return
    const file = e.dataTransfer.files?.[0]
    if (file) {
      void ingestFile(file)
    }
  }

  const resetAfterSave = () => {
    setStagedFile(null)
    setAssetName('')
    setCategory('')
    setTagsInput('')
    setError(null)
  }

  const finalizeSubmission = (uri: string, staged: StagedGlbFile, trimmedName: string) => {
    const trimmedCategory = category.trim()
    const tags = parseCommaTags(tagsInput)

    const asset: VisualAssetDef = {
      id: `custom.${slugifyAssetName(trimmedName)}`,
      name: trimmedName,
      domain,
      ...(trimmedCategory.length > 0 ? { category: trimmedCategory } : {}),
      catalogKind: 'item',
      ...(tags.length > 0 ? { tags } : {}),
      uri,
      format: 'glb',
      license,
      source: scope,
    }

    const problems = visualAssetRowProblems([asset])
    if (problems.length > 0) {
      setError(problems[0] ?? 'Invalid visual asset definition.')
      setSubmitting(false)
      return
    }

    setError(null)
    const submission: GlbAssetSubmission = {
      scope,
      asset,
      bytes: staged.bytes,
      filename: staged.filename,
    }

    if (!onUploadAsset) {
      resetAfterSave()
      setSubmitting(false)
      return
    }

    try {
      const result = onUploadAsset(submission)
      if (isPromiseLike(result)) {
        setSubmitting(true)
        void Promise.resolve(result)
          .then(() => {
            resetAfterSave()
          })
          .catch((err: unknown) => {
            setError(errorMessageOf(err, 'Could not upload and save visual asset.'))
          })
          .finally(() => {
            setSubmitting(false)
          })
      } else {
        resetAfterSave()
        setSubmitting(false)
      }
    } catch (err: unknown) {
      setError(errorMessageOf(err, 'Could not upload and save visual asset.'))
      setSubmitting(false)
    }
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return

    if (!stagedFile) {
      setError('Select or drop a valid binary .glb file before uploading.')
      return
    }

    const trimmedName = assetName.trim()
    if (trimmedName.length === 0) {
      setError('Enter an asset name before saving.')
      return
    }

    if (onUploadGlbBlob) {
      setError(null)
      setSubmitting(true)
      const currentStaged = stagedFile
      void onUploadGlbBlob(currentStaged.bytes, currentStaged.filename)
        .then((uri) => {
          finalizeSubmission(uri, currentStaged, trimmedName)
        })
        .catch((err: unknown) => {
          setError(errorMessageOf(err, 'Could not upload the .glb binary file.'))
          setSubmitting(false)
        })
      return
    }

    const dataUri = `data:model/gltf-binary;base64,${bytesToBase64(stagedFile.bytes)}`
    finalizeSubmission(dataUri, stagedFile, trimmedName)
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      data-testid="glb-upload-section"
      className={cn(
        'flex flex-col gap-3 rounded-lg border border-border bg-card p-3 text-card-foreground',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Box className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">Upload 3D Visual Asset (.glb)</span>
        </div>
        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
          Max 16 MB
        </Badge>
      </div>

      {/* Compact drag-and-drop dropzone + file picker */}
      <div
        data-testid="glb-upload-dropzone"
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          'flex flex-col items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-center transition-colors',
          dragging
            ? 'border-primary bg-primary/5'
            : 'border-border bg-muted/30',
        )}
      >
        <FileUp className="size-5 text-muted-foreground" />
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-medium text-foreground">
            Drop a binary .glb file here, or choose from disk
          </span>
          <span className="text-[11px] text-muted-foreground">
            Binary glTF 2.0 (.glb) verified locally before upload
          </span>
        </div>

        <Input
          ref={fileInputRef}
          type="file"
          accept=".glb,model/gltf-binary"
          aria-label="Choose .glb file"
          data-testid="glb-upload-input"
          disabled={busy}
          onChange={handleFileInputChange}
          className="hidden"
        />

        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          {readingFile ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <Upload data-icon="inline-start" />
          )}
          {readingFile ? 'Validating…' : stagedFile ? 'Replace .glb' : 'Choose .glb'}
        </Button>

        {stagedFile ? (
          <div
            data-testid="glb-upload-staged-file"
            className="flex w-full items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] uppercase">
                .glb
              </Badge>
              <span className="truncate font-medium text-foreground" title={stagedFile.filename}>
                {stagedFile.filename}
              </span>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                ({formatFileSize(stagedFile.sizeBytes)})
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={busy}
              aria-label="Remove staged .glb file"
              onClick={() => setStagedFile(null)}
            >
              <X />
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <Alert variant="destructive" data-testid="glb-upload-error">
          <CircleAlert />
          <AlertTitle>Cannot save visual asset</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <FieldGroup className="gap-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Field className="gap-1">
            <FieldLabel htmlFor="glb-upload-name" className="text-xs font-medium text-foreground">
              Asset Name
            </FieldLabel>
            <Input
              id="glb-upload-name"
              data-testid="glb-upload-name"
              value={assetName}
              onChange={(e) => {
                setAssetName(e.target.value)
                if (error) setError(null)
              }}
              placeholder="e.g. Executive Task Chair"
              disabled={busy}
              className="h-8 text-xs"
            />
          </Field>

          <Field className="gap-1">
            <FieldLabel
              htmlFor="glb-upload-domain"
              className="text-xs font-medium text-foreground"
            >
              Domain
            </FieldLabel>
            <Select
              value={domain}
              disabled={busy}
              onValueChange={(next) => {
                if (isGlbDomain(next)) setDomain(next)
              }}
            >
              <SelectTrigger
                id="glb-upload-domain"
                size="sm"
                aria-label="Asset domain"
                data-testid="glb-upload-domain"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {DOMAIN_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id} className="text-xs">
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Field className="gap-1">
            <FieldLabel
              htmlFor="glb-upload-category"
              className="text-xs font-medium text-foreground"
            >
              Category
            </FieldLabel>
            <Input
              id="glb-upload-category"
              data-testid="glb-upload-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. seating, lighting, foliage"
              disabled={busy}
              className="h-8 text-xs"
            />
          </Field>

          <Field className="gap-1">
            <FieldLabel htmlFor="glb-upload-scope" className="text-xs font-medium text-foreground">
              Scope
            </FieldLabel>
            <Select
              value={scope}
              disabled={busy}
              onValueChange={(next) => {
                if (isGlbScope(next)) setScope(next)
              }}
            >
              <SelectTrigger
                id="glb-upload-scope"
                size="sm"
                aria-label="Asset scope"
                data-testid="glb-upload-scope"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {SCOPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id} className="text-xs">
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Field className="gap-1">
            <FieldLabel
              htmlFor="glb-upload-license"
              className="text-xs font-medium text-foreground"
            >
              License
            </FieldLabel>
            <Select
              value={license}
              disabled={busy}
              onValueChange={(next) => {
                if (isGlbLicense(next)) setLicense(next)
              }}
            >
              <SelectTrigger
                id="glb-upload-license"
                size="sm"
                aria-label="Asset license"
                data-testid="glb-upload-license"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {LICENSE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id} className="text-xs">
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field className="gap-1">
            <FieldLabel htmlFor="glb-upload-tags" className="text-xs font-medium text-foreground">
              Tags
            </FieldLabel>
            <Input
              id="glb-upload-tags"
              data-testid="glb-upload-tags"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="office, ergonomic, pbr"
              disabled={busy}
              className="h-8 text-xs"
            />
          </Field>
        </div>

        <FieldDescription className="text-[11px] text-muted-foreground">
          Uploaded meshes render as visual geometry only; analytical solids stay deterministic for
          clashes, schedules, and 2D drawings.
        </FieldDescription>
      </FieldGroup>

      <Separator />

      <div className="flex items-center justify-end gap-2">
        <Button
          type="submit"
          variant="default"
          size="sm"
          disabled={busy}
          data-testid="glb-upload-submit"
        >
          {submitting ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <Upload data-icon="inline-start" />
          )}
          {submitting ? 'Uploading…' : 'Upload & Save Asset'}
        </Button>
      </div>
    </form>
  )
}
