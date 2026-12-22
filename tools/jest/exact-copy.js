/**
 * Packs plain data into bytes and back without changing it. JSON would turn
 * -0 into 0, drop `undefined`, and lose which objects are frozen and which are
 * one object in two places. Node's own serializer keeps all but the frozen
 * ones, which are listed beside the data.
 */
import v8 from "node:v8";

/** `data` as bytes. Throws, naming the place, on anything it would change. */
export function pack(data) {
  const frozen = [];
  const seen = new Set();
  const refuse = (what, at) => { throw new Error(`tools/jest/exact-copy.js can't copy ${what}: ${at}`); };
  const visit = (value, at) => {
    if (typeof value === "function" || typeof value === "symbol") refuse(`a ${typeof value}`, at);
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== Array.prototype) refuse("a class instance", at);
    const isFrozen = Object.isFrozen(value);
    if (isFrozen) frozen.push(value);
    else if (!Object.isExtensible(value)) refuse("a sealed object", at);
    for (const key of Reflect.ownKeys(value)) {
      const property = Object.getOwnPropertyDescriptor(value, key);
      const isLength = Array.isArray(value) && key === "length"; // never enumerable or configurable
      if (typeof key === "symbol" || !("value" in property) || property.writable === isFrozen || (!isLength && (!property.enumerable || property.configurable === isFrozen))) refuse("a special property", `${at}.${String(key)}`);
      visit(property.value, `${at}.${key}`);
    }
  };
  visit(data, "data");
  return v8.serialize({ data, frozen });
}

/** A new copy from `pack`'s bytes. */
export function unpack(bytes) {
  const saved = v8.deserialize(bytes);
  // Node makes these objects outside the test's own realm, where they fail toStrictEqual. Make them again inside it.
  const made = new Map();
  const remake = (value) => {
    if (typeof value !== "object" || value === null) return value;
    let copy = made.get(value);
    if (copy) return copy;
    copy = Array.isArray(value) ? new Array(value.length) : {};
    made.set(value, copy);
    for (const key of Object.keys(value)) {
      const child = remake(value[key]);
      // An own field with this spelling is data. Assignment would call the inherited setter.
      if (key === "__proto__") Object.defineProperty(copy, key, { value: child, enumerable: true, writable: true, configurable: true });
      else copy[key] = child;
    }
    return copy;
  };
  const data = remake(saved.data);
  for (const value of saved.frozen) Object.freeze(made.get(value));
  return data;
}
