# Review an interior room-hosted finish

Use a complete saved model read. Name an exact drawn rectangular native space,
an uncut flat rectangular slab on the next uniquely identified building story,
and a saved ceiling type. Pick a four-corner horizontal rectangle strictly
inside both saved footprints. This mode refuses edge contact, conflicting
ceilings, slab openings or attached cutters, unknown layout, and stale pins.

Set the intended plane height above the lower level datum and the chosen
minimum datum height and gap below the named slab's underside. These are
project inputs, not default code requirements or a clearance from an
independently surveyed finished floor. The slab is a geometric reference,
not a designed suspension connection. Select the finish-only assumption.
When the finish type states a thickness, the gap is measured from the top of
the finish; its height stays the underside.

Call `building.reviewHostedFinish` without a confirmation to read the exact
plan area, underside elevation, and gap. New receipts use SHA-512. Confirmation
checks the exact reviewed content using the algorithm on the receipt, including
SHA-384 and earlier SHA-256 receipts. Submit the reviewed digest to
propose just the one native space-hosted cloud ceiling. Then approve through
the ordinary script preview. No host, slab, opening, load or support is
added or changed. The worked `hosted-finish` script includes a public note.
On models that keep Storybook change notes, the preview therefore lists
two creations, the ceiling and its change note.

The worked example shows the patch on the lower reflected ceiling plan.
G-915 also shows the upper plan and a section crossing the finish. After
approval, the section spans 3 m at elevation 38.8 m. The 250 mm slab underside
is at 39.75 m, leaving 950 mm clear. The view spans both levels.

On Showcase A-201 the Print 105 inset shows an existing 1800 mm cut at
2700 mm above Level 1. This demonstrates drawing only. Use the separate
G-915 exercise to review a proposed finish under an uncut rectangular slab.
Only horizontal, four-corner room-hosted clouds without holes are included
in this section treatment. A cut along an outside edge has no interior span.
