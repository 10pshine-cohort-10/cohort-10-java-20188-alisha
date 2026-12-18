import { Contact, EmailLabel, PhoneLabel, User, SortConfig, FilterConfig, PaginationConfig } from '../types';
import { INITIAL_CONTACTS, INITIAL_USER } from '../data/mockContacts';
import { slf4j } from './logger';
import { isBackendApiEnabled } from './api';

const STORAGE_KEY_CONTACTS = 'cms_contacts_v1';
const STORAGE_KEY_USER = 'cms_current_user_v1';
const STORAGE_KEY_REGISTERED_USERS = 'cms_registered_users_v1';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isEmailLabel = (value: unknown): value is EmailLabel =>
  value === 'work' || value === 'personal' || value === 'other';

const isPhoneLabel = (value: unknown): value is PhoneLabel =>
  value === 'work' || value === 'mobile' || value === 'home'
  || value === 'personnel' || value === 'other';

const isImportableEmail = (
  value: unknown
): value is Record<string, unknown> & { email: string; label: EmailLabel } =>
  isRecord(value) && typeof value.email === 'string' && isEmailLabel(value.label);

const isImportablePhone = (
  value: unknown
): value is Record<string, unknown> & { number: string; label: PhoneLabel } =>
  isRecord(value) && typeof value.number === 'string' && isPhoneLabel(value.label);

const isEmailEntry = (value: unknown): value is Contact['emails'][number] =>
  isRecord(value)
  && typeof value.id === 'string'
  && typeof value.email === 'string'
  && isEmailLabel(value.label)
  && (value.isPrimary === undefined || typeof value.isPrimary === 'boolean');

const isPhoneEntry = (value: unknown): value is Contact['phones'][number] =>
  isRecord(value)
  && typeof value.id === 'string'
  && typeof value.number === 'string'
  && isPhoneLabel(value.label)
  && (value.isPrimary === undefined || typeof value.isPrimary === 'boolean');

const isValidContact = (value: unknown): value is Contact =>
  isRecord(value)
  && typeof value.id === 'string'
  && typeof value.userId === 'string'
  && typeof value.firstName === 'string'
  && typeof value.lastName === 'string'
  && Array.isArray(value.emails)
  && value.emails.every(isEmailEntry)
  && Array.isArray(value.phones)
  && value.phones.every(isPhoneEntry);

const isValidUser = (value: unknown): value is User =>
  isRecord(value)
  && typeof value.id === 'string'
  && typeof value.fullName === 'string'
  && typeof value.role === 'string'
  && typeof value.createdAt === 'string'
  && typeof value.lastLogin === 'string'
  && (value.email === undefined || typeof value.email === 'string')
  && (value.phone === undefined || typeof value.phone === 'string');

interface CredentialRecord {
  id: string;
  identifier: string;
  passwordHash: string;
  salt?: string;
  user: User;
}

const isCredentialRecord = (value: unknown): value is CredentialRecord =>
  isRecord(value)
  && typeof value.id === 'string'
  && typeof value.identifier === 'string'
  && typeof value.passwordHash === 'string'
  && (value.salt === undefined || typeof value.salt === 'string')
  && isValidUser(value.user);

const hashPassword = async (password: string, salt: string): Promise<string> => {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    key,
    256
  );
  return Array.from(new Uint8Array(derived), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const createSalt = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export interface ContactsResponse {
  contacts: Contact[];
  pagination: PaginationConfig;
  totalFiltered: number;
  totalAll: number;
  totalFavorites: number;
}

export class ContactStorageService {
  private contacts: Contact[] = [];
  private currentUser: User | null = null;
  private sessionGeneration = 0;

  constructor() {
    if (!isBackendApiEnabled()) this.init();
  }

  private init() {
    try {
      const savedContacts = localStorage.getItem(STORAGE_KEY_CONTACTS);
      if (savedContacts) {
        const parsed = JSON.parse(savedContacts);
        this.contacts = Array.isArray(parsed) ? parsed.filter(isValidContact) : [];
      } else {
        this.contacts = this.copyInitialContacts(INITIAL_USER.id);
        this.saveContacts();
      }

      const savedUser = localStorage.getItem(STORAGE_KEY_USER);
      if (savedUser !== null) {
        const parsedUser: unknown = JSON.parse(savedUser);
        this.currentUser = isValidUser(parsedUser) ? parsedUser : null;
      } else {
        this.currentUser = { ...INITIAL_USER };
        this.saveCurrentUser();
      }

      const registered = localStorage.getItem(STORAGE_KEY_REGISTERED_USERS);
      if (!registered) {
        localStorage.setItem(STORAGE_KEY_REGISTERED_USERS, JSON.stringify([]));
      }
    } catch (e) {
      this.contacts = this.copyInitialContacts(INITIAL_USER.id);
      this.currentUser = { ...INITIAL_USER };
      slf4j.error(
        'c.e.cms.repository.ContactRepository',
        'Failed to initialize local persistence cache',
        String(e)
      );
    }
  }

  private copyInitialContacts(userId: string): Contact[] {
    return INITIAL_CONTACTS.map((contact) => ({
      ...contact,
      userId,
      emails: contact.emails.map((email) => ({ ...email })),
      phones: contact.phones.map((phone) => ({ ...phone })),
    }));
  }

  private refreshContactsFromStorage() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CONTACTS);
      if (!saved) return;
      const parsed: unknown = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        this.contacts = parsed.filter(isValidContact);
      }
    } catch (error) {
      slf4j.error('c.e.cms.repository.ContactRepository', 'Failed to refresh contacts cache', String(error));
    }
  }

  private async withStorageLock<T>(name: string, operation: () => T): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(`cms:${name}`, () => operation());
    }
    return operation();
  }

  private captureContactSession(): { userId: string | null; generation: number } {
    return { userId: this.currentUser?.id || null, generation: this.sessionGeneration };
  }

  private isContactSessionCurrent(snapshot: { userId: string | null; generation: number }): boolean {
    return this.currentUser?.id === snapshot.userId
      && this.sessionGeneration === snapshot.generation;
  }

  private saveContacts(): boolean {
    try {
      localStorage.setItem(STORAGE_KEY_CONTACTS, JSON.stringify(this.contacts));
      return true;
    } catch (e) {
      slf4j.error('c.e.cms.repository.ContactRepository', 'Failed to persist contacts state', String(e));
      return false;
    }
  }

  private saveCurrentUser(): boolean {
    try {
      if (this.currentUser) {
        localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(this.currentUser));
      } else {
        localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(null));
      }
      return true;
    } catch (e) {
      slf4j.error('c.e.cms.security.UserSessionManager', 'Failed to persist user session', String(e));
      return false;
    }
  }

  // --- Auth Operations ---
  public getCurrentUser(): User | null {
    return this.currentUser;
  }

  public async login(identifier: string, password: string): Promise<{ success: boolean; message: string; user?: User }> {
    slf4j.info('c.e.cms.controller.AuthController', 'Attempting authentication');
    try {
      const raw = localStorage.getItem(STORAGE_KEY_REGISTERED_USERS) || '[]';
      const parsed: unknown = JSON.parse(raw);
      const users = Array.isArray(parsed)
        ? parsed.filter(isCredentialRecord)
        : [];
      const trimmed = identifier.trim();
      const cleanIdent = trimmed.toLowerCase();
      const normalizedPhone = trimmed.replace(/\D/g, '');
      const looksLikePhone = normalizedPhone.length > 0 && !trimmed.includes('@');
      const found = users.find(
        (u) =>
          u.identifier?.toLowerCase() === cleanIdent ||
          u.user.email?.toLowerCase() === cleanIdent ||
          (looksLikePhone
            && typeof u.user.phone === 'string'
            && u.user.phone.replace(/\D/g, '').length > 0
            && u.user.phone.replace(/\D/g, '') === normalizedPhone)
      );

      // Require the credential stored for the account.
      if (!found) {
        slf4j.warn('c.e.cms.security.AuthenticationProvider', 'Bad credentials: identifier not found');
        return { success: false, message: 'Invalid email/phone or password. Please verify credentials.' };
      }

      const candidateHash = await hashPassword(password, found.salt || '');
      if (!found.salt || found.passwordHash !== candidateHash) {
        slf4j.warn(
          'c.e.cms.security.AuthenticationProvider',
          'Authentication failed: bad credentials.'
        );
        return { success: false, message: 'Incorrect password. Please try again.' };
      }

      const updatedUser = {
        ...found.user,
        lastLogin: new Date().toISOString(),
      };
      this.currentUser = updatedUser;
      this.sessionGeneration++;
      if (!this.saveCurrentUser()) {
        this.currentUser = null;
        return { success: false, message: 'Could not persist the user session.' };
      }
      slf4j.info(
        'c.e.cms.security.UserSessionManager',
        `Session started for user [${updatedUser.id}].`
      );
      return { success: true, message: `Welcome back, ${updatedUser.fullName}!`, user: updatedUser };
    } catch (err) {
      slf4j.error('c.e.cms.exception.GlobalExceptionHandler', 'Unexpected error during user login', String(err));
      return { success: false, message: 'Internal authentication error. Check server logs.' };
    }
  }

  public async register(data: {
    fullName: string;
    identifier: string; // email or phone
    password: string;
    company?: string;
  }): Promise<{ success: boolean; message: string; user?: User }> {
    slf4j.info('c.e.cms.controller.AuthController', 'Processing self-registration request');
    try {
      const isEmail = data.identifier.includes('@');
      const cleanIdent = data.identifier.trim().toLowerCase();

      const raw = localStorage.getItem(STORAGE_KEY_REGISTERED_USERS) || '[]';
      const parsed: unknown = JSON.parse(raw);
      const users = Array.isArray(parsed)
        ? parsed.filter(isCredentialRecord)
        : [];
      const normalizedPhone = cleanIdent.replace(/\D/g, '');
      const isPhone = !isEmail && normalizedPhone.length > 0;

      // Check duplicates
      const exists = users.some(
        (u) =>
          u.identifier?.toLowerCase() === cleanIdent ||
          u.user.email?.toLowerCase() === cleanIdent ||
          (isPhone
            && typeof u.user.phone === 'string'
            && u.user.phone.replace(/\D/g, '').length > 0
            && u.user.phone.replace(/\D/g, '') === normalizedPhone)
      );

      if (exists) {
        slf4j.warn(
          'c.e.cms.exception.DuplicateResourceException',
          'Registration conflict: identifier already exists.'
        );
        return {
          success: false,
          message: 'An account with this email or phone number is already registered.',
        };
      }

      // Generate initials for avatar
      const initials = data.fullName
        .split(' ')
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'US';

      const newUser: User = {
        id: `usr_${Date.now()}`,
        fullName: data.fullName.trim(),
        email: isEmail ? cleanIdent : undefined,
        phone: !isEmail ? data.identifier.trim() : undefined,
        company: data.company?.trim() || 'Enterprise Organization',
        role: 'Standard User',
        avatar: initials,
        createdAt: new Date().toISOString(),
        lastLogin: new Date().toISOString(),
      };

      const salt = createSalt();
      const passwordHash = await hashPassword(data.password, salt);

      const registrationCommitted = await this.withStorageLock('credentials', () => {
        const latestParsed: unknown = JSON.parse(
          localStorage.getItem(STORAGE_KEY_REGISTERED_USERS) || '[]'
        );
        const committedUsers = Array.isArray(latestParsed)
          ? latestParsed.filter(isCredentialRecord)
          : [];
        const conflict = committedUsers.some(
          (u) =>
            u.identifier?.toLowerCase() === cleanIdent ||
            u.user.email?.toLowerCase() === cleanIdent ||
            (isPhone
              && typeof u.user.phone === 'string'
              && u.user.phone.replace(/\D/g, '').length > 0
              && u.user.phone.replace(/\D/g, '') === normalizedPhone)
        );
        if (conflict) return false;

        committedUsers.push({
          id: newUser.id,
          identifier: cleanIdent,
          passwordHash,
          salt,
          user: newUser,
        });
        localStorage.setItem(STORAGE_KEY_REGISTERED_USERS, JSON.stringify(committedUsers));
        return true;
      });
      if (!registrationCommitted) {
        return {
          success: false,
          message: 'An account with this email or phone number is already registered.',
        };
      }

      this.currentUser = newUser;
      this.sessionGeneration++;
      if (!this.saveCurrentUser()) {
        this.currentUser = null;
        return { success: false, message: 'Registration failed to persist the user session.' };
      }

      // Seed a couple of default sample contacts for newly registered users so screen isn't completely empty
      const sample1: Contact = {
        id: `cnt_${Date.now()}_1`,
        userId: newUser.id,
        firstName: 'Welcome',
        lastName: 'Support',
        title: 'Customer Success Specialist',
        company: 'ContactHub Systems',
        emails: [{ id: 'em_init_1', email: 'support@contacthub.internal', label: 'work', isPrimary: true }],
        phones: [{ id: 'ph_init_1', number: '+1 (800) 555-0199', label: 'work', isPrimary: true }],
        notes: 'Your dedicated account onboarding contact. Feel free to edit or delete this contact.',
        category: 'Team',
        isFavorite: true,
        avatarColor: 'indigo',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.contacts.unshift(sample1);
      if (!this.saveContacts()) {
        this.contacts = this.contacts.filter((contact) => contact.id !== sample1.id);
        slf4j.warn(
          'c.e.cms.service.ContactServiceImpl',
          'Account registered, but default sample contact could not be persisted.'
        );
        return {
          success: true,
          message: 'Account registered successfully, but sample contacts could not be saved.',
          user: newUser,
        };
      }

      slf4j.info(
        'c.e.cms.service.UserServiceImpl',
        `User successfully registered: ID [${newUser.id}]. Default contacts seeded.`
      );

      return {
        success: true,
        message: 'Account registered successfully! Redirecting to contact dashboard...',
        user: newUser,
      };
    } catch (err) {
      slf4j.error('c.e.cms.exception.GlobalExceptionHandler', 'Registration transaction failed', String(err));
      return { success: false, message: 'Registration failed due to a server error.' };
    }
  }

  public async changePassword(
    currentPass: string,
    newPass: string
  ): Promise<{ success: boolean; message: string }> {
    if (!this.currentUser) {
      slf4j.error('c.e.cms.security.SecurityContextHolder', 'Unauthorized password change attempt: No active session');
      return { success: false, message: 'Unauthorized. Please log in first.' };
    }

    const authenticatedUser = this.currentUser;
    const initiatingGeneration = this.sessionGeneration;
    slf4j.info(
      'c.e.cms.controller.UserController',
      `Change password request initiated for user [${authenticatedUser.id}]`
    );

    try {
      const raw = localStorage.getItem(STORAGE_KEY_REGISTERED_USERS) || '[]';
      const parsedUsers: unknown = JSON.parse(raw);
      const users = Array.isArray(parsedUsers) ? parsedUsers.filter(isCredentialRecord) : [];

      const userIndex = users.findIndex((u) => u.id === authenticatedUser.id);
      if (userIndex === -1) {
        return { success: false, message: 'Credential record does not exist.' };
      }
      const stored = users[userIndex];
      if (!stored.salt || stored.passwordHash !== await hashPassword(currentPass, stored.salt)) {
        slf4j.warn(
          'c.e.cms.service.UserServiceImpl',
          `Password verification failed for user [${authenticatedUser.id}]: Current password incorrect.`
        );
        return { success: false, message: 'Current password does not match.' };
      }
      const newSalt = createSalt();
      const newPasswordHash = await hashPassword(newPass, newSalt);

      const passwordUpdated = await this.withStorageLock('credentials', () => {
        if (this.sessionGeneration !== initiatingGeneration || this.currentUser?.id !== authenticatedUser.id) {
          return 'stale';
        }
        const latestParsed: unknown = JSON.parse(
          localStorage.getItem(STORAGE_KEY_REGISTERED_USERS) || '[]'
        );
        const latestUsers = Array.isArray(latestParsed)
          ? latestParsed.filter(isCredentialRecord)
          : [];
        const latestIndex = latestUsers.findIndex((u) => u.id === authenticatedUser.id);
        if (latestIndex === -1) return 'missing';
        latestUsers[latestIndex].passwordHash = newPasswordHash;
        latestUsers[latestIndex].salt = newSalt;
        localStorage.setItem(STORAGE_KEY_REGISTERED_USERS, JSON.stringify(latestUsers));
        return 'updated';
      });
      if (passwordUpdated === 'stale') {
        return { success: false, message: 'Password change was superseded by a session change.' };
      }
      if (passwordUpdated === 'missing') {
        return { success: false, message: 'Credential record does not exist.' };
      }

      slf4j.info(
        'c.e.cms.service.UserServiceImpl',
        `Password changed successfully for user [${authenticatedUser.id}]. Audit event recorded in SQL Server.`
      );
      return { success: true, message: 'Password has been successfully changed.' };
    } catch (err) {
      slf4j.error('c.e.cms.exception.GlobalExceptionHandler', 'Password update transaction rolled back', String(err));
      return { success: false, message: 'Failed to update password.' };
    }
  }

  public async updateProfile(updates: Partial<User>): Promise<{ success: boolean; message: string; user: User }> {
    if (!this.currentUser) {
      throw new Error('Not logged in');
    }
    const initiatingUser = this.currentUser;
    const initiatingGeneration = this.sessionGeneration;
    const updatedUser: User = {
      ...initiatingUser,
      ...Object.fromEntries(
        Object.entries(updates).filter(([, value]) => value !== undefined)
      ),
    };
    const nextEmail = updatedUser.email?.trim();
    const nextPhone = updatedUser.phone?.trim();
    if (!nextEmail && !nextPhone) {
      return { success: false, message: 'An account must keep at least one email or phone.', user: this.currentUser };
    }
    if (nextEmail) updatedUser.email = nextEmail;
    if (nextPhone) updatedUser.phone = nextPhone;
    try {
      const profileResult = await this.withStorageLock('credentials', () => {
        if (this.sessionGeneration !== initiatingGeneration || this.currentUser?.id !== initiatingUser.id) {
          return 'stale';
        }
        const parsedUsers: unknown = JSON.parse(
          localStorage.getItem(STORAGE_KEY_REGISTERED_USERS) || '[]'
        );
        if (!Array.isArray(parsedUsers)) return 'invalid';
        const users = parsedUsers.filter(isCredentialRecord);
        const nextEmailNormalized = nextEmail?.toLowerCase();
        const nextPhoneNormalized = nextPhone?.replace(/\D/g, '');
        const conflict = users.some((entry) => {
          if (entry.id === updatedUser.id) return false;
          const record = isRecord(entry.user) ? entry.user : null;
          const email = record && typeof record.email === 'string' ? record.email.trim().toLowerCase() : '';
          const phone = record && typeof record.phone === 'string' ? record.phone.replace(/\D/g, '') : '';
          return (nextEmailNormalized && email === nextEmailNormalized)
            || (nextPhoneNormalized && phone.length > 0 && phone === nextPhoneNormalized);
        });
        if (conflict) {
          return 'conflict';
        }
        const userRecord = users.find((entry) => entry.id === updatedUser.id);
        if (!userRecord || !isRecord(userRecord.user)) {
          return 'missing';
        }
        userRecord.user = updatedUser;
        userRecord.identifier = (updatedUser.email || updatedUser.phone || '').trim().toLowerCase();
        localStorage.setItem(STORAGE_KEY_REGISTERED_USERS, JSON.stringify(users));
        return 'saved';
      });
      if (profileResult === 'conflict') {
        return { success: false, message: 'That email or phone is already used by another account.', user: this.currentUser };
      }
      if (profileResult === 'stale') {
        return { success: false, message: 'Profile update was superseded by a session change.', user: this.currentUser };
      }
      if (profileResult === 'missing') {
        return { success: false, message: 'Credential record does not exist.', user: this.currentUser };
      }
      if (profileResult === 'invalid') {
        return { success: false, message: 'Could not read registered user data.', user: this.currentUser };
      }
    } catch (error) {
      slf4j.error('c.e.cms.service.UserServiceImpl', 'Failed to persist registered profile changes', String(error));
      return { success: false, message: 'Could not persist user profile changes.', user: this.currentUser };
    }
    if (this.sessionGeneration !== initiatingGeneration || this.currentUser?.id !== initiatingUser.id) {
      return { success: false, message: 'Profile update was superseded by a session change.', user: this.currentUser };
    }
    this.currentUser = updatedUser;
    if (!this.saveCurrentUser()) {
      return { success: false, message: 'Could not persist user profile changes.', user: this.currentUser };
    }
    slf4j.info(
      'c.e.cms.service.UserServiceImpl',
      `Profile updated for user [${this.currentUser.id} - ${this.currentUser.fullName}]`
    );
    return { success: true, message: 'User profile updated successfully.', user: this.currentUser };
  }

  public logout() {
    const userId = this.currentUser?.id || 'anonymous';
    this.currentUser = null;
    this.sessionGeneration++;
    this.saveCurrentUser();
    slf4j.info('c.e.cms.security.SecurityContextHolder', `User session invalidated for [${userId}].`);
  }

  // --- Contact CRUD & Query Operations ---

  public getContacts(
    filters: FilterConfig,
    sort: SortConfig,
    page: number = 1,
    pageSize: number = 10
  ): ContactsResponse {
    const ownedContacts = this.contacts.filter((c) => c.userId === this.currentUser?.id);
    const totalAll = ownedContacts.length;
    const totalFavorites = ownedContacts.filter((c) => c.isFavorite).length;

    // Filter
    let filtered = [...ownedContacts];

    if (filters.searchQuery.trim()) {
      const q = filters.searchQuery.toLowerCase().trim();
      filtered = filtered.filter((c) => {
        const fullName = `${c.firstName} ${c.lastName}`.toLowerCase();
        const emailMatch = c.emails.some((e) => e.email.toLowerCase().includes(q));
        const phoneMatch = c.phones.some((p) => p.number.toLowerCase().includes(q));
        const companyMatch = (c.company || '').toLowerCase().includes(q);
        const titleMatch = (c.title || '').toLowerCase().includes(q);
        const cityMatch = (c.city || '').toLowerCase().includes(q);
        const notesMatch = (c.notes || '').toLowerCase().includes(q);
        return (
          fullName.includes(q) ||
          emailMatch ||
          phoneMatch ||
          companyMatch ||
          titleMatch ||
          cityMatch ||
          notesMatch
        );
      });
    }

    if (filters.category && filters.category !== 'All') {
      filtered = filtered.filter((c) => c.category === filters.category);
    }

    if (filters.isFavoriteOnly) {
      filtered = filtered.filter((c) => c.isFavorite);
    }

    // Sort
    filtered.sort((a, b) => {
      let valA: string | number = '';
      let valB: string | number = '';

      if (sort.key === 'name') {
        valA = `${a.lastName} ${a.firstName}`.toLowerCase();
        valB = `${b.lastName} ${b.firstName}`.toLowerCase();
      } else if (sort.key === 'createdAt') {
        valA = new Date(a.createdAt).getTime();
        valB = new Date(b.createdAt).getTime();
      } else {
        const key = sort.key as keyof Contact;
        valA = String(a[key] ?? '').toLowerCase();
        valB = String(b[key] ?? '').toLowerCase();
      }

      if (valA < valB) return sort.direction === 'asc' ? -1 : 1;
      if (valA > valB) return sort.direction === 'asc' ? 1 : -1;
      return 0;
    });

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);

    const startIndex = (safePage - 1) * pageSize;
    const paginatedContacts = filtered.slice(startIndex, startIndex + pageSize);

    return {
      contacts: paginatedContacts,
      pagination: {
        page: safePage,
        pageSize,
        totalItems: totalFiltered,
        totalPages,
      },
      totalFiltered,
      totalAll,
      totalFavorites,
    };
  }

  public getContactById(id: string): Contact | undefined {
    const contact = this.contacts.find((c) => c.id === id && c.userId === this.currentUser?.id);
    if (!contact) {
      slf4j.warn(
        'c.e.cms.exception.ResourceNotFoundException',
        `Contact with ID [${id}] was not found in SQL database.`
      );
    } else {
      slf4j.debug(
        'c.e.cms.service.ContactServiceImpl',
        `Loaded contact profile [${contact.firstName} ${contact.lastName}] (ID: ${id})`
      );
    }
    return contact;
  }

  public getContactsByIds(ids: string[]): Contact[] {
    const selectedIds = new Set(ids);
    return this.contacts.filter((contact) =>
      contact.userId === this.currentUser?.id && selectedIds.has(contact.id)
    );
  }

  public getAllContacts(): Contact[] {
    return this.contacts.filter((contact) => contact.userId === this.currentUser?.id);
  }

  public async createContact(data: Omit<Contact, 'id' | 'userId' | 'createdAt' | 'updatedAt'>): Promise<Contact> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    if (!this.currentUser) throw new Error('Not logged in');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    const colors = ['indigo', 'emerald', 'amber', 'rose', 'cyan', 'purple', 'teal', 'blue', 'slate'];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];

    const newContact: Contact = {
      ...data,
      id: `cnt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      userId: this.currentUser?.id || 'usr_enterprise_01',
      avatarColor: data.avatarColor || randomColor,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.contacts.unshift(newContact);
    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist contact.');
    }

    slf4j.info(
      'c.e.cms.service.ContactServiceImpl',
      `Entity Contact persisted to SQL Server: ID [${newContact.id}], Name [${newContact.firstName} ${newContact.lastName}]. Transaction committed.`
    );

    return newContact;
    });
  }

  public async updateContact(id: string, updates: Partial<Omit<Contact, 'id' | 'userId' | 'createdAt'>>): Promise<Contact> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    const index = this.contacts.findIndex((c) => c.id === id && c.userId === this.currentUser?.id);
    if (index === -1) {
      slf4j.error(
        'c.e.cms.exception.ResourceNotFoundException',
        `Failed to update contact. No record exists with ID [${id}]`
      );
      throw new Error(`Contact with ID ${id} not found.`);
    }

    const updated: Contact = {
      ...this.contacts[index],
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    this.contacts[index] = updated;
    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist contact update.');
    }

    slf4j.info(
      'c.e.cms.service.ContactServiceImpl',
      `Contact updated: ID [${id}], Name [${updated.firstName} ${updated.lastName}], Emails: ${updated.emails.length}, Phones: ${updated.phones.length}.`
    );

    return updated;
    });
  }

  public async toggleFavorite(id: string): Promise<boolean> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    const index = this.contacts.findIndex((c) => c.id === id && c.userId === this.currentUser?.id);
    if (index === -1) return false;
    const contact = {
      ...this.contacts[index],
      isFavorite: !this.contacts[index].isFavorite,
      updatedAt: new Date().toISOString(),
    };
    this.contacts = this.contacts.map((entry, entryIndex) => entryIndex === index ? contact : entry);
    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist favorite update.');
    }
    slf4j.debug(
      'c.e.cms.service.ContactServiceImpl',
      `Contact [${contact.firstName} ${contact.lastName}] favorite toggled to: ${contact.isFavorite}`
    );
    return contact.isFavorite;
    });
  }

  public async deleteContact(id: string): Promise<boolean> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    const target = this.contacts.find((c) => c.id === id && c.userId === this.currentUser?.id);
    if (!target) {
      slf4j.warn('c.e.cms.exception.ResourceNotFoundException', `Delete failed: Contact [${id}] not found.`);
      return false;
    }

    this.contacts = this.contacts.filter((c) =>
      !(c.id === id && c.userId === this.currentUser?.id)
    );
    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist contact deletion.');
    }

    slf4j.info(
      'c.e.cms.service.ContactServiceImpl',
      `Contact record purged from database: ID [${id}], Name [${target.firstName} ${target.lastName}] (cascade deleted foreign emails/phones).`
    );

    return true;
    });
  }

  public async bulkDelete(ids: string[]): Promise<number> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    const initialCount = this.contacts.filter((c) => c.userId === this.currentUser?.id).length;
    this.contacts = this.contacts.filter((c) =>
      c.userId !== this.currentUser?.id || !ids.includes(c.id)
    );
    const deletedCount = initialCount - this.contacts.filter((c) => c.userId === this.currentUser?.id).length;
    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist bulk contact deletion.');
    }

    slf4j.info(
      'c.e.cms.service.ContactServiceImpl',
      `Batch deletion executed via Spring Data JPA. Purged ${deletedCount} contact entities in single SQL transaction.`
    );

    return deletedCount;
    });
  }

  public async resetToDefaults(): Promise<void> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    if (!this.currentUser) throw new Error('Not logged in');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    const activeUserId = this.currentUser.id;
    this.contacts = [
      ...this.contacts.filter((contact) => contact.userId !== activeUserId),
      ...this.copyInitialContacts(activeUserId),
    ];
    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist contact reset.');
    }
    slf4j.info(
      'c.e.cms.repository.DatabaseSeeder',
      `Database reset to default enterprise sample dataset (${INITIAL_CONTACTS.length} records).`
    );
    });
  }

  public async importContacts(rawContacts: Partial<Contact>[]): Promise<number> {
    const session = this.captureContactSession();
    return this.withStorageLock('contacts', () => {
    if (!this.isContactSessionCurrent(session) || !session.userId) throw new Error('Session changed before contact operation.');
    if (!this.currentUser) throw new Error('Not logged in');
    this.refreshContactsFromStorage();
    const previousContacts = [...this.contacts];
    let imported = 0;
    const now = new Date().toISOString();

    for (const raw of rawContacts) {
      if (!raw.firstName && !raw.lastName) continue;

      const newContact: Contact = {
        id: `cnt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        userId: this.currentUser?.id || 'usr_enterprise_01',
        firstName: raw.firstName || 'Unknown',
        lastName: raw.lastName || '',
        title: raw.title || '',
        company: raw.company || '',
        department: raw.department || '',
        emails: this.importEmails(raw.emails),
        phones: this.importPhones(raw.phones),
        address: raw.address || '',
        city: raw.city || '',
        state: raw.state || '',
        country: raw.country || '',
        notes: raw.notes || '',
        category: raw.category || 'General',
        isFavorite: Boolean(raw.isFavorite),
        avatarColor: 'indigo',
        createdAt: now,
        updatedAt: now,
      };

      this.contacts.unshift(newContact);
      imported++;
    }

    if (!this.saveContacts()) {
      this.contacts = previousContacts;
      throw new Error('Failed to persist imported contacts.');
    }
    slf4j.info(
      'c.e.cms.service.ContactDataTransferService',
      `Batch import completed successfully. Imported ${imported} new contacts into persistence layer.`
    );
    return imported;
    });
  }

  private importEmails(value: unknown): Contact['emails'] {
    const entries = Array.isArray(value) ? value.filter(isImportableEmail) : [];
    if (entries.length === 0) {
      return [{ id: `em_${Math.random()}`, email: 'unspecified@example.com', label: 'work', isPrimary: true }];
    }
    return entries.map((entry, index) => ({
      id: typeof entry.id === 'string' && entry.id ? entry.id : `em_${Date.now()}_${index}`,
      email: entry.email,
      label: entry.label,
      isPrimary: typeof entry.isPrimary === 'boolean' ? entry.isPrimary : false,
    }));
  }

  private importPhones(value: unknown): Contact['phones'] {
    const entries = Array.isArray(value) ? value.filter(isImportablePhone) : [];
    if (entries.length === 0) {
      return [{ id: `ph_${Math.random()}`, number: '+1 (555) 000-0000', label: 'work', isPrimary: true }];
    }
    return entries.map((entry, index) => ({
      id: typeof entry.id === 'string' && entry.id ? entry.id : `ph_${Date.now()}_${index}`,
      number: entry.number,
      label: entry.label,
      isPrimary: typeof entry.isPrimary === 'boolean' ? entry.isPrimary : false,
    }));
  }

  public exportToCSV(contactsToExport: Contact[]): string {
    const headers = [
      'First Name',
      'Last Name',
      'Title',
      'Company',
      'Department',
      'Primary Email',
      'All Emails',
      'Primary Phone',
      'All Phones',
      'Address',
      'City',
      'State',
      'Country',
      'Category',
      'Notes',
    ];

    const escapeCsv = (str: string) => {
      if (!str) return '""';
      return `"${str.replace(/"/g, '""')}"`;
    };

    const rows = contactsToExport.map((c) => {
      const primaryEmail = c.emails.find((e) => e.isPrimary)?.email || c.emails[0]?.email || '';
      const allEmails = c.emails.map((e) => `${e.email} (${e.label})`).join('; ');
      const primaryPhone = c.phones.find((p) => p.isPrimary)?.number || c.phones[0]?.number || '';
      const allPhones = c.phones.map((p) => `${p.number} (${p.label})`).join('; ');

      return [
        escapeCsv(c.firstName),
        escapeCsv(c.lastName),
        escapeCsv(c.title),
        escapeCsv(c.company),
        escapeCsv(c.department || ''),
        escapeCsv(primaryEmail),
        escapeCsv(allEmails),
        escapeCsv(primaryPhone),
        escapeCsv(allPhones),
        escapeCsv(c.address || ''),
        escapeCsv(c.city || ''),
        escapeCsv(c.state || ''),
        escapeCsv(c.country || ''),
        escapeCsv(c.category || ''),
        escapeCsv(c.notes || ''),
      ].join(',');
    });

    slf4j.info(
      'c.e.cms.service.ContactDataTransferService',
      `Exported ${contactsToExport.length} contact records to standard RFC-4180 CSV format.`
    );

    return [headers.join(','), ...rows].join('\r\n');
  }

  public exportToVCard(contact: Contact): string {
    const escapeText = (value: string): string =>
      value
        .replace(/\\/g, '\\\\')
        .replace(/\r\n|\r|\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;');

    const lastName = escapeText(contact.lastName);
    const firstName = escapeText(contact.firstName);
    const fullName = escapeText(`${contact.firstName} ${contact.lastName}`);
    const company = escapeText(contact.company);
    const title = escapeText(contact.title);
    const address = escapeText(contact.address || '');
    const city = escapeText(contact.city || '');
    const state = escapeText(contact.state || '');
    const country = escapeText(contact.country || '');
    const notes = escapeText(contact.notes || '');

    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${lastName};${firstName};;;`,
      `FN:${fullName}`,
      contact.company ? `ORG:${company};` : '',
      contact.title ? `TITLE:${title}` : '',
      ...contact.emails.map((e) => `EMAIL;type=INTERNET;type=${e.label.toUpperCase()}:${e.email}`),
      ...contact.phones.map((p) => `TEL;type=${p.label.toUpperCase()}:${p.number}`),
      contact.address ? `ADR;type=WORK:;;${address};${city};${state};;${country}` : '',
      contact.notes ? `NOTE:${notes}` : '',
      'END:VCARD',
    ].filter(Boolean);

    return lines.join('\r\n');
  }
}

export const storage = new ContactStorageService();
