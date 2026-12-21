"""Run after run.ts <folder> --classes. Inspect occurrence and assigned type separately."""
import json
import sys
from pathlib import Path

from verify import close, corpus_case, require

EXPECTED = {
    "recirc-pump": ("IfcPump", "CIRCULATOR", "pipe_accessory"),
    "gas-meter": ("IfcFlowMeter", "GASMETER", "pipe_accessory"),
    "water-meter": ("IfcFlowMeter", "WATERMETER", "pipe_accessory"),
    "damper": ("IfcDamper", None, "duct_accessory"),
    "gizmo": ("IfcBuildingElementProxy", "USERDEFINED", "generic"),
}


def verify(directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    item, = manifest["cases"]
    require(manifest["schema"] == "mutiny.ifc-classes/1" and item["name"] == "classes", "Wrong capture")
    _source, _reexport, elements, observations = corpus_case(directory, item)
    require(set(observations) == set(EXPECTED) and len(item["selectors"]) == len(EXPECTED), "Incomplete cases")
    require(len({o["guid"] for o in observations.values()}) == len(EXPECTED), "Reused product")
    for label, (entity, subtype, category) in EXPECTED.items():
        obs = observations[label]
        part = obs["native"]
        require(part and part["kind"] == "part" and
                elements[part["typeId"]]["definition"]["category"] == category, f"Wrong category for {label}")
        require(close(obs["source_bounds_m"], obs["landed_bounds_m"]), f"Changed bounds for {label}")
        for side in ("source", "after"):
            product = obs[side]
            expected = subtype
            if label == "gizmo":
                # A reader without the sample library keeps a generic proxy. Its custom hint is lost.
                if side == "source":
                    require(product.ObjectType == "Gizmos", "Missing original proxy label")
                else:
                    expected = None
            require(product.is_a() == entity and product.PredefinedType == expected, f"Wrong {side} {label}")
            relation, = product.IsTypedBy
            t = relation.RelatingType
            require(t.is_a() == entity + "Type" and t.PredefinedType == (expected or "NOTDEFINED"),
                    f"Wrong assigned type for {side} {label}")
    print("Verified pump, water and gas meters, damper and proxy. Custom proxy hint not retained.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
