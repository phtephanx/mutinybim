// SPDX-License-Identifier: Apache-2.0
/**
 * What a shop-built lined return elbow does for sound: two offices with
 * open-plenum returns, each with a lined duct that comes up from the ceiling
 * grille, turns and runs over before it opens into the ceiling space.
 *
 * The script draws both elbows, then asks two questions:
 *
 *   1. `mechanical.ductAcoustics`: how much one elbow takes off per octave
 *      band, and what a unit in the ceiling space leaves in Office A. The
 *      unit's sound power is entered band by band with where it came from.
 *      There is no default: no sound power, no room level.
 *   2. `mechanical.roomCrosstalk`: how much speech passes from Office A up its
 *      elbow, across the ceiling space and down the elbow into Office B. The
 *      answer is a level difference between the rooms. It is not an STC, which
 *      rates a partition, or a CAC, which rates a ceiling.
 *
 * Pieces drawn in the model are read by element id: clear size inside the
 * liner, length, liner and air speed. What the published tables don't cover is
 * withheld and `issues` says why: here the 8000 Hz band of lined duct, and the
 * low bands of the ceiling space.
 *
 * Every number entered here is made up. Use the selected unit's published
 * sound power, tested absorption values and the project's own noise criteria.
 * The results are an engineering estimate, not a measurement or a rating.
 *
 * Run it: `npm run example -- lined-return-elbow-sound`. Showcase sheet M-405
 * prints a pair of elbows like these.
 */
import { building, defineScript, equipment, mechanical, parts, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const ft2 = (v: number) => units.of("area", v, "ft2");
const GRILLE = "example.return-grille-20x20-neck";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Two lined return elbows above office ceilings, with the sound each takes off, the unit noise left in the room and the speech carried between the rooms." },
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting", "part", "part_type"], calc: ["mech.duct_acoustics", "mech.room_crosstalk"] },
  parameters: {
    over_ft: { type: "quantity", kind: "length", unit: "ft", label: "Level leg after the elbow", default: ft(4), min: ft(2), max: ft(9) },
  },
  run(ctx, { over_ft }) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // 1. A ceiling return grille with a 20x20 neck: 18x18 clear inside a 1 in. liner.
    const grille = parts.part("Ceiling return grille", { type: "24x24, 20x20 neck", category: "air_terminal" });
    grille.box({ length: inch(24), width: inch(24), height: inch(4) });
    grille.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "return_air", shape: "rect", width: inch(20), height: inch(20), flowDirection: "out" });
    grille.instanceParam("airflow", { kind: "number", label: "Return airflow", unit: "cfm", min: 0 });
    ctx.edit({ type: "save_part_types", label: "Ceiling return grille, 20x20 neck", types: [{ typeId: GRILLE, definition: grille.build() }] });

    // 2. One elbow per office: up from the grille, a 90° turn, and a level leg that opens to the ceiling space.
    const liner = { kind: "liner" as const, thicknessMm: 25.4 };
    const elbow = (office: string, x: number, dir: 1 | -1) => {
      const place = equipment.place(ctx, { level, type: GRILLE, at: { x: ft(x), y: ft(6) }, height: ft(9), mark: `R-${office}`, values: { airflow: 600 } });
      const run = routes.along(ctx, {
        id: `ra-${office.toLowerCase()}`, level, domain: "duct", size: routes.rect(inch(20), inch(20)), insulation: liner,
        system: { id: `ra-${office.toLowerCase()}`, kind: "return_air", name: `Return air, Office ${office}` },
        height: ft(12.5), from: place.connector("neck"), points: [{ x: units.in(x * 12 + dir * (20 + units.in_(over_ft, "in"))), y: ft(6) }],
      });
      return { riser: run.segment(1), turn: `${run.prefix}-f1`, leg: run.segment(2) };
    };
    const a = elbow("A", 8, 1);
    const b = elbow("B", 34, -1);

    // 3. The elbow on its own, then the ceiling unit heard in Office A. Sound from the unit meets the level leg first.
    const up = [{ kind: "element", elementId: a.riser }, { kind: "element", elementId: a.turn }, { kind: "element", elementId: a.leg }] as const;
    const alone = mechanical.ductAcoustics(ctx, { title: "Return elbow, Office A", path: up });
    const tile = { name: "Ceiling tile", area: ft2(180), absorption: [0.3, 0.3, 0.6, 0.8, 0.8, 0.8], source: "Made-up test values for this example" };
    const office = (name: string) => [
      { ...tile, name: `${name} ceiling tile` },
      { name: `${name} carpet`, area: ft2(180), absorption: [0.02, 0.06, 0.14, 0.37, 0.6, 0.65], source: "Made-up test values for this example" },
      { name: `${name} walls`, area: ft2(490), absorption: [0.29, 0.1, 0.05, 0.04, 0.07, 0.09], source: "Made-up test values for this example" },
    ];
    const noise = mechanical.ductAcoustics(ctx, {
      title: "Ceiling unit heard in Office A",
      sources: [{
        name: "HP-1 return side",
        power: { 63: 66, 125: 64, 250: 60, 500: 56, 1000: 52, 2000: 48, 4000: 42, 8000: 36 },
        source: "Made-up sound power for this example. Enter the selected unit's published data at its operating point.",
        path: [...up].reverse(),
      }],
      room: { distance: ft(6), surfaces: office("Office A") },
      target: { nc: 40, source: "Made-up project target" },
    });

    // 4. Speech in Office A, up its elbow, across the ceiling space and down into Office B.
    const talk = mechanical.roomCrosstalk(ctx, {
      title: "Office A to Office B by the return elbows",
      from: { name: "Office A", level: { 125: 58, 250: 61, 500: 62, 1000: 57, 2000: 53, 4000: 48 }, source: "Made-up raised voice level for this example", opening: units.of("area", 18 * 18, "in2") },
      path: [
        ...up,
        { kind: "plenum", label: "Ceiling space", outletWidth: inch(18), outletHeight: inch(18), distance: ft(12), angleDeg: 0, surfaces: [
          { name: "Back of tile", area: ft2(400), absorption: [0.3, 0.3, 0.5, 0.6, 0.6, 0.6], source: "Made-up test values for this example" },
          { name: "Deck above", area: ft2(400), absorption: [0.02, 0.02, 0.03, 0.03, 0.04, 0.05], source: "Made-up test values for this example" },
        ] },
        { kind: "element", elementId: b.leg }, { kind: "element", elementId: b.turn }, { kind: "element", elementId: b.riser },
      ],
      to: { name: "Office B", distance: ft(6), surfaces: office("Office B") },
      ceiling: { cac: 35, source: "Made-up tile data sheet" },
    });

    const byBand = (values: readonly (number | null)[]) => Object.fromEntries(alone.bandsHz.map((hz, i) => [`${hz} Hz`, values[i] ?? "withheld"]));
    ctx.report("One lined return elbow, attenuation in dB", { basis: alone.basis, attenuation: byBand(alone.path?.attenuationDb ?? []), pieces: alone.path?.pieces.map((p) => ({ piece: p.label, dB: p.attenuationDb, withheld: p.withheld })), sources: alone.citations });
    ctx.report("Unit noise in Office A", { rating: noise.room?.text, nc: noise.room?.nc, dBAAtMost: noise.room?.dbaAtMost, level: byBand(noise.room?.levelDb ?? []), target: noise.room?.target, issues: noise.issues.map((i) => i.message) });
    ctx.report("Office A to Office B, level difference in dB", { difference: byBand(talk.levelDifferenceDb), speechBands: talk.speechDifferenceDb, issues: talk.issues.map((i) => i.message), notCovered: talk.notCovered });
    ctx.label(`Two lined return elbows: ${alone.path?.attenuationDb[4] ?? "?"} dB off at 1000 Hz each; unit noise in Office A ${noise.room?.text ?? "withheld"}`);
  },
});
