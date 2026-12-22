/** @jest-environment node */
import { detailComponent, layoutOneLine, type OneLineSpec } from "@permitzip/bim-kernel";

const circuit: OneLineSpec = {
  roots: [{
    id: "supply", name: "T-1", kind: "transformer",
    children: [{
      id: "upstream", name: "DS-1", kind: "fused_disconnect",
      children: [{ id: "end", name: "DS-2", kind: "fused_disconnect" }],
    }],
  }],
};

it.each(["vertical", "horizontal"] as const)("stops at the last fuse and keeps the connected switch intact (%s)", (orientation) => {
  const { items } = layoutOneLine(circuit, { orientation });
  const symbol = (id: string) => {
    const item = items.find((i) => i.shape === "component" && i.nodeId === id);
    if (item?.shape !== "component") throw new Error(`Missing switch ${id}`);
    const component = detailComponent(item.symbolId);
    if (!component) throw new Error(`Unknown symbol ${item.symbolId}`);
    return component;
  };
  const upstream = symbol("upstream");
  const end = symbol("end");
  const tail = { k: "line", pts: [[0.5, 0], [0.5, 0.12]], pen: "medium" };
  expect(upstream.id).toBe("elec_disconnect_fused");
  expect(end.prims).not.toContainEqual(tail);
  expect(upstream.prims).toEqual([tail, ...end.prims]);
  expect(end.terminals?.line).toEqual(upstream.terminals?.line);
});
