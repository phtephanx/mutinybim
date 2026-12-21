"""Run after run.ts <folder> --inline. Reopen both sides of each hosted connection."""
import json
import sys
from pathlib import Path

from verify import close, corpus_case, pset, require
from verify_services import check_inline, ports

REGULATOR = "pipe.gas.regulator"
DRIP = "pipe.gas.drip_leg"
COMMON = {"joint": "threaded", "takeout_mm": 0}
EXPECTED = {
    "pipe.gas.cock": ("shared-host", 762, COMMON),
    REGULATOR: ("shared-host", 1219.2, dict(COMMON, capacity_mbh=0, outlet_in_wc=7, role="line",
                                           vent="vent_limiter", zone_drop_in_wc=0.5)),
    DRIP: ("drip-host", 609.6, dict(COMMON, nipple_mm=101.6)),
}


def verify(directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    cases = manifest["cases"]
    require(manifest["schema"] == "mutiny.ifc-inline/1" and sorted(i["name"] for i in cases) ==
            ["known", "vendor"], "Missing paired inline cases")
    known = (directory / "known/source.ifc").read_bytes()
    vendor = (directory / "vendor/source.ifc").read_bytes()
    require(known != vendor and vendor.replace(b"'Vendor inline item'", b"'Gas pressure regulator'").replace(
        b"'vendor.unknown'", b"'pipe.gas.regulator'") == known, "The fixture changed more than identity")
    for item in cases:
        _source, _reexport, elements, obs = corpus_case(directory, item)
        require(len(item["selectors"]) == 5 and set(obs) == set(EXPECTED) | {"drip-host", "shared-host"},
                "Missing or ambiguous products")
        expected_ids = set()
        for family, (host_key, station, params) in EXPECTED.items():
            obj, host = obs[family], obs[host_key]
            pipe = host["native"]
            require(pipe and pipe["kind"] == "run_segment" and pipe["size"]["shape"] == "pipe"
                    and close(host["source_bounds_m"], host["landed_bounds_m"]), "Lost or moved host")
            before = obj["source"]
            require(before.is_a("IfcPipeFitting") and before.PredefinedType == "USERDEFINED", "Wrong input class")
            check_inline(before, host["source"])
            if item["name"] == "vendor" and family == REGULATOR:
                reason = obj["row"].get("reason", "")
                require(pset(before, "MutinyBIM_Fitting", "Family") == "vendor.unknown"
                        and obj["row"]["outcome"] == "linked" and "no inline item" in reason
                        and "Vendor inline item" in reason, "Unknown vendor was silently mapped or misdiagnosed")
                continue
            native = obj["native"]
            require(native and native["kind"] == "run_fitting" and native["fittingType"] == "accessory"
                    and native["family"] == family and native["params"] == params and native["ports"] == []
                    and native["host"] == {"segmentId": pipe["id"], "s": station, "side": 1}
                    and pipe["branches"].count(native["id"]) == 1, f"Wrong settings or host for {family}")
            expected_ids.add(native["id"])
            after = obj["after"]
            require(after.is_a("IfcPipeFitting") and after.PredefinedType == "USERDEFINED"
                    and close(obj["source_bounds_m"], obj["landed_bounds_m"]), f"Changed body for {family}")
            for product in (before, after):
                require(pset(product, "MutinyBIM_Fitting", "Family") == family, "Changed family")
                if family == DRIP:
                    require(pset(product, "MutinyBIM_Fitting", "Drip leg nipple length") == 101.6, "Lost length")
            check_inline(after, host["after"])
        actual = {e["id"] for e in elements.values() if e.get("fittingType") == "accessory"}
        require(actual == expected_ids, "Missing or invented accessory")
        for key in ("shared-host", "drip-host"):
            expected = 4 if key == "shared-host" and item["name"] == "known" else 2
            require(sum(p.Name == "Inline" for p in ports(obs[key]["after"])) == expected, "Orphan inline port")
    print("Verified 5 landed accessories with settings and two links each, plus one attributable vendor refusal.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
