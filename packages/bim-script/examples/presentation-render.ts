/**
 * A presentation still and a short flythrough, made from a script and handed
 * back as files: the server path traces the saved model and saves each render
 * as an export row, like a GLB.
 *
 * The script builds a small synthetic pavilion on a site pad with dusk
 * lights at its entry (uplights, string lights and a fire pit), saves a
 * realistic 3D view of the entry, and asks for two renders: a PNG still from
 * that view at dusk, where the glowing lenses, bulbs and embers (emissive
 * materials, `rendering.materials(ctx, { emissive: true })`) draw bright and
 * light the scene, and a 2-second approach in late-afternoon sun along a
 * camera path as a ZIP of PNG frames (with `flythrough.json` and an ffmpeg
 * line to make a video). Nothing is rendered until the edits are saved: the
 * renders come from the saved revision, and the approved apply answers with
 * each file's row (`download_url` on a hosted server, a file path on your own
 * computer). A render still running after about 40 s answers `pending`: send
 * the same call again to read its files.
 *
 * The sizes here are small so the example runs in seconds. For a final
 * picture raise width, height and samples, up to the limits the reference
 * names. A render over a limit is refused in words before anything is traced.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- presentation-render`.
 */
import { building, civil, defineScript, rendering, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["view"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const roofLevel = building.level(ctx, { name: "Pavilion Roof", elevation: ft(12) });
    // A site pad around the pavilion, so the walls stand on something and cast shadows onto it.
    building.floor(ctx, { level, points: [at(-30, -40), at(70, -40), at(70, 50), at(-30, 50)], thickness: inch(6) });
    const walls = building.walls(ctx, { level, points: [at(0, 0), at(40, 0), at(40, 24), at(0, 24)], closed: true, thickness: inch(8), height: ft(12) });
    building.door(ctx, { wall: walls.element(1), along: ft(20), width: inch(72), height: inch(84) });
    for (const along of [6, 12, 28, 34]) building.window(ctx, { wall: walls.element(1), along: ft(along), width: inch(48), height: inch(60), sill: ft(3) });
    building.roof(ctx, { level: roofLevel, points: [at(-3, -3), at(43, -3), at(43, 27), at(-3, 27)], form: "gable", slopeDirectionDeg: 90, slopeRise: 0.3, thickness: inch(10) });
    // Dusk lights at the entry: in-grade uplights either side of the door, a string of bulbs along the
    // front, and a fire pit on the pad. Their lenses, bulbs and embers glow (an emissive material) and light the scene.
    for (const x of [16, 24]) civil.siteLight(ctx, { item: "uplight_2700k", level, at: at(x, -1.5) });
    civil.siteLight(ctx, { item: "string_lights", level, at: at(20, -5), span: ft(36), hangHeight: ft(9), sag: inch(10) });
    civil.amenity(ctx, { item: "fire_pit", level, at: at(8, -16) });

    // A saved 3D view: the still renders from its camera, inside its 3D box, in its light.
    const entry = rendering.realisticView(ctx, {
      name: "Pavilion entry",
      eye: [ft(-22), ft(-34), ft(6)],
      target: [ft(20), ft(8), ft(7)],
      fovDeg: 50,
      localTimeHours: 16.5,
    });
    // At dusk the sun is low and dim: the glowing lenses show, and light what they face.
    const still = rendering.renderStill(ctx, { view: entry, width: 640, height: 360, samples: 16, lighting: "dusk", fileName: "pavilion-entry.png" });

    // A short approach, rendered as frames in the same light.
    const path = rendering.cameraPath(ctx, {
      name: "Pavilion approach",
      keyframes: [
        { timeSec: 0, eye: [ft(-60), ft(-70), ft(24)], target: [ft(20), ft(12), ft(6)] },
        { timeSec: 2, eye: [ft(-22), ft(-34), ft(6)], target: [ft(20), ft(8), ft(7)] },
      ],
    });
    const frames = rendering.renderFlythrough(ctx, { path, width: 320, height: 180, samples: 2, fps: 6, timeOfDay: 16.5 });

    ctx.report("Renders", { still, frames });
    ctx.note({ publicNote: "A synthetic pavilion with glowing entry uplights, a path-traced dusk still of its entry and a short approach flythrough, rendered from the saved model." });
    ctx.label("Pavilion with a rendered dusk still and approach flythrough");
  },
});
