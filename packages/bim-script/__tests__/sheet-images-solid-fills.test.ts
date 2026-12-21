/**
 * @jest-environment node
 *
 * Sheet drafting gaps from a custom cover sheet:
 * - `documents.placeImage`: a PNG/JPEG logo kept in the model, placed by its
 *   top-left corner in sheet coordinates (paper mm, y down) and sized by width
 *   and/or height with its shape kept (or stretched); SVG refused in words.
 * - Title block graphic panels take `images` the same way, sized by the kit.
 * - `drafting.region` with `hatch: "solid"` takes `grey` (0 black … 1 white)
 *   instead of always printing light grey (0.8).
 * - `documents.titleBlockFonts` lists the faces the host serves.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import {
  DEFAULT_SETTINGS,
  SHEET_INLINE_IMAGES_FEATURE,
  asRevision,
  buildSheetSceneFor,
  executeCommand,
  withUpgradePolicy,
  type DrawingItem,
  type ModelState,
  type Primitive,
  type Revision,
} from "@permitzip/bim-kernel";
import { defineScript, documents, drafting, runScript, sliceModel, units, type ScriptOutput } from "../src";

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function pngUri(w: number, h: number): string {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(data)]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.alloc(h * (1 + w * 3)))), chunk("IEND", new Uint8Array())]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** 900 x 300 px: a 3:1 wordmark. */
const LOGO = pngUri(900, 300);
/** 240 x 240 px: a square mark. */
const MARK = pngUri(240, 240);
const mm = units.mm;

function base(): ModelState {
  const m: ModelState = { modelId: "sheet-images-kit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const res = executeCommand(m, { type: "create_sheet", sheetId: "sh-cover", number: "G-001", name: "COVER" });
  if (!res.ok) throw new Error(res.error.message);
  return { ...res.model, revision: asRevision(1) };
}

function applyOutput(initial: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") throw new Error(`Expected edits, got ${output.kind}`);
  let model = initial;
  withUpgradePolicy(
    () => true,
    () => {
      for (const batch of output.batches) {
        for (const cmd of batch.commands) {
          const res = executeCommand(model, cmd);
          if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
          model = { ...res.model, revision: (model.revision + 1) as Revision };
        }
      }
    },
  );
  return model;
}

async function run(model: ModelState, body: Parameters<typeof defineScript>[0]["run"], features: readonly string[] = [SHEET_INLINE_IMAGES_FEATURE]) {
  const script = defineScript({ kind: "layout", reads: { kinds: ["sheet", "drawing_item"] }, parameters: {}, run: body });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:sheet-images" });
}

describe("documents.placeImage", () => {
  it("places a logo by its top-left corner, its height from its shape, and reports its print resolution", async () => {
    const out = await run(base(), (ctx) => {
      ctx.report("placed", documents.placeImage(ctx, "G-001", { uri: LOGO, at: { x: mm(30), y: mm(48) }, width: mm(90), name: "Studio logo", id: "img-logo" }));
    });
    expect(out.report?.find((r) => r.label === "placed")?.value).toEqual({ id: "img-logo", widthMm: 90, heightMm: 30, widthPx: 900, heightPx: 300, dpi: 254 });
    const model = applyOutput(base(), out);
    const item = model.elements["img-logo"] as DrawingItem;
    expect(item).toMatchObject({ ownerId: "sh-cover", shape: "figure", points: [{ x: 30, y: 48 }, { x: 120, y: 78 }], figure: { kind: "image", image: { uri: LOGO, name: "Studio logo", mime: "image/png" } } });
    const scene = buildSheetSceneFor(model, "sh-cover", { projectName: "P" });
    expect(scene.images?.[0]).toMatchObject({ uri: LOGO, at: { x: 30, y: 48 }, size: { x: 90, y: 30 } });
  });

  it("fits inside a width and height from the top-left, or stretches to them", async () => {
    const out = await run(base(), (ctx) => {
      ctx.report("fit", documents.placeImage(ctx, "sh-cover", { uri: LOGO, at: { x: mm(10), y: mm(10) }, width: mm(60), height: mm(60) }));
      ctx.report("tall", documents.placeImage(ctx, "sh-cover", { uri: LOGO, at: { x: mm(10), y: mm(80) }, height: mm(10) }));
      ctx.report("stretch", documents.placeImage(ctx, "sh-cover", { uri: LOGO, at: { x: mm(10), y: mm(100) }, width: mm(60), height: mm(60), keepAspect: false }));
    });
    const got = (label: string) => out.report?.find((r) => r.label === label)?.value as { widthMm: number; heightMm: number };
    expect(got("fit")).toMatchObject({ widthMm: 60, heightMm: 20 });
    expect(got("tall")).toMatchObject({ widthMm: 30, heightMm: 10 });
    expect(got("stretch")).toMatchObject({ widthMm: 60, heightMm: 60 });
  });

  it("refuses SVG, a picture with no size and a model server that can't store pictures, in words", async () => {
    await expect(run(base(), (ctx) => void documents.placeImage(ctx, "G-001", { uri: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", at: { x: mm(10), y: mm(10) }, width: mm(40) }))).rejects.toThrow(/SVG pictures can't go on a sheet yet/);
    await expect(run(base(), (ctx) => void documents.placeImage(ctx, "G-001", { uri: LOGO, at: { x: mm(10), y: mm(10) } }))).rejects.toThrow(/give the printed width or height/);
    await expect(run(base(), (ctx) => void documents.placeImage(ctx, "G-001", { uri: LOGO, at: { x: mm(10), y: mm(10) }, width: mm(40) }), [])).rejects.toThrow(/Pictures kept in the model .* can't be saved yet/);
  });

  it("says a picture is too small in the model's own units", async () => {
    const tiny = (ctx: Parameters<typeof documents.placeImage>[0]) => void documents.placeImage(ctx, "G-001", { uri: LOGO, at: { x: mm(10), y: mm(10) }, width: mm(0.5) });
    await expect(run(base(), tiny)).rejects.toThrow('documents.placeImage: the width must be at least 0.039"; it is 0.02".');
    const metric: ModelState = { ...base(), settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" } };
    await expect(run(metric, tiny)).rejects.toThrow("documents.placeImage: the width must be at least 1 mm; it is 0.5 mm.");
  });
});

describe("title block graphic slot images", () => {
  it("sizes each picture from the kit and prints it in the slot", async () => {
    const def = documents.titleBlockDefinition({
      paperName: "ANSI B",
      paper: { width: units.in(17), height: units.in(11) },
      margins: { top: mm(10), right: mm(10), bottom: mm(10), left: mm(12.7) },
      stripWidth: mm(76),
      slots: [
        { kind: "graphic", height: mm(34), images: [{ uri: MARK, x: mm(4), y: mm(5), height: mm(24), name: "Mark" }], texts: [{ text: "SAMPLE", x: 32, y: 14, capMm: 4 }] },
        { kind: "revisions" },
        { kind: "sheet_id", heightMm: 30, titleCapMm: 3, numberCapMm: 8 },
      ],
    });
    const panel = def.slots[0];
    expect(panel?.kind === "graphic" ? panel.images : undefined).toEqual([{ x: 4, y: 5, width: 24, height: 24, uri: MARK, name: "Mark" }]);
    expect(() => documents.titleBlockDefinition({ slots: [{ kind: "graphic", height: mm(30), images: [{ uri: "https://cdn.example.com/x.png", x: 0, y: 0, width: 10 }] }, { kind: "revisions" }] })).toThrow(/slots\[0\]\.images\[0\].*data: URI/);
    const out = await run(base(), (ctx) => documents.setSheet(ctx, "sh-cover", { titleBlockRow: def }));
    const scene = buildSheetSceneFor(applyOutput(base(), out), "sh-cover", { projectName: "P" });
    expect(scene.images).toHaveLength(1);
    expect(scene.images?.[0]).toMatchObject({ uri: MARK, size: { x: 24, y: 24 } });
  });
});

describe("drafting.region solid fill shade", () => {
  it("prints a solid black and a chosen grey instead of always 0.8", async () => {
    const out = await run(base(), (ctx) => {
      drafting.region(ctx, { view: "sh-cover", id: "reg-black", rect: { at: { x: mm(20), y: mm(20) }, width: mm(100), height: mm(10) }, hatch: "solid", grey: 0, boundary: false });
      drafting.region(ctx, { view: "sh-cover", id: "reg-mid", rect: { at: { x: mm(20), y: mm(40) }, width: mm(20), height: mm(10) }, hatch: "solid", grey: 0.5 });
      drafting.region(ctx, { view: "sh-cover", id: "reg-default", rect: { at: { x: mm(60), y: mm(40) }, width: mm(20), height: mm(10) }, hatch: "solid" });
    });
    const model = applyOutput(base(), out);
    expect((model.elements["reg-black"] as DrawingItem).fill).toEqual({ pattern: "solid", grey: 0, boundary: false });
    const fills = buildSheetSceneFor(model, "sh-cover", { projectName: "P" }).primitives.filter((p): p is Extract<Primitive, { kind: "fill" }> => p.kind === "fill");
    const at = (x: number, y: number) => fills.find((f) => f.points.some((q) => q.x === x && q.y === y))?.grey;
    expect([at(20, 20), at(20, 40), at(60, 40)]).toEqual([0, 0.5, 0.8]);
  });

  it("refuses a grey that isn't a shade, or on a hatch or a mask", async () => {
    const rect = { at: { x: mm(20), y: mm(20) }, width: mm(10), height: mm(10) };
    await expect(run(base(), (ctx) => void drafting.region(ctx, { view: "sh-cover", rect, hatch: "solid", grey: 1.5 }))).rejects.toThrow(/0 \(black\) to 1 \(white\)/);
    await expect(run(base(), (ctx) => void drafting.region(ctx, { view: "sh-cover", rect, grey: 0 }))).rejects.toThrow(/set hatch: "solid"/);
    await expect(run(base(), (ctx) => void drafting.region(ctx, { view: "sh-cover", rect, masking: true, grey: 0 }))).rejects.toThrow(/masking region is always white/);
  });
});

describe("documents.titleBlockFonts", () => {
  it("lists only faces the host serves, each a file in public/", async () => {
    const out = await run(base(), (ctx) => ctx.report("fonts", documents.titleBlockFonts(ctx)));
    const fonts = out.report?.find((r) => r.label === "fonts")?.value as { family: string; weight: number; file: string }[];
    expect(fonts.map((f) => `${f.family} ${f.weight}`)).toEqual(["Liberation Sans 400", "Liberation Sans 700", "Jost 500", "Jost 700", "Questrial 400"]);
    const repo = path.resolve(__dirname, "../../..");
    for (const f of fonts) expect(existsSync(path.join(repo, "public", f.file))).toBe(true);
  });
});
