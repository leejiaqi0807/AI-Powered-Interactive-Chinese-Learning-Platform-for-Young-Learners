package com.example.aichinese.config;

import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.regex.Pattern;

import com.example.aichinese.util.NetworkAddresses;

/** Validates configured web addresses and normalizes origins for credentialed browser requests. */
final class HttpUrlValidation {

    /** Matches decimal, octal, or 0x-hex IPv4-style numeric host forms (e.g. 0177.0.0.1, 0x7f000001). */
    private static final Pattern NUMERIC_HOST_SEGMENT = Pattern.compile("(?:0x[0-9a-f]+|[0-9]+)");

    private HttpUrlValidation() {
    }

    static URI requireAbsoluteHttpUrl(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(label + " must be configured.");
        }
        URI uri;
        try {
            uri = new URI(value.strip());
        } catch (URISyntaxException exception) {
            // URISyntaxException includes the full input, which may contain credentials.
            throw new IllegalArgumentException(label + " must be a valid URL. " + exception.getReason());
        }
        String scheme = normalizeScheme(uri.getScheme());
        if (!("http".equals(scheme) || "https".equals(scheme)) || uri.getHost() == null) {
            throw new IllegalArgumentException(label + " must be an absolute HTTP(S) URL.");
        }
        if (uri.getUserInfo() != null) {
            throw new IllegalArgumentException(label + " must not contain embedded credentials.");
        }
        if (uri.getPort() == 0 || uri.getPort() > 65535) {
            throw new IllegalArgumentException(label + " port must be between 1 and 65535.");
        }
        return uri;
    }

    static void requirePublicHttpsUrl(String value, String label, String productionContext) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException(label + " must be configured " + productionContext + ".");
        }
        URI uri;
        try {
            uri = requireAbsoluteHttpUrl(value, label);
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException(label + " must be a valid HTTPS URL " + productionContext + ".", exception);
        }
        requirePublicHttpsUrl(uri, label, productionContext);
    }

    static void requirePublicHttpsUrl(URI uri, String label, String productionContext) {
        if (!"https".equals(normalizeScheme(uri.getScheme()))) {
            throw new IllegalStateException(label + " must use HTTPS " + productionContext + ".");
        }
        if (isLocalDestination(NetworkAddresses.normalizeHost(uri.getHost()))) {
            throw new IllegalStateException(label + " must target a non-loopback public host " + productionContext + ".");
        }
    }

    /** An HTTP origin with a lower-case scheme and host and the default port omitted. */
    static String originOf(URI uri) {
        return originOf(uri.getScheme(), uri.getHost(), uri.getPort());
    }

    static String originOf(String scheme, String host, int port) {
        String normalizedScheme = normalizeScheme(scheme);
        String normalizedHost = NetworkAddresses.normalizeHost(host);
        String hostPart = normalizedHost.contains(":") ? "[" + normalizedHost + "]" : normalizedHost;
        boolean defaultPort = ("http".equals(normalizedScheme) && port == 80)
                || ("https".equals(normalizedScheme) && port == 443);
        String portPart = port < 0 || defaultPort ? "" : ":" + port;
        return normalizedScheme + "://" + hostPart + portPart;
    }

    private static String normalizeScheme(String value) {
        return value == null ? "" : value.strip().toLowerCase(Locale.ROOT);
    }

    /** Check literals and the reserved localhost domain locally. DNS names are the deployment's responsibility. */
    private static boolean isLocalDestination(String host) {
        String name = host.endsWith(".") ? host.substring(0, host.length() - 1) : host;
        if (name.equals("localhost") || name.endsWith(".localhost")) {
            return true;
        }
        // NetworkAddresses.parseLiteral rejects zero-padded IPv4 octets, which fall through to isAmbiguousNumericHost.
        InetAddress address = NetworkAddresses.parseLiteral(name);
        if (address == null) {
            // Scoped IPv6 and ambiguous decimal/octal/hex numeric hosts are unsuitable as public destinations.
            return name.contains(":") || isAmbiguousNumericHost(name);
        }
        return NetworkAddresses.isNonPublicAddress(address);
    }

    private static boolean isAmbiguousNumericHost(String host) {
        String[] labels = host.split("\\.", -1);
        if (labels.length == 0 || labels.length > 4) {
            return false;
        }
        for (String label : labels) {
            if (!NUMERIC_HOST_SEGMENT.matcher(label).matches()) {
                return false;
            }
        }
        return true;
    }
}
