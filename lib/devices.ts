// The optional "allowedDevices" list: which of the owner's Tailscale devices may use quarterdeck.

/** null = no list configured (every untagged device of the owner's). Anything malformed throws: a typo must
 *  stop the server, not quietly open it. An empty list allows no tailnet device at all. */
export function parseAllowedDevices(v: unknown): Set<string> | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !/^[0-9a-f.:]+$/i.test(x)))
    throw new Error('"allowedDevices" must be a list of Tailscale IPs, e.g. ["100.64.0.1"]');
  return new Set(v.map((x) => x.toLowerCase()));
}

/** addresses: Node.Addresses from `tailscale whois --json`, e.g. ["100.64.0.1/32", "fd7a:…/128"]. */
export function deviceAllowed(list: Set<string> | null, addresses: unknown): boolean {
  if (!list) return true;
  return Array.isArray(addresses) && addresses.some((a) => list.has(String(a).split("/")[0].toLowerCase()));
}
