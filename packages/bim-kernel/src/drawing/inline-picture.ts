/**
 * Pictures a sheet carries inside the model: a logo on a cover sheet, a
 * picture in a title block graphic slot. They are `data:` URIs (base64 PNG or JPEG),
 * so a script, the isolated runner and every peer read the same bytes and a
 * print needs no workspace file and no network. A PDF embeds PNG and JPEG as
 * they are, so those are the only formats; an SVG would need a sanitiser and a
 * vector converter before it could print, and is refused in words.
 *
 * Every peer syncs these bytes with the record (and a title block's with each
 * sheet that uses it), so the caps are small: a picture larger than a logo
 * belongs in the project's workspace (the editor's Add picture), which a sheet
 * figure points at by its file id instead.
 */

/** Peers that store and draw pictures kept in the model (`data:` URIs on sheet figures and title block graphic slots). */
export const SHEET_INLINE_IMAGES_FEATURE = "documents:sheet_inline_images";

/** Max length of a picture's `data:` URI on a sheet figure (about 145 KB of PNG or JPEG bytes). */
export const SHEET_IMAGE_MAX_URI_CHARS = 200_000;

/** Max length of a picture's `data:` URI in a title block graphic slot (about 47 KB): the title block is copied onto every sheet that uses it. */
export const TITLE_BLOCK_IMAGE_MAX_URI_CHARS = 64_000;

/** Pictures one title block graphic slot holds. */
export const TITLE_BLOCK_SLOT_IMAGES_MAX = 4;

export type InlinePictureMime = "image/png" | "image/jpeg";

export interface InlinePicture {
  readonly mime: InlinePictureMime;
  /** Pixel size the file declares (PNG `IHDR`, JPEG start-of-frame). */
  readonly widthPx: number;
  readonly heightPx: number;
  /** Decoded bytes. */
  readonly bytes: number;
}

const DATA_URI_RE = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i;

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pngSize(b: Uint8Array): { readonly w: number; readonly h: number } | null {
  // Signature, then the IHDR chunk: length (4), "IHDR" (4), width (4), height (4).
  if (b.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((v, i) => b[i] === v)) return null;
  if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
  const w = ((b[16]! << 24) | (b[17]! << 16) | (b[18]! << 8) | b[19]!) >>> 0;
  const h = ((b[20]! << 24) | (b[21]! << 16) | (b[22]! << 8) | b[23]!) >>> 0;
  return w > 0 && h > 0 ? { w, h } : null;
}

function jpegSize(b: Uint8Array): { readonly w: number; readonly h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    // Fill bytes and markers that carry no length.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2) return null;
    // Start of frame (baseline, progressive, …), not DHT (C4), JPG (C8) or DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 8 >= b.length) return null;
      const h = (b[i + 5]! << 8) | b[i + 6]!;
      const w = (b[i + 7]! << 8) | b[i + 8]!;
      return w > 0 && h > 0 ? { w, h } : null;
    }
    i += 2 + len;
  }
  return null;
}

/**
 * A `data:` URI's picture: its format and pixel size, or why it can't go on a
 * sheet, in words. The declared type must match the bytes.
 */
export function readInlinePicture(uri: string, maxChars: number = SHEET_IMAGE_MAX_URI_CHARS): InlinePicture | { readonly problem: string } {
  if (typeof uri !== "string" || uri.length === 0) return { problem: "Give the picture as a data:image/png;base64,… or data:image/jpeg;base64,… URI." };
  if (uri.length > maxChars) {
    return { problem: `The picture is ${uri.length.toLocaleString("en-US")} characters as a data URI; the limit here is ${maxChars.toLocaleString("en-US")} (about ${Math.floor((maxChars * 3) / 4 / 1000)} KB). Make it smaller (a logo needs about 300 dpi at its printed size), or add a large picture to the project's workspace in the editor.` };
  }
  if (/^data:image\/svg\+xml/i.test(uri)) {
    return { problem: "SVG pictures can't go on a sheet yet: a printed PDF embeds PNG and JPEG only. Export the logo as a PNG (about 300 dpi at its printed size) and place that." };
  }
  const m = DATA_URI_RE.exec(uri);
  if (!m) {
    if (/^https?:\/\//i.test(uri) || uri.startsWith("/")) {
      return { problem: "A picture kept in the model is a data: URI (data:image/png;base64,…); a link would print only where that address can be reached. Read the file's bytes and pass them as a data URI." };
    }
    return { problem: "Give the picture as a data:image/png;base64,… or data:image/jpeg;base64,… URI." };
  }
  const declared = m[1]!.toLowerCase();
  if (declared !== "image/png" && declared !== "image/jpeg" && declared !== "image/jpg") {
    return { problem: `A sheet prints PNG and JPEG pictures; this one is ${declared}. Convert it to PNG.` };
  }
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(m[2]!);
  } catch {
    return { problem: "The picture's base64 data is damaged; encode the file again." };
  }
  const png = pngSize(bytes);
  if (png) {
    if (declared !== "image/png") return { problem: `The picture says it is ${declared}, but its bytes are a PNG. Use data:image/png.` };
    return { mime: "image/png", widthPx: png.w, heightPx: png.h, bytes: bytes.length };
  }
  const jpeg = jpegSize(bytes);
  if (jpeg) {
    if (declared === "image/png") return { problem: "The picture says it is image/png, but its bytes are a JPEG. Use data:image/jpeg." };
    return { mime: "image/jpeg", widthPx: jpeg.w, heightPx: jpeg.h, bytes: bytes.length };
  }
  return { problem: `The picture's bytes are not a ${declared === "image/png" ? "PNG" : "JPEG"} file a sheet can print; encode the file again.` };
}
