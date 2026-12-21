/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { MutinyMark, MutinySplash, MutinyThemeProvider, useMutinyTheme, useStudioAppearance, type MutinyThemeAdapter } from "../src";

function rootOf(container: HTMLElement): HTMLElement {
  const root = container.querySelector<HTMLElement>("[data-mutiny-root]");
  if (!root) throw new Error("no MutinyBIM root rendered");
  return root;
}

function AccentProbe() {
  return <span data-testid="accent">{useMutinyTheme().colors.accent}</span>;
}

const hostAdapter: MutinyThemeAdapter = () => ({ id: "host", colors: { accent: "#a8471b", surface: "#fbfaf8" }, viewer: { selection: "#a8471b" } });

describe("MutinyThemeProvider", () => {
  it("scopes the Mutiny default as CSS variables on its own root, not the page", () => {
    const { container } = render(
      <MutinyThemeProvider>
        <AccentProbe />
      </MutinyThemeProvider>,
    );
    const root = rootOf(container);
    expect(root.style.getPropertyValue("--mutiny-accent")).toBe("#D7E620");
    expect(root.style.getPropertyValue("--mutiny-viewer-selection")).toBe("#D7E620");
    expect(root.dataset.mutinyTheme).toBe("mutiny-default");
    expect(document.documentElement.style.getPropertyValue("--mutiny-accent")).toBe("");
    expect(screen.getByTestId("accent")).toHaveTextContent("#D7E620");
  });

  it("lets a host adapter map its own tokens, and explicit overrides win over the adapter", () => {
    const { container, rerender } = render(
      <MutinyThemeProvider adapter={hostAdapter}>
        <AccentProbe />
      </MutinyThemeProvider>,
    );
    expect(rootOf(container).style.getPropertyValue("--mutiny-surface")).toBe("#fbfaf8");
    expect(rootOf(container).style.getPropertyValue("--mutiny-viewer-selection")).toBe("#a8471b");
    expect(screen.getByTestId("accent")).toHaveTextContent("#a8471b");

    rerender(
      <MutinyThemeProvider adapter={hostAdapter} theme={{ colors: { accent: "#000000" } }}>
        <AccentProbe />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("accent")).toHaveTextContent("#000000");
    expect(rootOf(container).style.getPropertyValue("--mutiny-surface")).toBe("#fbfaf8");
  });

  it("adds host bridge variables and, for a page that is only MutinyBIM, writes them on <html> and cleans up", () => {
    const { container, unmount } = render(
      <MutinyThemeProvider presentation="standalone" hostVars={(t) => ({ "--primary": t.colors.accent })} applyToDocument>
        <span />
      </MutinyThemeProvider>,
    );
    expect(rootOf(container).style.getPropertyValue("--primary")).toBe("#D7E620");
    expect(document.documentElement.style.getPropertyValue("--mutiny-surface")).toBe("#FBFBFB");
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#D7E620");
    unmount();
    expect(document.documentElement.style.getPropertyValue("--mutiny-surface")).toBe("");
  });

  it("logs a theme a host built wrong instead of failing silently", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MutinyThemeProvider theme={{ viewer: { edges: "black" as `#${string}` } }}>
        <span />
      </MutinyThemeProvider>,
    );
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("[MutinyThemeProvider]"), expect.objectContaining({ problems: ['Viewer color "edges" must be a #rrggbb color, got "black".'] }));
    spy.mockRestore();
  });

  it("shows the full brand when standalone and only a small mark when embedded", () => {
    const standalone = render(
      <MutinyThemeProvider presentation="standalone" theme={{ brand: { logoUrl: "/brand/logo.png" } }}>
        <MutinySplash status="Opening the model…" />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("mutiny-splash")).toHaveAttribute("data-presentation", "standalone");
    expect(screen.getByAltText("MutinyBIM logo")).toHaveAttribute("src", "/brand/logo.png");
    // The illustrated logo already carries the wordmark; a second wordmark must not stack underneath it.
    expect(screen.queryByTestId("mutiny-wordmark")).toBeNull();
    standalone.unmount();

    const fallback = render(
      <MutinyThemeProvider presentation="standalone">
        <MutinySplash status="Opening the model…" />
      </MutinyThemeProvider>,
    );
    expect(screen.queryByAltText("MutinyBIM logo")).toBeNull();
    expect(screen.getByTestId("mutiny-wordmark")).toHaveAttribute("aria-label", "MutinyBIM");
    fallback.unmount();

    render(
      <MutinyThemeProvider presentation="embedded">
        <MutinySplash status="Opening the model…" />
        <MutinyMark />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("mutiny-splash")).toHaveAttribute("data-presentation", "embedded");
    expect(screen.queryByAltText("MutinyBIM logo")).toBeNull();
    expect(screen.queryByTestId("mutiny-wordmark")).toBeNull();
    expect(screen.getAllByTestId("mutiny-mark")[0]).toHaveTextContent("MutinyBIM");
  });

  it("lets embedded Studio chrome inherit the host theme and hides palette switching, while standalone keeps dark Studio chrome", () => {
    const crimsonHost: MutinyThemeAdapter = () => ({
      id: "host-crimson",
      colors: { surface: "#111622", panel: "#161d2c", accent: "#e11d48", accentForeground: "#ffffff" },
    });
    const cobaltHost: MutinyThemeAdapter = () => ({
      id: "host-cobalt",
      colors: { surface: "#f8fafc", panel: "#ffffff", accent: "#2563eb", accentForeground: "#ffffff" },
    });

    function StudioProbe() {
      const studio = useStudioAppearance();
      const theme = useMutinyTheme();
      const headerAccent = (studio?.headerVars as Record<string, string> | undefined)?.["--mutiny-accent"] ?? "";
      return (
        <div
          data-testid="studio-probe"
          data-preset={studio?.preset ?? ""}
          data-dark-chrome={String(studio?.darkChrome)}
          data-allow-palette={String(studio?.allowPaletteSwitch)}
          data-header-accent={headerAccent}
          data-header-panel={(studio?.headerVars as Record<string, string> | undefined)?.["--mutiny-panel"] ?? ""}
          data-icon-url={theme.brand.iconUrl ?? ""}
          data-accent={theme.colors.accent}
        />
      );
    }

    const darkEmbedded = render(
      <MutinyThemeProvider presentation="embedded" initialStudioPreset="mutiny" adapter={crimsonHost} colorScheme="dark">
        <StudioProbe />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-preset", "mutiny");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-dark-chrome", "false");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-allow-palette", "false");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-header-accent", "");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-icon-url", "");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-accent", "#e11d48");
    expect(rootOf(darkEmbedded.container).style.getPropertyValue("--mutiny-panel")).toBe("#161d2c");
    darkEmbedded.unmount();

    const lightEmbedded = render(
      <MutinyThemeProvider presentation="embedded" initialStudioPreset="mutiny" adapter={cobaltHost} colorScheme="light">
        <StudioProbe />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-dark-chrome", "false");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-allow-palette", "false");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-header-accent", "");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-accent", "#2563eb");
    expect(rootOf(lightEmbedded.container)).not.toHaveClass("dark");
    lightEmbedded.unmount();

    const direct = render(
      <MutinyThemeProvider presentation="embedded" initialStudioPreset="mutiny" theme={{ colors: { accent: "#2563eb" } }}>
        <StudioProbe />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-icon-url", "");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-accent", "#2563eb");
    direct.rerender(
      <MutinyThemeProvider presentation="embedded" initialStudioPreset="mutiny" theme={{ brand: { iconUrl: "/host.svg" } }}>
        <StudioProbe />
      </MutinyThemeProvider>,
    );
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-icon-url", "/host.svg");
    direct.unmount();

    const standalone = render(
      <MutinyThemeProvider presentation="standalone" initialStudioPreset="mutiny" colorScheme="light" theme={{ colors: { panel: "#ffffff" } }}>
        <StudioProbe />
      </MutinyThemeProvider>,
    );
    expect(rootOf(standalone.container).style.getPropertyValue("--mutiny-panel")).toBe("#ffffff");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-header-panel", "#171B1C");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-dark-chrome", "true");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-allow-palette", "true");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-header-accent", "#D7E620");
    expect(screen.getByTestId("studio-probe")).toHaveAttribute("data-icon-url", "/assets/bim-ui/mutiny-icon.svg");
  });
});
