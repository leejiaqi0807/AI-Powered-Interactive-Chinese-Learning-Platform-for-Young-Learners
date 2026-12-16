package com.example.aichinese;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

// Bearer sessions are resolved by JwtService. Never generate a separate in-memory Spring login.
@SpringBootApplication(proxyBeanMethods = false, exclude = UserDetailsServiceAutoConfiguration.class)
@ConfigurationPropertiesScan
public class AichineseApplication {

    public static void main(String[] args) {
        SpringApplication.run(AichineseApplication.class, args);
    }

}
