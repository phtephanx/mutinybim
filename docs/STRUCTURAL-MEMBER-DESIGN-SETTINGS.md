# Structural member design settings

The Structural add-on stores member design inputs on the existing beam and column records. This is a settings contract; it does not run a strength or serviceability check and does not derive engineering assumptions from the drawn model.

## Member settings

The Inspector offers the fields below for selected structural members. Each field reports how many selected structural members support it. It identifies excluded members by model ID and explains whether the class does not define the field or the element is not a supported beam or column. A field with no applicable members shows that no selected structural member supports it and disables both edit actions.

Choice fields distinguish three UI states: a common value displays that value, mixed effective values display **Mixed**, and values absent from every applicable member display **Unset**. Mixed-source provenance is shown separately: a common effective value may still report that sources vary because some members inherit it while others override it. `Mixed` is a display state only and is never a stored engineering value. Bulk edits write only to selected members that support the field. Larger selections use a single undoable batch of `set_element_values` commands. Other mixed fields and type definitions remain untouched.

| Field | Stored key | Applicability | Stored units / choices |
| --- | --- | --- | --- |
| Section | `struct.section` | Existing structural beam and column classes | Registered steel and precast section catalogue choices |
| Steel grade | `struct.grade` | Steel beams and columns | Existing choices: A992, A36, A572 Gr. 50 |
| Section behavior | `struct.section_behavior` | Sectioned beams and columns | `Non-composite`, `Composite`; Composite records intent only |
| Boundary condition | `struct.boundary_condition` | Sectioned beams and columns | `Fixed–Fixed`, `Pinned–Pinned`, `Fixed–Pinned`, `Pinned–Fixed`, `Cantilever` |
| Top flange continuously restrained | `struct.top_flange_continuously_restrained` | Steel beams | Boolean; unset means unknown |
| Bottom flange continuously restrained | `struct.bottom_flange_continuously_restrained` | Steel beams | Boolean; unset means unknown |
| Unbraced length (Lb) | `struct.unbraced_length` | Steel beams | Positive length, stored in mm |
| Moment gradient factor (Cb) | `struct.moment_gradient_factor` | Steel beams | Positive dimensionless value |
| Relative serviceability limit (L/Δ) | `struct.serviceability.relative_deflection_limit` | Structural beams | Positive denominator; 360 represents L/360 |
| Absolute serviceability limit | `struct.serviceability.absolute_deflection_limit` | Structural beams | Positive length, stored in mm |

Length inputs use the model's display units in the Inspector and convert to each field's declared stored unit. The absolute deflection input uses inches in an imperial model and millimetres in a metric model. The value 0, an empty value, or a missing field is not treated as a valid limit.

## Inheritance and persistence

The existing kernel value contract supplies type defaults unless a member has its own value. A member value takes precedence. Clearing a member value removes its override and restores the type value; if the member has no type value, the setting is unset. The Inspector reports whether a value is a member value or comes from the type. The type editor distinguishes an unset flange restraint from explicit Yes and No values. Editing type defaults uses the existing Edit Type dialog and warns that the change affects every member using that type. The Structural entry point filters that dialog to the member settings above; it does not expose project-wide criteria or the legacy `struct.elastic_modulus` field. A bulk edit is one model command, so the existing command history can undo and redo the whole selection edit together.

Values are ordinary registered Structural pack parameters stored in the model's existing `values` record, so save/reload uses the existing model persistence. Scripts can set the same keys through the existing `set_element_values` command. No new settings store, schema, or kernel command is introduced.

## Limits and exclusions

- Project codes remain in Structural Code of Record (#77); project loads remain separate (#79). Neither belongs to a member override.
- `material.id` remains the existing material/finish selection. `struct.grade` is the separate steel grade input.
- `struct.elastic_modulus` is retained for backward compatibility but is not added to this member design settings surface; project-wide E assumptions are outside this issue.
- Values do not currently populate or validate W-beam strength-calculation inputs. The W-beam calculations continue to require explicit caller-supplied demands, material, restraint, Lb, and Cb as defined by their existing contracts.
- Selecting Composite does not enable composite analysis. Boundary conditions, flange restraint, Lb, Cb, and limits are never inferred from connectivity, supports, geometry, load cases, or code editions.
- This settings work does not add calculations, load combinations, global serviceability criteria, LRFD/ASD project settings, Inspector calculations, schedules, or calculation sheets.

## Script example

`packages/bim-script/examples/structural-member-settings.ts` shows the existing script command for setting type defaults and a member override. It records the supplied values only; the synthetic values are illustrative and are not design recommendations.
