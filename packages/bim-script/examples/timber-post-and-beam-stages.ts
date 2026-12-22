/**
 * A small two-storey timber frame, built in four stages, and what each upper
 * post stands on.
 *
 * Counted by hand, so the answer can be checked: a 3,640 mm square with a
 * ground post on a footing at each corner (4), a beam along each side (4),
 * and five upper posts: U-1 to U-4 over the ground posts, and U-5 in the
 * middle of the south beam. Four stand on posts. One stands on a beam.
 *
 * Two checks answer, and neither says anything about a post on a post or a
 * footing. `struct.column_on_beam` warns and names the beam when a post stands
 * on one. `struct.footing_unsupported` is the error for a post with nothing
 * below. The warning is there because the gravity load path doesn't yet carry
 * U-5's load into the beam: allow for it in the beam's design yourself.
 * "Stands on" is about position only. It doesn't say that the beam is strong
 * enough.
 *
 * Read the second report with care. The beams bear about 2 in. on the 105 mm
 * posts, and `struct.bearing_length` calls that short: its 3 in. default is
 * for precast concrete (ACI 318-19 16.2.6.2), not timber. The script
 * lists those findings and changes no setting. Check timber bearing against
 * your own code.
 *
 * Run locally with `npm run example -- timber-post-and-beam-stages`.
 */
import { building, checks, defineScript, schedule, units } from "@permitzip/bim-script";

const { m, mm } = units;

const BAY = 3640;
const POST = 105;
const BEAM_DEPTH = 240;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "component", "construction_stage", "wall", "slab", "element_type"] },
  parameters: {},
  notes: { publicNote: "A two-storey timber frame in four stages, with a list of what each upper post stands on." },
  run(ctx) {
    // Far from anything else, so it also runs on a model that already has a building (the Showcase).
    const at = (x: number, y: number) => ({ x: mm(220_000 + x), y: mm(y) });
    const ground = building.level(ctx, { name: "Timber Level 1", elevation: m(0) });
    const upper = building.level(ctx, { name: "Timber Level 2", elevation: m(2.8) });

    const corners = [[0, 0], [BAY, 0], [BAY, BAY], [0, BAY]] as const;
    const marks = new Map<string, string>();
    const named = (id: string, mark: string) => { marks.set(id, mark); return id; };

    const footings = corners.map(([x, y], i) =>
      building.footing(ctx, { level: ground, at: at(x, y), width: mm(600), thickness: mm(300), mark: `TF-${i + 1}` }));
    const groundPosts = corners.map(([x, y], i) => named(
      building.column(ctx, { level: ground, topLevel: upper, topOffset: mm(-BEAM_DEPTH), at: at(x, y), width: mm(POST), depth: mm(POST), columnMaterial: "timber", mark: `P-${i + 1}` }), `P-${i + 1}`));
    const beams = corners.map(([x, y], i) => {
      const [x2, y2] = corners[(i + 1) % corners.length]!;
      const mark = `B-${["S", "E", "N", "W"][i]}`;
      return named(building.beam(ctx, { level: upper, from: at(x, y), to: at(x2, y2), width: mm(POST), depth: mm(BEAM_DEPTH), mark }), mark);
    });
    const upperPosts = [...corners, [BAY / 2, 0] as const].map(([x, y], i) => named(
      building.column(ctx, { level: upper, at: at(x, y), width: mm(POST), depth: mm(POST), height: m(2.6), columnMaterial: "timber", mark: `U-${i + 1}` }), `U-${i + 1}`));

    // Each stage starts when the one before it is finished.
    let before: string | undefined;
    const stages = ([["Timber footings", footings], ["Timber ground posts", groundPosts], ["Timber floor beams", beams], ["Timber upper posts", upperPosts]] as const).map(([name, elementIds]) => {
      before = schedule.addStage(ctx, { name, elementIds, ...(before ? { dependencies: [{ predecessorId: before, type: "FS" as const }] } : {}) });
      return { stage: name, members: elementIds.length };
    });

    const markOf = (id: string) => marks.get(id) ?? id;
    const frame = new Set([...groundPosts, ...beams, ...upperPosts]);
    const found = checks.clashes(ctx, { onlyRules: ["struct.footing_unsupported", "struct.column_on_beam"] }).filter((f) => f.elementIds.some((id) => frame.has(id)));
    // No finding means a footing or a post is below. Here every footing is under a ground post, so it is a post.
    const standing = upperPosts.map((id) => {
      const finding = found.find((f) => f.elementIds.includes(id as never));
      const under = finding?.elementIds.filter((e) => e !== id).map(markOf) ?? [];
      return { post: markOf(id), standsOn: !finding ? "a post" : under.length > 0 ? `beam ${under.join(" and ")}` : "nothing" };
    });
    ctx.report("What each upper post stands on", {
      stages,
      posts: standing,
      onPosts: standing.filter((p) => p.standsOn === "a post").length,
      onBeams: standing.filter((p) => p.standsOn.startsWith("beam")).length,
      onNothing: standing.filter((p) => p.standsOn === "nothing").length,
      findings: found.map((f) => `${f.severity}: ${f.message}`),
    });
    const seats = checks.clashes(ctx, { onlyRules: ["struct.bearing_length"] }).filter((f) => f.elementIds.some((id) => frame.has(id)));
    ctx.report("Beam seats, by a precast concrete rule (not timber)", { findings: seats.length, messages: seats.map((f) => f.message) });
    ctx.label("Build a staged timber frame and list what its upper posts stand on");
  },
});
