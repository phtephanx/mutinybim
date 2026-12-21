"""Compare synthetic survey faces in metres after IFC placement and unit conversion."""

from collections import Counter
import math
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

import ifcopenshell
from ifcopenshell.util.placement import get_local_placement
from ifcopenshell.util.unit import calculate_unit_scale

from verify import require


def survey(source):
    root = ET.parse(source)
    require(root.find("Units/Metric").get("linearUnit") == "meter", "Expected metric survey")
    result = {}
    for surface in root.findall("Surfaces/Surface"):
        points = {}
        for point in surface.findall("Definition/Pnts/P"):
            north, east, elevation = map(float, point.text.split())
            points[point.get("id")] = (east, north, elevation)
        faces = Counter(tuple(sorted(points[i] for i in face.text.split()))
                        for face in surface.findall("Definition/Faces/F"))
        require(len(faces) == 4, "Expected four distinct faces per grade")
        result[surface.get("name")] = faces
    require(set(result) == {"Existing Grade", "Proposed Pad"}, "Survey is incomplete")
    return result


def terrain(model, expected, storey, elevation):
    scale = calculate_unit_scale(model)
    elements = model.by_type("IfcGeographicElement")
    require(Counter(e.Name for e in elements) == Counter(expected.keys()), "Terrain names or counts changed")
    for item in elements:
        level, = [rel.RelatingStructure for rel in item.ContainedInStructure]
        require(level.Name == storey and math.isclose(level.Elevation * scale, elevation), "Wrong terrain level")
        world = get_local_placement(item.ObjectPlacement)
        actual = Counter()
        for rep in item.Representation.Representations:
            if rep.RepresentationIdentifier != "Body":
                continue
            for solid in rep.Items:
                require(solid.is_a("IfcTriangulatedFaceSet") and solid.Closed, "Expected closed terrain prisms")
                points = [tuple(round(float(v) * scale, 6) for v in (world @ (*point, 1))[:3])
                          for point in solid.Coordinates.CoordList]
                # Upward-facing triangles alone carry the survey. Exclude sides and bases.
                for indices in solid.CoordIndex:
                    a, b, c = [points[index - 1] for index in indices]
                    if (b[0]-a[0]) * (c[1]-a[1]) > (b[1]-a[1]) * (c[0]-a[0]):
                        actual[tuple(sorted((a, b, c)))] += 1
        require(actual == expected[item.Name], f"{item.Name} world survey faces changed")


def verify_terrain(directory):
    expected = survey(directory / "survey.xml")
    for filename, level, height in [("L1.ifc", "Lower", 0), ("L2.ifc", "Upper", 4.25)]:
        model = ifcopenshell.open(str(directory / filename))
        terrain(model, expected, level, height)
        # Change only the placement, leaving the correct local coordinates untouched.
        point = model.by_type("IfcGeographicElement")[0].ObjectPlacement.RelativePlacement.Location
        x, y, z = point.Coordinates
        point.Coordinates = (x, y, z + 0.1 / calculate_unit_scale(model))
        try:
            terrain(model, expected, level, height)
        except ValueError as error:
            require("world survey faces changed" in str(error), "Unexpected mutation failure")
        else:
            raise AssertionError("Undetected vertical shift")
        print(filename, "both grades and eight faces verified, 100 mm shift rejected")


if __name__ == "__main__":
    verify_terrain(Path(sys.argv[1]))
