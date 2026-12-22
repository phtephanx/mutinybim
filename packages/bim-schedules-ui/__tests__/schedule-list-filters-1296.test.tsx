/**
 * @jest-environment jsdom
 *
 * The builder's "is one of" and "is not one of" conditions (#1296): one value
 * per line, so a value may hold a comma, and what was typed survives a change
 * of condition.
 */
import { fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { MutinyThemeProvider } from "@permitzip/bim-ui";
import type { ReactElement } from "react";
import type { ScheduleDefinitionV2, ScheduleFilter } from "../src/contracts";
import { ScheduleBuilder } from "../src/ScheduleBuilder";
import { ScheduleColumnsSheet } from "../src/ScheduleColumnsSheet";
import { createMockCatalog, createMockFormulaEngine, createMockLibraryProvider } from "../src/mock/catalog";

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MutinyThemeProvider });
const catalog = createMockCatalog();
const classId = catalog.classes()[0]?.id ?? "";

function definition(filters: readonly ScheduleFilter[]): ScheduleDefinitionV2 {
  return {
    name: "Stacks", source: { kind: "classes", classes: [classId], includeSubclasses: true },
    columns: [{ id: "mark", kind: "field", path: "mark" }],
    filters, sort: [], groups: [], grandTotals: false, itemize: true,
    presentation: { kind: "list" }, display: { textSizeMm: 2.5, emptyText: "" },
  };
}

function openBuilder(filters: readonly ScheduleFilter[]) {
  const onSave = jest.fn<undefined, [ScheduleDefinitionV2]>();
  render(<ScheduleBuilder open onOpenChange={() => undefined} catalog={catalog} formulaEngine={createMockFormulaEngine()} library={createMockLibraryProvider()} initial={definition(filters)} onSave={onSave} />);
  return onSave;
}
const values = () => screen.getByRole("textbox", { name: "Values, one per line" });
const saveButton = () => screen.getByRole("button", { name: "Save schedule" });

it("turns one value into a list, takes one value per line and saves them tidied", async () => {
  const onSave = openBuilder([{ path: "mark", op: "equals", value: "B-01" }]);
  fireEvent.change(screen.getByRole("combobox", { name: "Condition" }), { target: { value: "in" } });
  expect(values()).toHaveValue("B-01");
  fireEvent.change(values(), { target: { value: "B-01\n B-02 \n\nKitchen, Bath\nB-02\n" } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(onSave.mock.calls[0]?.[0].filters).toEqual([{ path: "mark", op: "in", value: ["B-01", "B-02", "Kitchen, Bath"] }]);
});

it("won't save an empty list, and says which filter needs a value", () => {
  openBuilder([{ path: "mark", op: "present" }, { path: "mark", op: "not_in", value: ["B-01"] }]);
  expect(saveButton()).toBeEnabled();
  fireEvent.change(values(), { target: { value: " \n" } });
  expect(screen.getByText("Give filter 2 at least one value.")).toBeInTheDocument();
  expect(saveButton()).toBeDisabled();
});

it("blocks overlong lists and values before saving", () => {
  openBuilder([{ path: "mark", op: "in", value: ["0"] }]);
  fireEvent.change(values(), { target: { value: Array.from({ length: 101 }, (_, i) => String(i)).join("\n") } });
  expect(screen.getByText("Use at most 100 values in filter 1.")).toBeInTheDocument();
  expect(saveButton()).toBeDisabled();
  fireEvent.change(values(), { target: { value: "x".repeat(121) } });
  expect(saveButton()).toBeDisabled();
  fireEvent.change(values(), { target: { value: "0" } });
  expect(saveButton()).toBeEnabled();
});

it("going back to one value keeps the first of the list", async () => {
  const onSave = openBuilder([{ path: "mark", op: "in", value: ["B-01", "B-02"] }]);
  fireEvent.change(screen.getByRole("combobox", { name: "Condition" }), { target: { value: "not_equals" } });
  expect(screen.getByRole("textbox", { name: "Value" })).toHaveValue("B-01");
  fireEvent.click(saveButton());
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(onSave.mock.calls[0]?.[0].filters).toEqual([{ path: "mark", op: "not_equals", value: "B-01" }]);
});

it("the column sheet reads a list filter in words", () => {
  render(<ScheduleColumnsSheet open onOpenChange={() => undefined} definition={definition([{ path: "mark", op: "not_in", value: ["B-01", "B-02", "Kitchen, Bath"] }])} fields={[]} onStep={() => null} />);
  expect(screen.getByRole("list", { name: "Rows shown only where" })).toHaveTextContent('mark is not one of B-01, B-02, "Kitchen, Bath"');
});
