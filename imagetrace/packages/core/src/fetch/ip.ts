import { BlockList, isIP } from "node:net";

/**
 * Non-public address space. A request may only connect to an address outside all of these.
 * Sources: IANA IPv4/IPv6 Special-Purpose Address Registries.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  // IPv4-mapped ::ffff:0:0/96 is handled in isPublicAddress: Node's BlockList would also
  // apply that rule to plain IPv4 addresses and block the whole IPv4 internet.
  ["64:ff9b::", 96], // NAT64 (could map to a private IPv4)
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard-only
  ["2001::", 23], // IETF protocol assignments (incl. Teredo)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (embeds an IPv4)
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** True only for a syntactically valid, globally routable unicast address. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  // IPv4-mapped/compatible IPv6 (::ffff:a.b.c.d, ::ffff:7f00:1, ...) is never used by public
  // DNS answers and could smuggle a private IPv4 address, so refuse it outright.
  if (version === 6 && /^(0{0,4}:){0,5}:?ffff:/i.test(address.replace(/^::/, "0::"))) return false;
  return !blocked.check(address, version === 4 ? "ipv4" : "ipv6");
}
