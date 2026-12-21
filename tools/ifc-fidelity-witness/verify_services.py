"""Independently reopen the four synthetic plumbing exports from services.ts."""

from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import sys

import ifcopenshell
from ifcopenshell.util.element import get_material, get_psets
from ifcopenshell.util.placement import get_axis2placement, get_local_placement
from ifcopenshell.util.unit import calculate_unit_scale

from verify import require


# Pin the coverage separately from the capture. A missing run must not reduce
# the denominator silently, even when it disappeared before the export.
CASES = {
    "plumbing-riser": (43, 0, 0),
    "commercial-kitchen-dwv-grease": (43, 0, 0),
    "domestic-water-recirc-pressure-loss": (41, 3, 37),
    "fuel-gas-hybrid-pressure": (14, 3, 0),
}


def near(actual, expected, label):
    require(actual is not None and math.isclose(actual, expected, rel_tol=1e-8, abs_tol=0.001),
            f"{label} expected {expected}, found {actual}")


def ports(product):
    return [port for rel in product.IsNestedBy for port in rel.RelatedObjects if port.is_a("IfcDistributionPort")]


def check_pipe(product, element, dims, service, level_mm, scale):
    label = element["id"]
    require(product.is_a("IfcPipeSegment"), f"{label} lost its pipe class")
    bodies = [item for rep in product.Representation.Representations if rep.RepresentationIdentifier == "Body"
              for item in rep.Items]
    require(len(bodies) == 1 and bodies[0].is_a("IfcExtrudedAreaSolid"), f"{label} missing circular sweep")
    profile = bodies[0].SweptArea
    require(profile.is_a("IfcCircleProfileDef") and dims["listed"], f"{label} no listed circular size")
    near(2 * profile.Radius * scale, dims["odMm"], f"{label} outside diameter")
    solid = bodies[0]
    frame = get_local_placement(product.ObjectPlacement) @ get_axis2placement(solid.Position)
    direction = solid.ExtrudedDirection.DirectionRatios
    require(len(direction) == 3 and math.hypot(*direction) > 0, f"{label} missing extrusion direction")
    for i, axis in enumerate("xyz"):
        origin = frame[i, 3] * scale
        delta = sum(frame[i, j] * direction[j] for j in range(3)) / math.hypot(*direction)
        offset = level_mm if axis == "z" else 0
        near(origin, element["start"][axis] + offset, f"{label} body start {axis}")
        near(origin + delta * solid.Depth * scale, element["end"][axis] + offset, f"{label} body end {axis}")
    nominal = element["size"]["nominalMm"]
    sets = get_psets(product)
    near(sets["Pset_PipeSegmentTypeCommon"]["NominalDiameter"] * scale, nominal, f"{label} nominal")
    require(sets["MutinyBIM_Run"]["material"] == element["size"]["material"], f"{label} material")
    ends = [p for p in ports(product) if p.Name in ("Start", "End")]
    require(sorted(p.Name for p in ends) == ["End", "Start"], f"{label} missing pipe ends")
    for port in ends:
        near(get_psets(port)["Pset_DistributionPortTypePipe"]["NominalDiameter"] * scale, nominal, label)
        world = get_local_placement(port.ObjectPlacement)
        for i, axis in enumerate("xyz"):
            near(world[i, 3] * scale, element[port.Name.lower()][axis] + (level_mm if axis == "z" else 0), f"{label} {port.Name} {axis}")
    flow = element.get("flow", 0)
    if not flow:
        require("GasLoad" not in sets["MutinyBIM_Run"] and "MutinyBIM_FixtureUnits" not in sets,
                f"{label} invented load")
    else:
        if service == "natural_gas":
            near(sets["MutinyBIM_Run"]["GasLoad"], flow * 293.0710701722222, f"{label} gas W")
        else:
            field = "DrainageFixtureUnits" if service == "sanitary" else "SupplyFixtureUnits"
            near(sets["MutinyBIM_FixtureUnits"][field], flow, f"{label} {field}")


def check_branches(product, source, elements, ids):
    expected = Counter(ids[key] for key in source["branches"] if elements[key]["ports"])
    actual = Counter()
    for port in ports(product):
        if port.Name != "Branch":
            continue
        peers = [r.RelatedPort for r in port.ConnectedTo] + [r.RelatingPort for r in port.ConnectedFrom]
        require(len(peers) == 1 and len(peers[0].Nests) == 1, f"{source['id']} ambiguous branch")
        actual[peers[0].Nests[0].RelatingObject.GlobalId] += 1
    require(actual == expected, f"{source['id']} branch host mismatch")


def check_inline(product, host):
    ends = ports(product)
    require(sorted(p.Name for p in ends) == ["End", "Start"], f"{product.Name} lacks two ends")
    peers = []
    for port in ends:
        links = [r.RelatedPort for r in port.ConnectedTo] + [r.RelatingPort for r in port.ConnectedFrom]
        require(len(links) == 1 and links[0] in ports(host) and links[0].Name == "Inline",
                f"{product.Name} does not connect to its original host")
        peers.append(links[0].id())
    require(len(set(peers)) == 2, f"{product.Name} reused one host port")


def check(model, evidence):
    elements, ids, dims = evidence["elements"], evidence["ids"], evidence["dimensions"]
    scale = 1000 * calculate_unit_scale(model)
    require({k for k, e in elements.items() if e["kind"] == "run_segment" and e["size"]["shape"] == "pipe"}
            == set(dims), "Incomplete pipe size inventory")
    require(Counter(ids[k] for k in dims) == Counter(p.GlobalId for p in model.by_type("IfcPipeSegment")),
            "Missing or unexpected IFC pipes")
    inline = 0
    wraps = set()
    for key, element in elements.items():
        if element["kind"] in ("determination", "vertical_run", "view_template"):
            require(key not in ids, f"{key} became a product")
        if key in dims:
            check_branches(model.by_guid(ids[key]), element, elements, ids)
            check_pipe(model.by_guid(ids[key]), element, dims[key], elements[element["systemId"]]["systemKind"],
                       elements[element["levelId"]]["elevationMm"], scale)
        if element["kind"] == "run_fitting" and element.get("host") and not element["ports"]:
            check_inline(model.by_guid(ids[key]), model.by_guid(ids[element["host"]["segmentId"]]))
            inline += 1
        if element.get("insulation"):
            host = model.by_guid(ids[key])
            covers = [c for rel in host.HasCoverings for c in rel.RelatedCoverings]
            require(len(covers) == 1 and covers[0].PredefinedType == "INSULATION", f"{key} insulation host")
            cover = covers[0]
            require(cover.id() not in wraps, f"{key} shares a covering")
            wraps.add(cover.id())
            insulation = element["insulation"]
            near(get_psets(cover)["Qto_CoveringBaseQuantities"]["Width"] * scale,
                 insulation["thicknessMm"], f"{key} thickness")
            if key in dims:
                solids = [s for rep in cover.Representation.Representations if rep.RepresentationIdentifier == "Body"
                          for s in rep.Items]
                require(len(solids) == 1 and solids[0].is_a("IfcExtrudedAreaSolid"), f"{key} missing wrap geometry")
                profile = solids[0].SweptArea
                require(profile.is_a("IfcCircleHollowProfileDef"), f"{key} wrap profile")
                near(profile.WallThickness * scale, insulation["thicknessMm"], f"{key} wrap thickness")
                near((profile.Radius - profile.WallThickness) * 2 * scale, dims[key]["odMm"], f"{key} wrap bore")
            require(get_material(cover).Name == insulation["material"], f"{key} insulation material")
    require(wraps == {c.id() for c in model.by_type("IfcCovering")}, "Orphaned covering")
    return len(dims), inline, len(wraps)


def verify_services(directory):
    for name, expected in CASES.items():
        evidence = json.loads((directory / (name + ".json")).read_text(encoding="utf-8"))
        path = directory / (name + ".ifc")
        require(hashlib.sha256(path.read_bytes()).hexdigest() == evidence["sha256"], f"{name} changed IFC")
        result = check(ifcopenshell.open(str(path)), evidence)
        require(result == expected, f"{name} expected {expected}, found {result}")
        print(name, *result, "pipes / inline accessories / coverings")


if __name__ == "__main__":
    verify_services(Path(sys.argv[1]))
