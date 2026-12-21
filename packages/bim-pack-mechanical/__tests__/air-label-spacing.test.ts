// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { executeCommand, layoutNote, ONE_LINE_TEXT_MM, sheetProof, type DiagramNode, type Command, type OneLineItem } from "@permitzip/bim-kernel";
import { layoutAirSchematic } from "../src/diagrams/air-schematic";
import { airModel, diagramView, withView } from "./m14-air-fixtures";

beforeAll(() => { installFirstPartyAddOns(); });

test("the source mark and supply port pass sheet proof on a branched duct system", () => {
  let m = withView(airModel(), diagramView("air", "air_schematic", "Supply"));
  const commands: Command[] = [
    { type: "create_sheet", sheetId: "mech", name: "Supply", number: "M-1" },
    { type: "place_viewport", viewportId: "vp", sheetId: "mech", viewId: "air", center: { x: 310, y: 220 } },
  ];
  for (const command of commands) {
    const r = executeCommand(m, command);
    if (!r.ok) throw Error(r.error.message);
    m = r.model;
  }
  expect(sheetProof(m, "mech").findings.filter(f => f.kind === "collision")).toEqual([]);
});

type Label = Extract<OneLineItem, { shape: "text" }>;

test.each([
  ["supply_air", false],
  ["return_air", false],
  ["supply_air", true],
  ["return_air", true],
] as const)("%s separates inline pressure from the next duct (compact %s)", (service, compact) => {
  function node(id: string, role: "source" | "device" | "terminal" | "branch", ...children: DiagramNode[]): DiagramNode {
    return {
      id, role, elementId: null, levelId: null, service, name: id, children,
      labelKind: "equipment", kind: role === "source" ? "unit" : role,
      lines: role === "branch" ? [] : [{ text: id, bold: true }, { text: role === "device" ? "ΔP 0.05 in.w.g." : "150 CFM" }],
      feed: { linkId: null, device: "duct", label: '8"Ø', load: "150 CFM" },
    };
  }
  const source = node("AHU", "source", node("header", "branch",
    node("VD", "device", node("FD", "device", node("T1", "terminal"))),
    node("VD2", "device", node("T2", "terminal"))));
  const result = layoutAirSchematic([source], { compact });
  const labels = result.items.filter((i): i is Label => i.shape === "text");
  const device = labels.find(i => i.nodeId === "VD")!;
  const run = labels.find(i => i.nodeId === "piece:FD")!;
  expect(device.lines.map(l => l.text)).toEqual(["VD", "ΔP 0.05 in.w.g."]);
  expect(run.lines.map(l => l.text).join(" ")).toContain("150 CFM");
  const boxes = labels.map(l => {
    const { height } = layoutNote(l.lines.map(line => ({ runs: [line] })), {
      size: ONE_LINE_TEXT_MM, width: l.widthMm, height: null, lineSpacing: 1,
    });
    return { id: l.nodeId, left: l.at.x, right: l.at.x + l.widthMm, top: l.at.y, bottom: l.at.y - height };
  });
  for (const [i, a] of boxes.entries()) {
    const overlaps = boxes.slice(i + 1).filter(b =>
      a.left < b.right && b.left < a.right && a.top > b.bottom && b.top > a.bottom);
    expect(overlaps.map(b => [a.id, b.id])).toEqual([]);
  }
});
