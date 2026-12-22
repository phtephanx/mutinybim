import { fractionFallback } from "@permitzip/bim-kernel";
import type { PDFFont } from "pdf-lib";

/**
 * Text for the PDF's standard fonts (Helvetica, WinAnsi encoding). WinAnsi has
 * ¼ ½ ¾ but not the eighths and thirds sizes print with (`1⅜"`), nor Δ, ≤, →
 * and the like; drawing one throws and fails the whole print. Each such
 * character prints as plain text instead (`1-3/8"`, `DELTA`, `<=`), anything
 * with no stand-in as `?`. The screen keeps the real characters; only the
 * PDF's standard-font text changes, and the caller is told what changed.
 */

const STAND_INS: Readonly<Record<string, string>> = {
  "Δ": "DELTA",
  "∆": "DELTA",
  "Ω": "OHM",
  "μ": "µ", // Greek mu (U+03BC) has the same glyph as the WinAnsi micro sign (U+00B5).
  "−": "-",
  "‐": "-",
  "‑": "-",
  "≤": "<=",
  "≥": ">=",
  "≠": "!=",
  "≈": "~",
  "→": "->",
  "←": "<-",
  "↔": "<->",
  "′": "'",
  "″": '"',
  "∅": "Ø",
  "⌀": "Ø",
  "√": "SQRT",
  "∞": "INF",
  "\u2009": " ",
  "\u202f": " ",
  "\u200b": "",
};

/** Characters the font has no glyph for, replaced; `supported` is the font's code points. */
export function winAnsiText(text: string, supported: ReadonlySet<number>): string {
  let out = "";
  let prev = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (supported.has(code)) out += ch;
    else {
      // The same plain digits the note font prints a missing fraction as (the kernel's one table).
      const fraction = fractionFallback(ch, prev);
      if (fraction !== undefined) out += fraction;
      else {
        const sub = STAND_INS[ch] ?? (code < 0x20 ? " " : "?");
        // A stand-in is itself plain ASCII except Ø and µ (Latin-1); a font without it gets "?".
        out += [...sub].every((c) => supported.has(c.codePointAt(0) ?? 0)) ? sub : "?";
      }
    }
    prev = ch;
  }
  return out;
}

/** One sheet's standard-font text, made printable, with every string it changed (first 50, each once). */
export class WinAnsiWriter {
  private readonly sets = new Map<PDFFont, ReadonlySet<number>>();
  private readonly seen = new Set<string>();
  readonly substituted: Array<{ readonly text: string; readonly printed: string }> = [];

  text(font: PDFFont, text: string): string {
    let supported = this.sets.get(font);
    if (!supported) {
      supported = new Set(font.getCharacterSet());
      this.sets.set(font, supported);
    }
    const printed = winAnsiText(text, supported);
    if (printed !== text && !this.seen.has(text)) {
      this.seen.add(text);
      if (this.substituted.length < 50) this.substituted.push({ text, printed });
    }
    return printed;
  }
}
