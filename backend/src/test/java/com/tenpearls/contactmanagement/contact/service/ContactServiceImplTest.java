package com.tenpearls.contactmanagement.contact.service;

import com.tenpearls.contactmanagement.contact.dto.ContactRequest;
import com.tenpearls.contactmanagement.contact.entity.Contact;
import com.tenpearls.contactmanagement.contact.entity.ContactEmail;
import com.tenpearls.contactmanagement.contact.entity.ContactPhone;
import com.tenpearls.contactmanagement.common.exception.ResourceNotFoundException;
import com.tenpearls.contactmanagement.contact.repository.ContactRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

import java.util.List;
import java.util.Objects;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ContactServiceImplTest {

    @Mock
    private ContactRepository contactRepository;

    @InjectMocks
    private ContactServiceImpl contactService;

    private Contact sampleContact;
    private ContactRequest sampleRequest;

    @BeforeEach
    void setUp() {
        sampleContact = new Contact();
        sampleContact.setId("cnt_001");
        sampleContact.setUserId("usr_001");
        sampleContact.setFirstName("Sarah");
        sampleContact.setLastName("Chen");
        sampleContact.setTitle("VP of Engineering");
        sampleContact.setCompany("Strata Cloud");
        sampleContact.setCountry("United States");

        sampleRequest = new ContactRequest();
        sampleRequest.setFirstName("Sarah");
        sampleRequest.setLastName("Chen");
        sampleRequest.setTitle("VP of Engineering");
        sampleRequest.setCompany("Strata Cloud");
        sampleRequest.setCountry("United States");

        ContactRequest.EmailItem emailItem = new ContactRequest.EmailItem();
        emailItem.setEmail("sarah.chen@stratacloud.io");
        emailItem.setLabel("work");
        emailItem.setIsPrimary(true);
        sampleRequest.setEmails(List.of(emailItem));

        ContactRequest.PhoneItem phoneItem = new ContactRequest.PhoneItem();
        phoneItem.setNumber("+1 415 782 9901");
        phoneItem.setLabel("work");
        phoneItem.setIsPrimary(true);
        sampleRequest.setPhones(List.of(phoneItem));
    }

    @Test
    @DisplayName("Should create contact with labeled emails and phones")
    @SuppressWarnings("null")
    void createContact_Success() {
        when(contactRepository.save(any(Contact.class))).thenAnswer(inv -> inv.getArgument(0));

        Contact created = contactService.createContact("usr_001", sampleRequest);

        assertNotNull(created.getId());
        assertEquals("Sarah", created.getFirstName());
        assertEquals(1, created.getEmails().size());
        assertEquals("work", created.getEmails().get(0).getLabel());
        assertEquals(1, created.getPhones().size());
        verify(contactRepository, times(1)).save(any(Contact.class));
    }

    @Test
    @DisplayName("Should return paginated filtered contacts")
    void getContacts_Paginated() {
        Page<Contact> page = new PageImpl<>(
                Objects.requireNonNull(List.of(Objects.requireNonNull(sampleContact))));
        when(contactRepository.findFilteredContacts("usr_001", "Sarah", "All", false, PageRequest.of(0, 10)))
                .thenReturn(page);

        Page<Contact> result = contactService.getContacts("usr_001", "Sarah", "All", false, PageRequest.of(0, 10));

        assertEquals(1, result.getTotalElements());
        assertEquals("Chen", result.getContent().get(0).getLastName());
    }

    @Test
    @DisplayName("Should throw ResourceNotFoundException when contact does not exist")
    void getContactById_NotFound() {
        when(contactRepository.findByIdAndUserId("cnt_missing", "usr_001")).thenReturn(Optional.empty());

        assertThrows(ResourceNotFoundException.class,
                () -> contactService.getContactById("usr_001", "cnt_missing"));
    }

    @Test
    @DisplayName("Should delete contact when owned by user")
    void deleteContact_Success() {
        when(contactRepository.findByIdAndUserId("cnt_001", "usr_001")).thenReturn(Optional.of(sampleContact));

        contactService.deleteContact("usr_001", "cnt_001");

        verify(contactRepository, times(1)).delete(Objects.requireNonNull(sampleContact));
    }

    @Test
    @DisplayName("Should lock contact while toggling favorite")
    @SuppressWarnings("null")
    void toggleFavorite_LocksContactAndReturnsUpdatedState() {
        when(contactRepository.findLockedByIdAndUserId("cnt_001", "usr_001"))
                .thenReturn(Optional.of(sampleContact));
        when(contactRepository.save(sampleContact)).thenReturn(sampleContact);

        boolean result = contactService.toggleFavorite("usr_001", "cnt_001");

        assertTrue(result);
        assertTrue(sampleContact.getIsFavorite());
        verify(contactRepository).findLockedByIdAndUserId("cnt_001", "usr_001");
        verify(contactRepository).save(sampleContact);
        verify(contactRepository, never()).findByIdAndUserId("cnt_001", "usr_001");
    }

    @Test
    @DisplayName("Should reject duplicate email IDs before replacing children")
    @SuppressWarnings("null")
    void updateContact_DuplicateEmailIdsRejected() {
        sampleContact.addEmail(new ContactEmail("em_owned", "old@example.com", "work", true));
        ContactRequest.EmailItem first = emailItem("em_owned", "first@example.com");
        ContactRequest.EmailItem duplicate = emailItem("em_owned", "second@example.com");
        sampleRequest.setEmails(List.of(first, duplicate));
        when(contactRepository.findByIdAndUserId("cnt_001", "usr_001")).thenReturn(Optional.of(sampleContact));

        assertThrows(IllegalArgumentException.class,
                () -> contactService.updateContact("usr_001", "cnt_001", sampleRequest));

        assertEquals(1, sampleContact.getEmails().size());
        assertEquals("old@example.com", sampleContact.getEmails().get(0).getEmail());
        verify(contactRepository, never()).save(any(Contact.class));
    }

    @Test
    @DisplayName("Should reject duplicate phone IDs before replacing children")
    @SuppressWarnings("null")
    void updateContact_DuplicatePhoneIdsRejected() {
        sampleContact.addPhone(new ContactPhone("ph_owned", "555-0100", "work", true));
        ContactRequest.PhoneItem first = phoneItem("ph_owned", "555-0101");
        ContactRequest.PhoneItem duplicate = phoneItem("ph_owned", "555-0102");
        sampleRequest.setPhones(List.of(first, duplicate));
        when(contactRepository.findByIdAndUserId("cnt_001", "usr_001")).thenReturn(Optional.of(sampleContact));

        assertThrows(IllegalArgumentException.class,
                () -> contactService.updateContact("usr_001", "cnt_001", sampleRequest));

        assertEquals(1, sampleContact.getPhones().size());
        assertEquals("555-0100", sampleContact.getPhones().get(0).getNumber());
        verify(contactRepository, never()).save(any(Contact.class));
    }

    @Test
    @DisplayName("Should retain distinct owned child IDs during contact update")
    @SuppressWarnings("null")
    void updateContact_DistinctOwnedIdsRetained() {
        sampleContact.addEmail(new ContactEmail("em_owned", "old@example.com", "work", true));
        sampleRequest.setEmails(List.of(emailItem("em_owned", "new@example.com")));
        when(contactRepository.findByIdAndUserId("cnt_001", "usr_001")).thenReturn(Optional.of(sampleContact));
        when(contactRepository.save(sampleContact)).thenReturn(sampleContact);

        Contact updated = contactService.updateContact("usr_001", "cnt_001", sampleRequest);

        assertEquals(1, updated.getEmails().size());
        assertEquals("em_owned", updated.getEmails().get(0).getId());
        assertEquals("new@example.com", updated.getEmails().get(0).getEmail());
    }

    private ContactRequest.EmailItem emailItem(String id, String email) {
        ContactRequest.EmailItem item = new ContactRequest.EmailItem();
        item.setId(id);
        item.setEmail(email);
        item.setLabel("work");
        item.setIsPrimary(true);
        return item;
    }

    private ContactRequest.PhoneItem phoneItem(String id, String number) {
        ContactRequest.PhoneItem item = new ContactRequest.PhoneItem();
        item.setId(id);
        item.setNumber(number);
        item.setLabel("work");
        item.setIsPrimary(true);
        return item;
    }
}
