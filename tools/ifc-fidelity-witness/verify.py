"""Verify selected, synthetic IFC exchange facts independently with IfcOpenShell."""

import hashlib
import json
import math
import sys
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom
from ifcopenshell.util.element import get_groups, get_psets
from ifcopenshell.util.unit import calculate_unit_scale


FILES = {"source.ifc", "landed.ifc", "landed.json", "import-report.json", "reexport-ids.json"}
CASES = {"native-structure", "native-runs", "foreign-structure", "foreign-runs"}
METRE_TOLERANCE = 0.001


def require(condition, words):
    if not condition:
        raise ValueError(words)


def close(a, b):
    return len(a) == len(b) and all(math.isclose(x, y, rel_tol=0, abs_tol=METRE_TOLERANCE) for x, y in zip(a, b))


def bounds(product):
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    shape = ifcopenshell.geom.create_shape(settings, product)
    vertices = tuple(shape.geometry.verts)
    require(len(vertices) >= 9 and all(math.isfinite(v) for v in vertices), "No readable finite body.")
    return [round(f(vertices[i::3]), 6) for f in (min, max) for i in range(3)]


def port_edges(model):
    owners = {}
    for relation in model.by_type("IfcRelNests"):
        owner = relation.RelatingObject
        for port in relation.RelatedObjects:
            if port.is_a("IfcDistributionPort"):
                require(port.id() not in owners, "A connector has ambiguous parent ownership.")
                owners[port.id()] = owner.GlobalId
    for relation in model.by_type("IfcRelConnectsPortToElement"):
        port, owner = relation.RelatingPort, relation.RelatedElement
        require(port.id() not in owners, "A connector has ambiguous parent ownership.")
        owners[port.id()] = owner.GlobalId
    return [tuple(sorted((owners[r.RelatingPort.id()], owners[r.RelatedPort.id()])))
            for r in model.by_type("IfcRelConnectsPorts")]


def product_by_guid(model, guid):
    hits = [e for e in model.by_type("IfcProduct") if e.GlobalId == guid]
    require(len(hits) <= 1, f"Duplicate product GlobalId {guid}")
    return hits[0] if hits else None


def select_product(model, selector):
    if "globalId" in selector:
        element = product_by_guid(model, selector["globalId"])
        require(element is not None, f"Missing source product {selector['label']}")
        return element
    hits = [p for p in model.by_type("IfcProduct") if p.Name == selector["sourceName"]]
    require(len(hits) == 1, f"Ambiguous source name {selector['sourceName']}")
    require(product_by_guid(model, hits[0].GlobalId) is not None, "Missing named source GlobalId")
    return hits[0]


def systems(product):
    return sorted(group.Name for group in get_groups(product) if group.is_a("IfcDistributionSystem"))


def native_run_edges(observed, by_id):
    edges = set()
    for obj in observed.values():
        native = obj["native"]
        for port, link in native["links"].items():
            peer = by_id[link["elementId"]]
            if peer["kind"] == "run_fitting":
                end = next(x for x in peer["ports"] if x["id"] == link["port"])
                back = end.get("link")
            else:
                back = peer.get("links", {}).get(link["port"])
            require(back == {"elementId": native["id"], "port": port}, "An imported duct port link is not reciprocal.")
            edges.add(tuple(sorted((obj["guid"], peer["provenance"]["ifcGlobalId"]))))
    return sorted(edges)


def pset(product, name, key):
    return get_psets(product).get(name, {}).get(key)


def corpus_case(directory, item):
    require(set(item["artifacts"]) == FILES, "Unknown or missing artifact names.")
    folder = directory / item["name"]
    for name in FILES:
        data = (folder / name).read_bytes()
        require(hashlib.sha256(data).hexdigest() == item["artifacts"][name], f"Artifact changed: {folder.name}/{name}")
    source = ifcopenshell.open(str(folder / "source.ifc"))
    reexport = ifcopenshell.open(str(folder / "landed.ifc"))
    saved = json.loads((folder / "landed.json").read_text(encoding="utf-8"))
    report = json.loads((folder / "import-report.json").read_text(encoding="utf-8"))
    ids = json.loads((folder / "reexport-ids.json").read_text(encoding="utf-8"))
    require(saved["modelId"] == item["requestedBranch"] and saved["revision"] == item["revision"],
            "The landed model does not match the capture.")
    by_id = saved["elements"]
    evidence = report["objectEvidence"]["rows"]
    observed = {}
    for selector in item["selectors"]:
        before = select_product(source, selector)
        guid = before.GlobalId
        rows = [r for r in evidence if r["sourceId"] == guid]
        require(len(rows) == 1, f"Missing or ambiguous receipt for {selector['label']}")
        row = rows[0]
        native = [e for e in by_id.values() if e.get("provenance", {}).get("ifcGlobalId") == guid]
        later = product_by_guid(reexport, guid)
        if row["outcome"] == "converted":
            require(len(native) == 1 and native[0]["id"] == row["elementId"] and
                    native[0]["provenance"]["source"] == item["name"] and ids[row["elementId"]] == guid and later is not None,
                    f"Converted {selector['label']} has no exact landed/re-exported peer.")
            actual = bounds(later)
        else:
            require(not native and later is None, f"An unpublished native peer exists for {selector['label']}.")
            actual = None
        observed[selector["label"]] = {"guid": guid, "source": before, "after": later,
            "source_bounds_m": bounds(before), "landed_bounds_m": actual, "native": native[0] if native else None, "row": row}
    return source, reexport, by_id, observed


def verify(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    require(manifest["schema"] == "mutiny.ifc-fidelity-witness/1", "Unexpected witness format.")
    cases = manifest["cases"]
    require(len(cases) == len(CASES) and {c["name"] for c in cases} == CASES, "Synthetic cases are missing or duplicated.")
    facts = []

    def fact(case, label, check, status, source, landed):
        facts.append({"case": case, "object": label, "check": check, "status": status, "source": source, "landed": landed})

    for item in cases:
        name = item["name"]
        source, reexport, by_id, observed = corpus_case(directory, item)
        for label, obj in observed.items():
            native, row = obj["native"], obj["row"]
            original_class = obj["source"].is_a()
            if obj["after"] is None:
                # This is not a geometry failure or zero-valued measurement.
                require(row["outcome"] == "linked" and row["reason"], f"{label} lacks a linked reason.")
                fact(name, label, "conversion", "remains-linked", original_class, row["reason"])
                continue
            require(obj["after"].is_a() == original_class, f"Incorrect IFC class for {label}.")
            expected_kind = {"IfcSlab": "slab", "IfcBeam": "beam", "IfcDuctSegment": "run_segment"}[original_class]
            require(native["kind"] == expected_kind, f"Incorrect native kind for {label}.")
            fact(name, label, "class and GlobalId", "preserved", [original_class, obj["guid"]], [expected_kind, obj["guid"]])
            before, after = obj["source_bounds_m"], obj["landed_bounds_m"]
            require(close(before, after), f"World bounds exceed 1 mm tolerance for {label}.")
            fact(name, label, "world-space bounds in m", "preserved-within-tolerance", before, after)
            if original_class == "IfcDuctSegment":
                a, b = systems(obj["source"]), systems(obj["after"])
                system = by_id[native["systemId"]]
                require(a and a == b == [system["name"]], f"System membership does not match for {label}.")
                fact(name, label, "distribution system", "preserved", a, b)

        if name == "native-structure":
            require(set(observed) == {"deck", "beam"}, "The native structure case didn't cover both objects.")
            deck = observed["deck"]
            require(pset(deck["source"], "MutinyBIM_Element", "Class") ==
                    pset(deck["after"], "MutinyBIM_Element", "Class") == deck["native"]["classId"] == "struct.floor_deck",
                    "The native deck subclass changed.")
            fact(name, "deck", "native subclass", "preserved", "struct.floor_deck", deck["native"]["classId"])
            beam = observed["beam"]
            a = pset(beam["source"], "MutinyBIM_Structural", "Section")
            b = pset(beam["after"], "MutinyBIM_Structural", "Section")
            placement = beam["native"]["placement"]
            require(a == b == "W12x26" and beam["native"]["classId"] == "struct.beam_steel" and
                    placement["vertical"] == "center" and placement["startOffsetMm"] == placement["endOffsetMm"] == 750,
                    "The native beam section or its placed line changed.")
            fact(name, "beam", "section and line", "preserved", [a, "center", 750], [b, placement["vertical"], placement["startOffsetMm"]])
        elif name == "foreign-structure":
            require(set(observed) == {"Level floor", "Raised floor", "Unknown section beam"}, "The foreign structure case is incomplete.")
            # A rectangular profile supplies dimensions even without a catalogue designation.
            beam = observed["Unknown section beam"]["native"]
            require(beam and beam["classId"] == "struct.beam" and beam["widthMm"] == 300
                    and beam["depthMm"] == 500 and not beam.get("values", {}).get("struct.section"),
                    "Expected the measured rectangle without an inferred steel section.")
            fact(name, "Unknown section beam", "rectangular section in mm", "preserved",
                 [300, 500], [beam["widthMm"], beam["depthMm"]])
            slab = observed["Level floor"]
            a = pset(slab["source"], "Pset_WitnessForeign", "ContractComment")
            b = pset(slab["after"], "Pset_WitnessForeign", "ContractComment")
            require(a == b == "Synthetic external treatment", "The source property was not carried through the import.")
            fact(name, "Level floor", "foreign property", "preserved", a, b)
        elif name == "native-runs":
            require(len(observed) == 4, "Expected four rooftop duct segments.")
            before = sorted(port_edges(source))
            after = sorted(port_edges(reexport))
            require(len(before) == 6 and before == after, "Native rooftop port links changed.")
            require(native_run_edges(observed, by_id) == before, "The native branch didn't retain the source connector graph.")
            fact(name, "rooftop example", "product-to-product port edges", "preserved", before, after)
            # Negative controls alter actual IFC objects in memory, never the supplied artifacts.
            reexport.remove(reexport.by_type("IfcRelConnectsPorts")[0])
            require(sorted(port_edges(reexport)) != before, "The independent checker missed a removed port relation.")
            sample = next(iter(observed.values()))
            duct = sample["after"]
            membership = next(r for r in duct.HasAssignments if r.is_a("IfcRelAssignsToGroup") and r.RelatingGroup.is_a("IfcDistributionSystem"))
            reexport.remove(membership)
            require(systems(duct) != systems(sample["source"]), "The independent checker missed a removed distribution system assignment.")
            point = duct.ObjectPlacement.RelativePlacement.Location
            pos = point.Coordinates
            point.Coordinates = (pos[0] + 0.05 / calculate_unit_scale(reexport), *pos[1:])
            require(not close(bounds(duct), sample["source_bounds_m"]),
                    "The independent checker missed a shifted duct body.")
        else:
            require(set(observed) == {"Duct 1", "Duct 2", "Branch line"}, "The foreign runs case is incomplete.")
            require(observed["Branch line"]["after"] is None and "material" in observed["Branch line"]["row"]["reason"],
                    "The unsupported foreign pipe was not independently identified.")
            expected = {"Duct 1": ({"x": 0, "y": 1000, "z": 2800}, {"x": 5000, "y": 1000, "z": 2800}),
                        "Duct 2": ({"x": 5000, "y": 1000, "z": 2800}, {"x": 5000, "y": 4000, "z": 2800})}
            for label, points in expected.items():
                native = observed[label]["native"]
                require((native["start"], native["end"]) == points and not native["links"],
                        f"Incorrect native axis or invented connector link for {label}.")
                fact(name, label, "native axis and no inferred port link", "preserved", points, [native["start"], native["end"]])
    return {"schema": "mutiny.independent-ifc-witness/1", "reader": ifcopenshell.version, "bounds_tolerance_m": METRE_TOLERANCE,
            "negative_controls": ["removed native port relationship", "removed distribution system assignment", "50 mm shifted duct"], "facts": facts}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python tools/ifc-fidelity-witness/verify.py <capture-folder>")
    print(json.dumps(verify(Path(sys.argv[1])), indent=2, ensure_ascii=True))
