# SPDX-License-Identifier: Apache-2.0
"""Mutation tests for the Station 9 fast tier: each case changes one input and asserts the runner notices.

  python3 benchmarks/station-9/test-mutations.py        (from the repository root, after npm ci)

The runner is bundled into one JavaScript file, so a case doesn't compile the packages again. Each case gets its own
temporary folder with a copy of that file, answers.json and a link to the model folder, so the committed files are
never touched and up to four cases run at once. The engine runs once (--write-output); the cases then check edited
copies of that result with --output, plus a few engine-mode and setup cases. Results print in the order the cases are
written here. Exit 0 when every case behaves as expected.
After the method of the external review of this folder (synthetic probes, one change at a time).
"""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import math
import os
import re
import shutil
import subprocess
import sys

ROOT = Path.cwd()
SRC = ROOT / "benchmarks/station-9"
if not (SRC / "run.mts").exists() or not (ROOT / "node_modules/esbuild").exists():
    sys.exit("run from the repository root after npm ci")
# The banner gives bundled CommonJS packages the require() they expect.
BUNDLE = """
import { build } from "esbuild";
await build({ entryPoints: [process.argv[1]], outfile: process.argv[2], bundle: true, platform: "node", format: "esm", logLevel: "error",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } });
"""
ROW = re.compile(r"^\s*(PASS|FAIL|XPASS|XFAIL|TODO|SKIP)\s+(\S+)", re.M)
pending = []

with TemporaryDirectory() as tmp, ThreadPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
    tmp = Path(tmp)
    runner = tmp / "run.mjs"
    subprocess.run(["node", "--input-type=module", "-e", BUNDLE, str(SRC / "run.mts"), str(runner)], cwd=ROOT, check=True)
    base_answers = json.loads((SRC / "answers.json").read_text())

    def run(args, answers=None, output=None, keep_answers=False):
        with TemporaryDirectory(dir=tmp) as work:
            work = Path(work)
            shutil.copy(runner, work)
            shutil.copy(SRC / "opening-fragments.mts", work)  # bundled too; a case aims --json at this file
            (work / "model").symlink_to(SRC / "model", target_is_directory=True)
            text_in = answers if isinstance(answers, str) else json.dumps(answers or base_answers)
            (work / "answers.json").write_text(text_in)
            extra = []
            if output is not None:
                (work / "out.json").write_text(json.dumps(output))
                extra = ["--output", str(work / "out.json")]
            p = subprocess.run(["node", str(work / "run.mjs"), *args, *extra], capture_output=True, text=True, cwd=work)
            note = "" if not keep_answers or (work / "answers.json").read_text() == text_in else "ANSWERS-OVERWRITTEN"
            return p.returncode, {c: o for o, c in ROW.findall(p.stdout)}, p.stdout + p.stderr + note

    # The engine's own result, once.
    env_file = tmp / "engine-output.json"
    rc, rows, text = run(["--write-output", str(env_file)])
    assert rc == 0, f"baseline engine run exited {rc}:\n{text[-800:]}"
    ENV = json.loads(env_file.read_text())
    bay_no = base_answers["answers"]["bay.space"]["value"]["number"]
    bay_i = next(i for i, s in enumerate(ENV["boundaries"]["spaces"]) if str(s["spaceNumber"]) == bay_no)

    def case(name, *args, **kwargs):
        pending.append((name, pool.submit(problems, *args, **kwargs)))

    def problems(want_rc, want=None, args=(), answers=None, output=None, absent=None, keep_answers=False, has=None):
        rc, rows, text = run(list(args), answers, output, keep_answers)
        if keep_answers and "ANSWERS-OVERWRITTEN" in text:
            absent = "ANSWERS-OVERWRITTEN"
        bad = []
        if rc != want_rc:
            bad.append(f"exit {rc}, wanted {want_rc}")
        for cid, o in (want or {}).items():
            if rows.get(cid) != o:
                bad.append(f"{cid} {rows.get(cid)}, wanted {o}")
        if absent and absent in text:
            bad.append("output shows a value it should not")
        if has and has not in text:
            bad.append(f"no '{has}' in the output: the exit came from something else")
        return bad

    import gzip
    MODEL = json.loads(gzip.decompress((SRC / base_answers["export"]["file"]).read_bytes()))
    def door_ids():
        marks = {d["mark"] for d in base_answers["answers"]["bay.doors"]["value"]}
        return {el["id"] for el in MODEL["elements"].values() if el.get("kind") == "opening" and el.get("mark") in marks}

    def ans(edit):
        a = deepcopy(base_answers)
        edit(a["answers"])
        return a

    def out(edit):
        e = deepcopy(ENV)
        edit(e, e["boundaries"]["spaces"][bay_i])
        return e

    # Baselines.
    case("engine output including the genuine GV007 split checked as --output", 0, {"bay.door-sizes": "PASS", "bay.doors-in-envelope": "PASS", "bay.net-wall-area": "PASS"}, output=ENV)

    def bay_pieces(b):
        return [(s, x) for s in b["surfaces"] if s["category"] == "exterior_wall"
                for x in s.get("subSurfaces", []) if x["elementId"] in door_ids()]

    def swap_ids(e, b):
        (_, left), (_, right) = bay_pieces(b)[:2]
        left["elementId"], right["elementId"] = right["elementId"], left["elementId"]
    case("two bay door identities swapped without changing count or totals", 1,
         {"bay.doors-in-envelope": "PASS", "bay.net-wall-area": "PASS", "bay.door-host-placement": "FAIL"},
         output=out(swap_ids), has="not on its saved exterior wall")

    def move_piece(e, b):
        _, door = bay_pieces(b)[0]
        for vertex in door["verticesMm"]:
            vertex[0] += 300
    case("one bay opening shifted along its saved host without changing size", 1,
         {"bay.door-sizes": "PASS", "bay.doors-in-envelope": "PASS", "bay.net-wall-area": "PASS", "bay.door-host-placement": "FAIL"},
         output=out(move_piece), has="different opening position or dimensions")

    # Reordering a door's corners from [0,1,2,3] to [0,2,1,3] keeps the same four points but crosses the
    # outline into a bow tie with no area. Starting at another corner or walking the loop backwards is fine.
    def cross_corners(e, b):
        _, door = bay_pieces(b)[0]
        v = door["verticesMm"]
        door["verticesMm"] = [v[0], v[2], v[1], v[3]]
    case("one bay door's corners reordered into a crossed loop", 1,
         {"bay.door-sizes": "PASS", "bay.doors-in-envelope": "PASS", "bay.net-wall-area": "PASS", "bay.door-host-placement": "FAIL"},
         output=out(cross_corners), has="crossed order")

    def rotate_and_reverse_corners(e, b):
        (_, first), (_, second) = bay_pieces(b)[:2]
        first["verticesMm"] = first["verticesMm"][1:] + first["verticesMm"][:1]
        second["verticesMm"] = second["verticesMm"][::-1]
    case("bay door corners starting at another corner or walked backwards", 0,
         {"bay.door-host-placement": "PASS"}, output=out(rotate_and_reverse_corners))

    def wrong_parent_reference(e, b):
        (_, door), (other, _) = bay_pieces(b)[:2]
        door["hostSurfaceId"] = other["id"]
    case("correct polygon and element on a different claimed analytical wall", 1,
         {"bay.doors-in-envelope": "PASS", "bay.door-host-placement": "FAIL"},
         output=out(wrong_parent_reference), has="not on its saved exterior wall")

    # Section 2: checks that passed on incomplete evidence.
    case("four door rows removed", 1, {"bay.door-sizes": "FAIL", "bay.doors-in-envelope": "FAIL", "bay.net-wall-area": "FAIL"},
         answers=ans(lambda A: A["bay.doors"].update(value=A["bay.doors"]["value"][:1])), output=ENV)
    case("a door mark repeated", 1, {"bay.door-sizes": "FAIL"},
         answers=ans(lambda A: A["bay.doors"]["value"][1].update(mark=A["bay.doors"]["value"][0]["mark"])), output=ENV)
    case("door count lowered to 4", 1, {"bay.door-sizes": "FAIL", "bay.doors-in-envelope": "FAIL"},
         answers=ans(lambda A: A["bay.doors"].update(count=4)), output=ENV)
    case("gross area anchor removed", 1, {"bay.net-wall-area": "FAIL"},
         answers=ans(lambda A: A.pop("bay.exteriorWallGross")), output=ENV)

    def shift_gross(e, b):
        door_m2 = sum(d["widthMm"] * d["heightMm"] / 1e6 for d in base_answers["answers"]["bay.doors"]["value"])
        b["exteriorWallGrossAreaM2"] = 10000
        b["exteriorWallNetAreaM2"] = 10000 - door_m2
    case("gross and net shifted together", 1, {"bay.net-wall-area": "FAIL"}, output=out(shift_gross))
    case("output without audit", 1, has="OUTPUT INVALID", output=out(lambda e, b: e.pop("audit")))
    case("output without kinds", 1, has="OUTPUT INVALID", output=out(lambda e, b: e.pop("kinds")))
    case("made-up floor category", 1, has="OUTPUT INVALID", output=out(lambda e, b: b["surfaces"][0].update(category="floor_fake")))
    case("sub-surface id not a string", 1, has="OUTPUT INVALID",
         output=out(lambda e, b: next(s for s in b["surfaces"] if s.get("subSurfaces"))["subSurfaces"][0].update(elementId=7)))
    case("issue id is a space, not an opening", 1, {"cross.issues": "FAIL"},
         output=out(lambda e, b: e["audit"]["openingGeometryIssues"].append({"elementId": b["spaceId"]})))

    # The #433 symptom coming back (only D1117-A in the envelope, net less one door) is now a regression.
    def reopen_gap(e, b):
        keep = {el["id"] for el in MODEL["elements"].values() if el.get("kind") == "opening" and el.get("mark") == "D1117-A"}
        drop = door_ids() - keep
        for su in b["surfaces"]:
            su["subSurfaces"] = [x for x in su.get("subSurfaces", []) if x["elementId"] not in drop]
        one_m2 = next(d["widthMm"] * d["heightMm"] / 1e6 for d in base_answers["answers"]["bay.doors"]["value"] if d["mark"] == "D1117-A")
        b["exteriorWallNetAreaM2"] = base_answers["answers"]["bay.exteriorWallGross"]["value"]["m2"] - one_m2
    case("the #433 gap reopened in the result", 1, {"bay.doors-in-envelope": "FAIL", "bay.net-wall-area": "FAIL"}, output=out(reopen_gap))

    case("ERV leaving air moved off the schedule", 1, {"m7.erv-leaving-air": "FAIL"},
         answers=ans(lambda A: A["erv.ERV-1"]["value"].update(leavingC=20)))

    # From the outside review of 3 Dec (threat ids in brackets).
    other_i = next(i for i, sp in enumerate(ENV["boundaries"]["spaces"]) if i != bay_i)
    def swap_bay(e, b):
        b["spaceNumber"] = "999"
        e["boundaries"]["spaces"][other_i]["spaceNumber"] = bay_no
    case("[T13] bay number moved to another space", 1, {"bay.watertight": "FAIL"}, has="claimed by", output=out(swap_bay))
    case("[T13] bay number on two spaces", 1, {"bay.watertight": "FAIL"}, has="claimed by",
         output=out(lambda e, b: e["boundaries"]["spaces"][other_i].update(spaceNumber=bay_no)))
    case("[T17] issue id names an inherited property", 1, {"cross.issues": "FAIL"},
         output=out(lambda e, b: e["audit"]["openingGeometryIssues"].append({"elementId": "constructor"})))
    case("[T11] closure flux as a string", 1, has="OUTPUT INVALID", output=out(lambda e, b: b.update(closureFluxM2="0")))
    case("[T11] net area as a string", 1, has="OUTPUT INVALID", output=out(lambda e, b: b.update(exteriorWallNetAreaM2=str(b["exteriorWallNetAreaM2"]))))
    def dup_sub(e, b):
        su = next(s for s in b["surfaces"] if s.get("subSurfaces"))
        su["subSurfaces"].append(dict(su["subSurfaces"][0]))
    case("[M17] the same opening twice on one surface", 1, has="OUTPUT INVALID", output=out(dup_sub))
    # The engine emits two real pieces of GV007 in room 108. A copied record on a second face is not a split.
    def split(e):
        room = next(s for s in e["boundaries"]["spaces"] if s["spaceId"] == "s9ac-space-L1-108")
        pieces = [(su, p) for su in room["surfaces"] for p in su.get("subSurfaces", []) if p["elementId"] == "s9ac-win-L1-GV007"]
        assert len(pieces) == 2
        return sorted(pieces, key=lambda pair: min(v[1] for v in pair[1]["verticesMm"]))

    assert sum(p["widthMm"] for _, p in split(ENV)) == 850

    def rotate_split(e, _b):
        angle = math.radians(37)
        cos, sin = math.cos(angle), math.sin(angle)
        for wall, p in split(e):
            for entry in (wall, p):
                entry["verticesMm"] = [[x * cos - y * sin, x * sin + y * cos, z] for x, y, z in entry["verticesMm"]]
        next(s for s in e["boundaries"]["spaces"] if s["spaceId"] == "s9ac-space-L1-108")["surfaces"].reverse()
    case("rotated and reordered valid split", 0, output=out(rotate_split))

    def overlapping_hosts(e, _b):
        (_, left), (wall, _) = split(e)
        seam = max(v[1] for v in left["verticesMm"])
        wall["verticesMm"] = [[x, y - 10 if y == seam else y, z] for x, y, z in wall["verticesMm"]]
    case("adjoining fragments on overlapping hosts", 1, has="supporting faces do not meet", output=out(overlapping_hosts))
    case("adjoining fragments with a roof as the second host", 1, has="supporting face is not a wall",
         output=out(lambda e, b: split(e)[1][0].update(category="roof")))

    def overlap_split(e, _b):
        (_, left), (wall, right) = split(e)
        seam = max(v[1] for v in left["verticesMm"])
        for entry in (wall, right):
            entry["verticesMm"] = [[x, y - 10 if y == seam else y, z] for x, y, z in entry["verticesMm"]]
    case("two fragments overlap despite distinct IDs and containing faces", 1, has="fragments overlap", output=out(overlap_split))

    def leave_split_gap(e, _b):
        (_, left), (_, right) = split(e)
        seam = max(v[1] for v in left["verticesMm"])
        right["verticesMm"] = [[x, y + 10 if y == seam else y, z] for x, y, z in right["verticesMm"]]
    case("two fragments have a gap", 1, has="fragments have a gap", output=out(leave_split_gap))

    def copy_geometry(e, _b):
        (left_wall, left), (right_wall, right) = split(e)
        right_wall["verticesMm"] = deepcopy(left_wall["verticesMm"])
        right["verticesMm"] = deepcopy(left["verticesMm"])
    case("opening and wall geometry copied under distinct IDs", 1, has="fragments overlap", output=out(copy_geometry))

    def forget_split_host(e, _b):
        (left_wall, _), (_, right) = split(e)
        right["hostSurfaceId"] = left_wall["id"]
    case("fragment claims the wrong host", 1, has="distinct supporting faces", output=out(forget_split_host))

    case("split fragment has no vertices", 1, has="need coplanar rectangular vertices",
         output=out(lambda e, b: split(e)[1][1].pop("verticesMm")))

    # Split a pinned bay door and its own wall into adjoining rectangles along their common x span.
    # This preserves aperture/host extent and area, so generic geometry passes. The named saved-placement check
    # must still catch that this particular scheduled door, unlike GV007, should have exactly one piece.
    def split_bay_door(_e, b):
        wall, door = bay_pieces(b)[0]
        assert wall["subSurfaces"] == [door]
        assert len({v[1] for entry in (wall, door) for v in entry["verticesMm"]}) == 1
        xs = [v[0] for v in door["verticesMm"]]
        seam = (min(xs) + max(xs)) / 2

        def half(entry, limit):
            vertices = [[limit(x, seam), y, z] for x, y, z in entry["verticesMm"]]
            vx, vz = [v[0] for v in vertices], [v[2] for v in vertices]
            width = max(vx) - min(vx)
            assert width > 0
            return {**entry, "verticesMm": vertices, "grossAreaM2": width * (max(vz) - min(vz)) / 1e6}

        halves = []
        for suffix, limit in (("", min), (":split-control", max)):
            host = half(wall, limit)
            part = half(door, limit)
            xs = [v[0] for v in part["verticesMm"]]
            origin = min(v[0] for v in host["verticesMm"])
            part.update(id=door["id"] + suffix, hostSurfaceId=wall["id"] + suffix,
                        widthMm=max(xs) - min(xs), alongStartMm=min(xs) - origin, alongEndMm=max(xs) - origin)
            host.update(id=wall["id"] + suffix, subSurfaces=[part], netAreaM2=host["grossAreaM2"] - part["grossAreaM2"])
            halves.append(host)
        assert math.isclose(sum(h["grossAreaM2"] for h in halves), wall["grossAreaM2"])
        assert math.isclose(sum(h["subSurfaces"][0]["grossAreaM2"] for h in halves), door["grossAreaM2"])
        i = b["surfaces"].index(wall)
        b["surfaces"][i:i + 1] = halves

    case("a geometrically valid split still fails the named scheduled bay door placement check", 1,
         {"cross.openings": "PASS", "bay.doors-in-envelope": "PASS", "bay.net-wall-area": "PASS",
          "bay.door-host-placement": "FAIL"}, output=out(split_bay_door), has="has 2 pieces", absent="OUTPUT INVALID")
    # A copied surface record (same id, same sub-surfaces) must not slip through as a second face.
    def dup_surface(e, b):
        su = next(s for s in b["surfaces"] if s.get("subSurfaces"))
        b["surfaces"].append(deepcopy(su))
    case("a surface record copied within a space", 1, has="surface ids repeated within one space", output=out(dup_surface))
    case("a surface without an id", 1, has="surfaces without an id", output=out(lambda e, b: b["surfaces"][0].pop("id")))

    def no_doors(e, b):
        ids = door_ids()
        for su in b["surfaces"]:
            su["subSurfaces"] = [x for x in su.get("subSurfaces", []) if x["elementId"] not in ids]
    case("[T05] no bay door at all in the envelope", 1, {"bay.doors-in-envelope": "FAIL"}, output=out(no_doors))
    def net_five(e, b):
        reopen_gap(e, b)
        door_m2 = sum(d["widthMm"] * d["heightMm"] / 1e6 for d in base_answers["answers"]["bay.doors"]["value"])
        b["exteriorWallNetAreaM2"] = b["exteriorWallGrossAreaM2"] - door_m2
    case("[T21] one door in the envelope but five deducted", 1, {"bay.net-wall-area": "FAIL"}, has="does not deduct", output=out(net_five))
    case("[T24] ERV op refuses its inputs (latent 150 %)", 1, {"m7.erv-leaving-air": "FAIL"}, has="op failed",
         answers=ans(lambda A: A["erv.ERV-1"]["value"].update(latentPct=150)))

    def checks_edit(edit):
        a = deepcopy(base_answers)
        edit(a["checks"])
        return a
    case("[T02] a check row deleted", 3, has="differ from the runner's registry", answers=checks_edit(lambda C: C.pop(next(i for i, c in enumerate(C) if c["id"] == "cross.floors"))))
    case("[T03] a check row duplicated", 3, has="a check id repeats", answers=checks_edit(lambda C: C.append(deepcopy(C[0]))))
    case("[T03] an active check marked planned", 3, has="tier or status changed", answers=checks_edit(lambda C: next(c for c in C if c["id"] == "cross.floors").update(status="planned")))
    case("[T04] a passing check marked as a known gap", 3, has="marked as a known gap", answers=checks_edit(lambda C: next(c for c in C if c["id"] == "cross.floors").update(expected="fail")))
    case("[T11] a tolerance that is not a positive number", 3, has="is not a positive number", answers={**base_answers, "tolerances": {**base_answers["tolerances"], "areaM2": -1}})
    case("[T06] unknown flag", 3, has="unknown argument", args=["--tir", "fast"])
    case("[T06] --tier with no value", 3, has="needs a value", args=["--tier"])
    case("[T10] answers.json not JSON", 3, has="cannot read answers.json", answers="{not json")
    case("[T28] --json aimed at an input", 3, has="would overwrite an input", args=["--json", "answers.json"], keep_answers=True)
    case("--json aimed at the split verifier", 3, has="would overwrite an input", args=["--json", "opening-fragments.mts"])

    # Section 7: exit codes and CI output.
    case("export digest mismatch", 3, has="is not the one answers.json was written for", answers={**base_answers, "export": {**base_answers["export"], "sha256": "0" * 64}})
    case("unknown tier", 3, has="unknown --tier", args=["--tier", "fas"])
    case("tier with no executable check", 3, has="no check executed", args=["--tier", "heavy"])
    case("--ci prints no door marks", 0, args=["--ci"], output=ENV, absent=base_answers["answers"]["bay.doors"]["value"][0]["mark"])

    failures = []
    for name, result in pending:
        try:
            bad = result.result()
        except Exception as error:
            bad = [f"the case could not be checked: {error!r}"]
        line = name + (f": {'; '.join(bad)}" if bad else "")
        print(f"{'FAIL' if bad else 'ok  '} {line}", flush=True)
        if bad:
            failures.append(line)

if failures:
    # ci-report.cjs shows the indented lines under "problem(s):" on the pull request.
    print(f"\n{len(failures)} of {len(pending)} mutation cases misbehaved, problem(s):")
    print("\n".join(f"  {line}" for line in failures))
    sys.exit(1)
print(f"\nall {len(pending)} mutation cases behave as expected")
