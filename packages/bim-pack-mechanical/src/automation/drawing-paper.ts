// SPDX-License-Identifier: Apache-2.0
import { emForCapHeight, layoutNote, textWidth, type OneLineItem, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import type { UnitDescription } from "../units/unit-description";
import type { UnitEnergyReport } from "./drawing-energy";
import type { reviewRtu } from "./review";
import type { SequenceProgram } from "../sequence/program";
import type { UnitControls } from "../controls/unit-controls";

export type DrawingReview = NonNullable<ReturnType<typeof reviewRtu>> & { pages: string[]; def: PartTypeDefinition; unit: UnitDescription; values: PartInstance["values"]; energy: () => UnitEnergyReport; program: SequenceProgram | null; controls: UnitControls | null; nameOf: (id: string) => string };
type Weight = "thin" | "medium" | "heavy";
// The 36 x 24 border reserves a separate title strip. Allow 8 mm on
// every edge for the native viewport frame, even when titles are hidden.
const moduleMm = 0.97;
const point = (x: number, y: number) => ({ x: x * moduleMm, y: (520 - y) * moduleMm });
const width = (value: string, size: number, bold: boolean) => textWidth(bold ? "bold" : "regular", value, emForCapHeight(size));

/** Layout coordinates, measured down from the drawing's upper left. Diagram items use Y up. */
export class Drawing {
  readonly items: OneLineItem[] = [];
  constructor(readonly nodeId: string) {}

  /** Sheet millimetres (Y up) for a point on this drawing, for items another layout makes. */
  paper(x: number, y: number) { return point(x, y); }
  /** This drawing's coordinates for a sheet point. */
  from(at: { readonly x: number; readonly y: number }) { return { x: at.x / moduleMm, y: 520 - at.y / moduleMm }; }
  readonly mm = moduleMm;
  numbered(x: number, y: number, n: number) {
    this.items.push({ shape: "circle", center: point(x, y), radiusMm: 4.4, weight: "medium", nodeId: this.nodeId, fill: "mask" });
    this.text(x, y, String(n), 4.4, "center", 9, true);
  }

  line(x: number, y: number, x2: number, y2: number, weight: Weight = "thin", dashed = false) {
    this.items.push({ shape: "line", points: [point(x,y), point(x2,y2)], weight, dashed, nodeId: this.nodeId });
  }
  poly(points: [number, number][], weight: Weight = "thin", dashed = false) {
    this.items.push({ shape: "polyline", points: points.map(([x,y]) => point(x,y)), weight, dashed, nodeId: this.nodeId });
  }
  box(x: number, y: number, w: number, h: number, weight: Weight = "thin", dashed = false) {
    this.poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],weight,dashed);
  }
  circle(x: number, y: number, radiusMm: number, weight: Weight = "thin") {
    this.items.push({ shape: "circle", center: point(x,y), radiusMm: radiusMm * moduleMm, weight, nodeId: this.nodeId });
  }
  arrow(x: number, y: number, x2: number, y2: number, dashed = false) {
    const angle = Math.atan2(y2-y, x2-x);
    const length = Math.min(4, Math.hypot(x2-x, y2-y) * 0.4);
    this.line(x, y, x2, y2, "medium", dashed);
    for (const a of [angle-0.47, angle+0.47]) this.line(x2, y2, x2-length*Math.cos(a), y2-length*Math.sin(a), "medium");
  }

  /** The words on lines no wider than `w`. A single word is never cut here. */
  wrap(value: string, size: number, w: number, bold = false): string[] {
    const lines: string[] = [];
    for (const word of value.split(/\s+/).filter(Boolean)) {
      const last = lines.at(-1);
      if (last !== undefined && width(last + " " + word, size, bold) <= w - 0.6) lines[lines.length - 1] = last + " " + word;
      else lines.push(word);
    }
    return lines;
  }
  /** How wide the text prints. */
  measure(value: string, size: number, bold = false) { return width(value, size, bold); }

  text(x: number, y: number, value: string, size = 3.5, align: "left"|"center"|"right" = "left", maxWidth = 770, bold = false) {
    let text = value.replace(/[\t\r\n]+/g," ").trim();
    if (!text) return;
    const natural = width(text, size, bold);
    if (natural > maxWidth - 0.6) {
      size = Math.max(Math.min(2.8, size), size * (maxWidth - 0.6) / natural);
      if (width(text, size, bold) > maxWidth - 0.59) {
        while (text && width(text + "…", size, bold) > maxWidth - 0.6) text = text.slice(0,-1);
        text += "…";
      }
    }
    const advance = width(text, size, bold);
    const left = align === "center" ? x-advance/2 : align === "right" ? x-advance : x;
    const widthMm = advance + 0.6;
    const lines = [{ text, bold }];
    const line = layoutNote([{ runs: lines }], { width: widthMm, height: null, size }).lines[0];
    if (!line) return;
    const { baseline } = line;
    this.items.push({ shape: "text", at: point(left, y + size/2 - baseline), textSizeMm: size * moduleMm,
      widthMm: widthMm * moduleMm, lines, nodeId: this.nodeId, role: "note" });
  }
  paragraph(x: number, y: number, w: number, text: string, size = 3.5, leading = 5) {
    let line = "";
    // A value stays on one line with its unit.
    for (const word of text.split(/(?<!\d)\s+|\s+(?!(?:°F|CFM|ppm|min|s)\b)/)) {
      if (line && width(line + " " + word, size, false) > w-1) {
        this.text(x, y, line, size, "left", w);
        line = "";
        y += leading;
      }
      line = line ? line + " " + word : word;
    }
    this.text(x, y, line, size, "left", w);
    return y + leading;
  }
  heading(x: number, y: number, w: number, title: string, ref = "") {
    this.text(x, y, title, 4.5, "left", w - (ref ? 62 : 0), true);
    this.text(x + w, y, ref, 3.5, "right", 60, true);
    this.line(x, y+5, x+w, y+5, "heavy");
  }
  table(x: number, y: number, columns: number[], headings: string[], rows: string[][], pitch: number, size = 3.2) {
    const w = columns.reduce((a,b) => a+b, 0);
    const bottom = y + (rows.length + 1) * pitch;
    let left = x;
    columns.forEach((span, i) => {
      this.line(left, y, left, bottom);
      this.text(left+2.5, y+pitch/2, headings[i] ?? "", size, "left", span-5, true);
      rows.forEach((row,j) => this.text(left+2.5, y+(j+1.5)*pitch, row[i] ?? "", size, "left", span-5, i === 0));
      left += span;
    });
    this.line(x+w,y,x+w,bottom);
    for (let i=0; i<=rows.length+1; i++) this.line(x,y+i*pitch,x+w,y+i*pitch, i <= 1 || i === rows.length+1 ? "medium" : "thin");
    return bottom;
  }
}
