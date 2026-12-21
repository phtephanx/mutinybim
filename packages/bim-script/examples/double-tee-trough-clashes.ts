// SPDX-License-Identifier: Apache-2.0
/**
 * Equipment hung between a double tee's stems is not a clash.
 *
 * A precast garage keeps its headroom by hanging jet fans, sprinkler mains and
 * lights in the troughs: between a tee's two stems, or in the joint between
 * two tees (one tee's stem to the next one's). The clash check tests a
 * precast tee by its real section, the flange and each tapered stem, so
 * equipment in a trough is clear, and equipment that crosses a stem is still
 * a hard clash. A plain rectangular beam is still its box.
 *
 * Two 12DT34 tees (4 in. flange, stems 6 ft apart, 5 3/4 in. at the bottom
 * and 8 3/4 in. under the flange: typical PCI Design Handbook proportions;
 * confirm them against the precaster's shop drawings) span 40 ft. Three
 * jet-fan-sized boxes (24 x 18 in., 6 ft long) hang 3 in. under the flange:
 * JF-1 in DT-A's trough, JF-2 in the joint trough between DT-A and DT-B, and
 * JF-3 across DT-A's east stem. JF-4 hangs under that stem, 3 in. below its
 * bottom. Only JF-3 clashes. 3 in. is past the check's 2 in. structure
 * clearance, so the clear fans raise no clearance warning either (`"soft"`).
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- double-tee-trough-clashes`.
 */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other precast examples.
const X0 = 1180;
const Y0 = 900;
const at = (xIn: number, yFt: number) => ({ x: inch(X0 * 12 + xIn), y: ft(Y0 + yFt) });
const STORY_IN = 11 * 12;
const SPAN = 40;
/** 12DT34: depth, flange and stem centre to stem centre, in. */
const DEPTH = 34;
const FLANGE = 4;
const STEMS = 72;
/** A jet fan's envelope: 24 in. wide, 18 in. high. */
const FAN_W = 24;
const FAN_H = 18;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "part", "part_type", "run_segment", "run_fitting", "mep_system", "element_type"] },
  parameters: {},
  notes: { publicNote: "Hang jet-fan-sized boxes in a double tee's trough, in the joint between two tees and across a stem, and check which ones clash." },
  run(ctx) {
    const l1 = building.level(ctx, { name: "DT Garage Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "DT Garage Level 2", elevation: inch(STORY_IN) });

    // Two tees side by side, 12 ft on centre, their tops on Level 2.
    const tee = (mark: string, x: number) => building.beam(ctx, { level: l2, from: at(x, 0), to: at(x, SPAN), section: "12DT34", mark });
    const dtA = tee("DT-A", 0);
    const dtB = tee("DT-B", 144);

    // A jet fan's envelope hung from Level 2: `x` its centre across the tees, `drop` its top under the tee tops, in.
    const marks = new Map<string, string>([[dtA, "DT-A"], [dtB, "DT-B"]]);
    const fan = (mark: string, x: number, drop: number) => {
      const run = routes.along(ctx, {
        level: l1, domain: "duct", size: routes.rect(inch(FAN_W), inch(FAN_H)), height: inch(STORY_IN - drop - FAN_H / 2),
        system: { id: ctx.id(`dt-trough-${mark}`), kind: "exhaust_air", name: `${mark} jet fan` },
        points: [at(x, 17), at(x, 23)],
      });
      marks.set(run.segment(1), mark);
      return run.segment(1);
    };
    // 3 in. clear of the concrete: past the 2 in. structure clearance.
    const GAP = 3;
    const underFlange = FLANGE + GAP;
    const fans = [
      fan("JF-1", 0, underFlange), // DT-A's trough, between its stems
      fan("JF-2", STEMS, underFlange), // the joint trough: DT-A's east stem to DT-B's west stem
      fan("JF-3", STEMS / 2, underFlange), // straddles DT-A's east stem
      fan("JF-4", STEMS / 2, DEPTH + GAP), // under DT-A's east stem, 3 in. below it
    ];

    const found = checks.clashes(ctx, { ids: fans, involving: true, types: ["hard", "soft"], scope: "all", maxFindings: 50 });
    const hard = found.filter((f) => f.rule === "clash-hard");
    const name = (id: string) => marks.get(id) ?? id;
    ctx.report("Hard clashes against the double tees", {
      hard: hard.map((f) => ({ between: f.elementIds.map(name), rule: f.rule, message: f.message })),
      clearanceWarnings: found.filter((f) => f.rule === "clash-soft").map((f) => f.message),
      clear: fans.filter((id) => !found.some((f) => f.elementIds.includes(id))).map(name),
    });
    ctx.label(`Double tee troughs: ${hard.length} hard clash(es) among 4 jet fans`);
  },
});
