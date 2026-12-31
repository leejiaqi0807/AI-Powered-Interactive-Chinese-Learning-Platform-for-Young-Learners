package com.example.aichinese;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

// Bearer sessions are resolved by JwtService. Never generate a separate in-memory Spring login.
@SpringBootApplication(proxyBeanMethods = false, exclude = UserDetailsServiceAutoConfiguration.class)
@ConfigurationPropertiesScan
public class AichineseApplication {

    public static void main(String[] args) {
        if (args.length > 0 && "--database-migrate".equals(args[0])) {
            try {
                if (args.length != 2) throw new IllegalArgumentException();
                com.example.aichinese.config.DatabaseRelease.migrate(java.nio.file.Path.of(args[1]));
            } catch (Exception failure) {
                // Do not emit SQL, connection strings, server errors or secrets to the deployment log.
                String stage = failure.getMessage();
                System.err.println(stage != null && stage.startsWith("Database contract refused:")
                        ? stage : "Database release failed. Keep the destination isolated and inspect the release record.");
                System.exit(1);
            }
            return;
        }
        SpringApplication.run(AichineseApplication.class, args);
    }

}
