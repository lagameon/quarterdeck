import { expect, test } from "bun:test";
import { deviceAllowed, parseAllowedDevices } from "../lib/devices.ts";

const mac = ["100.64.0.1/32", "fd7a:115c:a1e0::1/128"], server = ["100.64.0.9/32", "fd7a:115c:a1e0::9/128"];

test("no list: every device passes (unchanged default)", () => {
  expect(deviceAllowed(parseAllowedDevices(undefined), server)).toBe(true);
});
test("with a list only the listed devices pass, by IPv4 or IPv6", () => {
  const l = parseAllowedDevices(["100.64.0.1"]);
  expect(deviceAllowed(l, mac)).toBe(true);
  expect(deviceAllowed(l, server)).toBe(false);
  expect(deviceAllowed(parseAllowedDevices(["FD7A:115C:A1E0::1"]), mac)).toBe(true);
});
test("a prefix of an address is not a match; missing addresses are refused", () => {
  const l = parseAllowedDevices(["100.64.0.1"]);
  expect(deviceAllowed(l, ["100.64.0.11/32"])).toBe(false);
  expect(deviceAllowed(l, undefined)).toBe(false);
});
test("empty list allows nobody; malformed values throw", () => {
  expect(deviceAllowed(parseAllowedDevices([]), mac)).toBe(false);
  for (const bad of ["100.64.0.1", ["my-mac"], [1], {}]) expect(() => parseAllowedDevices(bad)).toThrow();
});
