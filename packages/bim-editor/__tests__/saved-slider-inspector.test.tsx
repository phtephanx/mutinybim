import { act, fireEvent, render, screen } from "@testing-library/react";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { defineScript, runScript, sliceModel, workcells } from "@permitzip/bim-script";
import { SavedSliderCard } from "../src/editor/inspector/SavedSliderCard";

const child = "showcase-slider-shuttle";
const post = "showcase-slider-post";

async function read(model: ModelState) {
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    async run(ctx) {
      const result = await workcells.checkSavedSlide(ctx, child);
      const answer = result.check?.answer;
      if (!answer) throw Error("Expected an aligned saved slider");
      ctx.report("travel", { state: answer.state, first: answer.firstContactMm, contacts: answer.contacts });
    },
  });
  const out = await runScript(script, { slice: sliceModel(model, { all: true }), values: {}, scriptHash: "sha256:g440" });
  expect(out).toMatchObject({ kind: "edits", steps: 0 });
  return out.report?.[0]?.value;
}

test("G-440 withdraws a stale answer and agrees with the script after reloading a moved post", async () => {
  const before = createShowcaseDemoModel();
  const part = before.elements[child];
  if (part?.kind !== "part") throw Error("Missing G-440 shuttle");
  const { rerender } = render(<SavedSliderCard model={before} part={part} />);
  const check = async () => {
    // The click starts a lazy import. Flush its React update before querying the receipt.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Check travel" }));
      await import("@permitzip/bim-moves");
    });
  };
  await check();
  expect(await screen.findByText("Not proven")).toBeTruthy();
  expect(await read(before)).toEqual({ state: "not-proven", first: null, contacts: [] });
  const edit = executeCommand(before, { type: "move_elements", ids: [post], delta: { x: 0, y: -450 } });
  if (!edit.ok) throw Error(edit.error.message);
  const after: ModelState = JSON.parse(JSON.stringify(edit.model));
  const saved = after.elements[child];
  if (saved?.kind !== "part") throw Error("Missing saved shuttle");
  rerender(<SavedSliderCard model={after} part={saved} />);
  expect(screen.queryByText("Not proven")).toBeNull();
  expect(screen.getByText("Not checked for this revision.")).toBeTruthy();
  await check();
  expect(await screen.findByText("Blocked")).toBeTruthy();
  expect(screen.getByText(/POST-1: 1,140 mm to 1,660 mm/)).toBeTruthy();
  expect(screen.getByText("First contact is not known.")).toBeTruthy();
  expect(await read(after)).toEqual({ state: "blocked", first: null,
    contacts: [{ obstacleId: post, enterMm: 1140, exitMm: 1660 }] });
  rerender(<SavedSliderCard model={null} part={saved} />);
  expect(screen.queryByText("Blocked")).toBeNull();
  expect(screen.getByText(/Wait for the full saved model/)).toBeTruthy();
}, 60000);
