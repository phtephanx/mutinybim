/**
 * @jest-environment node
 *
 * Pictures kept in the model (`drawing/inline-picture.ts`): a sheet figure's
 * `image.uri` and a title block graphic panel's `images`. The bytes are read
 * (PNG/JPEG, size, declared type), SVG and links are refused in words, the
 * writes are gated on `documents:sheet_inline_images`, and the sheet scene
 * carries each picture with its bytes, so the SVG and PDF print it with no
 * workspace file. A title block picture is cut to its panel.
 */
import { deflateSync } from "node:zlib";
import {
  DEFAULT_SETTINGS,
  SHEET_IMAGE_MAX_URI_CHARS,
  SHEET_INLINE_IMAGES_FEATURE,
  TITLE_BLOCK_IMAGE_MAX_URI_CHARS,
  asRevision,
  buildSheetSceneFor,
  buildTitleBlockPreviewScene,
  commandSchema,
  planCommit,
  readInlinePicture,
  sceneToSvg,
  sheetFigureSchema,
  titleBlockDefinitionSchema,
  withUpgradePolicy,
  type CommandRequest,
  type ModelState,
  type TitleBlockDefinition,
} from "../src";

const NOW = () => "2026-12-18T00:00:00.000Z";
const ACTOR = { id: "tester", name: "Tester", kind: "human" as const };
let seq = 0;

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** A real w x h RGB PNG (one colour), as a data URI. */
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
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([15, 118, 110], y * (1 + w * 3) + 1 + x * 3);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** The head of a JPEG: SOI, a JFIF APP0, then a baseline start-of-frame declaring h x w. */
function jpegUri(w: number, h: number): string {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9]).toString("base64")}`;
}

const LOGO = pngUri(30, 10);

function emptyModel(): ModelState {
  return { modelId: "m-inline-images", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function attempt(head: ModelState, raw: Record<string, unknown>, features: readonly string[] = [SHEET_INLINE_IMAGES_FEATURE]) {
  seq += 1;
  const req: CommandRequest = { idempotencyKey: `img-${seq}`, baseRevision: head.revision, actor: ACTOR, command: commandSchema.parse(raw) };
  return withUpgradePolicy((f) => features.includes(f), () => planCommit(head, [], req, NOW));
}

function commit(head: ModelState, raw: Record<string, unknown>, features?: readonly string[]): ModelState {
  const d = attempt(head, raw, features);
  if (!d.ok) throw new Error(`${String(raw.type)} refused: ${d.error.message}`);
  return d.model;
}

function refusal(head: ModelState, raw: Record<string, unknown>, features?: readonly string[]): string {
  const d = attempt(head, raw, features);
  if (d.ok) throw new Error(`${String(raw.type)} was accepted`);
  return d.error.message;
}

function titleBlock(images: readonly Record<string, unknown>[]): TitleBlockDefinition {
  return titleBlockDefinitionSchema.parse({
    schema: 1,
    paperName: "ANSI B",
    paperMm: { x: 431.8, y: 279.4 },
    marginsMm: { top: 10, right: 10, bottom: 10, left: 12.7 },
    orientation: "right",
    stripWidthMm: 76,
    colors: { ink: "#1C1E1B", label: "#5B6157", accent: "#0F766E" },
    fonts: {
      display: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
      displayBold: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
      body: { family: "Liberation Sans", weight: 400, file: "/mutinybim/fonts/LiberationSans-Regular.ttf", capHeight: 0.716 },
    },
    lines: { borderMm: 0.7, dividerMm: 0.35, ruleMm: 0.18 },
    slots: [
      { kind: "graphic", heightMm: 30, images, texts: [{ text: "STUDIO", x: 34, y: 14, capMm: 3 }] },
      { kind: "revisions" },
      { kind: "sheet_id", heightMm: 30, titleCapMm: 3, numberCapMm: 8 },
    ],
  });
}

describe("readInlinePicture", () => {
  it("reads a PNG's and a JPEG's pixel size from their bytes", () => {
    expect(readInlinePicture(LOGO)).toMatchObject({ mime: "image/png", widthPx: 30, heightPx: 10 });
    expect(readInlinePicture(jpegUri(640, 480))).toMatchObject({ mime: "image/jpeg", widthPx: 640, heightPx: 480 });
    expect(readInlinePicture(jpegUri(640, 480).replace("image/jpeg", "image/jpg"))).toMatchObject({ mime: "image/jpeg" });
  });

  it("refuses SVG, links, other formats, a type that lies, damaged bytes and an oversize URI, in words", () => {
    const problem = (uri: string, max?: number) => {
      const r = readInlinePicture(uri, max);
      return "problem" in r ? r.problem : "accepted";
    };
    expect(problem("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")).toMatch(/SVG pictures can't go on a sheet yet.*PNG/);
    expect(problem("https://cdn.example.com/logo.png")).toMatch(/data: URI/);
    expect(problem("data:image/gif;base64,R0lGODlhAQABAAAAACw=")).toMatch(/PNG and JPEG.*image\/gif/);
    expect(problem(LOGO.replace("image/png", "image/jpeg"))).toMatch(/bytes are a PNG/);
    expect(problem("data:image/png;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toMatch(/not a PNG/);
    expect(problem(LOGO, 100)).toMatch(/the limit here is 100/);
    expect(problem(`data:image/png;base64,${"A".repeat(SHEET_IMAGE_MAX_URI_CHARS)}`)).toMatch(/limit here is 200,000/);
  });
});

describe("sheet figure pictures kept in the model", () => {
  it("takes a uri or a workspace file, never both or neither, and its mime must match the bytes", () => {
    expect(sheetFigureSchema.safeParse({ kind: "image", image: { uri: LOGO, name: "Logo", mime: "image/png" } }).success).toBe(true);
    expect(sheetFigureSchema.safeParse({ kind: "image", image: { fileId: "f-1", name: "Logo", mime: "image/png" } }).success).toBe(true);
    const both = sheetFigureSchema.safeParse({ kind: "image", image: { fileId: "f-1", uri: LOGO, name: "Logo", mime: "image/png" } });
    expect(both.success).toBe(false);
    expect(JSON.stringify(both.error?.issues)).toContain("not both");
    expect(sheetFigureSchema.safeParse({ kind: "image", image: { name: "Logo", mime: "image/png" } }).success).toBe(false);
    const lie = sheetFigureSchema.safeParse({ kind: "image", image: { uri: LOGO, name: "Logo", mime: "image/jpeg" } });
    expect(JSON.stringify(lie.error?.issues)).toContain("set mime to image/png");
  });

  it("is refused while a peer can't store it, then saved and printed from its own bytes", () => {
    let m = commit(emptyModel(), { type: "create_sheet", sheetId: "sh-1", number: "G-001", name: "COVER" });
    const add = { type: "add_drawing_item", itemId: "img-1", ownerId: "sh-1", shape: "figure", points: [{ x: 30, y: 40 }, { x: 120, y: 70 }], figure: { kind: "image", image: { uri: LOGO, name: "Logo", mime: "image/png" } } };
    expect(refusal(m, add, [])).toMatch(/Pictures kept in the model .* can't be saved yet/);
    m = commit(m, add);
    const scene = buildSheetSceneFor(m, "sh-1", { projectName: "P" });
    expect(scene.images).toEqual([{ itemId: "img-1", fileId: "inline:img-1", name: "Logo", mime: "image/png", uri: LOGO, at: { x: 30, y: 40 }, size: { x: 90, y: 30 } }]);
    expect(sceneToSvg(scene)).toContain(`<image x="30.00" y="40.00" width="90.00" height="30.00" href="${LOGO}"`);
    // Replacing it with a workspace picture prints from the host's file again.
    m = commit(m, { type: "update_drawing_item", itemId: "img-1", figure: { kind: "image", image: { fileId: "f-9", name: "Logo.png", mime: "image/png" } } }, []);
    expect(buildSheetSceneFor(m, "sh-1", { projectName: "P" }).images?.[0]).toMatchObject({ fileId: "f-9" });
    expect(buildSheetSceneFor(m, "sh-1", { projectName: "P" }).images?.[0]?.uri).toBeUndefined();
    // And back, which is gated like the first write.
    expect(refusal(m, { type: "update_drawing_item", itemId: "img-1", figure: add.figure }, [])).toMatch(/can't be saved yet/);
  });
});

describe("title block graphic panel pictures", () => {
  it("validates each picture (at most 4, small URIs, PNG or JPEG)", () => {
    expect(() => titleBlock([{ x: 4, y: 4, width: 24, height: 8, uri: LOGO }])).not.toThrow();
    expect(() => titleBlock(Array.from({ length: 5 }, () => ({ x: 4, y: 4, width: 24, height: 8, uri: LOGO })))).toThrow();
    expect(() => titleBlock([{ x: 4, y: 4, width: 24, height: 8, uri: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }])).toThrow(/SVG/);
    expect(() => titleBlock([{ x: 4, y: 4, width: 24, height: 8, uri: `data:image/png;base64,${"A".repeat(TITLE_BLOCK_IMAGE_MAX_URI_CHARS)}` }])).toThrow();
  });

  it("prints each picture from the panel's top-left, cut to the panel when it runs over, on the sheet and in the preview", () => {
    const def = titleBlock([
      { x: 4, y: 4, width: 24, height: 8, uri: LOGO, name: "Mark" },
      { x: 50, y: 20, width: 40, height: 20, uri: LOGO },
    ]);
    const row = { id: "tb:panel-pictures", revision: 1, name: "Panel pictures", definition: def };
    const createSheet = { type: "create_sheet", sheetId: "sh-2", number: "G-002", name: "COVER", titleBlockRow: row };
    expect(refusal(emptyModel(), createSheet, [])).toMatch(/can't be saved yet/);
    const m = commit(emptyModel(), createSheet);
    const images = buildSheetSceneFor(m, "sh-2", { projectName: "P" }).images ?? [];
    // Strip left: 431.8 - 10 - 76 = 345.8; panel top: 10.
    const left = 431.8 - 10 - 76;
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ name: "Mark", mime: "image/png", uri: LOGO, size: { x: 24, y: 8 } });
    expect(images[0]!.at.x).toBeCloseTo(left + 4, 6);
    expect(images[0]!.at.y).toBeCloseTo(14, 6);
    expect(images[0]!.clip).toBeUndefined();
    // The second runs past the 76 x 30 mm panel: cut to it.
    expect(images[1]!.clip?.map((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10])).toEqual([[345.8, 10], [421.8, 10], [421.8, 40], [345.8, 40]]);
    expect(buildTitleBlockPreviewScene(def).images).toHaveLength(2);
    // An existing sheet takes a title block with pictures through the same gate.
    const plain = commit(emptyModel(), { type: "create_sheet", sheetId: "sh-3", number: "G-003", name: "PLAIN" });
    expect(refusal(plain, { type: "set_sheet_properties", sheetId: "sh-3", titleBlockRow: row }, [])).toMatch(/can't be saved yet/);
    expect(buildSheetSceneFor(commit(plain, { type: "set_sheet_properties", sheetId: "sh-3", titleBlockRow: row }), "sh-3", { projectName: "P" }).images).toHaveLength(2);
  });
});
