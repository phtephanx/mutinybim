/**
 * Peer feature ids of contract 1.13.0 whose shapes live in files their lanes
 * own, declared here first so every peer names them the same way. Each is
 * advertised only once its writer and readers land.
 */

/** A wall's top tied to a level (with an offset) instead of a fixed height; lane A15. A peer without it is sent the height it works out to. */
export const WALLS_TOP_CONSTRAINT_FEATURE = "walls:top_constraint";

/** A wall's top or base bound to a surface (the structure above, a ceiling, a roof, the slab below) and its derived body profile. A peer without it is sent the height and offsets they work out to. */
export const WALLS_SURFACE_BINDING_FEATURE = "walls:surface_binding";

/** A wall end can name the receiving wall and its intended end or face. */
export const WALLS_END_ATTACHMENT_FEATURE = "walls:end_attachment";

/** Bodies by class (`kernel.class_solids`): the peer draws an add-on's body for elements of its classes; lane A15. */
export const PARTS_CLASS_SOLIDS_FEATURE = "parts:class_solids";

/** A slab's turned-down or thickened edges (`Slab.edgeThickenings`, `set_slab_edge_thickening`). A peer without it would drop the field, so writers refuse first. */
export const SLABS_EDGE_THICKENING_FEATURE = "slabs:edge_thickening";

/**
 * Associative placement: a component's `anchor` (what its plan position follows: an element, the centroid of several,
 * a grid intersection or a point on a grid line) and its `supports` (what it is built to carry, bookkeeping only),
 * written by `set_element_anchor` and `set_element_supports`, and dimension references to the middle of a side of a
 * point-placed element's plan box (`edge_minx` ... `edge_maxy`). A peer without it is sent none of these.
 */
export const PLACEMENT_ANCHORS_FEATURE = "placement:anchors";
