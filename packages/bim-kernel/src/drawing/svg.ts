import { MARKUP_LABEL_COLOR, MARKUP_LABEL_FRAME_MM, smoothStrokeSvgPath } from "../annotation/markups";
import { textBlockToSvg } from "../annotation/text-note";
import { collectConnectedSolidLineChain, detectCircularFill, detectSquareJunctionDot } from "./plan-graphics";
import { TEXT_TONE_GREY, TONE_GREY, fillGrey, lineWidthMm, type SheetScene, type Tone } from "./sheet";

export { collectConnectedSolidLineChain, detectCircularFill, detectSquareJunctionDot };

function stroke(tone: Tone | undefined, color?: string, greys: Record<Tone, number> = TONE_GREY): string {
  if (color && (!tone || tone === "ink")) return color;
  if (!tone || tone === "ink") return "#000";
  const v = Math.round(greys[tone] * 255).toString(16).padStart(2, "0");
  return `#${v}${v}${v}`;
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Render a sheet scene to SVG in paper millimetres. Same scene graph as the
 * PDF writer, so what the engineer sees is what prints.
 */
export function sceneToSvg(scene: SheetScene, opts: { readonly hideNoteIds?: ReadonlySet<string>; readonly pdfPreview?: (itemId: string) => string | null; readonly imageHref?: (fileId: string) => string | null; /** Every colour black, as a black-only plotter prints it. */ readonly monochrome?: boolean } = {}): string {
  const parts: string[] = [];
  const ink = (color: string | undefined) => (opts.monochrome ? undefined : color);
  const fonts = new Map((scene.fonts ?? []).map((f) => [f.id, f]));
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${scene.paper.x} ${scene.paper.y}" width="100%" height="100%" font-family="Helvetica, Arial, sans-serif">`,
    `<rect x="0" y="0" width="${scene.paper.x}" height="${scene.paper.y}" fill="#fff"/>`,
  );
  const clipRegions = scene.clipRegions ?? {};
  const clipEntries = Object.entries(clipRegions);
  // A firm title block's faces and per-viewport model clip paths.
  if (fonts.size > 0 || clipEntries.length > 0) {
    parts.push("<defs>");
    if (fonts.size > 0) {
      parts.push(`<style>${[...fonts.values()].map((f) => `@font-face{font-family:"${esc(f.family)}";font-weight:${f.weight};src:url("${esc(f.file)}")}`).join("")}</style>`);
    }
    for (const [id, reg] of clipEntries) {
      if (reg.polygon && reg.polygon.length >= 3) {
        parts.push(`<clipPath id="clip-${esc(id)}"><polygon points="${reg.polygon.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join(" ")}"/></clipPath>`);
      } else {
        const w = Math.max(0, reg.max.x - reg.min.x);
        const h = Math.max(0, reg.max.y - reg.min.y);
        parts.push(`<clipPath id="clip-${esc(id)}"><rect x="${reg.min.x.toFixed(2)}" y="${reg.min.y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}"/></clipPath>`);
      }
    }
    parts.push("</defs>");
  }
  // Pictures under the linework, as printed; one the host hasn't loaded yet shows as a labelled frame.
  let pictureDefs = 0;
  for (const im of scene.images ?? []) {
    const href = im.pdf ? opts.pdfPreview?.(im.itemId) : im.uri ?? opts.imageHref?.(im.fileId) ?? null;
    const box = `x="${im.at.x.toFixed(2)}" y="${im.at.y.toFixed(2)}" width="${im.size.x.toFixed(2)}" height="${im.size.y.toFixed(2)}"`;
    if (href && (im.corners || im.clip || im.opacity !== undefined || im.grayscale)) {
      // A site aerial: turned with its plan, cut to the viewport's crop, screened and (halftone or a black-only print) greyed.
      const n = ++pictureDefs;
      const defs: string[] = [];
      if (im.clip && im.clip.length >= 3) defs.push(`<clipPath id="pic-clip-${n}"><polygon points="${im.clip.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join(" ")}"/></clipPath>`);
      const grey = im.grayscale || opts.monochrome;
      if (grey) defs.push(`<filter id="pic-grey-${n}" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/></filter>`);
      const c = im.corners;
      const place = c
        ? `x="0" y="0" width="1" height="1" transform="matrix(${(c.tr.x - c.tl.x).toFixed(4)} ${(c.tr.y - c.tl.y).toFixed(4)} ${(c.bl.x - c.tl.x).toFixed(4)} ${(c.bl.y - c.tl.y).toFixed(4)} ${c.tl.x.toFixed(4)} ${c.tl.y.toFixed(4)})"`
        : box;
      const attrs = [
        im.clip && im.clip.length >= 3 ? ` clip-path="url(#pic-clip-${n})"` : "",
        im.opacity !== undefined && im.opacity < 1 ? ` opacity="${im.opacity.toFixed(3)}"` : "",
      ].join("");
      if (defs.length > 0) parts.push(`<defs>${defs.join("")}</defs>`);
      parts.push(
        `<g${attrs} data-figure-id="${esc(im.itemId)}"><image ${place} href="${esc(href)}" preserveAspectRatio="none"${grey ? ` filter="url(#pic-grey-${n})"` : ""}/></g>`,
      );
    } else if (href) parts.push(`<image ${box} href="${esc(href)}" preserveAspectRatio="none" data-figure-id="${esc(im.itemId)}"/>`);
    else
      parts.push(
        `<rect ${box} fill="none" stroke="#9ca3af" stroke-width="0.25" stroke-dasharray="1.5 1" data-figure-id="${esc(im.itemId)}"/>`,
        `<text x="${(im.at.x + im.size.x / 2).toFixed(2)}" y="${(im.at.y + im.size.y / 2).toFixed(2)}" font-size="3" text-anchor="middle" fill="#6b7280">${esc(im.name)} ${im.pdf ? "(PDF page " + (im.pdf.originalPage ?? im.pdf.page) + ")" : "(loading)"}</text>`,
      );
  }
  const emitStroke = (p: Extract<SheetScene["primitives"][number], { kind: "stroke" }>) => {
    const color = p.preserveColor ? (p.color ?? "#dc2626") : (ink(p.color) ?? "#000");
    const opacity = p.opacity !== undefined && p.opacity < 1 ? ` stroke-opacity="${p.opacity.toFixed(2)}"` : "";
    const fillOpacity = p.opacity !== undefined && p.opacity < 1 ? ` fill-opacity="${p.opacity.toFixed(2)}"` : "";
    const tagAttr = p.markupId ? ` data-markup-id="${esc(p.markupId)}"` : "";
    if (p.points.length === 1) {
      const q = p.points[0];
      if (q) parts.push(`<circle cx="${q.x.toFixed(2)}" cy="${q.y.toFixed(2)}" r="${(p.widthMm / 2).toFixed(2)}" fill="${color}"${fillOpacity} stroke="none"${tagAttr}/>`);
    } else {
      const d = p.sharp
        ? `M${p.points.map((q) => `${q.x.toFixed(2)} ${q.y.toFixed(2)}`).join(" L")}${p.closed ? " Z" : ""}`
        : smoothStrokeSvgPath(p.points, p.closed);
      if (d) {
        parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${p.widthMm.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"${opacity}${tagAttr}/>`);
      }
    }
  };
  const overlayStrokes: Array<Extract<SheetScene["primitives"][number], { kind: "stroke" }>> = [];
  const skipHidden = (prim: { readonly noteId?: string }) => Boolean(prim.noteId && opts.hideNoteIds?.has(prim.noteId));
  let openClipId: string | undefined;
  const setClip = (next: string | undefined) => {
    const resolved = next && clipRegions[next] ? next : undefined;
    if (resolved === openClipId) return;
    if (openClipId) parts.push("</g>");
    if (resolved) parts.push(`<g clip-path="url(#clip-${esc(resolved)})">`);
    openClipId = resolved;
  };
  for (let i = 0; i < scene.primitives.length; i++) {
    const p = scene.primitives[i]!;
    if (skipHidden(p)) continue;
    if (p.kind === "stroke" && p.markupId) {
      overlayStrokes.push(p);
      continue;
    }
    setClip(p.clipId);
    if (p.kind === "line") {
      const dot = detectSquareJunctionDot(scene.primitives, i, skipHidden);
      if (dot) {
        parts.push(
          `<circle cx="${dot.center.x.toFixed(2)}" cy="${dot.center.y.toFixed(2)}" r="${dot.radius.toFixed(2)}" fill="${stroke(p.tone, ink(p.color))}" stroke="none"/>`,
        );
        i += dot.count - 1;
        continue;
      }
      const dash = p.dash ? ` stroke-dasharray="${p.dash.join(" ")}"` : "";
      parts.push(
        `<line x1="${p.a.x.toFixed(2)}" y1="${p.a.y.toFixed(2)}" x2="${p.b.x.toFixed(2)}" y2="${p.b.y.toFixed(2)}" stroke="${stroke(p.tone, ink(p.color))}" stroke-width="${lineWidthMm(p)}" stroke-linecap="round"${dash}/>`,
      );
    } else if (p.kind === "fill") {
      const v = Math.round(fillGrey(p.grey, p.tone) * 255).toString(16).padStart(2, "0");
      const fill = p.color && !opts.monochrome ? p.color : `#${v}${v}${v}`;
      const circ = detectCircularFill(p.points);
      if (circ) {
        parts.push(`<circle cx="${circ.center.x.toFixed(2)}" cy="${circ.center.y.toFixed(2)}" r="${circ.radius.toFixed(3)}" fill="${fill}" stroke="none"/>`);
      } else {
        parts.push(`<polygon points="${p.points.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join(" ")}" fill="${fill}" stroke="none"/>`);
      }
    } else if (p.kind === "rect") {
      parts.push(
        `<rect x="${p.at.x.toFixed(2)}" y="${p.at.y.toFixed(2)}" width="${p.size.x.toFixed(2)}" height="${p.size.y.toFixed(2)}" fill="none" stroke="${ink(p.color) ?? "#000"}" stroke-width="${lineWidthMm(p)}"/>`,
      );
    } else if (p.kind === "circle") {
      const dash = p.dash ? ` stroke-dasharray="${p.dash.join(" ")}"` : "";
      parts.push(
        `<circle cx="${p.at.x.toFixed(2)}" cy="${p.at.y.toFixed(2)}" r="${p.r.toFixed(3)}" fill="none" stroke="${stroke(p.tone, ink(p.color))}" stroke-width="${lineWidthMm(p)}"${dash}/>`,
      );
    } else if (p.kind === "stroke") {
      if (p.markupId) overlayStrokes.push(p);
      else emitStroke(p);
    } else {
      // SVG font-size is the em box; cap height is ~0.72 em for Helvetica (a scene font says its own).
      const face = p.font ? fonts.get(p.font) : undefined;
      const fontSize = (p.size / (face?.capHeight ?? 0.72)).toFixed(2);
      const family = face
        ? ` font-family="${esc(face.family)}, Helvetica, Arial, sans-serif"`
        : p.fontFamily
          ? ` font-family="${esc(p.fontFamily)}, Helvetica, Arial, sans-serif"`
          : "";
      const weight = face ? ` font-weight="${face.weight}"` : p.bold ? ' font-weight="bold"' : "";
      const styleAttr = p.italic ? ' font-style="italic"' : "";
      const safeHref = p.href && /^https?:\/\//i.test(p.href.trim()) ? p.href.trim() : null;
      const fill = safeHref && !opts.monochrome ? ' fill="#1d4ed8"' : p.tone && p.tone !== "ink" ? ` fill="${stroke(p.tone, undefined, TEXT_TONE_GREY)}"` : ink(p.color) ? ` fill="${ink(p.color)}"` : "";
      const baselineY = p.vAlign === "middle" ? p.at.y + p.size * 0.35 : p.at.y;
      const transform = p.rotate ? ` transform="rotate(${p.rotate.toFixed(2)} ${p.at.x.toFixed(2)} ${p.at.y.toFixed(2)})"` : "";
      if (p.mask && p.text.length > 0) {
        const padX = Math.max(0.45, p.size * 0.22);
        const padY = Math.max(0.32, p.size * 0.16);
        const w = Math.max(p.size * 0.65, p.text.length * p.size * 0.64) + padX * 2;
        const h = p.size * 1.24 + padY * 2;
        const rx = p.anchor === "start" ? p.at.x - padX : p.anchor === "end" ? p.at.x - w + padX : p.at.x - w / 2;
        const ry = p.vAlign === "middle" ? p.at.y - h / 2 : p.at.y - p.size - padY;
        parts.push(`<rect x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="#fff" stroke="none"${transform}/>`);
      }
      const underline = safeHref ? ' text-decoration="underline"' : "";
      const textEl = `<text x="${p.at.x.toFixed(2)}" y="${baselineY.toFixed(2)}" font-size="${fontSize}" text-anchor="${p.anchor}"${family}${weight}${styleAttr}${underline}${fill}${transform}>${esc(p.text)}</text>`;
      if (safeHref) {
        parts.push(`<a href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer" data-schedule-href="${esc(safeHref)}">${textEl}</a>`);
      } else {
        parts.push(textEl);
      }
    }
  }
  setClip(undefined);
  // A note being edited in place is drawn by the editor from its draft instead.
  for (const block of scene.textBlocks ?? []) if (!opts.hideNoteIds?.has(block.itemId)) parts.push(textBlockToSvg(block));
  // On screen the placed standard detail is a labelled frame; the PDF writer
  // embeds the detail's actual vector page in the same frame.
  for (const d of scene.details) {
    const cx = d.at.x + d.size.x / 2;
    const cy = d.at.y + d.size.y / 2;
    parts.push(
      `<text x="${cx.toFixed(2)}" y="${cy.toFixed(2)}" font-size="4.2" text-anchor="middle" fill="#6b7280">${esc(d.title)}</text>`,
      `<text x="${cx.toFixed(2)}" y="${(cy + 6).toFixed(2)}" font-size="3.2" text-anchor="middle" fill="#6b7280">vector detail embedded in the exported PDF · ${esc(d.sha256.slice(0, 12))}</text>`,
    );
  }
  // Review markup strokes paint last so opaque text-block masks never hide human redlines.
  for (const s of overlayStrokes) emitStroke(s);
  for (const { markupLabel: label } of overlayStrokes) {
    for (const { from: a, to: b } of label?.leaders ?? []) {
      parts.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${MARKUP_LABEL_COLOR}" stroke-width="${MARKUP_LABEL_FRAME_MM}" pointer-events="none"/>`);
    }
  }
  for (const { markupLabel: label } of overlayStrokes) {
    if (!label) continue;
    const { at, width, height, lines, pad, step, fontSize } = label;
    parts.push(`<g pointer-events="none" font-family="Courier,monospace" font-size="${fontSize}" fill="${MARKUP_LABEL_COLOR}" stroke="none"><rect x="${at.x}" y="${at.y}" width="${width}" height="${height}" fill="white" stroke="${MARKUP_LABEL_COLOR}" stroke-width="${MARKUP_LABEL_FRAME_MM}"/>`);
    lines.forEach((line, i) => parts.push(`<text x="${at.x + pad}" y="${at.y + pad + fontSize + i * step}">${esc(line)}</text>`));
    parts.push("</g>");
  }
  parts.push("</svg>");
  return parts.join("");
}
