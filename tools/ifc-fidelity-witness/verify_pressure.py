"""Run after run.ts <folder> --pressure. Inspect the actual valve type on both sides."""
import json
import math
import sys
from pathlib import Path

from verify import corpus_case, require

PSI = 6894.757293168361
LABEL = "Design pressure drop"
KEY = "pressure_drop_psi"


def inspect(model, valve, value, prefix=None, unknown=False):
    types = valve.IsTypedBy
    require(len(types) == 1, "Missing or ambiguous valve type")
    props = [p for group in types[0].RelatingType.HasPropertySets for p in group.HasProperties
             if p.is_a("IfcPropertySingleValue") and p.NominalValue is not None]
    pressures = [p for p in props if p.NominalValue.is_a("IfcPressureMeasure")]
    keys = [p for p in props if p.NominalValue.wrappedValue == KEY + ";number;psi"]
    if value is None:
        require(not keys and not pressures and all(p.Name != LABEL for p in props), "Invented a pressure")
        return
    require(len(keys) == len(pressures) == 1 and keys[0].Name == pressures[0].Name == LABEL, "Bad key or label")
    p = pressures[0]
    require(math.isclose(p.NominalValue.wrappedValue, value, abs_tol=1e-8), "Bad pressure")
    units = [u for u in model.by_type("IfcProject")[0].UnitsInContext.Units
             if getattr(u, "UnitType", None) == "PRESSUREUNIT"]
    require(len(units) == 1 and units[0].is_a("IfcSIUnit") and units[0].Name == "PASCAL"
            and units[0].Prefix == prefix, "Bad project unit")
    if unknown:
        require(p.Unit and p.Unit.is_a("IfcContextDependentUnit") and p.Unit.UnitType == "PRESSUREUNIT",
                "Missing explicit unsupported unit")
    else:
        require(p.Unit is None, "Unexpected override")


def verify(directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    cases = manifest["cases"]
    require(manifest["schema"] == "mutiny.ifc-pressure/1" and sorted(i["name"] for i in cases) ==
            ["metric", "psi", "unsupported", "zero"], "Unexpected pressure cases")
    for item in cases:
        name = item["name"]
        source, after, elements, observed = corpus_case(directory, item)
        valve = observed["valve"]
        pa = {"metric": 50000, "zero": 0}.get(name, 12 * PSI)
        unknown = name == "unsupported"
        inspect(source, valve["source"], 50 if name == "metric" else pa,
                "KILO" if name == "metric" else None, unknown)
        definition = elements[valve["native"]["typeId"]]["definition"]
        values = definition["typeValues"]
        notes = json.loads((directory / name / "import-report.json").read_text())["notes"]
        if unknown:
            require(KEY not in values and any("unit" in note for note in notes), "Unsupported scale silently used")
        else:
            params = [p for p in definition["typeParams"] if p["name"] == KEY]
            require(len(params) == 1 and params[0]["label"] == LABEL and params[0]["unit"] == "psi"
                    and math.isclose(values[KEY], pa / PSI, abs_tol=1e-9), "Wrong native value or metadata")
        inspect(after, valve["after"], None if unknown else pa)
    print("Verified psi, kPa, zero and explicit unsupported pressure units.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
