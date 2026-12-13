import { BlockList, isIP } from "node:net";

// IPv4 ranges that are not public websites: this machine, private networks, link-local addresses (where
// cloud providers answer with server secrets), and ranges reserved for tests, multicast or future use.
const NON_PUBLIC_IPV4 = new BlockList();
NON_PUBLIC_IPV4.addSubnet("0.0.0.0", 8);
NON_PUBLIC_IPV4.addSubnet("10.0.0.0", 8);
NON_PUBLIC_IPV4.addSubnet("100.64.0.0", 10);
NON_PUBLIC_IPV4.addSubnet("127.0.0.0", 8);
NON_PUBLIC_IPV4.addSubnet("169.254.0.0", 16);
NON_PUBLIC_IPV4.addSubnet("172.16.0.0", 12);
NON_PUBLIC_IPV4.addSubnet("192.0.0.0", 24);
NON_PUBLIC_IPV4.addSubnet("192.0.2.0", 24);
NON_PUBLIC_IPV4.addSubnet("192.88.99.0", 24);
NON_PUBLIC_IPV4.addSubnet("192.168.0.0", 16);
NON_PUBLIC_IPV4.addSubnet("198.18.0.0", 15);
NON_PUBLIC_IPV4.addSubnet("198.51.100.0", 24);
NON_PUBLIC_IPV4.addSubnet("203.0.113.0", 24);
NON_PUBLIC_IPV4.addSubnet("224.0.0.0", 4);
NON_PUBLIC_IPV4.addSubnet("240.0.0.0", 4);

// All public IPv6 addresses are in 2000::/3. Everything outside it is private, local or a wrapped IPv4 address.
const PUBLIC_IPV6 = new BlockList();
PUBLIC_IPV6.addSubnet("2000::", 3, "ipv6");
// Parts of 2000::/3 that are not public websites: special protocols, examples, and wrapped IPv4 addresses.
const NON_PUBLIC_IPV6 = new BlockList();
NON_PUBLIC_IPV6.addSubnet("2001::", 23, "ipv6");
NON_PUBLIC_IPV6.addSubnet("2001:db8::", 32, "ipv6");
NON_PUBLIC_IPV6.addSubnet("2002::", 16, "ipv6");

// Name endings that only exist inside a computer or a private network.
const PRIVATE_NAME_ENDINGS = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];

/** Reads facts from a web page address. Addresses must already be valid and normalized (see the validation schema). */
export class WebPageAddressMapper {
  private constructor() {}

  /**
   * False when the address itself points to this machine or a private network. The name is not looked up,
   * so a public name that leads to a private address is not noticed here: whoever opens the page must check again.
   */
  static isPublic(address: string): boolean {
    // URL has already turned other spellings of an IPv4 address (2130706433, 0x7f.1) into the usual one.
    // IPv6 addresses are written in brackets, and a name may end with a dot that changes nothing.
    const host = new URL(address).hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
    const family = isIP(host);
    if (family === 4) return !NON_PUBLIC_IPV4.check(host);
    if (family === 6) return PUBLIC_IPV6.check(host, "ipv6") && !NON_PUBLIC_IPV6.check(host, "ipv6");
    // A name without a dot ("localhost", "intranet") is never a public website.
    return host.includes(".") && !PRIVATE_NAME_ENDINGS.some(ending => host.endsWith(ending));
  }

  /**
   * The address without its "#section", which only scrolls inside the page. Two addresses with the same
   * result are the same page. "#/..." and "#!..." are kept, because some sites use them for different pages.
   */
  static toPageKey(address: string): string {
    const url = new URL(address);
    if (!/^#[/!]/.test(url.hash)) url.hash = "";
    return url.href;
  }
}
