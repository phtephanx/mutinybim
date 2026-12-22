/** @jest-environment node */
import { asElementId, isPartModel3, partTravelContact, type BimElement, type ModelState, type PartInstance, type PartTypeElement, type TypicalCopy } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const model = createShowcaseDemoModel();
const door = model.elements["showcase-hinge-door"];
const stop = model.elements["showcase-hinge-stop"];
if (door?.kind !== "part" || stop?.kind !== "part") throw new Error("Missing Showcase travel fixture");
const type = model.elements[door.typeId];
if (type?.kind !== "part_type") throw new Error("Missing Showcase door type");
const sweep = type.definition.positions!.find(p => p.id === "swing")!.sweep!;

it("certifies the single Showcase leaf against the model and rechecks a relocated stop", () => {
  const hit = partTravelContact(model, door, sweep, 1);
  expect(hit.kind).toBe("contact-bracket");
  if (hit.kind !== "contact-bracket") throw new Error(JSON.stringify(hit));
  expect(hit.obstacleId).toBe(stop.id);
  expect(partTravelContact(model, door, sweep, hit.clearValue).kind).toBe("clear");
  const closer = { ...stop, position: { x: stop.position.x, y: stop.position.y - 150 } };
  const changed = { ...model, elements: { ...model.elements, [stop.id]: closer } };
  const next = partTravelContact(changed, door, sweep, 1);
  expect(next.kind).toBe("contact-bracket");
  if (next.kind === "contact-bracket") expect(next.contactValue).toBeLessThan(hit.clearValue);
});

const bay = model.elements["bulk-review-target"];
if (bay?.kind !== "organization" || bay.entry.type !== "group") throw new Error("Missing review group");
const bayEntry = bay.entry;
const farStop = { ...stop, groupId: bay.id, position: { ...stop.position, x: stop.position.x + 10000 } };
const near: TypicalCopy = { id: "bay-2", mark: "002", offset: { x: -10000, y: 0 }, rotationDeg: 0 };
const repeated = (copies: readonly TypicalCopy[], mover: PartInstance = door, obstacle: PartInstance = farStop): ModelState => {
  const typical = { label: "Bay", mark: "001", basePoint: door.position, copies };
  return { ...model, elements: {
    [bay.id]: { ...bay, entry: { ...bayEntry, typical } }, [door.id]: mover, [door.typeId]: type,
    [stop.id]: obstacle, [stop.typeId]: model.elements[stop.typeId]!, [door.levelId]: model.elements[door.levelId]!,
  } };
};

it("includes a nearby virtual stop even when the original and all other copies are remote", () => {
  const remote = Array.from({ length: 498 }, (_, i) => ({
    ...near, id: "bay-" + (3 + i), mark: String(3 + i), offset: { x: (i + 1) * 2000, y: 0 },
  }));
  expect(partTravelContact(repeated(remote), door, sweep, 1).kind).toBe("clear");
  const copied = repeated([...remote, near]);
  const before = JSON.stringify(copied.elements);
  const hit = partTravelContact(copied, door, sweep, 1);
  expect(hit).toEqual({ ...partTravelContact(model, door, sweep, 1), obstacleId: bay.id + "#002/" + stop.id });
  if (hit.kind !== "contact-bracket") throw new Error(JSON.stringify(hit));
  expect(partTravelContact(copied, door, sweep, hit.clearValue).kind).toBe("clear");
  expect(JSON.stringify(copied.elements)).toBe(before);
});

it("reflects before turning, on both the stationary and moving side", () => {
  // Relative to the hinge, reflection then a quarter-turn maps (x,y) to (-y,-x).
  const copy: TypicalCopy = { ...near, rotationDeg: 90, mirror: { axis: "x" }, offset: { x: 1000, y: 11000 } };
  const direct = { ...stop, rotationDeg: 90 };
  const expected = partTravelContact({ ...model, elements: { ...model.elements, [stop.id]: direct } }, door, sweep, 1);
  expect(expected.kind).toBe("contact-bracket");
  expect(partTravelContact(repeated([copy]), door, sweep, 1))
    .toEqual({ ...expected, obstacleId: bay.id + "#002/" + stop.id });
  // The original door clears, but the copied door swings into the real stop.
  const mover = { ...door, groupId: bay.id };
  const external = { ...farStop, groupId: "other" };
  const relocated = repeated([{ ...copy, offset: { x: 11000, y: 1000 } }], mover, external);
  const observed = partTravelContact(relocated, mover, sweep, 1);
  if (observed.kind !== "contact-bracket" || expected.kind !== "contact-bracket") throw new Error(JSON.stringify(observed));
  expect(observed.obstacleId).toBe(stop.id);
  expect(observed.contactValue).toBeCloseTo(expected.contactValue, 4);
  expect(partTravelContact(relocated, mover, sweep, observed.clearValue).kind).toBe("clear");
});

it("rejects invalid placements and unsupported nearby shapes without treating enclosures as hits", () => {
  for (const bad of [[{ ...near, rotationDeg: NaN }], [near, near], [{ ...near, offset: { x: Infinity, y: 0 } }]]) {
    expect(partTravelContact(repeated(bad), door, sweep, 1).kind).toBe("not-checked");
  }
  const withCurb = { ...farStop, curbMm: 100, offsetMm: 100 };
  expect(partTravelContact(repeated([near], door, withCurb), door, sweep, 1).kind).toBe("not-checked");
  expect(partTravelContact(repeated([], door, withCurb), door, sweep, 1).kind).toBe("clear");
  const deleted = { ...farStop, deleted: true };
  expect(partTravelContact(repeated([near], door, deleted), door, sweep, 1).kind).toBe("clear");
});

it("maps a prismatic joint and its stationary obstacle through the placed query", () => {
  const mechanism = type.definition.model;
  if (!mechanism || !isPartModel3(mechanism)) throw new Error("Expected a rigid mechanism");
  const slideType: PartTypeElement = {
    ...type, definition: {
      ...type.definition, model: {
        ...mechanism,
        joints: [{
          id: "slide", name: "Slide", parent: "ground", child: "first", kind: "prismatic",
          axis: { at: { x: 0, y: 0, z: 0 }, along: "x" }, value: { param: sweep.param, scale: 400 }
        }],
      }
    }
  };
  // Two mirrored leaves 400 mm apart each travel 400 mm toward the other.
  const mover = { ...door, groupId: bay.id };
  const pair = repeated([{ ...near, mirror: { axis: "x" }, offset: { x: 2200, y: 0 } }], mover, { ...farStop, groupId: "other" });
  const coupled = { ...pair, elements: { ...pair.elements, [door.typeId]: slideType } };
  const meeting = partTravelContact(coupled, mover, sweep, 1);
  if (meeting.kind !== "contact-bracket") throw new Error(JSON.stringify(meeting));
  expect(meeting.obstacleId).toBe(bay.id + "#002/" + door.id);
  expect(meeting.clearValue).toBeLessThan(0.5);
  expect(meeting.contactValue).toBeGreaterThan(0.5);
  expect(partTravelContact(coupled, mover, sweep, meeting.clearValue).kind).toBe("clear");
  const ahead = { ...stop, position: { x: door.position.x + 1410, y: door.position.y + 20 } };
  const placed: ModelState = {
    ...model, elements: {
      [door.id]: door, [door.typeId]: slideType, [door.levelId]: model.elements[door.levelId]!,
      [stop.id]: ahead, [stop.typeId]: model.elements[stop.typeId]!,
    }
  };
  const base = { id: asElementId("native"), version: 1, authoredRev: {}, levelId: door.levelId };
  const start = { x: door.position.x + 1800, y: door.position.y - 500 };
  const end = { x: start.x, y: door.position.y + 500 };
  const check = (element: BimElement) => partTravelContact({ ...model, elements: {
    [door.id]: door, [door.typeId]: slideType, [door.levelId]: model.elements[door.levelId]!, [element.id]: element,
  } }, door, sweep, 1);
  // Leaf ends at 900 + 400. The wide beam starts at 1800 - 600, the narrow one at 1800 - 100.
  const beam = { ...base, kind: "beam", start, end, sectionName: "B", depthMm: 400,
    placement: { kind: "line", levelId: door.levelId, start, end, startOffsetMm: 1000, endOffsetMm: 1000,
      lateral: "center", vertical: "top" } } as const;
  expect(check({ ...beam, widthMm: 1200 }).kind).toBe("not-checked");
  expect(check({ ...beam, widthMm: 200 }).kind).toBe("clear");
  expect(check({ ...base, kind: "column", material: "concrete", position: ahead.position, size: { x: 420, y: 420 } }))
    .toMatchObject({ kind: "contact-bracket", obstacleId: base.id });
  expect(check({ ...base, kind: "grid", label: "A", start: door.position, end: ahead.position }).kind).toBe("clear");
  const hit = partTravelContact(placed, door, sweep, 1);
  expect(hit.kind).toBe("contact-bracket");
  if (hit.kind === "contact-bracket") {
    expect(hit.clearValue).toBeLessThan(210 / 400);
    expect(hit.contactValue).toBeGreaterThan(210 / 400);
  }
});

it("treats a pack's physical kind in the swing as an obstacle, read by its fields and not its name", () => {
  const hit = partTravelContact(model, door, sweep, 1);
  if (hit.kind !== "contact-bracket") throw new Error(JSON.stringify(hit));
  // A synthetic mechanical unit standing where the stop is: the kernel knows it only as a physical pack kind.
  const inSwing = {
    id: asElementId("unit-in-swing"), kind: "equipment", version: 0, authoredRev: {}, levelId: stop.levelId,
    position: { x: stop.position.x, y: stop.position.y }, size: { x: 600, y: 600 }, height: 1200,
  } as unknown as BimElement;
  const changed = { ...model, elements: { ...model.elements, [inSwing.id]: inSwing } };
  expect(partTravelContact(changed, door, sweep, hit.clearValue).kind).not.toBe("clear");
});
