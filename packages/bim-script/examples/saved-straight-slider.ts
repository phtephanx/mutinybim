import { building, defineScript, parts, units, workcells, type StraightSliderAttachment } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Saved a synthetic shuttle's named poses and checked its travel past a mid-stroke post." },
  async run(ctx) {
    const levelId = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const box = (type: string, widthMm: number, depth: number, height: number) => {
      const b = parts.part("Synthetic transfer cell", { type, category: "generic" });
      const width = b.param("width", { label: "Width along travel", value: units.mm(widthMm) });
      b.planSymbol([{ kind: "rect", center: [0, 0], size: [{ param: "width" }, depth] }]);
      return b.box({ length: width, width: units.mm(depth), height: units.mm(height) }, { base: units.mm(-height / 2) });
    };
    const guide = box("Guide", 4000, 200, 100);
    guide.datumFrame({ name: "Rail", at: [100, 0, 300], yawDeg: 0 });
    const shuttle = box("Shuttle", 400, 100, 100);
    shuttle.datumFrame({ name: "Shoe", at: [{ formula: "-width / 2" }, 0, 0], yawDeg: 0 });
    const post = box("Movable post", 120, 80, 200);
    const position = (x: number) => ({ x: units.in_(units.mm(x), "mm"), y: 0 });
    ctx.edit({ type: "place_part", partId: "slider-guide", typeId: "slider-guide-type", partType: guide.build(), position: position(0), levelId, mark: "RAIL-1" });
    ctx.edit({ type: "place_part", partId: "slider-shuttle", typeId: "slider-shuttle-type", partType: shuttle.build(), position: position(300), offsetMm: 300, levelId, mark: "SHUTTLE-1" });
    ctx.edit({ type: "place_part", partId: "slider-post", typeId: "slider-post-type", partType: post.build(), position: position(1700), offsetMm: 300, levelId, mark: "POST-1" });
    const attachment = {
      format: "mutiny.straight-slider.v1", parent: { partId: "slider-guide", frame: "Rail" }, childFrame: "Shoe",
      from: { name: "Home", travelMm: 0 }, to: { name: "Transfer", travelMm: units.in_(units.m(2), "mm") }, parked: "Home",
    } satisfies StraightSliderAttachment;
    ctx.edit({ type: "set_straight_slider", childId: "slider-shuttle", attachment });
    ctx.edit({ type: "park_straight_slider", childId: "slider-shuttle" });
    ctx.label("Save and check one straight slide");
    const r = await workcells.checkSavedSlide(ctx, "slider-shuttle");
    const a = r.check?.state === "checked" ? r.check.answer : null;
    // Keep the report bounded even when the model contains thousands of obstacles.
    ctx.report("Travel of the saved slider", { placement: r.status.state,
      check: a && { answer: { state: a.state, firstContactMm: a.firstContactMm,
        contacts: a.contacts.slice(0, 8), contactCount: a.contacts.length, unresolvedCount: a.unresolved.length } } });
  },
});
