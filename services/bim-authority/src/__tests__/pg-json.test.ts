/** @jest-environment node */
import { toJson } from "../pg-json";

test("JSONB writes use the serialized form without mutating the source", () => {
  const value = { date: new Date(0), skipped: undefined, list: [undefined, { count: 0 }], label: { toJSON: () => "kept" } };
  expect(toJson(value)).toEqual({ date: "1970-01-01T00:00:00.000Z", list: [null, { count: 0 }], label: "kept" });
  expect(value.list[0]).toBeUndefined();
  expect(() => toJson({ count: 1n })).toThrow(TypeError);
});
