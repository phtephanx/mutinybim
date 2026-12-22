import { codeOfRecordDecision, type CodeOfRecord, type JurisdictionId } from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { CODE_EDITION_POINT, type CodeRequest } from "../registry";
import { modelYearFromAdoption } from "./jurisdictions";

/**
 * The code-of-record disciplines whose calculations MutinyBIM has tables for,
 * and the editions it bundles. The years come from the active family definitions
 * (`NEC_EDITIONS`, `IPC_EDITIONS`, `IFGC_EDITIONS`), the same ones `isNecYear`,
 * `isIpcYear` and `isIfgcYear` check, so a new bundled edition appears here
 * by itself. The instrument is the name recorded for that edition, chosen so
 * the code-edition resolvers recognise it.
 */
const CALC_CODE_BOOKS = {
  electrical: { family: "nec", instrument: "NFPA 70 (NEC)", tables: "NEC" },
  plumbing: { family: "ipc", instrument: "IPC", tables: "IPC" },
  fuel_gas: { family: "ifgc", instrument: "IFGC", tables: "IFGC" },
} as const;

export type CalcCodeOfRecordDiscipline = keyof typeof CALC_CODE_BOOKS;

/** Code-of-record disciplines with bundled calculation tables, in the order the Codes form lists them. */
export const CALC_CODE_OF_RECORD_DISCIPLINES: readonly CalcCodeOfRecordDiscipline[] = ["electrical", "plumbing", "fuel_gas"];

/** One code edition MutinyBIM has calculation tables for, in the words a code of record stores. */
export interface SupportedCodeOfRecordEdition {
  readonly discipline: CalcCodeOfRecordDiscipline;
  /** The code family the calculations resolve ("nec", "ipc", "ifgc"). */
  readonly family: string;
  /** What the record's `instrument` input holds ("NFPA 70 (NEC)"). */
  readonly instrument: string;
  /** What the record's `edition` holds ("2023"). */
  readonly edition: string;
  /** "NFPA 70 (NEC) 2023": also the record's value when nothing else is adopted as. */
  readonly label: string;
}

export function isCalcCodeOfRecordDiscipline(discipline: string): discipline is CalcCodeOfRecordDiscipline {
  return Object.prototype.hasOwnProperty.call(CALC_CODE_BOOKS, discipline);
}

function familyDefinition(family: string) {
  return activePackSet().items(CODE_EDITION_POINT).find((def) => def.family === family);
}

/** The code editions MutinyBIM has calculation tables for in a discipline; empty for a discipline with none. */
export function supportedCodeOfRecordEditions(discipline: string): readonly SupportedCodeOfRecordEdition[] {
  if (!isCalcCodeOfRecordDiscipline(discipline)) return [];
  const book = CALC_CODE_BOOKS[discipline];
  const editions = familyDefinition(book.family)?.editions ?? [];
  return editions.map((edition) => ({ discipline, family: book.family, instrument: book.instrument, edition, label: `${book.instrument} ${edition}` }));
}

/** The supported edition a recorded code is, by its exact instrument and edition; null for anything else. */
export function supportedCodeOfRecordEditionOf(code: Pick<CodeOfRecord, "discipline" | "instrument" | "edition">): SupportedCodeOfRecordEdition | null {
  return supportedCodeOfRecordEditions(code.discipline).find((o) => o.instrument === code.instrument.trim() && o.edition === code.edition.trim()) ?? null;
}

/** Whether calculations would run under a code of record, and under which tables. */
export type CodeOfRecordCalcBasis =
  | { readonly runs: true; readonly family: string; readonly edition: string; readonly tables: string; readonly fromPlace?: true }
  | { readonly runs: false; readonly reason: string };

/**
 * What a discipline's calculations would do if this code were the project's
 * code of record, asked of the same code-edition resolver `ctx.calc` uses,
 * given the record exactly as `ctx.calc` reads it back: the stored value
 * (`codeOfRecordDecision`), the edition and the instrument, at the project's place. Null
 * for a discipline with no calculation tables. No edition is asked for, so the
 * answer is the recorded code's (or, when it names no year, the place's).
 */
export function codeOfRecordCalcBasis(
  code: Pick<CodeOfRecord, "discipline" | "instrument" | "edition" | "adoptedAs">,
  place: JurisdictionId | string | null | undefined,
): CodeOfRecordCalcBasis | null {
  if (!isCalcCodeOfRecordDiscipline(code.discipline)) return null;
  const book = CALC_CODE_BOOKS[code.discipline];
  const instrument = code.instrument.trim();
  const edition = code.edition.trim();
  const adoptedAs = code.adoptedAs?.trim();
  const decision = codeOfRecordDecision({ discipline: code.discipline, instrument, edition, ...(adoptedAs ? { adoptedAs } : {}) });
  const adoption = {
    codeName: decision.value,
    edition,
    status: "confirmed" as const,
    ...(instrument ? { instrument } : {}),
  };
  const where = place ?? undefined;
  const request: CodeRequest = code.discipline === "electrical"
    ? { projectAdoption: { ...adoption, ...(where ? { jurisdiction: where } : {}) }, ...(where ? { jurisdiction: where } : {}) }
    : { projectAdoptions: { [code.discipline]: adoption }, ...(where ? { jurisdiction: where } : {}) };
  const def = familyDefinition(book.family);
  if (!def) return { runs: false, reason: `No code pack "${book.family}" is installed.` };
  const resolved = def.resolve(request);
  if (!resolved.ok) return { runs: false, reason: resolved.reason };
  return {
    runs: true, family: resolved.code.family, edition: resolved.code.edition, tables: book.tables,
    ...(where && !modelYearFromAdoption(adoption) ? { fromPlace: true } : {}),
  };
}
