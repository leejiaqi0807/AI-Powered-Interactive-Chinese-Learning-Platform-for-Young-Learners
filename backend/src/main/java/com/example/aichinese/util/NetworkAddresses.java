package com.example.aichinese.util;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.regex.Pattern;

/** Host and address parsing shared by HTTP configuration and trusted-proxy handling. Never resolves a host name. */
public final class NetworkAddresses {

    private static final Pattern IPV6_LITERAL = Pattern.compile("[0-9a-f]*:[0-9a-f:.]*");

    private NetworkAddresses() {
    }

    /** Lower-case host, without the brackets used for an IPv6 literal in a URL. */
    public static String normalizeHost(String value) {
        if (value == null) {
            return "";
        }
        String host = value.strip().toLowerCase(Locale.ROOT);
        return host.startsWith("[") && host.endsWith("]") && host.length() > 2 && host.indexOf(':') >= 0
                ? host.substring(1, host.length() - 1) : host;
    }

    /** Parses a strict dotted IPv4 or IPv6 literal, returning null for a host name, octal-ambiguous octet, or malformed input. */
    public static InetAddress parseLiteral(String value) {
        return parseLiteral(value, false);
    }

    /**
     * Parses an IPv4 or IPv6 literal for rate-limit canonicalization, allowing zero-padded decimal IPv4 octets
     * (e.g. {@code 203.000.113.009} -> {@code 203.0.113.9}) so equivalent spellings share one bucket.
     */
    public static InetAddress parseCanonicalLiteral(String value) {
        return parseLiteral(value, true);
    }

    private static InetAddress parseLiteral(String value, boolean allowZeroPaddedIpv4) {
        String host = normalizeHost(value);
        try {
            if (IPV6_LITERAL.matcher(host).matches()) {
                // Validate any embedded IPv4 tail explicitly so octal-ambiguous forms like ::ffff:012.0.0.1 are rejected.
                if (host.indexOf('.') >= 0) {
                    int lastColon = host.lastIndexOf(':');
                    if (parseIpv4Bytes(host.substring(lastColon + 1), allowZeroPaddedIpv4) == null) {
                        return null;
                    }
                }
                // Bracketed syntax forces JDK InetAddress.getByName onto RFC 2732 IPv6 literal parsing without DNS.
                return InetAddress.getByName("[" + host + "]");
            }
            byte[] ipv4 = parseIpv4Bytes(host, allowZeroPaddedIpv4);
            return ipv4 == null ? null : InetAddress.getByAddress(ipv4);
        } catch (UnknownHostException invalid) {
            return null;
        }
    }

    private static byte[] parseIpv4Bytes(String host, boolean allowZeroPadded) {
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) {
            return null;
        }
        byte[] address = new byte[4];
        for (int index = 0; index < parts.length; index++) {
            String part = parts[index];
            if (part.isEmpty() || part.length() > 3 || !isAsciiDigits(part)
                    || (!allowZeroPadded && part.length() > 1 && part.charAt(0) == '0')) {
                return null;
            }
            int octet = Integer.parseInt(part);
            if (octet > 255) {
                return null;
            }
            address[index] = (byte) octet;
        }
        return address;
    }

    private static boolean isAsciiDigits(String value) {
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch < '0' || ch > '9') {
                return false;
            }
        }
        return true;
    }

    /**
     * Whether {@code address} is not a public destination: unspecified, loopback, link-local, private (site-local),
     * multicast, shared (CGNAT), documentation, benchmarking or reserved IPv4, and any IPv6 address outside global
     * unicast (such as ULA and NAT64) or in one of its special-purpose blocks.
     */
    public static boolean isNonPublicAddress(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                || address.isSiteLocalAddress() || address.isMulticastAddress()) {
            return true;
        }
        byte[] bytes = address.getAddress();
        if (address instanceof Inet4Address) {
            int b0 = Byte.toUnsignedInt(bytes[0]);
            int b1 = Byte.toUnsignedInt(bytes[1]);
            int b2 = Byte.toUnsignedInt(bytes[2]);
            return b0 == 0 // 0.0.0.0/8 "this network"
                    || (b0 == 100 && (b1 & 0xC0) == 64) // 100.64.0.0/10 shared CGNAT (RFC 6598)
                    || (b0 == 192 && b1 == 0 && (b2 == 0 || b2 == 2)) // 192.0.0.0/24 IETF, 192.0.2.0/24 TEST-NET-1
                    || (b0 == 198 && (b1 == 18 || b1 == 19)) // 198.18.0.0/15 benchmarking
                    || (b0 == 198 && b1 == 51 && b2 == 100) // 198.51.100.0/24 TEST-NET-2
                    || (b0 == 203 && b1 == 0 && b2 == 113) // 203.0.113.0/24 TEST-NET-3
                    || b0 >= 240; // 240.0.0.0/4 reserved & 255.255.255.255 broadcast
        }
        if (address instanceof Inet6Address) {
            int b0 = Byte.toUnsignedInt(bytes[0]);
            int b1 = Byte.toUnsignedInt(bytes[1]);
            int b2 = Byte.toUnsignedInt(bytes[2]);
            int b3 = Byte.toUnsignedInt(bytes[3]);
            int b4 = Byte.toUnsignedInt(bytes[4]);
            int b5 = Byte.toUnsignedInt(bytes[5]);
            // Only IANA Global Unicast (2000::/3) can be a public IPv6 destination; everything outside it
            // (including ULA fc00::/7, NAT64 64:ff9b::/96, discard 100::/64, IPv4-compatible/translated) is non-public.
            if ((b0 & 0xE0) != 0x20) {
                return true;
            }
            boolean teredo = b0 == 0x20 && b1 == 0x01 && b2 == 0x00 && b3 == 0x00; // 2001::/32
            boolean benchmarking = b0 == 0x20 && b1 == 0x01 && b2 == 0x00 && b3 == 0x02 && b4 == 0x00 && b5 == 0x00; // 2001:2::/48
            boolean orchid = b0 == 0x20 && b1 == 0x01 && b2 == 0x00 && ((b3 & 0xF0) == 0x10 || (b3 & 0xF0) == 0x20); // 2001:10::/28, 2001:20::/28
            boolean documentation = b0 == 0x20 && b1 == 0x01 && b2 == 0x0D && b3 == 0xB8; // 2001:db8::/32
            boolean sixToFour = b0 == 0x20 && b1 == 0x02; // 2002::/16
            return teredo || benchmarking || orchid || documentation || sixToFour;
        }
        return false;
    }
}
