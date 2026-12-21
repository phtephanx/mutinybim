/**
 * @jest-environment node
 *
 * Water (`pattern: "water"`): realistic views draw it refractive (IOR 1.33,
 * transmission, depth attenuation in the material's colour) with a seamless
 * ripple normal map; every other style draws a flat colour with no
 * transmission pass. Glazing keeps its own path.
 */
import * as THREE from "three";
import type { MaterialDef } from "@permitzip/bim-kernel";
import { buildPbrMaterial, heightFieldToNormalRgba, proceduralPbrMaps } from "../src/pbr-textures";
import { proceduralMaterialMaps } from "../src/procedural-textures";
import { waterRippleHeight, waterRippleHeightField } from "../src/water-surface";

const POOL: MaterialDef = {
  id: "test.water_pool", name: "Pool water", color: "#3fa9cf", roughness: 0.04, metalness: 0,
  pattern: "water", ior: 1.33, transmission: 0.92, surfaceHatch: "water",
};
const POND: MaterialDef = { ...POOL, id: "test.water_pond", name: "Pond water", color: "#2c4a3f", transmission: 0.4 };

const build = (matDef: MaterialDef, physical: boolean, depthM = 1.372) =>
  buildPbrMaterial({ group: "slab", color: parseInt(matDef.color.slice(1), 16), roughness: matDef.roughness ?? 0.05, metalness: 0, matDef, materialId: matDef.id, physical, depthM, polygonOffset: { factor: 2, units: 2 } });

describe("water surfaces", () => {
  it("is refractive in a realistic view: IOR 1.33, transmission, colour carried by depth", () => {
    const mat = build(POOL, true);
    expect(mat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    const p = mat as THREE.MeshPhysicalMaterial;
    expect(p.ior).toBeCloseTo(1.33, 5);
    expect(p.transmission).toBeCloseTo(0.92, 5);
    expect(p.thickness).toBe(1.372);
    expect((build(POOL, true, 0.25) as THREE.MeshPhysicalMaterial).thickness).toBe(0.25);
    expect(p.attenuationColor.getHexString()).toBe(new THREE.Color("#3fa9cf").getHexString());
    // The surface itself is paler than the water's colour: the blue builds with depth.
    const surface = p.color.getHSL({ h: 0, s: 0, l: 0 }).l;
    expect(surface).toBeGreaterThan(new THREE.Color("#3fa9cf").getHSL({ h: 0, s: 0, l: 0 }).l);
    // The viewer restyles colours by tint; the paler surface colour travels with the material so it survives that.
    expect(p.userData.surfaceColor).toBe(p.color.getHex());
    expect(p.metalness).toBe(0);
    expect(p.transparent).toBe(false);
    expect(p.polygonOffset).toBe(true);
    // No albedo map: nothing paints over what shows through.
    expect(p.map).toBeNull();
    // Murkier water darkens over a shorter depth.
    const pond = build(POND, true) as THREE.MeshPhysicalMaterial;
    expect(pond.attenuationDistance).toBeLessThan(p.attenuationDistance);
  });

  it("is a flat colour in shaded and hidden-line styles: no transmission, no maps", () => {
    const mat = build(POOL, false);
    expect(mat).not.toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mat.color.getHexString()).toBe("3fa9cf");
    expect(mat.map).toBeNull();
    expect(mat.normalMap).toBeNull();
    expect(mat.transparent).toBe(false);
    expect(proceduralMaterialMaps("water", "#3fa9cf", POOL.id)).toBeNull();
    expect(proceduralPbrMaps("water", "#3fa9cf", POOL.id)).toBeNull();
  });

  it("leaves glazing on its own path", () => {
    const glass: MaterialDef = { id: "test.glass", name: "Glass", color: "#c8e0ee", pattern: "glass", ior: 1.52, transmission: 0.78, opacity: 0.32 };
    const mat = buildPbrMaterial({ group: "glazing", color: 0xc8e0ee, roughness: 0.05, metalness: 0.05, opacity: 0.32, matDef: glass, physical: true }) as THREE.MeshPhysicalMaterial;
    expect(mat.ior).toBeCloseTo(1.52, 5);
    expect(mat.userData.waterSurface).toBeUndefined();
  });

  it("ripples tile without a seam and read calmer on a pond than in a fountain", () => {
    for (const variant of ["gentle", "still", "agitated"] as const) {
      for (const v of [0, 0.13, 0.5, 0.91]) {
        expect(waterRippleHeight(0, v, variant)).toBeCloseTo(waterRippleHeight(1, v, variant), 9);
        expect(waterRippleHeight(v, 0, variant)).toBeCloseTo(waterRippleHeight(v, 1, variant), 9);
      }
      const field = waterRippleHeightField(64, variant);
      expect(Math.max(...field) - Math.min(...field)).toBeGreaterThan(100);
      const normals = heightFieldToNormalRgba(field, 64, 3.2);
      // Not flat: the blue channel (up) dips below 255 somewhere.
      let minUp = 255;
      for (let i = 2; i < normals.length; i += 4) minUp = Math.min(minUp, normals[i]!);
      expect(minUp).toBeLessThan(250);
    }
  });

  it("takes ripple styles from the material, independent of ids and names", () => {
    expect(build(POOL, true).userData.ripples).toBe("gentle");
    expect(build({ ...POND, ripples: "agitated" }, true).userData.ripples).toBe("agitated");
    expect(build({ ...POOL, id: "firm.fountain", ripples: "still" }, true).userData.ripples).toBe("still");
  });
});
