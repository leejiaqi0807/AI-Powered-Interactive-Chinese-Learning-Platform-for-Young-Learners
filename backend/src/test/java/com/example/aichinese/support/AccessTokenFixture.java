package com.example.aichinese.support;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.DeflaterOutputStream;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jwt.JWTClaimsSet;

/** Sign deliberately incomplete test claims independently of the production issuer. */
public final class AccessTokenFixture {
    private AccessTokenFixture() {}

    public static String sign(JWTClaimsSet.Builder claims, String secret) {
        int size = secret.getBytes(StandardCharsets.UTF_8).length;
        var algorithm = size < 48 ? JWSAlgorithm.HS256 : size < 64 ? JWSAlgorithm.HS384 : JWSAlgorithm.HS512;
        return sign(claims, secret, algorithm, false);
    }

    public static String sign(JWTClaimsSet.Builder claims, String secret, JWSAlgorithm algorithm, boolean compressed) {
        try {
            var header = new JWSHeader.Builder(algorithm);
            byte[] body = claims.build().toString().getBytes(StandardCharsets.UTF_8);
            if (compressed) {
                header.customParam("zip", "DEF");
                var buffer = new ByteArrayOutputStream();
                try (var deflater = new DeflaterOutputStream(buffer)) {
                    deflater.write(body);
                }
                body = buffer.toByteArray();
            }
            var signed = new JWSObject(header.build(), new Payload(body));
            signed.sign(new MACSigner(secret.getBytes(StandardCharsets.UTF_8)));
            return signed.serialize();
        } catch (Exception e) {
            throw new AssertionError("Cannot create synthetic access token", e);
        }
    }
}
