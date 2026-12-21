"""Negative controls. No file is written and no manifest hash is changed."""

import json
from pathlib import Path
import sys
import unittest

import ifcopenshell

from verify_services import check, ports


class Mutations(unittest.TestCase):
    def setUp(self):
        name = "domestic-water-recirc-pressure-loss"
        self.data = json.loads((directory / (name + ".json")).read_text(encoding="utf-8"))
        self.model = ifcopenshell.open(str(directory / (name + ".ifc")))
        self.pipe = self.model.by_type("IfcPipeSegment")[0]
        self.solid = next(rep.Items[0] for rep in self.pipe.Representation.Representations
                          if rep.RepresentationIdentifier == "Body")

    def rejects(self, reason):
        with self.assertRaisesRegex(ValueError, reason):
            check(self.model, self.data)

    def test_nominal_body(self):
        key = next(k for k in self.data["dimensions"] if self.data["ids"][k] == self.pipe.GlobalId)
        self.solid.SweptArea.Radius = self.data["elements"][key]["size"]["nominalMm"] / 2
        self.rejects("outside diameter")

    def test_truncated_body_with_correct_ports(self):
        self.solid.Depth -= 1
        self.rejects("body end")

    def test_inline_cross_connection(self):
        fittings = [self.model.by_guid(self.data["ids"][key])
                    for key, e in self.data["elements"].items()
                    if e["kind"] == "run_fitting" and not e["ports"]]
        source = ports(fittings[0])[0].ConnectedTo[0]
        target = next(p.ConnectedTo[0].RelatedPort for f in fittings[1:] for p in ports(f)
                      if p.ConnectedTo[0].RelatedPort.Nests[0].RelatingObject
                      != source.RelatedPort.Nests[0].RelatingObject)
        source.RelatedPort = target
        self.rejects("original host")

    def test_missing_insulation_link(self):
        self.model.remove(self.model.by_type("IfcRelCoversBldgElements")[0])
        self.rejects("insulation host")

    def test_missing_accessory_port(self):
        fitting = next(self.model.by_guid(self.data["ids"][key])
                       for key, e in self.data["elements"].items()
                       if e["kind"] == "run_fitting" and not e["ports"])
        self.model.remove(ports(fitting)[0])
        self.rejects("lacks two ends")

    def test_fixture_units_changed(self):
        units = next(q for q in self.model.by_type("IfcQuantityNumber") if q.Name == "SupplyFixtureUnits")
        units.NumberValue += 1
        self.rejects("SupplyFixtureUnits")

    def test_disconnected_branch(self):
        branch = next(p for pipe in self.model.by_type("IfcPipeSegment")
                      for p in ports(pipe) if p.Name == "Branch")
        self.model.remove((branch.ConnectedTo + branch.ConnectedFrom)[0])
        self.rejects("ambiguous branch")

    def test_wrap_body_with_unchanged_quantity(self):
        pipe = next(p for p in self.model.by_type("IfcPipeSegment") if p.HasCoverings)
        cover = pipe.HasCoverings[0].RelatedCoverings[0]
        cover.Representation.Representations[0].Items[0].SweptArea.Radius += 1
        self.rejects("wrap bore")

    def test_missing_service(self):
        self.model.remove(self.pipe)
        self.rejects("unexpected IFC pipes")


if __name__ == "__main__":
    directory = Path(sys.argv.pop(1))
    unittest.main()
