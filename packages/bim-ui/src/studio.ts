import { baseThemeFor, type MutinyResolvedScheme } from "./color-scheme";
import { mergeTheme, type MutinyTheme } from "./theme";

/** The standalone editor's brand choices. Hosts can still override any field. */
export const STUDIO_PRESETS = {
  mutiny: { label: "Mutiny", light: "#D7E620", dark: "#D7E620" },
  blueprint: { label: "Blueprint", light: "#245BE5", dark: "#8BB5FF", tint: "#E5EEFF", shade: "#20385C", line: "#4985EF" },
  lagoon: { label: "Lagoon", light: "#00756B", dark: "#58DFCA", tint: "#D7F5ED", shade: "#143F40", line: "#129680" },
} as const;

export type StudioPreset = keyof typeof STUDIO_PRESETS;

export function studioTheme(preset: StudioPreset, scheme: MutinyResolvedScheme): MutinyTheme {
  const base = baseThemeFor(scheme);
  const brand = { logoUrl: "/assets/bim-ui/mutiny-logo.png", iconUrl: "/assets/bim-ui/mutiny-icon.svg" };
  if (preset === "mutiny") return mergeTheme(base, {
    brand,
    id: `studio-mutiny-${scheme}`,
    colors: scheme === "dark" ? {
      surface: "#202425", field: "#292E2F", panel: "#171B1C", subtle: "#313839", border: "#404748", controlBorder: "#7F8582",
      muted: "#B7BFBA", canvas: "#121516", accentSubtle: "#343D1D", selection: "#819500",
    } : {
      surface: "#FFFEFA", panel: "#F4F4ED", subtle: "#EDEFE7", border: "#DCDED5", controlBorder: "#757F7D",
      muted: "#505D5B", canvas: "#DFE3DF", accentSubtle: "#F1F5C0", selection: "#536200",
    },
  });
  const palette = STUDIO_PRESETS[preset];
  const dark = scheme === "dark";
  const accent = palette[scheme];
  const selection = dark ? palette.line : accent;
  const canvas = dark ? "#10151F" : "#E3E9F1";
  return mergeTheme(base, {
    id: `studio-${preset}-${scheme}`,
    brand,
    typography: { fontHeading: base.typography.fontBody, headingWeight: 700 },
    radius: "0.45rem",
    colors: {
      surface: dark ? "#19202D" : "#FFFFFF",
      field: dark ? "#1D2635" : "#FFFFFF",
      panel: dark ? "#161D29" : "#F3F6FA",
      subtle: dark ? "#2A3548" : "#EBF0F7",
      border: dark ? "#344053" : "#D8E0EA",
      controlBorder: dark ? "#768394" : "#768294",
      text: dark ? "#EFF4FF" : "#182438",
      muted: dark ? "#ABBBD1" : "#526178",
      warning: dark ? "#FFBF64" : "#A15C04",
      danger: dark ? "#FF918E" : "#B3223B",
      accent, selection, canvas, focusRing: accent,
      accentSubtle: dark ? palette.shade : palette.tint,
      accentForeground: dark ? "#0B172B" : "#FFFFFF",
    },
    viewer: {
      background: canvas,
      planBackground: dark ? "#161D29" : "#F7F9FC",
      edges: dark ? "#DFE9F7" : "#182438",
      grid: dark ? "#344053" : "#D8E0EA",
      selection: accent, selectionOutline: accent,
    },
  });
}
