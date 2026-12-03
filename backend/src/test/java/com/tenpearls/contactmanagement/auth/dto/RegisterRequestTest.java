package com.tenpearls.contactmanagement.auth.dto;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RegisterRequestTest {

    private static Validator validator;
    private static ValidatorFactory validatorFactory;

    @BeforeAll
    static void setUpValidator() {
        validatorFactory = Validation.buildDefaultValidatorFactory();
        validator = validatorFactory.getValidator();
    }

    @AfterAll
    static void closeValidatorFactory() {
        validatorFactory.close();
    }

    @Test
    void acceptsValidEmailAndSupportedPhoneFormats() {
        assertTrue(validateIdentifier("alex@example.com").isEmpty());
        assertTrue(validateIdentifier("+1 (415) 555-0199").isEmpty());
    }

    @Test
    void rejectsMalformedEmailAndPhoneIdentifiers() {
        assertFalse(validateIdentifier("alex@").isEmpty());
        assertFalse(validateIdentifier("abc").isEmpty());
    }

    private Set<String> validateIdentifier(String identifier) {
        RegisterRequest request = new RegisterRequest();
        request.setFullName("Alex");
        request.setIdentifier(identifier);
        request.setPassword("Password123!");

        return validator.validate(request).stream()
                .map(violation -> violation.getPropertyPath().toString())
                .filter("identifierFormatValid"::equals)
                .collect(Collectors.toSet());
    }
}
