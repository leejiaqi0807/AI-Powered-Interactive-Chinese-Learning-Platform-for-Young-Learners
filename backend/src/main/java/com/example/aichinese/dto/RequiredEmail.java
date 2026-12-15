package com.example.aichinese.dto;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import jakarta.validation.Constraint;
import jakarta.validation.Payload;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Apply after normalization. Keep each constraint's own message for the translated form errors. */
@Documented
@Constraint(validatedBy = {})
@Target({ ElementType.FIELD, ElementType.METHOD, ElementType.PARAMETER, ElementType.RECORD_COMPONENT, ElementType.TYPE_USE })
@Retention(RetentionPolicy.RUNTIME)
@NotBlank(message = "Email is required")
@Email(regexp = "^[^\\p{Cc}\\p{Cf}\\p{Cs}\\s\\p{Z}]*$", message = "Email format is invalid")
@Size(max = 150, message = "Email must be at most 150 characters")
public @interface RequiredEmail {
    String message() default "Email format is invalid";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};
}
