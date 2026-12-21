/**
 * Contract 1.11.0: peers that accept the `create_element` command family
 * (draw any line-, area- or point-placed kind whose row allows creation).
 * Declared in wave 0; advertised once lane A13a's commands land.
 */
export const ELEMENTS_CREATE_FEATURE = "elements:create";

/**
 * Contract 1.14.0: peers that accept `create_element` with a `polyline` placement (`points`, `closed`): an add-on
 * kind drawn along a path through many points (a swept cornice round a facade) takes its path as plan geometry, not
 * as text in a value. A peer without it is never sent one.
 */
export const ELEMENTS_CREATE_POLYLINE_FEATURE = "elements:create_polyline";

/**
 * Contract 1.14.0: peers that accept a `create_element` / `create_elements` value longer than 400 characters
 * (`PARAM_TEXT_DEFAULT_MAX`) where the add-on kind's create face declares a longer `maxLength` for it (a section's
 * outline through many corners, as text), up to `PARAM_TEXT_LONG_MAX`. A peer without it is never sent one.
 */
export const ELEMENTS_CREATE_LONG_VALUES_FEATURE = "elements:create_long_values";

/**
 * Contract 1.11.0: peers that read pipe specs by any add-on's id, not only
 * the names the core listed. Declared in wave 0; advertised once lane P13
 * opens the list.
 */
export const PIPES_OPEN_SPECS_FEATURE = "pipes:open_specs";
