import net from "node:net";

function ipv4ToInt(ip: string): number {
    const parts = ip.split(".").map(Number);
    return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function parseIpv6Hextets(ip: string): number[] | null {
    const clean = ip.toLowerCase().split("%", 1)[0];
    if (!clean) return null;

    // Handle trailing dotted-quad IPv4 inside IPv6 (e.g. ::ffff:127.0.0.1)
    let work = clean;
    const lastColon = work.lastIndexOf(":");
    if (lastColon !== -1 && work.slice(lastColon + 1).includes(".")) {
        const ipv4Part = work.slice(lastColon + 1);
        if (net.isIP(ipv4Part) !== 4) return null;
        const octets = ipv4Part.split(".").map(Number);
        const hi = ((octets[0] << 8) | octets[1]).toString(16);
        const lo = ((octets[2] << 8) | octets[3]).toString(16);
        work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
    }

    const halves = work.split("::");
    if (halves.length > 2) return null;

    const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];

    const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    if (halves.length === 2 && missing < 0) return null;
    if (halves.length === 1 && left.length !== 8) return null;

    const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
    if (groups.length !== 8) return null;

    const out: number[] = [];
    for (const group of groups) {
        if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
        out.push(Number.parseInt(group, 16));
    }
    return out;
}

function hextetsToIpv4(h6: number, h7: number): string {
    return `${(h6 >>> 8) & 0xff}.${h6 & 0xff}.${(h7 >>> 8) & 0xff}.${h7 & 0xff}`;
}

export function isPrivateOrReservedIp(ip: string): boolean {
    const kind = net.isIP(ip);
    if (kind === 0) return true;

    if (kind === 4) {
        const n = ipv4ToInt(ip);
        // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8,
        // 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24,
        // 192.88.99.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24,
        // 203.0.113.0/24, 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
        if (n >>> 24 === 0) return true;
        if (n >>> 24 === 10) return true;
        if (n >>> 22 === ((100 << 2) | 1)) return true; // 100.64.0.0/10
        if (n >>> 24 === 127) return true;
        if (n >>> 16 === ((169 << 8) | 254)) return true;
        if (n >>> 20 === ((172 << 4) | 1)) return true; // 172.16.0.0/12
        if (n >>> 8 === ((192 << 16) | 0)) return true;
        if (n >>> 8 === ((192 << 16) | 2)) return true;
        if (n >>> 8 === ((192 << 16) | (88 << 8) | 99)) return true; // 192.88.99.0/24
        if (n >>> 16 === ((192 << 8) | 168)) return true;
        if (n >>> 17 === ((198 << 7) | 9)) return true; // 198.18.0.0/15
        if (n >>> 8 === ((198 << 16) | (51 << 8) | 100)) return true;
        if (n >>> 8 === ((203 << 16) | (0 << 8) | 113)) return true;
        if (n >>> 28 >= 14) return true; // 224.0.0.0+
        return false;
    }

    const h = parseIpv6Hextets(ip);
    if (!h) return true;

    const allZeroPrefix6 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;

    // ::/128 (unspecified) and ::1/128 (loopback)
    if (allZeroPrefix6 && h[5] === 0 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
    // ::/96 (deprecated IPv4-compatible)
    if (allZeroPrefix6 && h[5] === 0) return true;
    // ::ffff:0:0/96 (IPv4-mapped, covers both dotted-quad and WHATWG hex forms like ::ffff:7f00:1)
    if (allZeroPrefix6 && h[5] === 0xffff) {
        return isPrivateOrReservedIp(hextetsToIpv4(h[6], h[7]));
    }
    // ::ffff:0:0:0/96 (IPv4-translated)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
        return isPrivateOrReservedIp(hextetsToIpv4(h[6], h[7]));
    }
    // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
    if (h[0] === 0x0064 && h[1] === 0xff9b && (h[2] === 0 || h[2] === 1)) return true;
    // 100::/64 (discard-only)
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
    // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:10::/28 & 2001:20::/28 (ORCHID), 2001:db8::/32 (doc)
    if (h[0] === 0x2001) {
        if (h[1] === 0x0000 || h[1] === 0x0db8) return true;
        if (h[1] === 0x0002 && h[2] === 0) return true;
        if ((h[1] & 0xfff0) === 0x0010 || (h[1] & 0xfff0) === 0x0020) return true;
    }
    // 2002::/16 (6to4)
    if (h[0] === 0x2002) return true;
    // fc00::/7 (ULA)
    if ((h[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 (link-local)
    if ((h[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 (deprecated site-local)
    if ((h[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 (multicast)
    if ((h[0] & 0xff00) === 0xff00) return true;

    return false;
}
