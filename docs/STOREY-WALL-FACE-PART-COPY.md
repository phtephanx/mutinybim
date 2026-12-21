# Review and remap one mounted part between storeys

For an isolated placement in a complete saved native model, select one unconnected wall-face part at
its type defaults. Name its existing wall and a different existing wall on
another storey. Supply a new unused part ID, a station from the destination
wall's drawn start, and the face on which the device belongs.

Use the `storey-wall-face-part-copy` worked script. The first run returns an
exact read-only review. Inspect the part and host ID map, shared type, and
destination position and rotation. Run it again with the same digest and
selection to stage the change, then use the normal approval. The authority
rechecks the model, saved revision and mapping at apply.
New reviews use SHA-512. The script and the authority also verify existing
SHA-256 and SHA-384 receipts using the recorded algorithm for both the part
and its optional branch.

An isolated copy gets a recalculated insertion on the destination finish face,
the same height above the wall base and a blank mark. No connection, circuit,
group membership, private note or instance values are cloned. Existing
service, load, annotation or active model dependencies block the copy instead
of being silently dropped. The worked script records a separate public change
note for the new work.

Missing records, stale reviews, occupied mounting stations and unsupported
wall or part configurations are refused. This is not a full clearance or
clash test, a general storey clone or a cross-model portability feature.

## Copy a dedicated branch with its device

On Showcase E-101, run the same example with `showcase=true`. The review maps
R-17 from the Level 1 studio partition to the Level 2 core wall. It names
the reused part and panel types, the panel and connector, the dedicated
branch at LP-1 position 17 and the new branch at position 19. It lists
the other devices and openings on the source wall that stay behind.
Use the same inputs and the returned digest to stage one atomic edit.
The host checks write access before sending it. A new review is required
if the model revision changes.

For other projects pass `circuit: { sourceLinkId, copyLinkId, panelId, position }`
to `building.storeyWallFacePartCopy`. Only a single-member electrical branch
with one position on the same panel is supported. Circuit descriptions and
device marks start blank. The electrical design is preserved. Routed circuits,
extra members and occupied positions are refused. The Electrical add-on
checks the branch and saves the device and branch together with
`copy_wall_face_device_with_branch`. The copy of the part alone uses the
kernel's `copy_wall_face_part_to_storey`. The destination wall must
have a flat base. The device bounds must fit below its lowest resolved top
and clear the openings and devices on that face. These checks cover the
selected host, not every object near the wall.
