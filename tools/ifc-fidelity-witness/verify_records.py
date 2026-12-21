"""Run python tools/ifc-fidelity-witness/verify_records.py <records-directory>."""

import json
from pathlib import Path
import sys

import ifcopenshell

from verify import bounds, close, require


def verify_records(directory):
    receipt = json.loads((directory / "records.json").read_text(encoding="utf-8"))
    kinds = set(receipt["kinds"])
    require(len(kinds) >= 35 and {"determination", "vertical_run", "view_template", "reference_plane",
                                 "rule", "observation", "requirement_state", "construction_stage",
                                 "sample.page", "sample.memo", "sample.goal"} <= kinds, "Incomplete kind sample")
    for case in ("clean", "damaged"):
        model = ifcopenshell.open(str(directory / (case + ".ifc")))
        products = [p for p in model.by_type("IfcProduct") if not p.is_a("IfcSpatialElement")]
        require(len(products) == 1, f"{case} expected one physical product")
        post = products[0]
        require(post.is_a("IfcBuildingElementProxy") and post.GlobalId == receipt["guid"] and post.Name == "Post A",
                "The physical fallback changed identity")
        report = receipt[case]
        evidence = report["objectEvidence"]
        require(evidence["total"] == len(evidence["rows"]) == 1, "Missing or phantom evidence")
        row = evidence["rows"][0]
        require(row["sourceId"] == post.GlobalId and row["entity"] == post.is_a() and row["name"] == post.Name,
                "Import attribution does not match the reopened product")
        if case == "clean":
            require(post.ObjectPlacement and close(bounds(post), [1.1, 2.3, 0, 1.3, 2.5, 3]),
                    "Wrong proxy placement or body")
            require(row["outcome"] == "converted" and report["converted"] == 1 and report["stayLinked"] == 0,
                    "Unexpected linked record in clean import")
        else:
            require(post.ObjectPlacement is None and post.Representation, "Expected only the placement to be missing")
            require(row["outcome"] == "unreadable" and "placement" in row["reason"]
                    and report["converted"] == 0 and report["stayLinked"] == 1, "Missing attributable placement failure")
    print(len(kinds), "nonphysical kinds, one physical fallback, one attributable broken placement")


if __name__ == "__main__":
    verify_records(Path(sys.argv[1]))
