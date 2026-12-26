package com.example.aichinese.util;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class NetworkAddressesTests {

    @Test
    void rejectsNonAsciiDigitsAndOversizedIpv4Octets() {
        assertThat(NetworkAddresses.parseLiteral("\uFF11\uFF12\uFF17.\uFF10.\uFF10.\uFF11")).isNull();
        assertThat(NetworkAddresses.parseLiteral("0001.2.3.4")).isNull();
        assertThat(NetworkAddresses.parseLiteral("012.0.0.1")).isNull();
        assertThat(NetworkAddresses.parseLiteral("010.0.0.1")).isNull();
        assertThat(NetworkAddresses.parseLiteral("[::ffff:012.0.0.1]")).isNull();
        assertThat(NetworkAddresses.parseLiteral("::ffff:010.0.0.1")).isNull();
        assertThat(NetworkAddresses.parseLiteral("[127.0.0.1]")).isNull();
        assertThat(NetworkAddresses.parseLiteral("127.0.0.1")).isNotNull();
        assertThat(NetworkAddresses.parseLiteral("0.0.0.0")).isNotNull();
        assertThat(NetworkAddresses.parseLiteral("[2001:db8::1]")).isNotNull();
        assertThat(NetworkAddresses.parseLiteral("[::ffff:127.0.0.1]")).isNotNull();
    }
}
