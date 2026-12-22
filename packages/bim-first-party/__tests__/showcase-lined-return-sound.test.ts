// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-405: two lined return elbows drawn over a ceiling. The sheet's band table
 * and note print the live duct sound calcs, read from the ducts on the sheet.
 * Expected attenuations are worked by hand from the published tables.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof, straightPiece } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { LINED_RETURN_NOTE, LINED_RETURN_SHEET, LINED_RETURN_SYSTEMS, linedReturnSound } from "../src/seed/showcase-lined-return-sound";

describe("Showcase M-405 lined return elbows", () => {
  const model = createShowcaseDemoModel("showcase-lined-return-sound");
  const { elbow, noise, talk } = linedReturnSound(model);
  const text = JSON.stringify(model.elements[LINED_RETURN_NOTE]);

  it("reads an 18 x 18 clear riser, elbow and level leg from the ducts drawn", () => {
    const feet = ["m405-a-s1", "m405-a-s2"].reduce((sum, id) => {
      const seg = model.elements[id];
      if (seg?.kind !== "run_segment") throw new Error(`no ${id}`);
      return sum + straightPiece(model.elements, seg).lengthMm / 304.8;
    }, 0);
    // 1.5 ft up and 4 ft over. Table C-34, 18 x 18: 1.26 dB/ft at 500 Hz and 3.45 at 1000 Hz; Table C-33: 0.1; Table C-37, 11 to 20 in.: 3 and 4 dB.
    expect(feet).toBeCloseTo(5.5, 2);
    expect(elbow.path?.attenuationDb[3]).toBeCloseTo(5.5 * (1.26 + 0.1) + 3, 1);
    expect(elbow.path?.attenuationDb[4]).toBeCloseTo(5.5 * (3.45 + 0.1) + 4, 1);
    expect(elbow.path?.attenuationDb[7]).toBeNull();
  });

  it("prints the live numbers, the withheld bands and what the result is not", () => {
    expect(noise.room?.text).toBe("NC-41");
    expect(noise.room?.target?.verdict).toBe("met");
    expect(talk.levelDifferenceDb.slice(0, 3)).toEqual([null, null, null]);
    for (const words of [`Office A is at ${noise.room?.text}`, `at most ${noise.room?.dbaAtMost} dBA`, `differ by ${talk.speechDifferenceDb} dB`, "not an STC", "not a measurement or a rating", "made up"]) expect(text).toContain(words);
    const svg = sceneToSvg(buildSheetSceneFor(model, LINED_RETURN_SHEET, { projectName: "Showcase" }));
    for (const v of elbow.path?.attenuationDb ?? []) if (v !== null) expect(svg).toContain(`>${v.toFixed(1)}<`);
    expect(svg).toContain(">–<");
  });

  it("proofs clean and stays out of the building's air schematics", () => {
    const { counts } = sheetProof(model, LINED_RETURN_SHEET, { projectName: "Showcase" });
    expect(Object.values(counts).every((n) => n === 0)).toBe(true);
    for (const id of ["view-diag-air", "view-diag-hvac-system"]) {
      const view = model.elements[id];
      expect(view?.kind === "view" && view.props?.diagram?.hints?.hidden).toEqual(expect.arrayContaining([...LINED_RETURN_SYSTEMS]));
    }
  });
});
