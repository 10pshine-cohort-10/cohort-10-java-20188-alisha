package com.tenpearls.contactmanagement.security;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetails;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class JwtAuthenticationFilterTest {

    @Mock
    private JwtTokenProvider tokenProvider;

    @Mock
    private CustomUserDetailsService userDetailsService;

    @Mock
    private FilterChain filterChain;

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void acceptsLowercaseBearerSchemeAndPreservesToken() throws Exception {
        JwtAuthenticationFilter filter = new JwtAuthenticationFilter(tokenProvider, userDetailsService);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("Authorization", "bearer TokenBytes");
        MockHttpServletResponse response = new MockHttpServletResponse();
        UserDetails userDetails = new org.springframework.security.core.userdetails.User(
                "usr_001", "password", List.of());

        when(tokenProvider.validateToken("TokenBytes")).thenReturn(true);
        when(tokenProvider.getUserIdFromToken("TokenBytes")).thenReturn("usr_001");
        when(userDetailsService.loadUserByUsername("usr_001")).thenReturn(userDetails);

        filter.doFilter(request, response, filterChain);

        assertTrue(SecurityContextHolder.getContext().getAuthentication().isAuthenticated());
        assertEquals("usr_001", SecurityContextHolder.getContext().getAuthentication().getName());
        verify(tokenProvider).validateToken("TokenBytes");
    }
}
