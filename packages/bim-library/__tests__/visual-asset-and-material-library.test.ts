import {
  bundleItems,
  bundleWithItems,
  contentHashOf,
  libraryBundleSchema,
  makeItem,
  materialDefFromItem,
  materialItemSchema,
  parseItem,
  visualAssetDefFromItem,
  visualAssetItemSchema,
} from "../src";

describe("visual_asset & material firm-library items", () => {
  it("parses, hashes, converts, and round-trips visual_asset items through a LibraryBundle", () => {
    const parsed = visualAssetItemSchema.parse({
      id: "va-firm-switchgear-1",
      revision: 1,
      key: "firm.custom_switchgear",
      name: "Custom 4000A Switchgear",
      uri: "https://assets.example.com/electrical/switchgear-4000a.glb",
      format: "glb",
      catalogKind: "item",
      domain: "electrical",
      category: "Distribution",
      description: "Firm-standard 4000A main switchboard GLB mesh.",
      tags: ["switchgear", "4000A", "data-center"],
      boundsMm: { widthMm: 3600, depthMm: 1200, heightMm: 2286 },
      materialIds: ["electrical.switchgear_ansi61", "electrical.copper_busbar"],
      source: "firm",
      featured: true,
    });

    const item = makeItem("visual_asset", parsed);
    const reParsed = parseItem(item);
    expect(reParsed.ok).toBe(true);
    expect(contentHashOf(item)).toMatch(/^sha256:[0-9a-f]{64}$/);

    const def = visualAssetDefFromItem(parsed);
    expect(def.id).toBe("firm.custom_switchgear");
    expect(def.uri).toBe("https://assets.example.com/electrical/switchgear-4000a.glb");
    expect(def.catalogKind).toBe("item");
    expect(def.boundsMm).toEqual({ widthMm: 3600, depthMm: 1200, heightMm: 2286 });

    const bundle = libraryBundleSchema.parse({
      format: "mutinybim-library",
      version: 1,
      id: "firm-rendering-lib",
      name: "Firm Rendering Standards",
      publisher: "PermitZIP Engineering",
      revision: 1,
      visualAssets: [parsed],
    });
    const items = bundleItems(bundle);
    expect(items.some((i) => i.type === "visual_asset" && i.body.key === "firm.custom_switchgear")).toBe(true);
    const rebuilt = bundleWithItems(bundle, items);
    expect(rebuilt.visualAssets).toHaveLength(1);
    expect(rebuilt.visualAssets[0]!.key).toBe("firm.custom_switchgear");
  });

  it("rejects unsafe visual_asset URIs (e.g. javascript: or http:)", () => {
    expect(() =>
      visualAssetItemSchema.parse({
        id: "va-bad",
        revision: 1,
        key: "firm.bad_uri",
        name: "Unsafe Asset",
        uri: "javascript:alert(1)",
        domain: "electrical",
        category: "Distribution",
        boundsMm: { widthMm: 500, depthMm: 500, heightMm: 500 },
      }),
    ).toThrow();
  });

  it("preserves fluid placement and ripple settings independently of the library key", () => {
    const water = {
      id: "test-volume", key: "firm.blue", name: "Blue", revision: 1, color: "#3b84ce",
      pattern: "water", surfaceHatch: "water", ripples: "still", supportsPlacement: false,
    };
    expect(materialDefFromItem(materialItemSchema.parse(water))).toMatchObject({ ripples: "still", supportsPlacement: false });
    expect(materialItemSchema.safeParse({ ...water, ripples: "unknown" }).success).toBe(false);
  });

  it("parses, hashes, converts, and round-trips material items through a LibraryBundle", () => {
    const parsed = materialItemSchema.parse({
      id: "mat-firm-brick-1",
      revision: 1,
      key: "firm.acoustic_terracotta",
      name: "Acoustic Terracotta Rainscreen",
      category: "masonry",
      color: "#a8563c",
      roughness: 0.78,
      metalness: 0.04,
      opacity: 1,
      thermalConductivityWPerMK: 0.85,
      densityKgPerM3: 1920,
      specificHeatJPerKgK: 840,
      tags: ["facade", "terracotta"],
      featured: true,
    });

    const item = makeItem("material", parsed);
    expect(contentHashOf(item)).toMatch(/^sha256:[0-9a-f]{64}$/);

    const def = materialDefFromItem(parsed);
    expect(def.id).toBe("firm.acoustic_terracotta");
    expect(def.color).toBe("#a8563c");
    expect(def.roughness).toBe(0.78);
    expect(def.thermalConductivityWPerMK).toBe(0.85);

    const bundle = libraryBundleSchema.parse({
      format: "mutinybim-library",
      version: 1,
      id: "firm-materials-lib",
      name: "Firm Materials",
      publisher: "PermitZIP Engineering",
      revision: 1,
      materials: [parsed],
    });
    const items = bundleItems(bundle);
    expect(items.some((i) => i.type === "material" && i.body.key === "firm.acoustic_terracotta")).toBe(true);
    const rebuilt = bundleWithItems(bundle, items);
    expect(rebuilt.materials).toHaveLength(1);
    expect(rebuilt.materials[0]!.key).toBe("firm.acoustic_terracotta");
  });
});
