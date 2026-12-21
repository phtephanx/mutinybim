// SPDX-License-Identifier: Apache-2.0
/**
 * A short duct leg on the gentlest elbow that fits, not an unvaned mitred one.
 *
 * A 10 in. round outside-air duct runs east, jogs 24 in. north and runs on.
 * Its system's round elbow is a 5-gore elbow at r/D 1.5: two of them need
 * 2'-6" of that leg, so the kernel refuses the route and names the gentlest
 * elbow that leaves room, with its slot and parameters: here
 * `fittings: { elbow_round: { family: "duct.elbow.round_smooth", params: {
 * r_over_w: 1 } } }`, the object a route takes. A shorter leg steps down to r/D 0.75. Rectangular duct
 * steps from the radius elbow at r/W 1 to 0.75, then to turning vanes.
 *
 * Every duct elbow's radius parameter is `r_over_w`; on round duct it is the
 * centreline radius over the diameter (r/D). A parameter the family doesn't
 * have, such as `r_over_d`, is refused in words rather than ignored.
 *
 * An unvaned mitred elbow is named if no listed option fits, and then the
 * refusal says it is a last resort and why. Making one anyway is never silent:
 * the preview carries a "Warning: step N ... made a last-resort fitting"
 * report. Try `elbow: "mitred"` to read it, or `elbow: "system"` to read the
 * refusal itself.
 *
 * Run it: `npm run example -- short-leg-elbows`, or paste it to an assistant
 * connected to the MutinyBIM tool server. Showcase sheet M-209 draws the same
 * jog (A) beside the 16 in. round, and the two rectangular jogs.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Clear of the building in the Showcase demo, north of the M-209 sheet's own copy.
const X = 420_000;
const Y = 265_000;
const at = (dxFt: number, dyIn: number) => ({ x: units.mm(X + dxFt * 304.8), y: units.mm(Y + dyIn * 25.4) });

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {
    elbow: {
      type: "choice", label: "Round elbow for the 24 in. leg", default: "smooth",
      choices: [
        { value: "smooth", label: "Smooth round elbow at r/D 1 (what the refusal names)" },
        { value: "system", label: "The system's own (5-gore, r/D 1.5): refused, naming the elbow that fits" },
        { value: "mitred", label: "Unvaned mitred elbow: fits, with a last-resort warning" },
      ],
    },
  },
  run(ctx, { elbow }) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const oa = { id: ctx.id("short-leg-oa"), kind: "outside_air", name: "Outside air (short leg example)" } as const;

    const roundElbows = routes.fittingTypes(ctx, { domain: "duct" }).filter((f) => f.fittingTypes.includes("elbow") && f.shapes.includes("round"));
    ctx.report("Round duct elbows", roundElbows.map((f) => ({ id: f.id, name: f.name })));

    const fittings = elbow === "smooth"
      ? { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } } }
      : elbow === "mitred"
        ? { elbow_round: { family: "duct.elbow.mitred" } }
        : undefined;
    const run = routes.along(ctx, {
      id: "oa-jog",
      level,
      domain: "duct",
      size: routes.round(inch(10)),
      system: oa,
      height: ft(9),
      points: [at(0, 0), at(6, 0), at(6, 24), at(12, 24)],
      ...(fittings ? { fittings } : {}),
    });

    const placed = ctx.model.ofKind("run_fitting")
      .filter((f) => f.id.startsWith(run.prefix) && f.fittingType === "elbow")
      .map((f) => ({ id: f.id, family: f.family, r_over_d: f.params?.r_over_w }));
    ctx.report("Elbows placed", placed);
    ctx.note({ publicNote: "Route a short round outside-air jog on the gentlest elbow that fits its leg." });
    ctx.label(elbow === "mitred" ? "OA jog on unvaned mitred elbows (last resort)" : "OA jog on smooth round elbows at r/D 1");
  },
});
