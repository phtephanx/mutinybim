import type { MaterialDef } from "../materials/contract";

/**
 * How a material an import makes looks: the one surface colour its file states, or neutral grey when it states none
 * or none that can be taken as one colour. The planner (`material-layers.ts`) uses this for a material it makes; a
 * material the model or an add-on already has keeps its own look.
 */

/** The colour of a material whose file states none: neutral. */
export const IMPORTED_MATERIAL_COLOR = "#a6a6a6";

/** What a file says of a material's look, beside its name. Nothing here: it states no colour. */
export interface ImportMaterialLook {
  /** The one surface colour the file states, as `#rrggbb`. */
  readonly color?: string;
  /** With `color`: how opaque it is, 0 to 1. Absent: opaque. */
  readonly opacity?: number;
  /** The file's styles for it disagree or can't be read, so no colour is taken from them. */
  readonly lookUnclear?: true;
  /** The file has other materials of this name with another look: the name alone doesn't say which this is. */
  readonly sharedName?: true;
}

/** A material as the file gives it. */
export interface ImportMaterial extends ImportMaterialLook {
  /** Its name, trimmed. Null when the file names none, or gives a layer no material. */
  readonly material: string | null;
  /** Tells the file's materials apart where their names don't: the same key, the same material. */
  readonly materialKey: string;
}

type Look = Pick<MaterialDef, "color" | "opacity" | "displayColorOnly">;

/**
 * The look of the native material made for `m`. A material can't be fully see-through (opacity 0), so one is left
 * opaque. A file's colour is how it looks, not a measured surface: the material says so (`displayColorOnly`).
 */
export function importedLook(m: ImportMaterialLook): Look {
  if (m.color === undefined) return { color: IMPORTED_MATERIAL_COLOR };
  const opacity = m.opacity ?? 1;
  return { color: m.color, ...(opacity > 0 && opacity < 1 ? { opacity } : {}), displayColorOnly: true };
}

export function sameLook(a: Look, b: Look): boolean {
  return a.color.toLowerCase() === b.color.toLowerCase() && (a.opacity ?? 1) === (b.opacity ?? 1);
}

/** A key for a material's name and look together (a name never holds a NUL). */
export function namedLookKey(name: string, look: Look): string {
  return `${name.trim().toLowerCase()}\u0000${look.color.toLowerCase()} ${look.opacity ?? 1}`;
}

type Remark = "kept" | "unclear" | "unclearPlain" | "invisible" | "shared";

const REMARKS: Readonly<Record<Remark, (n: number, names: string) => string>> = {
  kept: (n, names) => `${n === 1 ? "1 material keeps" : `${n} materials keep`} the colour this model already has for ${n === 1 ? "it" : "them"}, not the file's: ${names}`,
  unclear: (n, names) => `${n === 1 ? "1 material" : `${n} materials`} came in grey because the file's styles for ${n === 1 ? "it" : "them"} disagree or can't be read: ${names}`,
  unclearPlain: (n, names) => `${n === 1 ? "1 material's colour was" : `${n} materials' colours were`} not taken because the file's styles for ${n === 1 ? "it" : "them"} disagree or can't be read; elements all of ${n === 1 ? "it" : "them"} keep their usual look: ${names}`,
  invisible: (n, names) => `${n === 1 ? "1 material" : `${n} materials`} came in opaque because the file makes ${n === 1 ? "it" : "them"} fully see-through, which a material here can't be: ${names}`,
  shared: (n, names) => `${n === 1 ? "1 material name has" : `${n} material names have`} more than one colour in the file, so each colour came in as its own material: ${names}`,
};

const NAMES_SHOWN = 5;

/** What the import report says of materials whose look isn't simply the file's: one line for each reason. */
export class MaterialLookNotes {
  private readonly names = new Map<Remark, Set<string>>();

  add(remark: Remark, name: string): void {
    const names = this.names.get(remark) ?? new Set<string>();
    names.add(name);
    this.names.set(remark, names);
  }

  lines(): string[] {
    return [...this.names].map(([remark, names]) => {
      const shown = [...names].slice(0, NAMES_SHOWN).join(", ");
      return REMARKS[remark](names.size, names.size > NAMES_SHOWN ? `${shown}, …` : shown);
    });
  }
}
