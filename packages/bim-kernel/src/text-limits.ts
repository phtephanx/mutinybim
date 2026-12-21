/**
 * How long a text value may be. Every text value holds `PARAM_TEXT_DEFAULT_MAX` characters; a definition that
 * needs more (a part parameter's `maxLength`, a value an add-on kind's create face declares) may raise its own up to
 * `PARAM_TEXT_LONG_MAX`. An older peer takes only the default, so a longer value is gated on a protocol feature
 * (`parts:long_text_values`, `elements:create_long_values`).
 */

/** Default text parameter character limit (kept for older peers without `parts:long_text_values`). */
export const PARAM_TEXT_DEFAULT_MAX = 400;
/** Maximum text parameter character limit for structured text payloads when a field opts into `maxLength`. */
export const PARAM_TEXT_LONG_MAX = 65_536;
