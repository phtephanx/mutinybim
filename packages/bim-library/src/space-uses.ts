import { activePackSet, defineExtensionPoint } from "@permitzip/bim-kernel/packs";
import { unitAllowed, type Kind, type UnitCode } from "@permitzip/bim-units";
import { z } from "zod";

/**
 * Space uses: what a space is used for, with the rates several codes give it,
 * in one row (KERNEL-REQUIREMENTS-MODEL §3.2). A restaurant dining room has an
 * IMC / ASHRAE 62.1 people rate and area rate and a default occupant density,
 * an NEC 220.12 lighting load, an IBC occupant load factor and an IPC
 * occupancy for fixture counts. The kernel never reads this file: setting a
 * space's use pins the row's density and rates into the model (bim-calc
 * `pinSpaceUse` converts them into canonical units).
 *
 * Firms extend the list: a firm row with the same `id` replaces the built-in
 * one; a new id adds a row. Every rate names its clause. `verified: false`
 * means the value is from the published table as commonly adopted but has not
 * been checked against a code library record in this repo; the Spaces panel
 * says so beside the number, and the adopted edition governs.
 */

export const SPACE_USE_LIBRARY_ID = "builtin:space-uses";

export const SPACE_USE_RATE_KEYS = ["outdoor_air_people", "outdoor_air_area", "lighting", "receptacles", "exhaust_area"] as const;
export type KnownSpaceUseRateKey = (typeof SPACE_USE_RATE_KEYS)[number];
/** A rate key: a built-in one, or a pack's `<pack>.<name>` (`struct.live_load`). */
export type SpaceUseRateKey = KnownSpaceUseRateKey | (string & {});

/** What a rate loads onto and how: per area or per person, of one unit kind. */
export interface SpaceUseRateTarget {
  /** The rate key rows name it by. */
  readonly key: string;
  /** Where the rate lands: a parameter key (built-ins: the kernel's quantity bag keys `cfm`, `va`). */
  readonly quantity: string;
  readonly per: "area" | "occupant";
  readonly kind: Kind;
  readonly label: string;
  /** The unit a pack rate's total is in, on its parameter (`lbf` for a live load in psf); built-in keys take the quantity bag's units. */
  readonly unit?: UnitCode;
}

/** The parameter a pinned exhaust rate totals onto, in cfm: air leaving the space, kept apart from the outdoor air it needs. */
export const SPACE_USE_EXHAUST_PARAMETER = "exhaust_cfm";

/**
 * What each built-in rate key loads onto and whether it is per area or per person.
 * Outdoor air and electrical loads land on the kernel's quantity bag (`cfm`, `va`).
 * Exhaust lands on its own parameter: the bag's `cfm` on a space is the outdoor
 * air it needs (Rp·Pz + Ra·Az), and air drawn out of the room is not part of it.
 */
export const SPACE_USE_RATE_TARGETS: Readonly<Record<KnownSpaceUseRateKey, { readonly quantity: "cfm" | "va" | typeof SPACE_USE_EXHAUST_PARAMETER; readonly per: "area" | "occupant"; readonly kind: Kind; readonly label: string; readonly unit?: UnitCode }>> = {
  outdoor_air_people: { quantity: "cfm", per: "occupant", kind: "airflow_per_person", label: "Outdoor air per person (Rp)" },
  outdoor_air_area: { quantity: "cfm", per: "area", kind: "airflow_per_area", label: "Outdoor air per area (Ra)" },
  lighting: { quantity: "va", per: "area", kind: "power_per_area", label: "General lighting load" },
  receptacles: { quantity: "va", per: "area", kind: "power_per_area", label: "Receptacle load" },
  exhaust_area: { quantity: SPACE_USE_EXHAUST_PARAMETER, per: "area", kind: "airflow_per_area", label: "Exhaust per area", unit: "cfm" },
};

/** Space-use rate keys (v1). A pack's keys are `<pack>.<name>` and load onto its own parameter keys. */
export const SPACE_USE_RATE_POINT = defineExtensionPoint<SpaceUseRateTarget>({
  id: "library.space_use_rate",
  version: 1,
  label: "Space-use rates",
  idOf: (t) => t.key,
  builtins: () => SPACE_USE_RATE_KEYS.map((key) => ({ key, ...SPACE_USE_RATE_TARGETS[key] })),
});

/** Every rate key of the pack set in force, built-ins first, by key. */
export function spaceUseRateTargets(): Readonly<Record<string, SpaceUseRateTarget>> {
  const set = activePackSet();
  return set.memo("library.space_use_rate.table", () => Object.fromEntries(set.items(SPACE_USE_RATE_POINT).map((t) => [t.key, t])));
}

/** A rate key's target in the pack set in force, or null for a key nobody registered. */
export function spaceUseRateTarget(key: string): SpaceUseRateTarget | null {
  return spaceUseRateTargets()[key] ?? null;
}

const RATE_KEY_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z0-9][a-z0-9_]*)?$/;

const citation = z
  .object({
    /** "IMC", "ASHRAE 62.1", "NEC", "IBC", "IPC". */
    code: z.string().trim().min(1).max(40),
    edition: z.string().trim().max(20).nullable(),
    /** "Table 403.3.1.1", "Table 220.12". */
    clause: z.string().trim().min(1).max(80),
    /** False until checked against a code library record. */
    verified: z.boolean(),
  })
  .strict();

const rate = z
  .object({
    key: z.string().max(64).regex(RATE_KEY_PATTERN),
    value: z.number().finite().min(0).max(100_000),
    /** In the code's own unit: "cfm/occ", "cfm/ft2", "VA/ft2". */
    unit: z.string().trim().min(1).max(20),
    cite: citation,
    /** Other codes that print the same value (ASHRAE 62.1 for an IMC ventilation rate). */
    alsoCites: z.array(citation).max(5).optional(),
  })
  .strict();

export const spaceUseRowSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_.:-]{0,79}$/),
    revision: z.number().int().min(1).max(1_000_000),
    name: z.string().trim().min(1).max(120),
    /** For grouping the picker: "Food and beverage", "Offices". */
    category: z.string().trim().min(1).max(60),
    /** Default occupant density, people per 1,000 ft² (IMC / ASHRAE 62.1 tables print it this way). */
    occupantsPer1000Ft2: z.object({ value: z.number().finite().min(0).max(1000), cite: citation }).strict().optional(),
    rates: z.array(rate).max(20),
    /** IBC Table 1004.5 occupant load factor, ft² per occupant, gross or net (egress; not ventilation). */
    occupantLoadFactor: z.object({ ft2PerOccupant: z.number().finite().positive().max(10_000), area: z.enum(["gross", "net"]), cite: citation }).strict().optional(),
    /** IBC / IPC occupancy group the row usually falls in ("A-2", "B"), for fixture counts. */
    occupancy: z.object({ group: z.string().trim().min(1).max(10), cite: citation }).strict().optional(),
    note: z.string().trim().max(400).optional(),
    /** Design pressure relative to its neighbours (the pressurization balance's target). Not a rate: pinning ignores it, so adding it changes no revision. */
    pressure: z.object({ target: z.enum(["negative", "positive", "neutral"]), why: z.string().trim().min(1).max(200), cite: citation }).strict().optional(),
    /**
     * How much of a supply airstream may be air recirculated from this use: 0 when none may leave the
     * room except by exhaust, 0.1 when a tenth of the supply is the most. Air that stays inside rooms of
     * the same kind is not counted. Not a rate: pinning ignores it, so adding it changes no revision.
     */
    recirculation: z.object({ maxSupplyFraction: z.number().finite().min(0).max(1), why: z.string().trim().min(1).max(200), cite: citation }).strict().optional(),
  })
  .strict()
  .superRefine((row, ctx) => {
    row.rates.forEach((r, i) => {
      const target = spaceUseRateTarget(r.key);
      if (!target) {
        ctx.addIssue({ code: "custom", path: ["rates", i, "key"], message: `no rate "${r.key}" is defined (built-in: ${SPACE_USE_RATE_KEYS.join(", ")}; or an add-on's)` });
        return;
      }
      if (!unitAllowed(target.kind, r.unit)) ctx.addIssue({ code: "custom", path: ["rates", i, "unit"], message: `${r.unit} isn't a unit for ${target.label.toLowerCase()}` });
    });
  });

export type SpaceUseRow = z.infer<typeof spaceUseRowSchema>;
export type SpaceUseCitation = z.infer<typeof citation>;

/** A pack's rate on a use it doesn't own (a live load on the built-in office row): the row gains it inside the pack's scope. */
export interface SpaceUseRateValue {
  readonly useId: string;
  /** The pack's rate key (`SPACE_USE_RATE_POINT`). */
  readonly key: string;
  readonly value: number;
  /** In the code's own unit ("psf"). */
  readonly unit: string;
  readonly cite: SpaceUseCitation;
}

/** Rates on existing uses (v1). Id `<key>.<useId>` (`struct.live_load.office_space`): one value per rate key per use. */
export const SPACE_USE_RATE_VALUE_POINT = defineExtensionPoint<SpaceUseRateValue>({
  id: "library.space_use_rate_value",
  version: 1,
  label: "Space-use rate values",
  idOf: (v) => `${v.key}.${v.useId}`,
  builtins: () => [],
});

const imc = (clause = "Table 403.3.1.1"): SpaceUseCitation => ({ code: "IMC", edition: "2021", clause, verified: false });
const ashrae = (): SpaceUseCitation => ({ code: "ASHRAE 62.1", edition: "2019", clause: "Table 6-1", verified: false });
const nec = (clause = "Table 220.12"): SpaceUseCitation => ({ code: "NEC", edition: "2020", clause, verified: false });
const ibc = (): SpaceUseCitation => ({ code: "IBC", edition: "2021", clause: "Table 1004.5", verified: false });
const ipc = (): SpaceUseCitation => ({ code: "IPC", edition: "2021", clause: "Table 403.1", verified: false });
const kitchenVentilation = (): SpaceUseCitation => ({ code: "ASHRAE Handbook—HVAC Applications", edition: "2019", clause: "Ch. 34, Kitchen Ventilation", verified: false });
const firmPractice = (): SpaceUseCitation => ({ code: "PermitZIP design criteria", edition: null, clause: "pressurization", verified: false });

const oa = (rp: number, ra: number, cite: SpaceUseCitation = imc()) => [
  { key: "outdoor_air_people" as const, value: rp, unit: "cfm/occ", cite, alsoCites: [ashrae()] },
  { key: "outdoor_air_area" as const, value: ra, unit: "cfm/ft2", cite, alsoCites: [ashrae()] },
];
const light = (va: number) => ({ key: "lighting" as const, value: va, unit: "VA/ft2", cite: nec() });

/** NEC 2020 Table 220.12, school/university, US customary column. Includes continuous loading. */
export const SCHOOL_LIGHTING_2020 = { id: "school_university", revision: 1, name: "School or university", rates: [light(3)] } as const;

/** One line of IMC Table 403.3.1.1, named by its group and row so a determination can cite the line it read. */
const imcRow = (group: string, row: string): SpaceUseCitation => imc(`Table 403.3.1.1 (${group}: ${row})`);
const exhaust = (cfmPerFt2: number, cite: SpaceUseCitation) => ({ key: "exhaust_area" as const, value: cfmPerFt2, unit: "cfm/ft2", cite });
/** The table's note g: these rooms are exhausted, and little of their air may come back in a shared supply airstream. */
const NOTE_G = {
  maxSupplyFraction: 0.1,
  why: "mechanical exhaust is required, and air from these rooms may be no more than a tenth of a supply airstream that also serves other rooms.",
  cite: imc("Table 403.3.1.1 note g; 403.2.1 item 4"),
} as const;

interface ImcRowSpec {
  readonly id: string;
  readonly name: string;
  /** The row as the table prints it, for the citation. */
  readonly row: string;
  /** People per 1,000 ft². */
  readonly density?: number;
  /** cfm per person. */
  readonly rp?: number;
  /** cfm per ft². */
  readonly ra?: number;
  /** cfm per ft². */
  readonly exhaust?: number;
  readonly noteG?: true;
  /** False when ASHRAE 62.1-2019 Table 6-1 has no such row, so the outdoor air rate cites the IMC alone. */
  readonly ashrae?: false;
}

/** Rows that carry only what Table 403.3.1.1 prints: density, outdoor air, exhaust and its recirculation note. */
function imcRows(category: string, group: string, specs: readonly ImcRowSpec[]): SpaceUseRow[] {
  return specs.map((r): SpaceUseRow => {
    const cite = imcRow(group, r.row);
    const outdoor =
      r.rp !== undefined && r.ra !== undefined
        ? oa(r.rp, r.ra, cite)
        : r.ra !== undefined
          ? [{ key: "outdoor_air_area" as const, value: r.ra, unit: "cfm/ft2", cite, ...(r.ashrae === false ? {} : { alsoCites: [ashrae()] }) }]
          : [];
    return {
      id: r.id,
      revision: 1,
      name: r.name,
      category,
      ...(r.density !== undefined ? { occupantsPer1000Ft2: { value: r.density, cite } } : {}),
      rates: [...outdoor, ...(r.exhaust !== undefined ? [exhaust(r.exhaust, cite)] : [])],
      ...(r.noteG ? { recirculation: NOTE_G } : {}),
    };
  });
}

/**
 * The rest of the Education, Offices and Sports and amusement groups of 2021 IMC Table 403.3.1.1, and
 * two workroom rows. Each carries the table's density, outdoor air and exhaust, cited to its own line.
 * They carry no NEC, IBC or IPC values yet: add one when its table row has been read.
 */
const IMC_TABLE_ROWS: readonly SpaceUseRow[] = [
  ...imcRows("Education", "Education", [
    { id: "art_classroom", name: "Art classrooms", row: "Art classroom", density: 20, rp: 10, ra: 0.18, exhaust: 0.7, noteG: true },
    { id: "auditorium", name: "Auditoriums", row: "Auditoriums", density: 150, rp: 5, ra: 0.06 },
    { id: "computer_lab", name: "Computer labs", row: "Computer lab", density: 25, rp: 10, ra: 0.12 },
    { id: "day_care", name: "Day care (through age 4)", row: "Day care (through age 4)", density: 25, rp: 10, ra: 0.18 },
    { id: "lecture_classroom", name: "Lecture classrooms", row: "Lecture classroom", density: 65, rp: 7.5, ra: 0.06 },
    { id: "lecture_hall", name: "Lecture halls (fixed seats)", row: "Lecture hall (fixed seats)", density: 150, rp: 7.5, ra: 0.06 },
    { id: "locker_dressing_room", name: "Locker and dressing rooms", row: "Locker/dressing rooms", exhaust: 0.25, noteG: true },
    { id: "media_center", name: "Media centers", row: "Media center", density: 25, rp: 10, ra: 0.12 },
    { id: "multiuse_assembly", name: "Multiuse assembly", row: "Multiuse assembly", density: 100, rp: 7.5, ra: 0.06 },
    { id: "music_theater_dance", name: "Music, theater and dance", row: "Music/theater/dance", density: 35, rp: 10, ra: 0.06 },
    { id: "science_laboratory", name: "Science laboratories", row: "Science laboratories", density: 25, rp: 10, ra: 0.18, exhaust: 1, noteG: true },
    { id: "sports_locker_room", name: "Sports locker rooms", row: "Sports locker rooms", exhaust: 0.5, noteG: true },
    { id: "wood_metal_shop", name: "Wood and metal shops", row: "Wood/metal shops", density: 20, rp: 10, ra: 0.18, exhaust: 0.5, noteG: true },
  ]),
  ...imcRows("Offices", "Offices", [
    { id: "main_entry_lobby", name: "Main entry lobbies", row: "Main entry lobbies", density: 10, rp: 5, ra: 0.06 },
    { id: "reception_area", name: "Reception areas", row: "Reception areas", density: 30, rp: 5, ra: 0.06 },
    { id: "telephone_data_entry", name: "Telephone and data entry", row: "Telephone/data entry", density: 60, rp: 5, ra: 0.06 },
  ]),
  ...imcRows("Sports and amusement", "Sports and amusement", [
    { id: "bowling_alley_seating", name: "Bowling alleys (seating areas)", row: "Bowling alleys (seating areas)", density: 40, rp: 10, ra: 0.12 },
    { id: "disco_dance_floor", name: "Disco and dance floors", row: "Disco/dance floors", density: 100, rp: 20, ra: 0.06 },
    { id: "game_arcade", name: "Game arcades", row: "Game arcades", density: 20, rp: 7.5, ra: 0.18 },
    { id: "gym_play_area", name: "Gym, stadium and arena play areas", row: "Gym, stadium, arena (play area)", density: 7, rp: 20, ra: 0.18 },
    { id: "health_club_aerobics", name: "Health club aerobics rooms", row: "Health club/aerobics room", density: 40, rp: 20, ra: 0.06 },
    { id: "health_club_weight_room", name: "Health club weight rooms", row: "Health club/weight room", density: 10, rp: 20, ra: 0.06 },
    // ASHRAE 62.1-2019 Table 6-1 has no ice arena row, so this one cites the IMC alone.
    { id: "ice_arena", name: "Ice arenas without combustion engines", row: "Ice arenas without combustion engines", ra: 0.3, exhaust: 0.5, ashrae: false },
    { id: "spectator_area", name: "Spectator areas", row: "Spectator areas", density: 150, rp: 7.5, ra: 0.06 },
    { id: "swimming_pool_deck", name: "Swimming pools (pool and deck area)", row: "Swimming pools (pool and deck area)", ra: 0.48 },
  ]),
  ...imcRows("Workrooms", "Workrooms", [
    { id: "computer_room", name: "Computer rooms (without printing)", row: "Computer (without printing)", density: 4, rp: 5, ra: 0.06 },
    { id: "copy_printing_room", name: "Copy and printing rooms", row: "Copy, printing rooms", density: 4, rp: 5, ra: 0.06, exhaust: 0.5 },
  ]),
];

/**
 * The built-in rows. Rates are the published 2021 IMC Table 403.3.1.1 values
 * (which match ASHRAE 62.1-2019 Table 6-1 for these rows, except where a row
 * says it cites the IMC alone), NEC 2020 Table 220.12 unit lighting loads, IBC
 * 2021 Table 1004.5 factors. None is marked verified: no code library record
 * for these tables exists in the repo yet.
 *
 * The Education, Offices and Sports and amusement groups of the IMC table are
 * complete. Its other groups are not: only the rows listed here are built in.
 */
export const BUILTIN_SPACE_USES: readonly SpaceUseRow[] = [
  {
    id: "restaurant_dining",
    revision: 1,
    name: "Restaurant dining rooms",
    category: "Food and beverage",
    occupantsPer1000Ft2: { value: 70, cite: imc() },
    rates: [...oa(7.5, 0.18), light(1.5)],
    occupantLoadFactor: { ft2PerOccupant: 15, area: "net", cite: ibc() },
    occupancy: { group: "A-2", cite: ipc() },
    pressure: { target: "positive", why: "dining rooms are kept slightly positive so air moves toward the kitchen, not into the dining room.", cite: kitchenVentilation() },
  },
  {
    id: "kitchen_cooking",
    revision: 1,
    name: "Kitchens (cooking)",
    category: "Food and beverage",
    occupantsPer1000Ft2: { value: 20, cite: imc() },
    rates: [...oa(7.5, 0.12), light(1.5)],
    occupantLoadFactor: { ft2PerOccupant: 200, area: "gross", cite: ibc() },
    occupancy: { group: "A-2", cite: ipc() },
    note: "Kitchen hood exhaust is sized from the appliances (IMC 507), not from this row.",
    pressure: { target: "negative", why: "kitchens are kept negative to the dining room so cooking odours and grease-laden air stay in the kitchen.", cite: kitchenVentilation() },
  },
  {
    id: "bar_cocktail",
    revision: 1,
    name: "Bars, cocktail lounges",
    category: "Food and beverage",
    occupantsPer1000Ft2: { value: 100, cite: imc() },
    rates: [...oa(7.5, 0.18), light(1.5)],
    occupancy: { group: "A-2", cite: ipc() },
    pressure: { target: "positive", why: "bars and lounges are kept slightly positive, like dining rooms.", cite: firmPractice() },
  },
  {
    id: "office_space",
    revision: 1,
    name: "Office space",
    category: "Offices",
    occupantsPer1000Ft2: { value: 5, cite: imc() },
    rates: [...oa(5, 0.06), light(1.3), { key: "receptacles", value: 1, unit: "VA/ft2", cite: nec("220.14(K)") }],
    occupantLoadFactor: { ft2PerOccupant: 150, area: "gross", cite: ibc() },
    occupancy: { group: "B", cite: ipc() },
  },
  {
    id: "conference_meeting",
    revision: 1,
    name: "Conference and meeting rooms",
    category: "Offices",
    occupantsPer1000Ft2: { value: 50, cite: imc() },
    rates: [...oa(5, 0.06), light(1.3)],
    occupantLoadFactor: { ft2PerOccupant: 15, area: "net", cite: ibc() },
    occupancy: { group: "B", cite: ipc() },
  },
  {
    id: "retail_sales",
    revision: 1,
    name: "Retail sales floor",
    category: "Retail",
    occupantsPer1000Ft2: { value: 15, cite: imc() },
    rates: [...oa(7.5, 0.12), light(1.9)],
    occupantLoadFactor: { ft2PerOccupant: 60, area: "gross", cite: ibc() },
    occupancy: { group: "M", cite: ipc() },
  },
  {
    id: "classroom_9_plus",
    revision: 2,
    name: "Classrooms (age 9 and over)",
    category: "Education",
    occupantsPer1000Ft2: { value: 35, cite: imc() },
    rates: [...oa(10, 0.12), ...SCHOOL_LIGHTING_2020.rates],
    occupantLoadFactor: { ft2PerOccupant: 20, area: "net", cite: ibc() },
    occupancy: { group: "E", cite: ipc() },
  },
  {
    id: "classroom_5_8",
    revision: 2,
    name: "Classrooms (ages 5 to 8)",
    category: "Education",
    occupantsPer1000Ft2: { value: 25, cite: imcRow("Education", "Classrooms (ages 5-8)") },
    rates: [...oa(10, 0.12, imcRow("Education", "Classrooms (ages 5-8)")), ...SCHOOL_LIGHTING_2020.rates],
    occupantLoadFactor: { ft2PerOccupant: 20, area: "net", cite: ibc() },
    occupancy: { group: "E", cite: ipc() },
  },
  {
    id: "corridor",
    revision: 1,
    name: "Corridors",
    category: "Support",
    rates: [{ key: "outdoor_air_area", value: 0.06, unit: "cfm/ft2", cite: imc() }],
  },
  {
    id: "storage",
    revision: 1,
    name: "Storage rooms",
    category: "Support",
    rates: [{ key: "outdoor_air_area", value: 0.12, unit: "cfm/ft2", cite: imc() }, light(0.25)],
    occupantLoadFactor: { ft2PerOccupant: 300, area: "gross", cite: ibc() },
    occupancy: { group: "S-1", cite: ipc() },
  },
  {
    id: "toilet_public",
    revision: 1,
    name: "Toilet rooms (public)",
    category: "Support",
    rates: [],
    note: "Exhaust is per water closet and urinal (IMC Table 403.3.1.1: 50 / 70 cfm per fixture), not per area; add it as a count load on the fixtures.",
    pressure: { target: "negative", why: "toilet rooms are exhausted and kept negative so odours don't leave them.", cite: imc() },
  },
  ...IMC_TABLE_ROWS,
];

for (const row of BUILTIN_SPACE_USES) spaceUseRowSchema.parse(row);

/** Space uses (v1). A pack's row ids are `<pack>.<name>`; built-in ids are bare. */
export const SPACE_USE_POINT = defineExtensionPoint<SpaceUseRow>({
  id: "library.space_use",
  version: 1,
  label: "Space uses",
  idOf: (row) => row.id,
  builtins: () => BUILTIN_SPACE_USES,
});

export interface SpaceUseCatalog {
  readonly libraryId: string;
  readonly rows: readonly SpaceUseRow[];
  get(id: string): SpaceUseRow | undefined;
}

export interface SpaceUseLayerIssue {
  /** The firm row's index; -1 for an add-on's rate value. */
  readonly index: number;
  readonly message: string;
}

/**
 * The built-in rows (and the pack set in force's) with a firm's layered on: same id replaces, a new id adds.
 * Firm rows that don't validate are left out and reported, never half-applied.
 */
export function spaceUseCatalog(firmRows: readonly unknown[] = [], libraryId = SPACE_USE_LIBRARY_ID): { readonly catalog: SpaceUseCatalog; readonly issues: readonly SpaceUseLayerIssue[] } {
  const byId = new Map<string, SpaceUseRow>(activePackSet().items(SPACE_USE_POINT).map((r) => [r.id, r]));
  const issues: SpaceUseLayerIssue[] = [];
  firmRows.forEach((raw, index) => {
    const parsed = spaceUseRowSchema.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      issues.push({ index, message: `Row ${index + 1}: ${first ? `${first.path.join(".")} ${first.message}` : "isn't a space use"}` });
      return;
    }
    byId.set(parsed.data.id, parsed.data);
  });
  for (const v of activePackSet().packItems(SPACE_USE_RATE_VALUE_POINT)) {
    const row = byId.get(v.useId);
    if (!row) {
      issues.push({ index: -1, message: `An add-on gives ${v.key} for the space use "${v.useId}", which this library doesn't have` });
      continue;
    }
    if (row.rates.some((r) => r.key === v.key)) continue;
    const target = spaceUseRateTarget(v.key);
    if (!target || !unitAllowed(target.kind, v.unit)) {
      issues.push({ index: -1, message: `An add-on's ${v.key} for ${row.name} is in "${v.unit}", which isn't a unit for ${target ? target.label.toLowerCase() : "a rate this library knows"}` });
      continue;
    }
    byId.set(row.id, { ...row, rates: [...row.rates, { key: v.key, value: v.value, unit: v.unit, cite: v.cite }] });
  }
  const rows = [...byId.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return { catalog: { libraryId, rows, get: (id) => byId.get(id) }, issues };
}

export interface SpaceUsePressureTarget {
  readonly target: "negative" | "positive" | "neutral";
  /** "kitchens are kept negative … (ASHRAE Handbook—HVAC Applications 2019 Ch. 34, Kitchen Ventilation, not verified)". */
  readonly why: string;
}

/** A use's design pressure by row id, as the pressurization balance takes it; null when the row has none. */
export function spaceUsePressureTarget(catalog: SpaceUseCatalog, useId: string): SpaceUsePressureTarget | null {
  const p = catalog.get(useId)?.pressure;
  if (!p) return null;
  const cite = `${p.cite.code}${p.cite.edition ? ` ${p.cite.edition}` : ""} ${p.cite.clause}${p.cite.verified ? "" : ", not verified"}`;
  return { target: p.target, why: `${p.why} (${cite})` };
}
