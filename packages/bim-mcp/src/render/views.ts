// SPDX-License-Identifier: Apache-2.0
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { Socket } from "node:net";
import { builtinCategoryRegistry, elementEntries, encodeMeshFile, meshFileBodies, meshFileDigestsOf, type CategoryRegistry, type LinkedSurfaceElement, type LinkedSurfaceSource, type ModelState, type ViewBackgrounds } from "@permitzip/bim-kernel";
import type { ExportedArtifact } from "@permitzip/bim-kernel/formats";
import { modelStatePackSet } from "@permitzip/bim-kernel/packs";
import type { ScriptRenderRequest } from "@permitzip/bim-script";
import type { RenderedSheetPdf, SheetDigest, SheetImageSource } from "@permitzip/bim-sheets";
import type { ScriptRenderedImage } from "../host";
import { PDF_STOPPED, printBackgrounds, type PdfPrintJob, type PdfPrinter, type PrintPdfsOptions } from "../scripts/print-pdf";
import { renderBackgrounds, type RenderScriptRequestsOptions } from "../scripts/render-images";
import { SET_CHECK_STOPPED, SET_PRINT_STOPPED, SHEET_PRINT_STOPPED } from "./saved-drawings";
import type { DrawOptions, DrawnImage, DrawnPdf, DrawnSet, DrawnSheetPdf, ImageDrawing, SavedDrawings, SetDrawing, SetDrawOptions, SheetDigestsDrawing, SheetPdfDrawing, ViewPdfDrawing } from "./saved-drawings";
import { startRenderProcess } from "./thread";
import type { RenderTask, ViewRenderAnswer, ViewRenderInput } from "./view-worker";
import { viewStderr } from "./view-stderr";
import { RenderJobError } from "./words";

/**
 * Sheets and views drawn for a server that has other people to answer: a
 * script's pictures (`render`), its PDFs (`print`) and what the opt-in drawing
 * tools draw (`SavedDrawings`: pictures, view and sheet PDFs, whole sets to
 * print or issue). The drawing (hidden
 * lines, then the native rasterizer or the PDF writer) runs in a process of
 * its own with a time limit and a memory limit, a few at once, and stops when
 * its caller goes away. Whatever one drawing does, the server keeps answering.
 *
 * All of them share the same renderers, so the memory they can take together
 * stays `maxRunning` × `memoryMb`. PDFs differ in time only: a whole set takes
 * longer than a tool call may, so it gets `printTimeoutMs`, more past
 * `printSheets` sheets, and one print at most draws at once, so pictures
 * always have a turn of their own.
 *
 * A renderer stays up between jobs, because loading the drawing code takes
 * longer than most pictures. It is replaced after `maxJobs`, when it has
 * grown past half its memory, and after anything goes wrong in it.
 */

export const VIEW_RENDER_LIMITS = {
  /** One script's pictures, from asking to done, waiting included. Clients give a tool call 60 s. */
  timeoutMs: 30_000,
  /**
   * One script's PDFs (32 sheets at most), waiting included. The heaviest 32 of the Showcase's 169 sheets
   * take 12 s, 19 s with a renderer still to load, and 1.2 GB at most: this leaves room for larger models,
   * slower machines and a print ahead in the queue. A call answers `pending` meanwhile (`apply-ledger.ts`).
   */
  printTimeoutMs: 120_000,
  /**
   * A drawing set printed or issued by the opt-in tools and the editor can be any size: past `printSheets`
   * sheets each one adds `printSheetMs`, up to `printMaxMs`. All 175 Showcase sheets take 34 to 67 s to print
   * with their digests, depending on the machine, and 1.4 GB at most: they get 406 s.
   */
  printSheets: 32,
  printSheetMs: 2_000,
  printMaxMs: 600_000,
  /** JavaScript memory of one renderer. */
  heapMb: 1536,
  /** All memory of one renderer, native code included (watched on Linux). */
  memoryMb: 2048,
  /** Scripts drawing at once (`maxPrinting` of them PDFs); and waiting. Any more are refused in words. */
  maxRunning: 2,
  maxPrinting: 1,
  maxQueued: 6,
  /** An idle renderer stays up this long. */
  idleMs: 120_000,
  maxJobs: 50,
} as const;

export type ViewRenderLimits = { readonly [K in keyof typeof VIEW_RENDER_LIMITS]: number };

export interface RenderViewsOptions extends RenderScriptRequestsOptions {
  /** Aborts when nobody waits for the pictures any more. */
  readonly signal?: AbortSignal;
  /** Words for the pictures left out, when some were made. With none made, the call rejects with them. */
  readonly onNote?: (words: string) => void;
}

/** Elements sent in one message: a few milliseconds of the server's thread, then it answers others. */
const PIECE = 500;
const MEMORY_WATCH_MS = 250;
const PIPE_CLOSED_MS = 2000;

/** What a job is called, and what to do about one that took too much, in the words its caller reads. */
interface JobWords {
  readonly drawing: string;
  readonly smaller: string;
  /** Past its time, most of it spent waiting for others. */
  readonly waited: (waitedMs: number, limitMs: number) => string;
  /** Never got a turn. */
  readonly busy: (limitMs: number) => string;
  /** Refused at once: as many wait as may. */
  readonly full: (running: number, waiting: number) => string;
  readonly stopped: string;
  /** Added to a crash, whose words are not the job's own. */
  readonly nothing: string;
}
const PICTURES: JobWords = {
  drawing: "The drawing",
  smaller: "Draw less in one picture: a tighter 3D crop box, linkedModels: false, or fewer elements in the view.",
  waited: (waitedMs, ms) => `These pictures waited ${seconds(waitedMs)} of their ${seconds(ms)} for other scripts and were stopped. Run the script again in a minute.`,
  busy: (ms) => `The server was busy with other pictures for ${seconds(ms)}, so none were drawn. Run the script again in a minute.`,
  full: (running, waiting) => `The server is drawing ${running} other scripts' pictures and ${waiting} more are waiting, as many as it takes. Run the script again in a minute.`,
  stopped: "The pictures were stopped: nobody was waiting for them any more.",
  nothing: "",
};
const PDFS: JobWords = {
  drawing: "Printing the PDF",
  smaller: "Nothing was written. Print fewer sheets in one run, or give the 3D views on them a tighter crop box.",
  waited: (waitedMs, ms) => `The PDF waited ${seconds(waitedMs)} of its ${seconds(ms)} for other scripts' drawings and was stopped. Nothing was written. Run the script again in a minute.`,
  busy: (ms) => `The server was busy with other drawings for ${seconds(ms)}, so the PDF wasn't printed. Nothing was written. Run the script again in a minute.`,
  full: (running, waiting) => `The server is making ${running} other drawings and ${waiting} more are waiting, as many as it takes. Nothing was written. Run the script again in a minute.`,
  stopped: PDF_STOPPED,
  nothing: " Nothing was written.",
};
/** The opt-in drawing tools': no script to run again, and no `linkedModels` setting to offer. */
const DRAWINGS: JobWords = {
  drawing: "The drawing",
  smaller: "Show less in the view: a tighter crop box, or fewer elements.",
  waited: (waitedMs, ms) => `This drawing waited ${seconds(waitedMs)} of its ${seconds(ms)} for others and was stopped. Try again in a minute.`,
  busy: (ms) => `The server was busy with other drawings for ${seconds(ms)}, so nothing was drawn. Try again in a minute.`,
  full: (running, waiting) => `The server is making ${running} other drawings and ${waiting} more are waiting, as many as it takes. Try again in a minute.`,
  stopped: "The drawing was stopped: nobody was waiting for it any more.",
  nothing: "",
};
/** The print and issue tools', each named for what it was doing. `nothing`: what a stopped one left undone. */
const printWords = (drawing: string, smaller: string, stopped: string, nothing: string): JobWords => {
  const undone = nothing && ` ${nothing}`;
  return {
    drawing,
    smaller: nothing ? `${nothing} ${smaller}` : smaller,
    waited: (waitedMs, ms) => `${drawing} waited ${seconds(waitedMs)} of its ${seconds(ms)} for other drawings and was stopped.${undone} Try again in a minute.`,
    busy: (ms) => `${drawing} waited ${seconds(ms)} for other drawings and never got its turn.${undone} Try again in a minute.`,
    full: (running, waiting) => `The server is making ${running} other drawings and ${waiting} more are waiting, as many as it takes.${undone} Try again in a minute.`,
    stopped,
    nothing: undone,
  };
};
const FEWER_SHEETS = "Choose fewer sheets at a time, or give the 3D views on them a tighter crop box.";
const SHEET_PRINT = printWords("Printing the sheet", "Show less in the sheet's views: a tighter crop box, or fewer elements.", SHEET_PRINT_STOPPED, "Nothing was printed.");
const SET_PRINT = printWords("Printing the set", FEWER_SHEETS, SET_PRINT_STOPPED, "Nothing was printed.");
const SET_CHECK = printWords("Checking how the sheets draw now", FEWER_SHEETS, SET_CHECK_STOPPED, "");
/** An issue isn't cancelled, so `stopped` is only for a host that asks for it. The tool adds "Not issued". */
const SET_ISSUE = printWords("Drawing the set to issue", FEWER_SHEETS, "Drawing the set to issue was stopped. Nothing was written.", "Nothing was written.");

interface Renderer {
  readonly child: ChildProcess;
  jobs: number;
  readonly stderr: ReturnType<typeof viewStderr>;
  idle?: NodeJS.Timeout;
}

interface Waiting {
  readonly printing: boolean;
  readonly start: () => void;
}

/** One job's place among the others: how long it may take, and what it is called. */
interface Turn {
  readonly printing: boolean;
  readonly timeoutMs: number;
  readonly words: JobWords;
  readonly signal: AbortSignal | undefined;
  /** Waits for its turn however long that takes, and only then starts its time (`SetDrawOptions.approved`). */
  readonly approved?: boolean;
}

/** What a renderer is sent or may ask for besides the model. */
interface Beside {
  readonly linked?: readonly LinkedSurfaceSource[];
  readonly images?: SheetImageSource;
}

/** A turn that came: `late` says why a job past its deadline stopped. */
interface Admitted extends Turn {
  readonly deadline: number;
  readonly late: string;
}

/** Memory a process holds now, MB; null where the system doesn't say. */
function residentMb(pid: number | undefined): number | null {
  if (process.platform !== "linux" || pid === undefined) return null;
  try {
    const kb = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
    return kb === undefined ? null : Number(kb) / 1024;
  } catch {
    return null; // It ended as we looked.
  }
}

/** An answer about one part of a task. */
type PartAnswer = Extract<ViewRenderAnswer, { index: number }>;

/** Let the server answer whatever arrived meanwhile. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

export class ViewRenderers implements SavedDrawings {
  private readonly limits: ViewRenderLimits;
  private readonly idle: Renderer[] = [];
  private readonly queue: Waiting[] = [];
  private running = 0;
  private printing = 0;

  /** `start` begins one renderer (tests stand in for it). */
  constructor(limits: Partial<ViewRenderLimits> = {}, private readonly start: (heapMb: number) => ChildProcess = startRenderProcess) {
    this.limits = { ...VIEW_RENDER_LIMITS, ...limits };
  }

  stats(): { readonly running: number; readonly waiting: number; readonly idle: number } {
    return { running: this.running, waiting: this.queue.length, idle: this.idle.length };
  }

  /** `renderScriptRequests` in a process apart, within the limits. */
  async render(model: ModelState, requests: readonly ScriptRenderRequest[], opts: RenderViewsOptions = {}): Promise<readonly ScriptRenderedImage[]> {
    if (requests.length === 0) return [];
    return this.inTurn({ printing: false, timeoutMs: this.limits.timeoutMs, words: PICTURES, signal: opts.signal }, async (turn) => {
      // Loading a hosted plan can open several linked files. It takes the
      // same turn and time as drawing, even when a loader is slow to stop.
      const load = opts.loadBackgrounds;
      const backgrounds = load
        ? await this.within(turn, (signal) => renderBackgrounds(model, requests, { ...opts, loadBackgrounds: (views) => load(views, signal) }))
        : opts.backgrounds ?? {};
      const fonts = { ...(opts.fontFiles ? { fontFiles: opts.fontFiles } : {}), ...(opts.fontDirs ? { fontDirs: opts.fontDirs } : {}) };
      const images: ScriptRenderedImage[] = [];
      const answered = new Set<number>();
      const refused: string[] = [];
      const early = await this.draw(model, { pictures: requests, backgrounds, fonts }, turn, (answer) => {
        answered.add(answer.index);
        if ("image" in answer) images[answer.index] = { ...answer.image, png: Buffer.from(answer.image.png) };
        else if ("refused" in answer && answer.refused) refused.push(answer.refused);
      }, { linked: opts.linked3d });
      const made = images.filter((im) => im !== undefined);
      const left = requests.filter((_, i) => !answered.has(i));
      const notes = [...refused, ...(early === null ? [] : [left.length > 0 && made.length > 0 ? `${early} Not drawn: ${left.map((r) => r.label).join(", ")}.` : early])];
      if (notes.length > 0) {
        if (made.length === 0) throw new RenderJobError(notes.join(" "));
        opts.onNote?.(notes.join(" "));
      }
      return made;
    });
  }

  /** `printPdfsHere` in a process apart, within the limits for PDFs: every job's PDF, or a refusal in words and none. */
  async print(model: ModelState, jobs: readonly PdfPrintJob[], opts: PrintPdfsOptions = {}): Promise<readonly ExportedArtifact[]> {
    if (jobs.length === 0) return [];
    return this.inTurn({ printing: true, timeoutMs: this.limits.printTimeoutMs, words: PDFS, signal: opts.signal }, async (turn) => {
      // Read here, where the host checks what the caller may see. It also refuses a missing sheet before a renderer starts.
      const backgrounds = await this.within(turn, async (signal) => {
        const read: (ViewBackgrounds | undefined)[] = [];
        for (const job of jobs) read.push(await printBackgrounds(model, job, opts.loadBackgrounds, signal));
        return read;
      });
      return this.drawAll<ExportedArtifact>(model, { pdfs: jobs, backgrounds }, jobs.length, turn, (answer) => "pdf" in answer ? answer.pdf : undefined);
    });
  }

  /** A picture for the opt-in drawing tools (`savedDrawingsHere`), apart and within the picture limits. */
  async image(model: ModelState, drawing: ImageDrawing, opts: DrawOptions): Promise<DrawnImage> {
    return this.inTurn({ printing: false, timeoutMs: this.limits.timeoutMs, words: DRAWINGS, signal: opts.signal }, async (turn) => {
      const [drawn] = await this.drawAll<DrawnImage>(model, { drawing, ...firmClassesOf(opts.categories) }, 1, turn, (answer) => "drawn" in answer ? answer.drawn : undefined);
      if (!drawn) throw new RenderJobError("The view renderer answered with no picture. Try again.");
      return { ...drawn, image: { ...drawn.image, png: Buffer.from(drawn.image.png) } };
    });
  }

  /** One view's PDF for the opt-in drawing tools, apart and within the picture limits. */
  async viewPdf(model: ModelState, viewPdf: ViewPdfDrawing, opts: DrawOptions): Promise<DrawnPdf> {
    return this.inTurn({ printing: false, timeoutMs: this.limits.timeoutMs, words: DRAWINGS, signal: opts.signal }, async (turn) => {
      const [drawn] = await this.drawAll<DrawnPdf>(model, { viewPdf, ...firmClassesOf(opts.categories) }, 1, turn, (answer) => "drawnPdf" in answer ? answer.drawnPdf : undefined);
      if (!drawn) throw new RenderJobError("The view renderer answered with no PDF. Try again.");
      return drawn;
    });
  }

  /** One sheet's PDF for the opt-in drawing tools, apart and within the picture limits. */
  async sheetPdf(model: ModelState, sheetPdf: SheetPdfDrawing, opts: Parameters<SavedDrawings["sheetPdf"]>[2]): Promise<DrawnSheetPdf> {
    return this.inTurn({ printing: false, timeoutMs: this.limits.timeoutMs, words: SHEET_PRINT, signal: opts.signal }, async (turn) => {
      const [drawn] = await this.drawAll<DrawnSheetPdf>(model, { sheetPdf, ...firmClassesOf(opts.categories) }, 1, turn, (answer) => "drawnSheet" in answer ? answer.drawnSheet : undefined, { images: opts.images });
      if (!drawn) throw new RenderJobError("The view renderer answered with no PDF. Try again.");
      return drawn;
    });
  }

  /** A whole set to print or issue, apart and within the limits for its number of sheets. */
  async drawingSet(model: ModelState, drawingSet: SetDrawing, opts: SetDrawOptions): Promise<DrawnSet> {
    const sheets = drawingSet.set.sheets.length;
    const words = drawingSet.purpose === "issue" ? SET_ISSUE : SET_PRINT;
    return this.inTurn({ printing: true, timeoutMs: this.setTimeoutMs(sheets), words, signal: opts.signal, approved: opts.approved }, async (turn) => {
      const sheetPdfs: RenderedSheetPdf[] = [];
      const [drawn] = await this.drawAll<DrawnSet>(model, { drawingSet }, 1, turn, (answer) => {
        if ("sheetFile" in answer) sheetPdfs.push(answer.sheetFile);
        return "drawnSet" in answer ? answer.drawnSet : undefined;
      }, { images: opts.images });
      if (!drawn || (drawingSet.purpose === "issue" && sheetPdfs.length !== sheets)) throw new RenderJobError(`The view renderer left a sheet out.${words.nothing} Try again.`);
      return { ...drawn, set: { ...drawn.set, sheetPdfs } };
    });
  }

  /** How sheets draw now, to compare with their last print: apart and within the same limits as printing them. */
  async sheetDigests(model: ModelState, digests: SheetDigestsDrawing, opts: Parameters<SavedDrawings["sheetDigests"]>[2]): Promise<readonly SheetDigest[]> {
    return this.inTurn({ printing: true, timeoutMs: this.setTimeoutMs(digests.sheetIds.length), words: SET_CHECK, signal: opts.signal, approved: opts.approved }, async (turn) => {
      const [drawn] = await this.drawAll<readonly SheetDigest[]>(model, { digests }, 1, turn, (answer) => "digests" in answer ? answer.digests : undefined);
      if (!drawn) throw new RenderJobError("The view renderer answered with no digests. Try again.");
      return drawn;
    });
  }

  /** How long a set of this many sheets may take. */
  private setTimeoutMs(sheets: number): number {
    const { printTimeoutMs, printSheets, printSheetMs, printMaxMs } = this.limits;
    return Math.max(printTimeoutMs, Math.min(printMaxMs, printTimeoutMs + (sheets - printSheets) * printSheetMs));
  }

  /** Ends every idle renderer; one that is drawing ends with its job. */
  close(): void {
    for (const r of this.idle.splice(0)) this.end(r);
  }

  /** Waits for a turn, does the work in it, and lets the next one in. */
  private async inTurn<T>(turn: Turn, work: (turn: Admitted) => Promise<T>): Promise<T> {
    const asked = Date.now();
    const queuedMs = await this.turn(turn, asked + turn.timeoutMs);
    try {
      return await work(turn.approved
        ? { ...turn, deadline: Date.now() + turn.timeoutMs, late: lateWords(turn, 0) }
        : { ...turn, deadline: asked + turn.timeoutMs, late: lateWords(turn, queuedMs) });
    } finally {
      this.running -= 1;
      if (turn.printing) this.printing -= 1;
      this.queue.find((waiting) => this.free(waiting.printing))?.start();
    }
  }

  private free(printing: boolean): boolean {
    return this.running < this.limits.maxRunning && (!printing || this.printing < this.limits.maxPrinting);
  }

  private admit(printing: boolean): void {
    this.running += 1;
    if (printing) this.printing += 1;
  }

  /** What a job reads before it draws, stopped with the job even when the reader is slow to stop. */
  private async within<T>(turn: Admitted, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const timeout = AbortSignal.timeout(Math.max(0, turn.deadline - Date.now()));
    const signal = turn.signal ? AbortSignal.any([turn.signal, timeout]) : timeout;
    const stopped = () => new RenderJobError(turn.signal?.aborted ? turn.words.stopped : turn.late);
    if (signal.aborted || Date.now() >= turn.deadline) throw stopped();
    const found = await new Promise<T>((resolve, reject) => {
      const stop = () => reject(stopped());
      signal.addEventListener("abort", stop, { once: true });
      read(signal).then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
    if (signal.aborted || Date.now() >= turn.deadline) throw stopped();
    return found;
  }

  /** Count only time in the queue. Resuming an immediate grant can itself take a tick. */
  private async turn({ printing, timeoutMs, words, signal, approved }: Turn, deadline: number): Promise<number> {
    if (signal?.aborted) throw new RenderJobError(words.stopped);
    if (this.free(printing)) {
      this.admit(printing);
      return 0;
    }
    if (!approved && this.queue.length >= this.limits.maxQueued) {
      throw new RenderJobError(words.full(this.running, this.queue.length));
    }
    const queuedAt = Date.now();
    return new Promise<number>((resolve, reject) => {
      const settle = (fn: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const at = this.queue.indexOf(waiting);
        if (at >= 0) this.queue.splice(at, 1);
        fn();
      };
      const waiting: Waiting = {
        printing,
        start: () => {
          this.admit(printing);
          const waited = Date.now() - queuedAt;
          settle(() => resolve(waited));
        },
      };
      const onAbort = () => settle(() => reject(new RenderJobError(words.stopped)));
      // Every job ahead has a limit of its own, so an approved one's turn always comes.
      const timer = approved ? undefined : setTimeout(() => settle(() => reject(new RenderJobError(words.busy(timeoutMs)))), deadline - Date.now());
      signal?.addEventListener("abort", onAbort, { once: true });
      this.queue.push(waiting);
    });
  }

  /** Draws a task whose every part is needed: all of them, or the first refusal in words. */
  private async drawAll<T>(model: ModelState, task: RenderTask, count: number, turn: Admitted, read: (answer: PartAnswer) => T | undefined, beside: Beside = {}): Promise<readonly T[]> {
    const made: T[] = [];
    let refused: string | undefined;
    const early = await this.draw(model, task, turn, (answer) => {
      const part = read(answer);
      if (part !== undefined) made[answer.index] = part;
      else if ("refused" in answer) refused ??= answer.refused;
    }, beside);
    if (refused ?? early) throw new RenderJobError(refused ?? early ?? "");
    const all = made.filter((part) => part !== undefined);
    if (all.length !== count) throw new RenderJobError("The view renderer left a drawing out. Try again.");
    return all;
  }

  /** Sends one task to a renderer and passes on each part it answers. Resolves with why it ended early, or null when it went through them all. */
  private async draw(model: ModelState, task: RenderTask, { deadline, late, signal, words }: Admitted, onPart: (answer: PartAnswer) => void, { linked = [], images }: Beside = {}): Promise<string | null> {
    const renderer = this.take();
    const { child } = renderer;
    const early = await new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (why: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(memory);
        signal?.removeEventListener("abort", onAbort);
        child.off("message", onMessage).off("close", onClose).off("error", onError);
        resolve(why);
      };
      const onAbort = () => finish(words.stopped);
      const onError = (err: Error) => finish(`The view renderer couldn't be reached: ${err.message}.`);
      // An exit can precede the last bytes on stderr. Close waits for the pipes too.
      const onClose = (code: number | null, by: NodeJS.Signals | null) => {
        if (renderer.stderr.exhausted) return finish(`${words.drawing} ran out of memory and was stopped. ${words.smaller}`);
        if (by === "SIGKILL") return finish(`The system stopped the view renderer (SIGKILL), possibly because of memory pressure. ${words.smaller}`);
        finish(`The view renderer stopped early (${by ?? `exit ${code}`}).${words.nothing}`);
      };
      const onMessage = (message: ViewRenderAnswer) => {
        // A completed IPC message can beat an overdue timer after a busy tick.
        if (Date.now() >= deadline) return finish(late);
        if ("done" in message) return finish(null);
        if ("failed" in message) return finish(message.failed);
        if ("picture" in message) return void this.loadPicture(child, message, images);
        onPart(message);
      };
      const timer = setTimeout(() => finish(late), Math.max(0, deadline - Date.now()));
      const memory = setInterval(() => {
        if ((residentMb(child.pid) ?? 0) > this.limits.memoryMb) finish(`${words.drawing} used more than ${this.limits.memoryMb.toLocaleString("en-US")} MB of memory and was stopped. ${words.smaller}`);
      }, MEMORY_WATCH_MS);
      child.on("message", onMessage).on("close", onClose).on("error", onError);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) return onAbort();
      // A renderer that dies closes its pipe a moment before its exit says why: let the pipes drain first.
      this.send(child, model, task, { linked, images }, () => settled).catch((err: Error) => setTimeout(() => onError(err), PIPE_CLOSED_MS));
    });

    if (early === null) this.keep(renderer);
    else this.end(renderer);
    if (signal?.aborted && early === words.stopped) throw new RenderJobError(words.stopped);
    return early;
  }

  /** The model in pieces, each taken by the renderer before the next is made. */
  private async send(child: ChildProcess, model: ModelState, task: RenderTask, { linked = [], images }: Beside, stopped: () => boolean): Promise<void> {
    const post = (message: ViewRenderInput) => new Promise<void>((resolve, reject) => {
      child.send(message, (err) => (err ? reject(err) : resolve()));
    });
    const { elements, ...rest } = model;
    await post({
      job: {
        model: rest,
        keys: Object.keys(model),
        task,
        linked: linked.map(({ elements: _elements, ...source }) => source),
        addOns: modelStatePackSet(model)?.packs.map((p) => `${p.manifest.id}@${p.manifest.version}`) ?? [],
        loadsPictures: images !== undefined,
      },
    });
    if (stopped()) return;
    const rows = elementEntries(elements);
    for (let at = 0; at < rows.length && !stopped(); at += PIECE) {
      await post({ elements: rows.slice(at, at + PIECE).map(([, el]) => el) });
      await breathe();
    }
    for (const [source, { elements: all }] of linked.entries()) {
      for (let at = 0; at < all.length && !stopped(); at += PIECE) {
        await post({ source, linkedElements: all.slice(at, at + PIECE).map(contextOf) });
        await breathe();
      }
    }
    if (stopped()) return;
    for (const digest of meshFileDigestsOf(elements)) {
      if (stopped()) return;
      const mesh = meshFileBodies.exactMesh(digest);
      if (!mesh) continue;
      await post({ digest, meshFile: encodeMeshFile(mesh.positions, mesh.indices) });
      await breathe();
    }
    if (!stopped()) await post({ draw: true });
  }

  /** Reads a picture placed on a sheet here, as the caller, for the renderer that met it. */
  private async loadPicture(child: ChildProcess, { picture, fileId }: { readonly picture: number; readonly fileId: string }, images: SheetImageSource | undefined): Promise<void> {
    let message: ViewRenderInput;
    try {
      if (!images) throw new Error("pictures can't be loaded here");
      message = { picture, bytes: await images.load(fileId) };
    } catch (err) {
      message = { picture, missing: err instanceof Error ? err.message : String(err) };
    }
    // The job may have ended meanwhile, and its renderer with it: there is nobody left to tell.
    if (child.connected) child.send(message, () => {});
  }

  private take(): Renderer {
    const warm = this.idle.pop();
    if (warm) {
      clearTimeout(warm.idle);
      held(warm.child, true);
      warm.jobs += 1;
      return warm;
    }
    const child = this.start(this.limits.heapMb);
    const renderer: Renderer = { child, jobs: 1, stderr: viewStderr(child.stderr, this.limits.heapMb) };
    // One that ends while idle must not be handed the next job.
    renderer.child.on("exit", () => this.forget(renderer)).on("error", () => this.forget(renderer));
    return renderer;
  }

  private keep(renderer: Renderer): void {
    const { child } = renderer;
    if (!child.connected || renderer.jobs >= this.limits.maxJobs || (residentMb(child.pid) ?? 0) > this.limits.memoryMb / 2) return this.end(renderer);
    held(child, false);
    renderer.idle = setTimeout(() => this.end(renderer), this.limits.idleMs).unref();
    this.idle.push(renderer);
  }

  private forget(renderer: Renderer): void {
    clearTimeout(renderer.idle);
    const at = this.idle.indexOf(renderer);
    if (at >= 0) this.idle.splice(at, 1);
  }

  private end(renderer: Renderer): void {
    this.forget(renderer);
    held(renderer.child, false);
    renderer.child.kill("SIGKILL");
  }
}

/** Why a job ran out of time: its own drawing, or the wait for others. */
function lateWords({ timeoutMs, words }: Turn, waitedMs: number): string {
  return waitedMs > timeoutMs / 2 ? words.waited(waitedMs, timeoutMs) : `${words.drawing} ran past ${seconds(timeoutMs)} and was stopped. ${words.smaller}`;
}

const seconds = (ms: number) => `${Number((ms / 1000).toFixed(ms < 10_000 ? 1 : 0))} s`;

/**
 * A firm library's own classes, for a drawing that shows them: plain rows, so
 * the renderer can rebuild the categories. Every other drawing uses the
 * built-in categories, which the renderer has.
 */
function firmClassesOf(categories: CategoryRegistry): { readonly classes?: Extract<RenderTask, { classes?: unknown }>["classes"] } {
  return categories.revision === builtinCategoryRegistry().revision ? {} : { classes: categories.classes.listClasses({ includeAbstract: true }) };
}

/** Whether a renderer keeps this process running: while it draws, not while it idles. */
function held(child: ChildProcess, on: boolean): void {
  const pipes = [child, child.channel, child.stderr instanceof Socket ? child.stderr : null];
  for (const pipe of pipes) {
    if (on) pipe?.ref();
    else pipe?.unref();
  }
}

/** A linked element as 3D context reads it (`linked-3d.ts` in the kernel): never its triangles, which can be most of a linked model. */
function contextOf({ trianglesMm: _triangles, wallCuts: _cuts, ...el }: LinkedSurfaceElement): LinkedSurfaceElement {
  return el;
}

let shared: ViewRenderers | undefined;

/** `renderScriptRequests` in a process apart, with this server's one set of limits (`VIEW_RENDER_LIMITS`). */
export function renderViewsApart(model: ModelState, requests: readonly ScriptRenderRequest[], opts: RenderViewsOptions = {}): Promise<readonly ScriptRenderedImage[]> {
  return (shared ??= new ViewRenderers()).render(model, requests, opts);
}

/** `printPdfsHere` in a process apart, with the same limits and renderers as `renderViewsApart`. */
export const printPdfsApart: PdfPrinter = (model, jobs, opts) => (shared ??= new ViewRenderers()).print(model, jobs, opts);

/** `savedDrawingsHere` in a process apart, with the same limits and renderers as `renderViewsApart`. */
export const savedDrawingsApart: SavedDrawings = {
  image: (model, drawing, opts) => (shared ??= new ViewRenderers()).image(model, drawing, opts),
  viewPdf: (model, drawing, opts) => (shared ??= new ViewRenderers()).viewPdf(model, drawing, opts),
  sheetPdf: (model, drawing, opts) => (shared ??= new ViewRenderers()).sheetPdf(model, drawing, opts),
  drawingSet: (model, drawing, opts) => (shared ??= new ViewRenderers()).drawingSet(model, drawing, opts),
  sheetDigests: (model, drawing, opts) => (shared ??= new ViewRenderers()).sheetDigests(model, drawing, opts),
};
