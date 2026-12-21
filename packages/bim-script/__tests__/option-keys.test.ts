/** @jest-environment node */
import { building, equipment, routes, units, type ScriptContext } from "../src";
import { ScriptRunError } from "../src/context";
import { assertKnownOptions, knownOptionKeys } from "../src/option-keys";

const dummyCtx = { edit: jest.fn() } as unknown as ScriptContext;

describe("shared assertKnownOptions across script-kit authoring helpers", () => {
  it("refuses misspelled options on building.wall, building.door, building.window, equipment.place, and routes.along", () => {
    expect(() =>
      building.wall(dummyCtx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(10), y: units.ft(0) }, heigth: units.ft(10) } as unknown as Parameters<typeof building.wall>[1]),
    ).toThrow(/Unknown wall option "heigth"/);

    expect(() =>
      building.door(dummyCtx, { wall: "w1", along: units.ft(4), widht: units.ft(3) } as unknown as Parameters<typeof building.door>[1]),
    ).toThrow(/Unknown door option "widht"/);

    expect(() =>
      building.window(dummyCtx, { wall: "w1", along: units.ft(4), silll: units.ft(3) } as unknown as Parameters<typeof building.window>[1]),
    ).toThrow(/Unknown window option "silll"/);

    expect(() =>
      equipment.place(dummyCtx, { level: "L1", type: "t1", at: { x: units.ft(1), y: units.ft(1) }, rotDeg: 90 } as unknown as Parameters<typeof equipment.place>[1]),
    ).toThrow(/Unknown equipment\.place option "rotDeg"/);

    expect(() =>
      routes.along(dummyCtx, {
        level: "L1", domain: "duct", size: routes.round(units.in(10)),
        system: { id: "sa", kind: "supply_air" },
        points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(10), y: units.ft(0) }],
        slop: { rise: units.in(0.25), per: units.ft(1) },
      } as unknown as Parameters<typeof routes.along>[1]),
    ).toThrow(/Unknown routes\.along option "slop"/);
  });
});

describe("unknown options name the closest real one", () => {
  const door = (spec: Record<string, unknown>) => () => building.door(dummyCtx, spec as unknown as Parameters<typeof building.door>[1]);

  it("says which option a typo most likely meant", () => {
    expect(door({ wall: "w1", along: units.ft(4), widht: units.ft(3) })).toThrow(/Unknown door option "widht" \(did you mean "width"\?\)/);
    expect(door({ wall: "w1", along: units.ft(4), FireRating: "20 min" })).toThrow(/"FireRating" \(did you mean "fireRating"\?\)/);
  });

  it("names no option when nothing is close, and still lists every option", () => {
    expect(door({ wall: "w1", along: units.ft(4), colour: "red" })).toThrow(/Unknown door option "colour"\. Use wall, along, width/);
  });

  it("doesn't guess from a short key that shares no letters with an option", () => {
    const moveRiser = knownOptionKeys<{ riser: string; by: string }>({ riser: true, by: true });
    expect(() => assertKnownOptions({ riser: "r1", at: "x" } as object, moveRiser, "moveRiser")).toThrow(/^Unknown moveRiser option "at"\. Use riser, by\.$/);
  });

  it("throws the kit's script error, so the run reports the script line", () => {
    expect(door({ wall: "w1", along: units.ft(4), widht: units.ft(3) })).toThrow(ScriptRunError);
  });

  it("leaves an option set to undefined alone", () => {
    expect(() => assertKnownOptions({ wall: "w1", widht: undefined }, knownOptionKeys<{ wall: string }>({ wall: true }), "door")).not.toThrow();
  });
});

describe("checking option names does not evaluate a script's properties", () => {
  const keys = knownOptionKeys<{ width?: number }>({ width: true });

  it("does not read known values before the helper uses them", () => {
    const read = jest.fn(() => 5);
    const spec = { get width() { return read(); } };
    assertKnownOptions(spec, keys, "door");
    expect(read).not.toHaveBeenCalled();
  });

  it("reports a misspelled accessor without invoking it", () => {
    const spec = { get widht() { throw new Error("unexpected read"); } };
    expect(() => assertKnownOptions(spec, keys, "door")).toThrow(/Unknown door option "widht" .*"width"/);
  });

  it("quotes multiple misspellings while keeping the refusal on a single line", () => {
    const invalid = { 'wi"dth': 5, "width\nnext": null, spare: undefined };
    expect(() => assertKnownOptions(invalid, keys, "door")).toThrow(
      String.raw`Unknown door options "wi\"dth" (did you mean "width"?), "width\nnext". Use width.`,
    );
  });
});
