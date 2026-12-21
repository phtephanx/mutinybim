/**
 * @jest-environment node
 *
 * Each TypeScript port is trusted only because its complete reachable graph equals TLC's, for every configuration in
 * formal/openings/<ID>/. Counts first (from cases.json), then the gate: byte-identical canonical JSON against TLC's
 * committed graphs and a receipt bound to the current bytes of the TLA+ modules that opening reads.
 *
 * The gate is mandatory for every opening: without TLC's graphs this file fails. STR-1's graphs come from the P8 round;
 * MOR-1's, STA-1's and CLS-1's from the step 2 run (TLC 2.19, Colab CPU, 4 Dec 2026, 17 configurations); MAG-1's
 * from the step 3 run (TLC 2.19, Colab CPU, 6 Dec 2026, 6 configurations). An opening added later may wait on its TLC run
 * only while MAY_BE_PENDING names it: then graph/PENDING-TLC.md stands alone in its folder, its byte-for-byte gate is
 * NOT checked, and the output lists it as a todo. Remove the id in the change that commits its graphs.
 *
 * A TLC graph over GRAPH_FILE_LIMIT_BYTES is not committed as a file (MAG-1's are 1.3 to 6.4 MB): the receipt pins
 * it by the SHA-256 of TLC's canonical JSON, and the explorer's canonical JSON must hash the same, so the bytes
 * compared are the same bytes. A graph under the limit must be committed as a file. Where the receipt pins TLC's
 * repeated-edge list (receipts since step 3), the explorer's list must hash the same too.
 *
 * Counts alone are not evidence: the last blocks show wrong ports whose counts all match and which only the graph
 * comparison rejects.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GRAPH_FILE_LIMIT_BYTES as JS_GRAPH_FILE_LIMIT_BYTES } from "../scripts/tlc-graph.mjs";
import { canonicalFromExploration, explore, GRAPH_FILE_LIMIT_BYTES, MODEL_IDS, OPENING_MODELS, serializeGraph, type ModelConstants, type ModelId, type OpeningModel, type Spec, type State } from "../src";
import { FORMAL, graphFile, graphFilesPresent, loadCases, loadReceipt, moduleClosure, openingDir, pendingFile, type CaseRow } from "./helpers/formal";

/** The openings allowed to wait on TLC: none now. STR-1 never is. */
const MAY_BE_PENDING: readonly ModelId[] = [];

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

interface Opening {
  readonly id: ModelId;
  readonly model: OpeningModel;
  readonly dir: string;
  readonly cases: readonly CaseRow[];
  readonly pending: boolean;
}
const OPENINGS: readonly Opening[] = MODEL_IDS.map((id) => {
  const dir = openingDir(id);
  return { id, model: OPENING_MODELS[id], dir, cases: loadCases(dir), pending: existsSync(pendingFile(dir)) };
});
const GATED = OPENINGS.filter((o) => !o.pending);

function constantsOf(o: Opening, c: CaseRow): ModelConstants {
  expect([c.id, Object.keys(c.cfg.constants).sort()]).toEqual([c.id, Object.keys(o.model.design).sort()]);
  return c.cfg.constants;
}

/** The complete graph, no checks: what TLC dumps with INIT Init / NEXT Next. */
const completeGraph = (o: Opening, k: ModelConstants) => explore(o.model.spec(k, { invariants: [], properties: [] }));
const graphSha = (spec: Spec<State>) => sha(serializeGraph(canonicalFromExploration(explore(spec)).graph));

function summarize(x: ReturnType<typeof completeGraph>) {
  const { graph, occurrences, repeated } = canonicalFromExploration(x);
  const json = serializeGraph(graph);
  return Object.freeze({
    generated: x.generated, states: x.distinct, edges: graph.edges.length, depth: x.depth, occurrences,
    bytes: Buffer.byteLength(json), sha256: sha(json),
    repeatedEdges: repeated.length, repeatedSha256: sha(JSON.stringify(repeated)),
  });
}

// Only MAG-1 has multi-megabyte graphs. Share its completed scalar results
// across this file's checks, never the exploration, serialized bytes or a failed attempt.
const magSummaries = new Map<CaseRow, ReturnType<typeof summarize>>();
function original(o: Opening, c: CaseRow, k: ModelConstants) {
  if (o.id !== "MAG-1") return summarize(completeGraph(o, k));
  const cached = magSummaries.get(c);
  if (cached) return cached;
  const result = summarize(completeGraph(o, k));
  magSummaries.set(c, result);
  return result;
}

/** TLC's graph for a case as its receipt pins it (the receipt test holds a committed file to the same hash). */
const tlcEntry = (o: Opening, short: string) => {
  const g = loadReceipt(o.dir)?.graphs.find((k) => k.id === short);
  if (!g) throw new Error(`${o.id}/${short}: no graph in TLC's receipt`);
  return g;
};
const tlcSha = (o: Opening, short: string) => tlcEntry(o, short).sha256;

describe("every opening in formal/openings/ is ported, and every port has its folder", () => {
  it("the folders and the models table name the same openings", () => {
    const folders = MODEL_IDS.filter((id) => existsSync(join(openingDir(id), "cases.json")));
    expect(folders).toEqual([...MODEL_IDS]);
  });

  it("only listed openings wait on TLC, and every listed one still does (STR-1 never)", () => {
    expect(OPENINGS.filter((o) => o.pending).map((o) => o.id)).toEqual([...MAY_BE_PENDING]);
    expect(MAY_BE_PENDING).not.toContain("STR-1");
  });

  it("the graph file limit is one number in both canonical-graph twins", () => {
    expect([GRAPH_FILE_LIMIT_BYTES, JS_GRAPH_FILE_LIMIT_BYTES]).toEqual([512 * 1024, 512 * 1024]);
  });
});

describe.each(OPENINGS)("$id complete graphs: TypeScript explorer against cases.json", (o) => {
  it.each(o.cases.map((c) => [c.short, c] as const))("%s: generated, distinct and labelled edges match cases.json", (_, c) => {
    const x = original(o, c, constantsOf(o, c));
    expect({ generated: x.generated, states: x.states, edges: x.edges }).toEqual(c.completeGraph);
    // TLC's "generated" counts the initial state plus every successor produced, as the explorer does.
    expect(x.occurrences + 1).toBe(x.generated);
  });
});

it("STR-1 design: 969 states generated, 188 distinct, 968 labelled edges, depth 11", () => {
  const o = OPENINGS.find((k) => k.id === "STR-1")!;
  const x = completeGraph(o, constantsOf(o, o.cases.find((c) => c.short === "design")!));
  expect([x.complete, x.generated, x.distinct, canonicalFromExploration(x).graph.edges.length, x.depth]).toEqual([true, 969, 188, 968, 11]);
});

// A plain loop, not describe.each: with nothing pending there is nothing to describe, and jest refuses an empty table.
for (const o of OPENINGS.filter((k) => k.pending)) {
  describe(`${o.id}: TLC's graphs are PENDING`, () => {
    it("PENDING-TLC.md stands alone: no TLC graph, receipt or log sits beside it", () => {
      expect([graphFilesPresent(o.dir), loadReceipt(o.dir), existsSync(join(o.dir, "proof"))]).toEqual([[], null, false]);
      expect(readFileSync(pendingFile(o.dir), "utf8")).toContain("TLC graphs pending");
    });
    it.todo(`${o.id}: the explorer's canonical graph is byte-identical to TLC's for every case (waits on the TLC run)`);
  });
}

describe.each(GATED)("$id complete graphs: TLC's committed graphs (mandatory gate)", (o) => {
  const present = graphFilesPresent(o.dir);

  it("requires independent TLC evidence: TLC's graphs and receipt are committed, and no PENDING-TLC.md", () => {
    expect([existsSync(pendingFile(o.dir)), loadReceipt(o.dir) !== null]).toEqual([false, true]);
  });

  it("each case's graph is a committed file exactly when the receipt names one, and no other file is there", () => {
    const named = o.cases.filter((c) => tlcEntry(o, c.short).file !== null);
    expect(present).toEqual(named.map((c) => `${c.short}.graph.json`).sort());
    for (const c of named) expect([c.short, tlcEntry(o, c.short).file]).toEqual([c.short, `graph/${c.short}.graph.json`]);
  });

  it.each(o.cases.map((c) => [c.short, c] as const))("%s: the explorer's canonical graph is byte-identical to TLC's (file, or pinned hash over the limit)", (_, c) => {
    const ours = original(o, c, constantsOf(o, c));
    const tlc = tlcEntry(o, c.short);
    if (tlc.file !== null) expect(ours.sha256).toBe(sha(readFileSync(graphFile(c.short, o.dir))));
    // A graph under the limit can't hide behind its hash: it must be a file.
    else expect([ours.bytes > GRAPH_FILE_LIMIT_BYTES, tlc.bytes]).toEqual([true, ours.bytes]);
    expect(ours.sha256).toBe(tlc.sha256);
    if (tlc.repeatedSha256 !== undefined) expect([tlc.repeatedEdges, tlc.repeatedSha256]).toEqual([ours.repeatedEdges, ours.repeatedSha256]);
    else expect(ours.repeatedEdges).toBe(0);
  });

  it("the receipt is TLC 2.19 from the pinned jar, bound to today's bytes of the modules this opening reads, its cases and configs, every result matched", () => {
    const r = loadReceipt(o.dir);
    expect(r).not.toBeNull();
    expect(r!.tool).toMatch(/^2\.19 of 08 August 2024 \(rev: 5a47802\)/);
    expect(r!.jarSha256).toBe("936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88");
    // The modules the opening's module EXTENDS or INSTANCEs, at any depth. Modules added later for other openings are
    // not this opening's evidence, so the receipt need not name them; every module it reads must be named, with
    // today's bytes.
    const closure = moduleClosure(o.model.module);
    expect(closure).toContain(`${o.model.module}.tla`);
    for (const f of closure) expect([f, r!.moduleSha256[f]]).toEqual([f, sha(readFileSync(join(FORMAL, "parts", f)))]);
    expect(r!.casesSha256).toBe(sha(readFileSync(join(o.dir, "cases.json"))));
    expect(r!.cases.map((k) => k.id)).toEqual(o.cases.map((c) => c.short));
    for (const c of o.cases) expect([c.short, r!.cases.find((k) => k.id === c.short)?.configSha256]).toEqual([c.short, sha(readFileSync(join(o.dir, c.config)))]);
    expect([r!.allExpectedResultsMatched, r!.allGraphsAgree, r!.graphs.length]).toEqual([true, true, o.cases.length]);
    for (const g of r!.graphs) if (g.file !== null) expect([g.id, g.sha256]).toEqual([g.id, sha(readFileSync(join(o.dir, g.file)))]);
  });

  it("TLC's depth and counts for every graph equal the explorer's", () => {
    const r = loadReceipt(o.dir)!;
    for (const c of o.cases) {
      const x = original(o, c, constantsOf(o, c));
      const g = r.graphs.find((k) => k.id === c.short);
      expect([c.short, g?.depth, g?.generated, g?.states, g?.edges]).toEqual([c.short, x.depth, x.generated, x.states, x.edges]);
    }
  });
});

it("STR-1's receipt reads exactly the four STR-1 modules", () => {
  expect(moduleClosure("STR1Opening")).toEqual(["Panel.tla", "STR1Opening.tla", "Strike.tla", "Supply.tla"]);
});

it("MAG-1's receipt reads Supply, Panel, the four step 3 parts and its own wiring", () => {
  expect(moduleClosure("MAG1Opening")).toEqual(["FireAlarmRelay.tla", "MAG1Opening.tla", "MagLock.tla", "Panel.tla", "RexSensor.tla", "Supply.tla", "TimedExitButton.tla"]);
});

it("each step 2 opening reads Supply, Panel, PowerTransfer, ElectrifiedMortise and its own wiring", () => {
  for (const m of ["MOR1Opening", "STA1Opening", "CLS1Opening"]) {
    expect(moduleClosure(m)).toEqual(["ElectrifiedMortise.tla", `${m}.tla`, "Panel.tla", "PowerTransfer.tla", "Supply.tla"].sort());
  }
});

const relabel = (spec: Spec<State>, rename: Readonly<Record<string, string>>): Spec<State> => ({
  ...spec,
  actions: spec.actions.map((a) => ({ name: rename[a.name] ?? a.name, next: (s: State) => a.next(s) })),
});

/** HonourExit made to reset the strike timer to ExitUnlock even when a longer one runs. */
const dropsLongerTimer = (o: Opening, k: ModelConstants): Spec<State> => {
  const spec = o.model.spec(k, { invariants: [], properties: [] });
  return { ...spec, actions: spec.actions.map((a) => (a.name === "HonourExit" ? { name: a.name, next: (s: State) => a.next(s).map((t) => ({ ...t, strikeLeft: k.ExitUnlock as number })) } : a)) };
};

describe.each(GATED)("$id: the gate rejects wrong ports whose counts all match", (o) => {
  it.each(o.cases.map((c) => [c.short, c] as const))("%s: FireOn and FireOff named the other way round keep every count but not TLC's graph", (_, c) => {
    const k = constantsOf(o, c);
    const wrong = relabel(o.model.spec(k, { invariants: [], properties: [] }), { FireOn: "FireOff", FireOff: "FireOn" });
    const x = summarize(explore(wrong));
    expect({ generated: x.generated, states: x.states, edges: x.edges, depth: x.depth }).toEqual({
      ...c.completeGraph,
      depth: original(o, c, k).depth,
    });
    expect(x.sha256).not.toBe(tlcSha(o, c.short));
  });
});

describe("a HonourExit that drops a longer strike timer: only an unequal-timer case tells it apart", () => {
  // MOR-1, STA-1 and CLS-1 share the controller helper (src/models/common.ts), so MOR-1's and STA-1's unequal-timer
  // graphs pin it for all three.
  it.each([["STR-1", 1545, 296], ["MOR-1", 1545, 296], ["STA-1", 1641, 312]] as const)("%s: every 4/2/4 graph passes it; only TLC's unequal-timer graph rejects it (%i/%i)", (id, generated, distinct) => {
    const o = OPENINGS.find((k) => k.id === id)!;
    const rejectedBy = o.cases.filter((c) => graphSha(dropsLongerTimer(o, constantsOf(o, c))) !== tlcSha(o, c.short)).map((c) => c.short);
    expect(rejectedBy).toEqual(["unequal-timers"]);
    const x = explore(dropsLongerTimer(o, constantsOf(o, o.cases.find((c) => c.short === "unequal-timers")!)));
    expect([x.generated, x.distinct]).toEqual([generated, distinct]);
  });

  it("CLS-1: no committed graph rejects it (its design sends no exit request, and its fault cases run 4/2/4)", () => {
    const o = OPENINGS.find((k) => k.id === "CLS-1")!;
    expect(o.cases.filter((c) => graphSha(dropsLongerTimer(o, constantsOf(o, c))) !== tlcSha(o, c.short))).toEqual([]);
  });
});
