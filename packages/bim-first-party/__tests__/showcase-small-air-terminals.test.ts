/**
 * @jest-environment node
 *
 * Showcase sheet M-403: an apartment's air terminals from the built-in
 * library (small ceiling diffusers, a sidewall register, a return
 * filter grille, hooded wall caps and a screened intake hood on the facade's
 * outside face), ducted to an ERV that one service link says serves them.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { hvacSystemSchematicGraph, resolveAirTerminalFlow } from "@permitzip/bim-pack-mechanical";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { buildSheetSceneFor, sceneToSvg, sheetProof, validateModel, type BimElement, type PartInstance, type RunSegment } from "@permitzip/bim-kernel";
import {
  SMALL_AIR_TERMINALS,
  SMALL_AIR_TERMINALS_ERV,
  SMALL_AIR_TERMINALS_FACADE,
  SMALL_AIR_TERMINALS_LINK,
  SMALL_AIR_TERMINALS_PLAN,
  SMALL_AIR_TERMINALS_SCHEDULE,
  SMALL_AIR_TERMINALS_SCHEMATIC,
  SMALL_AIR_TERMINALS_SHEET,
} from "../src/seed/showcase-small-air-terminals";

describe("Showcase M-403: small air terminals, exterior wall caps and intake hood", () => {
  const m = createShowcaseDemoModel();
  const get = <T extends BimElement>(id: string): T => {
    const el = m.elements[id];
    if (!el) throw new Error(`missing ${id}`);
    return el as T;
  };
  const segments = (prefix: string) => Object.values(m.elements).filter((el): el is RunSegment => el.kind === "run_segment" && el.id.startsWith(prefix));

  it("places each terminal from its built-in type with its mark, airflow and room", () => {
    for (const t of Object.values(SMALL_AIR_TERMINALS)) {
      const part = get<PartInstance>(t.id);
      expect(part).toMatchObject({ kind: "part", typeId: t.type, mark: t.mark });
      expect(part.values).toMatchObject(t.values);
    }
  });

  it("keeps a directed transfer independent of the ERV", () => {
    const { transferFrom, transferTo } = SMALL_AIR_TERMINALS;
    for (const [part, flowDirection] of [[transferFrom, "out"], [transferTo, "in"]] as const) {
      expect(resolveAirTerminalFlow(m.elements, part.id)).toMatchObject({
        usable: true, connectors: [{ role: "mechanical.transfer_air", flowDirection, flowStatus: "present" }],
      });
      expect(get<PartInstance>(part.id).served?.neck).toBeUndefined();
    }
  });

  it("the caps and hood sit on the facade's outside face, the hood 19 ft from the ERV's exhaust cap", () => {
    for (const t of [SMALL_AIR_TERMINALS.hood, SMALL_AIR_TERMINALS.cap, SMALL_AIR_TERMINALS.dryer]) {
      expect(get<PartInstance>(t.id).host).toMatchObject({ kind: "wall_face", elementId: SMALL_AIR_TERMINALS_FACADE, side: -1 });
      expect(get<PartInstance>(t.id).rotationDeg).toBe(180);
    }
    const x = (id: string) => get<PartInstance>(id).position.x;
    expect(Math.abs(x(SMALL_AIR_TERMINALS.cap.id) - x(SMALL_AIR_TERMINALS.hood.id))).toBeCloseTo(19 * 304.8, 0);
  });

  it("the ducts carry the hood's and terminals' airflow, and the ERV serves the grille, diffuser, cap and hood", () => {
    const oa = segments("m403-oa-hood-");
    expect(oa.length).toBeGreaterThanOrEqual(2);
    expect(oa[0]!.links.start).toEqual({ elementId: SMALL_AIR_TERMINALS.hood.id, port: "outlet" });
    const cap = segments("m403-ea-cap-");
    expect(cap.some((s) => s.links.end?.elementId === SMALL_AIR_TERMINALS.cap.id && s.links.end.port === "inlet")).toBe(true);
    expect(get<PartInstance>(SMALL_AIR_TERMINALS.bath.id).links?.neck).toBeDefined();
    expect(get<PartInstance>(SMALL_AIR_TERMINALS.bedroom.id).links?.neck).toBeDefined();
    const link = m.elements[SMALL_AIR_TERMINALS_LINK];
    expect(link).toMatchObject({ kind: "service_link", source: { elementId: SMALL_AIR_TERMINALS_ERV } });
    expect(get<PartInstance>(SMALL_AIR_TERMINALS.cap.id).served).toEqual({ inlet: SMALL_AIR_TERMINALS_LINK });
    expect(get<PartInstance>(SMALL_AIR_TERMINALS.hood.id).served).toEqual({ outlet: SMALL_AIR_TERMINALS_LINK });
  });

  it("each cap, hood and the register passes its wall through the opening cut for it: no hard clash", () => {
    const engine = new LintEngine();
    engine.build(m);
    const found = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.elementIds.some((id) => id.startsWith("m403-")));
    expect(found.filter((f) => f.rule === "clash-hard").map((f) => f.message)).toEqual([]);
    for (const id of ["m403-wo-1", "m403-wo-2", "m403-wo-3", "m403-wo-4"]) expect(m.elements[id]).toMatchObject({ kind: "opening" });
  });

  it("adds no error to the model", () => {
    const ids = new Set(Object.keys(m.elements).filter((id) => id.startsWith("m403-")));
    expect(ids.size).toBeGreaterThanOrEqual(25);
    const errors = validateModel(m).filter((i) => i.elementIds.some((id) => ids.has(id)));
    expect(errors).toEqual([]);
  });

  it("draws the room exhaust and outdoor air into the ERV, and the supply and exhaust out of it, from one service link", () => {
    const arrows = (elements: typeof m.elements) => {
      const { edges = [] } = hvacSystemSchematicGraph(elements, { systemScope: "ERV-1", showControls: false });
      return edges.map((e) => [e.fromNodeId, e.toNodeId].join(" > ")).sort();
    };
    // Physical routes take precedence. Also prove the service link alone gives the same directions.
    const ends = arrows(m.elements);
    const unrouted = Object.fromEntries(Object.entries(m.elements).filter(([, e]) => e.kind !== "run_segment" && e.kind !== "run_fitting"));
    expect(arrows(unrouted)).toEqual(ends);
    const { bath, bedroom, cap, hood } = SMALL_AIR_TERMINALS;
    expect(ends).toEqual([`${bath.id} > ${SMALL_AIR_TERMINALS_ERV}`, `${SMALL_AIR_TERMINALS_ERV} > ${bedroom.id}`, `${SMALL_AIR_TERMINALS_ERV} > ${cap.id}`, `${hood.id} > ${SMALL_AIR_TERMINALS_ERV}`].sort());
  });

  it("uses the same airflow units on the plan and in the schedule after a units change", () => {
    const metric = { ...m, settings: { ...m.settings, unitSystem: "metric" as const } };
    const svg = sceneToSvg(buildSheetSceneFor(metric, SMALL_AIR_TERMINALS_SHEET, { projectName: "Showcase" }));
    expect(svg).not.toContain("CFM");
    expect(svg).not.toContain("GRAND TOTAL");
    expect(svg).toMatch(/Reconcile\s+both\s+paths\s+before\s+sizing/);
    expect(svg).toMatch(/To\s+outdoors/);
    expect(svg).toContain("L/S");
    expect(svg).toMatch(/EA\s·\s47\sL\/s/);
    expect(svg.match(/212 L\/s/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sheetProof(metric, SMALL_AIR_TERMINALS_SHEET).findings).toEqual([]);
  });

  it("M-403 prints the plan, the tags and the air device schedule; the terminals stay off the building sheets", () => {
    expect(m.elements[SMALL_AIR_TERMINALS_SHEET]).toMatchObject({ kind: "sheet", number: "M-403" });
    for (const view of [SMALL_AIR_TERMINALS_PLAN, SMALL_AIR_TERMINALS_SCHEDULE, SMALL_AIR_TERMINALS_SCHEMATIC]) {
      expect(Object.values(m.elements).some((el) => el.kind === "viewport" && (el as { sheetId?: string }).sheetId === SMALL_AIR_TERMINALS_SHEET && (el as { viewId?: string }).viewId === view)).toBe(true);
    }
    const print = (id: string) => sceneToSvg(buildSheetSceneFor(m, id, { projectName: "Showcase" }));
    const sheet = print(SMALL_AIR_TERMINALS_SHEET);
    expect(sheet).toContain("SMALL AIR TERMINALS");
    expect(sheet).toContain("TG-1");
    expect(sheet).toContain("TG-2");
    expect(sheet).toMatch(/Count\s+TG-1\s+and\s+TG-2\s+once/);
    expect(segments("m403-ta-").map((segment) => segment.flow)).toEqual([50, 50, 50]);
    for (const text of ["WC-1", "IH-1", "SR-1", "RG-1", "Exterior wall cap, hooded", "Exterior intake hood", "Return filter grille", "450"]) expect(sheet).toContain(text);
    // The building's plan, air device schedule and schematics leave the demo out.
    for (const building of ["sheet-m101", "sheet-m201", "sheet-m202"]) {
      const printed = print(building);
      for (const text of ["IH-1", "ERV-1", "M-403", "Exterior wall cap"]) expect(printed).not.toContain(text);
    }
  });
});
