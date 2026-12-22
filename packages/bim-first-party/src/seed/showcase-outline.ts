import { orderOutlineSheets, type StarterOutline } from "./starter-outline";
import { SHOWCASE_OUTLINE_ROWS } from "./showcase-outline.generated";

/**
 * The outline of `createShowcaseDemoModel()`, read without building it.
 * The full build takes several seconds and grows with every Showcase sheet,
 * so a host never pays it to draw a starter card. The rows are generated
 * from the real build (`npm run showcase:outline`), and
 * `__tests__/showcase-outline.test.ts` fails when they no longer match it.
 */
export const SHOWCASE_OUTLINE: StarterOutline = {
  levels: SHOWCASE_OUTLINE_ROWS.levels.map(([name, datum]) => ({ name, datum })),
  sheets: orderOutlineSheets(SHOWCASE_OUTLINE_ROWS.sheets.map(([number, title]) => ({ number, title }))),
  pins: SHOWCASE_OUTLINE_ROWS.pins.map(([id, version]) => ({ id, version })),
};
