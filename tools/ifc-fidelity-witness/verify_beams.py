"""Run after run.ts <folder> --beams. Coordinates and tolerances in metres."""
import json
import math
import sys
from pathlib import Path

import ifcopenshell.geom
from ifcopenshell.util.unit import calculate_unit_scale
from verify import close, corpus_case, require


def project(product, origin, delta, width, section, plumb=False):
    require(product.is_a("IfcBeam"), "Beam changed class")
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    shape = ifcopenshell.geom.create_shape(settings, product)
    xyz = tuple(shape.geometry.verts)
    length = math.hypot(*delta)
    x, y, z = axis = tuple(v / length for v in delta)
    normal = (-z * width[1], z * width[0], x * width[1] - y * width[0])
    sizes = []
    # A native sloped beam has plumb ends, so its run is measured level; square ends are measured along the beam.
    run = math.hypot(*delta[:2])
    along = (delta[0] / run, delta[1] / run, 0) if plumb else axis
    length = run if plumb else length
    for direction, center in [(along, length / 2), (width, 0), (normal, 0)]:
        coords = [sum((v - o) * d for v, o, d in zip(pt, origin, direction))
                  for pt in zip(xyz[::3], xyz[1::3], xyz[2::3])]
        require(close([(min(coords) + max(coords)) / 2], [center]), "Moved beam axis")
        sizes.append(max(coords) - min(coords))
    require(close(sizes[:1], [length]), "Wrong beam length")
    if section:
        require(close(sizes[1:], section), "Wrong beam section")
    else:
        require(0 < sizes[1] < sizes[2], "Rotated native beam section")
    return sizes[1:]


def verify(directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    cases = manifest["cases"]
    require(manifest["schema"] == "mutiny.ifc-beams/1" and sorted(i["name"] for i in cases) ==
            ["foreign-ft", "foreign-mm", "native-0", "native-600"], "Unexpected beam cases")
    for item in cases:
        name = item["name"]
        # Geometry uses borrowed entities. Keep both IFC files alive through project().
        source, _reexport, _elements, observed = corpus_case(directory, item)
        foreign = name.startswith("foreign")
        labels = ["Longitudinal", "Footprint", "Sloped"] if foreign else ["beam"]
        require(set(observed) == set(labels) and len(item["selectors"]) == len(labels), "Missing beam")
        require(math.isclose(calculate_unit_scale(source), 0.3048 if name == "foreign-ft" else 0.001),
                "Unexpected source units")
        for i, label in enumerate(labels):
            o = observed[label]
            rise = 0.6 if i == 2 or name == "native-600" else 0
            start = (1, 2 + i * 3, 5) if foreign else (0.8, 1.5, 0.75)
            delta = (3.6, 4.8, rise) if foreign else (5, 0, rise)
            width = (-0.8, 0.6, 0) if foreign else (0, 1, 0)
            section = project(o["source"], start, delta, width, (0.2, 0.4) if foreign else None,
                              plumb=bool(rise) and not foreign)
            if rise:
                require(o["row"]["outcome"] == "linked" and o["row"]["reason"] == "it slopes",
                        "Sloped beam silently flattened or wrong linked reason")
                continue
            require(o["native"] and o["native"]["kind"] == "beam", "Missing native beam")
            p = o["native"]["placement"]
            for end, factor in [("start", 0), ("end", 1)]:
                require(close([p[end][c] / 1000 for c in "xy"],
                              [start[j] + factor * delta[j] for j in range(2)]), "Wrong native line")
            project(o["after"], start, delta, width, section)
    print("Verified 5 level beam round trips and 3 linked slopes.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
