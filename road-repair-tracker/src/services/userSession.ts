import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';

export type ProfileGender = 'men' | 'women';
export type UserRole = 'user' | 'admin';

export interface CitizenSession {
  id: string;
  uid: string;
  username: string;
  age?: number;
  address?: string;
  phone: string;
  digits?: string;
  email?: string;
  authEmail: string;
  gender: ProfileGender;
  photoUri?: string;
  role: UserRole;
  token: string;
  registeredAt: string;
  name?: string;
}

export interface RegisteredUserSummary {
  uid: string;
  username: string;
  age?: number;
  address?: string;
  phone: string;
  email?: string;
  gender: ProfileGender;
  photoUri?: string;
  role: UserRole;
  isSignedIn?: boolean;
  activePanel?: UserRole | null;
  lastSignedInAt?: string;
  lastActiveAt?: string;
  registeredAt: string;
}

export interface SignUpPayload {
  username: string;
  age: number;
  address: string;
  digits?: string;
  email?: string;
  password: string;
  gender?: ProfileGender;
  photoUri?: string;
  role?: UserRole;
}

export interface SignInPayload {
  identifier: string; // username, email, or 10-digit/+91 mobile
  password: string;
  role: UserRole;
}

interface DirectoryEntry {
  uid: string;
  username: string;
  usernameLower: string;
  digits?: string;
  email?: string;
  authEmail: string;
  age?: number;
  address?: string;
  phone: string;
  gender: ProfileGender;
  photoUri?: string;
  role: UserRole;
  isSignedIn?: boolean;
  activePanel?: UserRole | null;
  lastSignedInAt?: string;
  registeredAt: string;
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const clean: Record<string, any> = {};
  Object.keys(obj).forEach((k) => {
    if (obj[k] !== undefined) {
      clean[k] = obj[k];
    }
  });
  return clean;
}

function toIsoString(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return undefined;
}

const SESSION_STORAGE_KEY = '@civicroad_citizen_session';
const TOKEN_STORAGE_KEY = '@civicroad_auth_token';
const DIRECTORY_STORAGE_KEY = '@civicroad_user_directory';
const USERS_COL = 'users';

const MEN_AVATAR = require('../../assets/avatar-men.png');
const WOMEN_AVATAR = require('../../assets/avatar-women.png');

let currentSession: CitizenSession | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

export function getProfileAvatarSource(gender?: ProfileGender, photoUri?: string) {
  if (photoUri) {
    return { uri: photoUri };
  }
  return gender === 'women' ? WOMEN_AVATAR : MEN_AVATAR;
}

export function isValidIndianMobile(digits: string): boolean {
  return /^\d{10}$/.test(digits) && !/^0{10}$/.test(digits);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function formatIndianPhone(digits: string): string {
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

function normalizePhoneDigits(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-()]/g, '');
  if (/^\+91\d{10}$/.test(cleaned)) {
    return cleaned.slice(3);
  }
  if (/^91\d{10}$/.test(cleaned)) {
    return cleaned.slice(2);
  }
  if (/^\d{10}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

function mapFirebaseAuthError(error: any): string {
  const code = error?.code as string | undefined;
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email or mobile number already exists.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid username, email/mobile, or password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your internet connection.';
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return 'This sign-in method is not enabled in Firebase Authentication yet.';
    default:
      return error?.message || 'Authentication failed. Please try again.';
  }
}

async function readDirectory(): Promise<DirectoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(DIRECTORY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as DirectoryEntry[]) : [];
  } catch {
    return [];
  }
}

async function saveDirectoryEntry(entry: DirectoryEntry): Promise<void> {
  try {
    const list = await readDirectory();
    const filtered = list.filter(
      (item) => item.uid !== entry.uid && item.authEmail !== entry.authEmail
    );
    filtered.push(entry);
    await AsyncStorage.setItem(DIRECTORY_STORAGE_KEY, JSON.stringify(filtered));
  } catch {
    // Ignore local cache write errors
  }
}

async function persistSession(session: CitizenSession): Promise<void> {
  currentSession = session;
  notifyListeners();
  await Promise.all([
    AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session)).catch(() => {}),
    AsyncStorage.setItem(TOKEN_STORAGE_KEY, session.token).catch(() => {}),
  ]);
}

async function assertUniqueUserIdentifiers(
  usernameLower: string,
  digits: string
): Promise<void> {
  const localDir = await readDirectory();
  if (localDir.some((u) => u.usernameLower === usernameLower)) {
    throw new Error('This username is already taken. Please choose another.');
  }
  if (digits && localDir.some((u) => u.digits === digits)) {
    throw new Error('An account with this mobile number already exists.');
  }

  try {
    const unameSnap = await getDocs(
      query(collection(db, USERS_COL), where('usernameLower', '==', usernameLower), limit(1))
    );
    if (!unameSnap.empty) {
      throw new Error('This username is already taken. Please choose another.');
    }
    if (digits) {
      const phoneSnap = await getDocs(
        query(collection(db, USERS_COL), where('digits', '==', digits), limit(1))
      );
      if (!phoneSnap.empty) {
        throw new Error('An account with this mobile number already exists.');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('already')) {
      throw err;
    }
    // Ignore network read error when offline
  }
}

async function resolveIdentifierToAuthEmail(
  rawIdentifier: string
): Promise<{ authEmail: string; cachedProfile?: DirectoryEntry }> {
  const identifier = rawIdentifier.trim();
  if (!identifier) {
    throw new Error('Please enter your username, email, or mobile number.');
  }

  // 1. Direct email
  if (identifier.includes('@')) {
    const normalizedEmail = identifier.toLowerCase();
    const localMatch = (await readDirectory()).find(
      (u) => u.email?.toLowerCase() === normalizedEmail || u.authEmail === normalizedEmail
    );
    return { authEmail: normalizedEmail, cachedProfile: localMatch };
  }

  // 2. 10-digit or +91 mobile number
  const digits = normalizePhoneDigits(identifier);
  if (digits) {
    try {
      const q = query(collection(db, USERS_COL), where('digits', '==', digits), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const data = snap.docs[0].data() as DirectoryEntry;
        return { authEmail: data.authEmail, cachedProfile: data };
      }
    } catch {
      // Fall back to local directory or synthetic mobile email
    }

    const localMatch = (await readDirectory()).find((u) => u.digits === digits);
    if (localMatch) {
      return { authEmail: localMatch.authEmail, cachedProfile: localMatch };
    }

    return { authEmail: `${digits}@phone.civicroad.app` };
  }

  // 3. Username lookup
  const usernameLower = identifier.toLowerCase();
  try {
    const q = query(collection(db, USERS_COL), where('usernameLower', '==', usernameLower), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const data = snap.docs[0].data() as DirectoryEntry;
      return { authEmail: data.authEmail, cachedProfile: data };
    }
  } catch {
    // Fall back to local directory
  }

  const localMatch = (await readDirectory()).find((u) => u.usernameLower === usernameLower);
  if (localMatch) {
    return { authEmail: localMatch.authEmail, cachedProfile: localMatch };
  }

  throw new Error('No account found for that username. Please check or create an account.');
}

function assertRoleMatch(accountRole: UserRole | undefined, requestedRole: UserRole): UserRole {
  const resolvedRole: UserRole = accountRole || 'user';
  if (resolvedRole !== requestedRole) {
    if (resolvedRole === 'user') {
      throw new Error(
        'Access denied: User accounts cannot sign in to the DPW Admin portal.'
      );
    }
    throw new Error(
      'Access denied: DPW Admin accounts cannot sign in to the User portal.'
    );
  }
  return resolvedRole;
}

export const userSession = {
  getSession(): CitizenSession | null {
    return currentSession;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  async loadSession(): Promise<CitizenSession | null> {
    if (currentSession) return currentSession;
    try {
      const [rawSession, storedToken] = await Promise.all([
        AsyncStorage.getItem(SESSION_STORAGE_KEY),
        AsyncStorage.getItem(TOKEN_STORAGE_KEY),
      ]);
      if (rawSession) {
        const parsed = JSON.parse(rawSession) as CitizenSession;
        const freshToken = auth.currentUser
          ? await auth.currentUser.getIdToken().catch(() => null)
          : null;
        const token = freshToken || parsed.token || storedToken || '';
        if (token) {
          currentSession = { ...parsed, token };
          if (freshToken && freshToken !== parsed.token) {
            await AsyncStorage.setItem(TOKEN_STORAGE_KEY, freshToken).catch(() => {});
          }
          if (parsed.uid) {
            setDoc(
              doc(db, USERS_COL, parsed.uid),
              {
                isSignedIn: true,
                activePanel: parsed.role,
                lastActiveAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => {});
          }
          notifyListeners();
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return currentSession;
  },

  /** Returns the active JWT token (refreshing from Firebase Auth when available) for API requests. */
  async getAuthToken(forceRefresh = false): Promise<string | null> {
    if (auth.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken(forceRefresh);
        if (currentSession && token !== currentSession.token) {
          currentSession = { ...currentSession, token };
          await AsyncStorage.setItem(TOKEN_STORAGE_KEY, token).catch(() => {});
        }
        return token;
      } catch {
        // Fall through to cached token
      }
    }
    if (currentSession?.token) return currentSession.token;
    return AsyncStorage.getItem(TOKEN_STORAGE_KEY).catch(() => null);
  },

  /** Returns Authorization header with the stored JWT token for backend/API calls. */
  async getAuthHeaders(): Promise<Record<string, string>> {
    const token = await this.getAuthToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  },

  /** Creates a Firebase Auth user, retrieves the JWT token, and stores full profile + token. */
  async signUp(payload: SignUpPayload): Promise<CitizenSession> {
    const username = payload.username.trim();
    const address = payload.address.trim();
    const digits = payload.digits?.replace(/\D/g, '') || '';
    const email = payload.email?.trim().toLowerCase() || '';
    const gender: ProfileGender = payload.gender || 'men';
    const role: UserRole = payload.role || 'user';

    if (!username) {
      throw new Error('Please enter a username.');
    }
    if (!Number.isFinite(payload.age) || payload.age < 13 || payload.age > 120) {
      throw new Error('Please enter a valid age (13–120).');
    }
    if (!address) {
      throw new Error('Please enter your area or address.');
    }
    if (!digits && !email) {
      throw new Error('Please provide a mobile number or email address.');
    }
    if (digits && !isValidIndianMobile(digits)) {
      throw new Error('Please enter a valid 10-digit mobile number.');
    }
    if (email && !isValidEmail(email)) {
      throw new Error('Please enter a valid email address.');
    }
    if (!payload.password || payload.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    await assertUniqueUserIdentifiers(username.toLowerCase(), digits);

    const authEmail = email || `${digits}@phone.civicroad.app`;
    const phone = digits ? formatIndianPhone(digits) : '';

    let credential;
    try {
      credential = await createUserWithEmailAndPassword(auth, authEmail, payload.password);
      await updateProfile(credential.user, { displayName: username }).catch(() => {});
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }

    const token = await credential.user.getIdToken();
    const registeredAt = new Date().toISOString();
    const uid = credential.user.uid;

    const nowIso = new Date().toISOString();
    const directoryEntry: DirectoryEntry = {
      uid,
      username,
      usernameLower: username.toLowerCase(),
      digits: digits || undefined,
      email: email || undefined,
      authEmail,
      age: payload.age,
      address,
      phone,
      gender,
      photoUri: payload.photoUri,
      role,
      isSignedIn: true,
      activePanel: role,
      lastSignedInAt: nowIso,
      registeredAt,
    };

    const session: CitizenSession = {
      id: digits ? `+91${digits}` : uid,
      uid,
      username,
      name: username,
      age: payload.age,
      address,
      phone,
      digits: digits || undefined,
      email: email || undefined,
      authEmail,
      gender,
      photoUri: payload.photoUri,
      role,
      token,
      registeredAt,
    };

    await saveDirectoryEntry(directoryEntry);
    await persistSession(session);

    setDoc(
      doc(db, USERS_COL, uid),
      stripUndefined({
        ...directoryEntry,
        createdAt: registeredAt,
        lastActiveAt: serverTimestamp(),
      }),
      { merge: true }
    ).catch(() => {});

    return session;
  },

  /** Verifies credentials via Firebase Auth, enforces strict role separation, and stores JWT token. */
  async signIn(payload: SignInPayload): Promise<CitizenSession> {
    if (!payload.password) {
      throw new Error('Please enter your password.');
    }

    const { authEmail, cachedProfile } = await resolveIdentifierToAuthEmail(payload.identifier);

    let credential;
    try {
      credential = await signInWithEmailAndPassword(auth, authEmail, payload.password);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }

    const uid = credential.user.uid;
    let profileData: Partial<DirectoryEntry> | undefined = cachedProfile;
    try {
      const snap = await getDoc(doc(db, USERS_COL, uid));
      if (snap.exists()) {
        profileData = snap.data() as DirectoryEntry;
      }
    } catch {
      // Fall back to cached directory profile
    }

    try {
      assertRoleMatch(profileData?.role, payload.role);
    } catch (roleError) {
      await firebaseSignOut(auth).catch(() => {});
      throw roleError;
    }

    const token = await credential.user.getIdToken();
    const username =
      profileData?.username || credential.user.displayName || authEmail.split('@')[0];
    const digits = profileData?.digits;
    const phone = profileData?.phone || (digits ? formatIndianPhone(digits) : '');
    const gender: ProfileGender = profileData?.gender || 'men';
    const registeredAt = profileData?.registeredAt || new Date().toISOString();

    const session: CitizenSession = {
      id: digits ? `+91${digits}` : uid,
      uid,
      username,
      name: username,
      age: profileData?.age,
      address: profileData?.address,
      phone,
      digits,
      email:
        profileData?.email ||
        (!authEmail.endsWith('@phone.civicroad.app') ? authEmail : undefined),
      authEmail,
      gender,
      photoUri: profileData?.photoUri,
      role: payload.role,
      token,
      registeredAt,
    };

    const nowIso = new Date().toISOString();
    const entry: DirectoryEntry = {
      uid,
      username,
      usernameLower: username.toLowerCase(),
      digits,
      email: session.email,
      authEmail,
      age: session.age,
      address: session.address,
      phone,
      gender,
      photoUri: session.photoUri,
      role: payload.role,
      isSignedIn: true,
      activePanel: payload.role,
      lastSignedInAt: nowIso,
      registeredAt,
    };
    await saveDirectoryEntry(entry);
    await persistSession(session);

    setDoc(
      doc(db, USERS_COL, uid),
      stripUndefined({
        ...entry,
        lastActiveAt: serverTimestamp(),
      }),
      { merge: true }
    ).catch(() => {});

    return session;
  },

  /** Authenticates with Google ID token via Firebase Auth, enforcing strict role separation. */
  async signInWithGoogle(
    idToken: string,
    role: UserRole,
    profileOverrides?: { gender?: ProfileGender; photoUri?: string }
  ): Promise<CitizenSession> {
    let credential;
    try {
      const googleCred = GoogleAuthProvider.credential(idToken);
      credential = await signInWithCredential(auth, googleCred);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }

    const user = credential.user;
    const uid = user.uid;
    const authEmail = (user.email || `${uid}@google.civicroad.app`).toLowerCase();

    let existingProfile: Partial<DirectoryEntry> | undefined;
    try {
      const snap = await getDoc(doc(db, USERS_COL, uid));
      if (snap.exists()) {
        existingProfile = snap.data() as DirectoryEntry;
      }
    } catch {
      // Check local directory fallback
      existingProfile = (await readDirectory()).find((u) => u.uid === uid);
    }

    if (existingProfile?.role) {
      try {
        assertRoleMatch(existingProfile.role, role);
      } catch (roleError) {
        await firebaseSignOut(auth).catch(() => {});
        throw roleError;
      }
    }

    const token = await user.getIdToken();
    const username =
      existingProfile?.username || user.displayName || authEmail.split('@')[0];
    const gender: ProfileGender =
      existingProfile?.gender || profileOverrides?.gender || 'men';
    const photoUri =
      existingProfile?.photoUri || profileOverrides?.photoUri || user.photoURL || undefined;
    const registeredAt = existingProfile?.registeredAt || new Date().toISOString();

    const nowIso = new Date().toISOString();
    const directoryEntry: DirectoryEntry = {
      uid,
      username,
      usernameLower: username.toLowerCase(),
      digits: existingProfile?.digits,
      email: user.email || existingProfile?.email,
      authEmail,
      age: existingProfile?.age,
      address: existingProfile?.address,
      phone: existingProfile?.phone || '',
      gender,
      photoUri,
      role,
      isSignedIn: true,
      activePanel: role,
      lastSignedInAt: nowIso,
      registeredAt,
    };

    const session: CitizenSession = {
      id: existingProfile?.digits ? `+91${existingProfile.digits}` : uid,
      uid,
      username,
      name: username,
      age: existingProfile?.age,
      address: existingProfile?.address,
      phone: existingProfile?.phone || '',
      digits: existingProfile?.digits,
      email: user.email || existingProfile?.email,
      authEmail,
      gender,
      photoUri,
      role,
      token,
      registeredAt,
    };

    await saveDirectoryEntry(directoryEntry);
    await persistSession(session);

    setDoc(
      doc(db, USERS_COL, uid),
      stripUndefined({
        ...directoryEntry,
        createdAt: registeredAt,
        lastActiveAt: serverTimestamp(),
      }),
      { merge: true }
    ).catch(() => {});

    return session;
  },

  /** Sends a Firebase password reset email for an account with a real email address. */
  async sendPasswordReset(rawIdentifier: string): Promise<string> {
    const { authEmail, cachedProfile } = await resolveIdentifierToAuthEmail(rawIdentifier);
    const targetEmail = cachedProfile?.email || authEmail;
    if (!targetEmail || targetEmail.endsWith('@phone.civicroad.app')) {
      throw new Error(
        'This account was created with mobile number only and has no email for password reset.'
      );
    }

    try {
      await sendPasswordResetEmail(auth, targetEmail);
      return targetEmail;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  },

  /**
   * Read-only directory of registered Admin & User accounts with live sign-in status.
   * Admins can view account details and panel presence but cannot modify or delete users.
   */
  async fetchUsersForAdmin(): Promise<RegisteredUserSummary[]> {
    if (currentSession?.role !== 'admin') {
      throw new Error('Unauthorized: Only DPW Admins can view account directory.');
    }

    const byUid = new Map<string, RegisteredUserSummary>();

    try {
      const snap = await getDocs(collection(db, USERS_COL));
      snap.docs.forEach((d) => {
        const data = d.data() as Record<string, any>;
        byUid.set(d.id, {
          uid: data.uid || d.id,
          username: data.username || data.email || 'Account',
          age: data.age,
          address: data.address,
          phone: data.phone || '',
          email: data.email,
          gender: data.gender || 'men',
          photoUri: data.photoUri,
          role: (data.role as UserRole) || 'user',
          isSignedIn: Boolean(data.isSignedIn),
          activePanel: data.activePanel ?? (data.isSignedIn ? (data.role || 'user') : null),
          lastSignedInAt: toIsoString(data.lastSignedInAt),
          lastActiveAt: toIsoString(data.lastActiveAt),
          registeredAt: toIsoString(data.registeredAt) || '',
        });
      });
    } catch {
      // Fall back to local directory
    }

    const localUsers = await readDirectory();
    localUsers.forEach((u) => {
      if (!byUid.has(u.uid)) {
        byUid.set(u.uid, {
          uid: u.uid,
          username: u.username,
          age: u.age,
          address: u.address,
          phone: u.phone || '',
          email: u.email,
          gender: u.gender || 'men',
          photoUri: u.photoUri,
          role: u.role || 'user',
          isSignedIn: Boolean(u.isSignedIn),
          activePanel: u.activePanel ?? null,
          lastSignedInAt: u.lastSignedInAt,
          registeredAt: u.registeredAt || '',
        });
      }
    });

    return Array.from(byUid.values()).sort((a, b) => {
      const activeDiff = Number(Boolean(b.isSignedIn)) - Number(Boolean(a.isSignedIn));
      if (activeDiff !== 0) return activeDiff;
      return (b.lastSignedInAt || b.registeredAt).localeCompare(
        a.lastSignedInAt || a.registeredAt
      );
    });
  },

  subscribeAccountsForAdmin(
    callback: (accounts: RegisteredUserSummary[]) => void
  ): () => void {
    if (currentSession?.role !== 'admin') {
      return () => {};
    }
    return onSnapshot(
      collection(db, USERS_COL),
      (snap) => {
        const list: RegisteredUserSummary[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, any>;
          return {
            uid: data.uid || d.id,
            username: data.username || data.email || 'Account',
            age: data.age,
            address: data.address,
            phone: data.phone || '',
            email: data.email,
            gender: data.gender || 'men',
            photoUri: data.photoUri,
            role: (data.role as UserRole) || 'user',
            isSignedIn: Boolean(data.isSignedIn),
            activePanel: data.activePanel ?? (data.isSignedIn ? (data.role || 'user') : null),
            lastSignedInAt: toIsoString(data.lastSignedInAt),
            lastActiveAt: toIsoString(data.lastActiveAt),
            registeredAt: toIsoString(data.registeredAt) || '',
          };
        });
        list.sort((a, b) => {
          const activeDiff = Number(Boolean(b.isSignedIn)) - Number(Boolean(a.isSignedIn));
          if (activeDiff !== 0) return activeDiff;
          return (b.lastSignedInAt || b.registeredAt).localeCompare(
            a.lastSignedInAt || a.registeredAt
          );
        });
        callback(list);
      },
      () => {
        // Ignore live snapshot permission/offline error; caller can fall back to fetchUsersForAdmin
      }
    );
  },

  async setGender(gender: ProfileGender): Promise<void> {
    if (!currentSession || currentSession.role !== 'user') return;
    const updated: CitizenSession = { ...currentSession, gender, photoUri: undefined };
    await persistSession(updated);
    if (updated.uid) {
      setDoc(
        doc(db, USERS_COL, updated.uid),
        { gender, photoUri: null, lastActiveAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    }
  },

  async updateProfilePhoto(photoUri: string): Promise<void> {
    if (!currentSession || currentSession.role !== 'user') return;
    const updated: CitizenSession = { ...currentSession, photoUri };
    await persistSession(updated);
    if (updated.uid) {
      setDoc(
        doc(db, USERS_COL, updated.uid),
        { photoUri, lastActiveAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    }
  },

  /** Signs out from Firebase Auth, marks signed-out in Firestore, and clears stored JWT token. */
  async signOut(): Promise<void> {
    const uid = currentSession?.uid;
    if (uid) {
      await setDoc(
        doc(db, USERS_COL, uid),
        {
          isSignedIn: false,
          activePanel: null,
          lastSignedOutAt: new Date().toISOString(),
          lastActiveAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    }
    await firebaseSignOut(auth).catch(() => {});
    currentSession = null;
    notifyListeners();
    await Promise.all([
      AsyncStorage.removeItem(SESSION_STORAGE_KEY).catch(() => {}),
      AsyncStorage.removeItem(TOKEN_STORAGE_KEY).catch(() => {}),
    ]);
  },
};
