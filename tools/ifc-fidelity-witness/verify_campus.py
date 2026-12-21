"""Run after run.ts <folder> --campus. Independently inspect imported plumbing in world coordinates."""
import json
import sys
from pathlib import Path

from ifcopenshell.util.element import get_container, get_groups, get_material
from verify import close, corpus_case, require

BUILDINGS = {"Annex": (100, 0), "Works": (18100, 7000), "Plant": (42100, 13000)}


def system(product):
    group, = (g for g in get_groups(product) if g.is_a("IfcDistributionSystem"))
    return group.GlobalId, group.Name, group.PredefinedType


def pipe(obj, elements, kind, start, end):
    n = obj["native"]
    require(n and n["kind"] == "run_segment" and n["size"]["shape"] == "pipe", "Pipe did not land")
    require(n["start"] == dict(zip("xyz", start)) and n["end"] == dict(zip("xyz", end)), "Wrong native axis")
    require(elements[n["systemId"]]["systemKind"] == kind, "Wrong native system")
    require(obj["after"].is_a("IfcPipeSegment") and close(obj["source_bounds_m"], obj["landed_bounds_m"]),
            "Wrong world-space pipe")
    require(system(obj["source"]) == system(obj["after"]), "Distribution system changed")
    return n


def campus(source, after, elements, obs):
    require(len(source.by_type("IfcBuilding")) == 3 and len(obs) == 6, "Incomplete campus")
    levels, systems, groups = set(), set(), set()
    for building, (x, level) in BUILDINGS.items():
        obj = obs[building + " editable"]
        storey = get_container(obj["source"])
        require(storey.Name == "Ground" and storey.Decomposes[0].RelatingObject.Name == building,
                "Source building or repeated storey missing")
        n = pipe(obj, elements, "domestic_cold_water", (x, 0, 500), (x + 3000, 0, 500))
        require(elements[n["levelId"]]["elevationMm"] == level, "Wrong level assignment")
        require(n["size"] == dict(shape="pipe", material="copper", nominalMm=19.05, spec="type_l")
                and get_material(obj["source"]).Name == "Copper - Type L"
                and get_material(obj["after"]).Name == "Copper tube, type L", "Copper type changed")
        guid, name, kind = system(obj["source"])
        require(name == "Domestic Water" and kind == "DOMESTICCOLDWATER", "Wrong foreign system")
        levels.add(n["levelId"])
        systems.add(n["systemId"])
        groups.add(guid)
    require(len(levels) == len(systems) == len(groups) == 3, "Repeated names collapsed")
    basin = obs["Works basin"]
    require(basin["native"]["levelId"] == obs["Works editable"]["native"]["levelId"]
            and close(basin["source_bounds_m"], basin["landed_bounds_m"]), "Basin changed floor")
    missing, unfamiliar = obs["Works no material"], obs["Works unfamiliar item"]
    require(get_material(missing["source"]) is None and missing["row"]["outcome"] == "linked"
            and "material" in missing["row"]["reason"], "Missing material hidden or guessed")
    require(unfamiliar["source"].PredefinedType == "USERDEFINED" and unfamiliar["row"]["outcome"] == "linked"
            and "kind of fitting" in unfamiliar["row"]["reason"], "Unrecognized fitting misdiagnosed")
    print("Source buildings: 3. Re-exported buildings:", len(after.by_type("IfcBuilding")))
    print("Verified three level and system identities, basin placement, and two distinct linked reasons.")


def verify(directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    cases = manifest["cases"]
    require(manifest["schema"] == "mutiny.ifc-campus/1" and sorted(i["name"] for i in cases) ==
            ["foreign-campus", "native-drain"], "Missing plumbing cases")
    for item in cases:
        source, after, elements, obs = corpus_case(directory, item)
        if item["name"] == "foreign-campus":
            campus(source, after, elements, obs)
        else:
            obj = obs["drain"]
            n = pipe(obj, elements, "sanitary", (0, 0, 600), (6000, 0, 475))
            require(n["size"] == dict(shape="pipe", material="pvc", nominalMm=101.6)
                    and get_material(obj["source"]).Name == get_material(obj["after"]).Name == "PVC DWV, schedule 40",
                    "Drain material changed")
            print("Verified native PVC drain with 125 mm fall over 6 m. No design policy inferred.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
