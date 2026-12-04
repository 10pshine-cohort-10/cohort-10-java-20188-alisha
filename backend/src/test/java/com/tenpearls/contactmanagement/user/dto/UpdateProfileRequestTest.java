package com.tenpearls.contactmanagement.user.dto;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertTrue;

class UpdateProfileRequestTest {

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
    void acceptsPhoneAtStorageLimit() {
        UpdateProfileRequest request = requestWithPhone("1".repeat(50));

        assertTrue(validator.validate(request).isEmpty());
    }

    @Test
    void rejectsPhoneOverStorageLimit() {
        UpdateProfileRequest request = requestWithPhone("1".repeat(51));

        assertTrue(validator.validate(request).stream()
                .anyMatch(violation -> violation.getPropertyPath().toString().equals("phone")));
    }

    private UpdateProfileRequest requestWithPhone(String phone) {
        UpdateProfileRequest request = new UpdateProfileRequest();
        request.setFullName("Alex");
        request.setPhone(phone);
        return request;
    }
}
