/**
 * Builds the plain-browser editor demo: one code-split esbuild bundle of
 * entry.tsx and one Tailwind v4 stylesheet (styles.css). The dev server
 * (packages/bim-devserver) calls `ensureEditorDemoBuilt` on start and serves
 * the result; it rebuilds only when a source file is newer than the build.
 *
 * Output goes outside the checkout (the OS temp folder, or MUTINYBIM_DEMO_OUT).
 * Run it by hand to force a rebuild:
 *
 *   node --import tsx packages/bim-editor/demo/build.ts
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build, transform, type Plugin } from 'esbuild'
import postcss from 'postcss'
import { optInAddOnNames } from '@permitzip/bim-kernel/packs'

export const DEMO_DIR = path.dirname(fileURLToPath(import.meta.url))
/** The folder holding every bim-* package (`packages/`). */
export const PACKAGES_DIR = path.resolve(DEMO_DIR, '../..')
/** The repository root: where `node_modules` and `public/` are. */
export const REPO_ROOT = path.resolve(PACKAGES_DIR, '..')

const ENTRY = path.join(DEMO_DIR, 'entry.tsx')
const STYLES = path.join(DEMO_DIR, 'styles.css')
const OPT_IN_MODULE = path.join(DEMO_DIR, 'opt-in-addons.ts')
/**
 * The DXF reader dispatches by class name. Preserve names only in acad-ts:
 * global keepNames injects helpers into Three's stringified Draco and KTX2
 * workers that are unavailable in their standalone Blob scope.
 */
const preserveCadNames: Plugin = {
  name: 'preserve-acad-names',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]@node-projects[\\/]acad-ts[\\/].*\.js$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8')
      const result = await transform(source, { keepNames: true, target: 'es2022', sourcefile: path, sourcemap: 'inline' })
      return { contents: result.code }
    })
  },
}

export function editorMinify(plugins: Plugin[]) {
  return { minify: true, plugins: [...plugins, preserveCadNames] }
}

/** Files that change the build without being esbuild inputs. */
const BUILD_FILES = [STYLES, path.join(DEMO_DIR, 'tokens.css'), fileURLToPath(import.meta.url)]

export interface BuildReport {
  readonly builtAt: string
  readonly ms: number
  readonly jsBytes: number
  readonly cssBytes: number
  readonly files: number
  readonly entryBytes: number
  /** Every source file the bundle read (absolute): a newer one means rebuild. */
  readonly inputs: readonly string[]
  readonly warnings: readonly string[]
  /** Opt-in add-on package names (`MUTINYBIM_OPT_IN_ADDONS`) bundled into this build. */
  readonly optInAddOns?: readonly string[]
}

export interface BuildOptions {
  readonly outDir?: string
  /** Extra esbuild plugins, run before the demo's own resolver. */
  readonly plugins?: readonly Plugin[]
  /** The TypeScript config esbuild reads paths and JSX settings from. */
  readonly tsconfig?: string
  /** The page script to bundle in place of this demo's entry.tsx (another app hosting the editor). */
  readonly entry?: string
  /** Bundle the shared file worker for a custom host entry. The local demo always uses it. */
  readonly fileWorker?: boolean
  /** Other host UI sources with Tailwind classes, relative to the build's working directory or absolute. */
  readonly cssSources?: readonly string[]
  /**
   * Check source times again on each call (the default, for local work). Off: keep the first good
   * build for the life of the process, as a prebuilt image wants, with no per-request disk scan.
   */
  readonly watchSources?: boolean
  /** Opt-in add-on packages to bundle for per-model switching; default: `MUTINYBIM_OPT_IN_ADDONS`. */
  readonly optInAddOns?: readonly string[]
}

/** One folder per checkout, so two checkouts on one computer don't share a build. */
export function defaultOutDir(): string {
  const fromEnv = process.env.MUTINYBIM_DEMO_OUT
  if (fromEnv) return path.resolve(fromEnv)
  const key = createHash('sha256').update(REPO_ROOT).digest('hex').slice(0, 12)
  return path.join(os.tmpdir(), 'mutinybim-editor-demo', key)
}

function optInAddOnsPlugin(names: readonly string[]): Plugin {
  return {
    name: 'mutinybim-editor-opt-in-addons',
    setup(b) {
      if (names.length === 0) return
      b.onLoad({ filter: /opt-in-addons\.ts$/ }, (args) => {
        if (path.resolve(args.path) !== OPT_IN_MODULE) return null
        const imports = names.map((pkg, i) => `import { addOnPack as p${i} } from ${JSON.stringify(pkg)};`).join('\n')
        const list = names.map((_, i) => `p${i}`).join(', ')
        return {
          contents: `import { installOptInPacks } from '@permitzip/bim-editor/contracts/building-model/installed-packs';\n${imports}\nexport function registerOptInAddOns(): void { installOptInPacks([${list}]); }\n`,
          loader: 'ts',
          resolveDir: REPO_ROOT,
        }
      })
    },
  }
}

function sameList(a: readonly string[] | undefined, b: readonly string[]): boolean {
  const left = a ?? []
  return left.length === b.length && left.every((v, i) => v === b[i])
}

function demoResolve(): Plugin {
  return {
    name: 'mutinybim-editor-demo-resolve',
    setup(b) {
      // manifold-3d and web-ifc import node: modules only when they run under Node; the browser never takes that branch.
      b.onResolve({ filter: /^node:/ }, (args) => ({ path: args.path, external: true }))
      b.onResolve({ filter: /^next(\/|$)/ }, (args) => ({
        errors: [{ text: `"${args.path}" (imported by ${path.relative(REPO_ROOT, args.importer)}) is Next.js. The open editor reads routing, links and lazy parts through the editor host (@permitzip/bim-editor/host, @permitzip/bim-editor/client-only).` }],
      }))
      b.onResolve({ filter: /^@\// }, (args) => ({
        errors: [{ text: `"${args.path}" (imported by ${path.relative(REPO_ROOT, args.importer)}) is host app code. The open editor may import only @permitzip/bim-* packages and its own files.` }],
      }))
    },
  }
}

/** Tailwind also needs the host page sources that aren't in the demo's base sheet. */
async function buildCss(entry?: string, cssSources: readonly string[] = []): Promise<string> {
  const base = await readFile(STYLES, 'utf8')
  const inputs = entry ? [entry, ...cssSources] : cssSources
  const sources = inputs.map((input) => `@source "${path.relative(DEMO_DIR, input).split(path.sep).join('/')}";\n`).join('')
  const source = sources ? `${base}\n${sources}` : base
  const { default: tailwind } = await import('@tailwindcss/postcss')
  const result = await postcss([tailwind({ base: DEMO_DIR })]).process(source, { from: STYLES })
  return result.css
}

async function mtimeMs(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null
    throw err
  }
}

function isBuildReport(value: unknown): value is BuildReport {
  return typeof value === 'object' && value !== null && 'builtAt' in value && typeof value.builtAt === 'string' && 'inputs' in value && Array.isArray(value.inputs)
}

/** The previous build's report when its output is there and no source changed since; null otherwise. */
export async function freshBuild(outDir: string = defaultOutDir(), expectedOptIn: readonly string[] = optInAddOnNames(process.env)): Promise<BuildReport | null> {
  let report: unknown
  try {
    report = JSON.parse(await readFile(path.join(outDir, 'report.json'), 'utf8'))
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null
    console.error('[editor-demo] the previous build report is unreadable; rebuilding', { outDir, err })
    return null
  }
  if (!isBuildReport(report)) return null
  if (!sameList(report.optInAddOns, expectedOptIn)) return null
  const builtAt = Date.parse(report.builtAt)
  for (const out of ['app.js', 'styles.css']) if ((await mtimeMs(path.join(outDir, out))) === null) return null
  if (report.inputs.includes(path.join(DEMO_DIR, 'file-worker.ts')) && (await mtimeMs(path.join(outDir, 'file-worker.js'))) === null) return null
  // A large editor has thousands of inputs. Check a bounded batch per turn
  // instead of serialising every stat or queuing the entire tree at once.
  const files = [...BUILD_FILES, ...report.inputs]
  const batchSize = 64
  for (let start = 0; start < files.length; start += batchSize) {
    const times = await Promise.all(files.slice(start, start + batchSize).map(mtimeMs))
    if (times.some((changed) => changed === null || changed > builtAt)) return null
  }
  return report
}

export async function buildEditorDemo(options: BuildOptions = {}): Promise<BuildReport> {
  const finalDir = options.outDir ?? defaultOutDir()
  const optInNames = options.optInAddOns ?? optInAddOnNames(process.env)
  // Build beside the current one and swap on success, so a failed rebuild keeps the last good build.
  const outDir = `${finalDir}.next`
  const started = performance.now()
  const startedAt = new Date().toISOString()
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  const result = await build({
    entryPoints: {
      app: options.entry ?? ENTRY,
      ...(!options.entry || options.fileWorker ? { 'file-worker': path.join(DEMO_DIR, 'file-worker.ts') } : {}),
    },
    absWorkingDir: REPO_ROOT,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outdir: outDir,
    entryNames: '[name]',
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',
    sourcemap: 'linked',
    metafile: true,
    jsx: 'automatic',
    tsconfig: options.tsconfig ?? path.join(PACKAGES_DIR, 'tsconfig.bim.json'),
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: 'globalThis.process ??= { env: {} };' },
    loader: { '.png': 'file', '.svg': 'file', '.woff2': 'file', '.woff': 'file', '.wasm': 'file', '.glb': 'file' },
    ...editorMinify([...(options.plugins ?? []), optInAddOnsPlugin(optInNames), demoResolve()]),
    logLevel: 'warning',
    logLimit: 0,
  })
  const css = await buildCss(options.entry, options.cssSources)
  await writeFile(path.join(outDir, 'styles.css'), css)

  const outputs = Object.entries(result.metafile.outputs)
  const report: BuildReport = {
    builtAt: startedAt,
    ms: Math.round(performance.now() - started),
    jsBytes: outputs.filter(([file]) => file.endsWith('.js')).reduce((sum, [, o]) => sum + o.bytes, 0),
    cssBytes: Buffer.byteLength(css),
    files: outputs.length,
    entryBytes: outputs.find(([file]) => file.endsWith('/app.js'))?.[1].bytes ?? 0,
    inputs: [...new Set([
      ...Object.keys(result.metafile.inputs).filter((file) => !file.includes(':')).map((file) => path.resolve(REPO_ROOT, file)),
      ...(options.cssSources ?? []).map((file) => path.resolve(file)),
    ])],
    warnings: result.warnings.map((w) => `${w.location?.file ?? '?'}:${w.location?.line ?? '?'} ${w.text}`),
    optInAddOns: optInNames,
  }
  await writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
  await rm(finalDir, { recursive: true, force: true })
  await rename(outDir, finalDir)
  console.log('[editor-demo] built', {
    out: finalDir,
    ms: report.ms,
    jsMb: (report.jsBytes / 1e6).toFixed(2),
    entryKb: Math.round(report.entryBytes / 1e3),
    cssKb: Math.round(report.cssBytes / 1e3),
    files: report.files,
    warnings: report.warnings.length,
  })
  return report
}

const pending = new Map<string, Promise<BuildReport>>()

/** The current build: the cached one when nothing changed, else a new one. Concurrent callers share one build. */
export function ensureEditorDemoBuilt(options: BuildOptions = {}): Promise<BuildReport> {
  const outDir = options.outDir ?? defaultOutDir()
  const running = pending.get(outDir)
  if (running) return running
  const next = (async () => {
    const expectedOptIn = options.optInAddOns ?? optInAddOnNames(process.env)
    const fresh = await freshBuild(outDir, expectedOptIn)
    if (fresh) {
      console.log('[editor-demo] using the cached build', { out: outDir, builtAt: fresh.builtAt })
      return fresh
    }
    console.log('[editor-demo] building the editor (first start or sources changed; about a minute)', { out: outDir })
    return buildEditorDemo({ ...options, outDir })
  })()
  pending.set(outDir, next)
  // Share only work in flight; the next request must check source mtimes again,
  // unless the caller serves a fixed build (`watchSources: false`).
  next.then(
    () => { if (options.watchSources !== false) pending.delete(outDir) },
    (err: unknown) => {
      console.error('[editor-demo] build failed', err)
      pending.delete(outDir)
    },
  )
  return next
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildEditorDemo().catch((err: unknown) => {
    console.error('[editor-demo] build failed', err)
    process.exit(1)
  })
}
