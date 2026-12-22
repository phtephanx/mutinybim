// The built-in predicate narrows readonly lists to any[]. Keep known element
// types intact and require callers to narrow entries from unknown inputs.
export const isReadonlyArray: (value: unknown) => value is readonly unknown[] = Array.isArray;
