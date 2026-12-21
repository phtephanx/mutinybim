/**
 * @jest-environment node
 */
import * as THREE from "three";
import { mutinyDarkTheme, mutinyDefaultTheme } from "../../bim-ui/src";
import { HighlightLook, OUTLINE_INK, TEXT_INK, colorContrast, inkOver } from "../src/adaptive-ink";
import { DEFAULT_VIEWER_COLORS, ViewerPalette } from "../src/viewer-colors";

const hex = (c: THREE.Color) => `#${c.getHexString()}`;

describe("3D view colors come from the theme", () => {
  it("draws selection, group selection, hover, edges, backgrounds and axes in the colors it is given", () => {
    const palette = new ViewerPalette({ background: "#f2f3f4", planBackground: "#ffffff", selection: "#d7e620", selectionOutline: "#5c6b00", hover: "#2f5fbf", edges: "#182126", provisional: "#e3a33a", axisX: "#c8402f", axisY: "#3e8a3a", axisZ: "#2f5fbf" });
    expect(hex(palette.background)).toBe("#f2f3f4");
    expect(hex(palette.planBackground)).toBe("#ffffff");
    expect(hex(palette.selected.color)).toBe("#d7e620");
    expect(hex(palette.groupSelected.color)).toBe("#d7e620");
    expect(hex(palette.pickHighlight)).toBe("#d7e620");
    expect(hex(palette.hover.color)).toBe("#2f5fbf");
    expect(hex(palette.edge.color)).toBe("#182126");
    expect(hex(palette.selectedEdge.color)).toBe("#5c6b00");
    expect(palette.selectedEdge.transparent).toBe(false);
    expect(palette.css("selectionOutline")).toBe("#5c6b00");
    expect(hex(palette.provisional.color)).toBe("#e3a33a");
    expect(palette.axes.map(hex)).toEqual(["#c8402f", "#3e8a3a", "#2f5fbf"]);
    expect(palette.css("selection")).toBe("#d7e620");
  });

  it("changes colors in place, so objects already drawn follow a theme switch without a rebuild", () => {
    const palette = new ViewerPalette();
    const background = palette.background;
    const selected = palette.selected;
    expect(hex(selected.color)).toBe(DEFAULT_VIEWER_COLORS.selection);
    palette.apply({ selection: "#a8471b", background: "#ebe7df" });
    expect(palette.selected).toBe(selected);
    expect(palette.background).toBe(background);
    expect(hex(selected.color)).toBe("#a8471b");
    expect(hex(background)).toBe("#ebe7df");
    expect(hex(palette.edge.color)).toBe(DEFAULT_VIEWER_COLORS.edges);
  });

  it("keeps dashed previous and solid applied outlines legible when the theme changes", () => {
    const palette = new ViewerPalette({ hover: "#224488", selectionOutline: "#996600" });
    const { redlineBefore, redlineAfter } = palette;
    expect(hex(redlineBefore.color)).toBe("#224488");
    expect(hex(redlineAfter.color)).toBe("#996600");
    expect(redlineBefore).toBeInstanceOf(THREE.LineDashedMaterial);
    expect(redlineAfter).not.toBeInstanceOf(THREE.LineDashedMaterial);
    expect(redlineBefore.depthTest).toBe(false);
    expect(redlineAfter.depthTest).toBe(false);
    palette.apply({ hover: "#99ccff", selectionOutline: "#ffee88" });
    expect(hex(redlineBefore.color)).toBe("#99ccff");
    expect(hex(redlineAfter.color)).toBe("#ffee88");
  });

  // Every grey, plus the colors a site plan puts side by side.
  const grounds = [...Array.from({ length: 256 }, (_, i) => new THREE.Color().setRGB(i / 255, i / 255, i / 255, THREE.SRGBColorSpace)), ...["#71a560", "#5c4033", "#3e4653", "#dfdfdf", "#d7e620", "#2f5fbf", "#e3a33a"].map((c) => new THREE.Color(c))];
  const weakest = (own: THREE.Color, ink: typeof TEXT_INK) => Math.min(...grounds.map((ground) => colorContrast(inkOver(own, ink, ground), ground)));

  it.each([["light", mutinyDefaultTheme.viewer], ["dark", mutinyDarkTheme.viewer]])("keeps lines, text and outlines readable on every surface in the %s theme", (_name, viewer) => {
    const palette = new ViewerPalette(viewer);
    expect(weakest(palette.planLine.color, TEXT_INK)).toBeGreaterThanOrEqual(4.5);
    expect(weakest(palette.edge.color, TEXT_INK)).toBeGreaterThanOrEqual(4.5);
    for (const { color } of [palette.selected, palette.groupSelected, palette.hover, palette.xray]) expect(weakest(color, OUTLINE_INK)).toBeGreaterThanOrEqual(3);
  });

  it("highlights with one line and puts the object's own surface back inside it", () => {
    const palette = new ViewerPalette();
    const looks = [palette.selected, palette.groupSelected, palette.hover, palette.xray];
    for (const look of looks) {
      expect(look).toBeInstanceOf(HighlightLook);
      const shader = { uniforms: {}, vertexShader: "", fragmentShader: THREE.ShaderLib.basic.fragmentShader };
      look.line.onBeforeCompile(shader as never, null as never);
      expect(shader.fragmentShader).toContain("if (!line) gl_FragColor.rgb = texture2D(inkGround");
      expect(shader.fragmentShader).toContain("if (kept < inkKeepAt)");
      // The last pass reaches every marked pixel, hidden ones too, or a mark would be left showing.
      expect(look.line.depthTest).toBe(false);
      for (const pass of look.passes) expect(pass.side).toBe(look.line.side);
    }
    // Each highlight finishes before the next starts, and between the whole numbers other layers use.
    const orders = looks.flatMap((look) => look.passes.map((_, i) => look.orderOf(i)));
    expect(new Set(orders).size).toBe(orders.length);
    for (const look of looks) expect(Math.floor(look.orderOf(0))).toBe(Math.floor(look.orderOf(3)));
    expect(orders.some(Number.isInteger)).toBe(false);
    // Only the x-ray shows an object through what covers it.
    expect(looks.map((look) => look.passes[2].depthTest)).toEqual([true, true, true, false]);
  });

  it("puts the ink rule into every shader it adapts", () => {
    const palette = new ViewerPalette();
    const cases = [[palette.planLine, THREE.ShaderLib.basic], [palette.adaptInk(new THREE.SpriteMaterial()), THREE.ShaderLib.sprite], [palette.adaptInk(new THREE.LineDashedMaterial()), THREE.ShaderLib.dashed]] as const;
    for (const [material, source] of cases) {
      const shader = { uniforms: {}, vertexShader: source.vertexShader, fragmentShader: source.fragmentShader };
      material.onBeforeCompile(shader as never, null as never);
      expect(shader.fragmentShader).toContain("uniform sampler2D inkGround;");
      expect(shader.fragmentShader).toContain("if (kept < inkKeepAt)");
    }
  });

  it("logs and keeps the default for a color it can't read", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const palette = new ViewerPalette({ edges: "not-a-color" });
    expect(hex(palette.edge.color)).toBe(DEFAULT_VIEWER_COLORS.edges);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("viewer color"), expect.objectContaining({ slot: "edges" }));
    spy.mockRestore();
    warn.mockRestore();
  });
});
