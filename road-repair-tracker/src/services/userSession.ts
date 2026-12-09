import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export type ProfileGender = 'men' | 'women';

export interface CitizenSession {
  id: string;
  phone: string;
  digits?: string;
  gender?: ProfileGender;
  name?: string;
  email?: string;
  registeredAt: string;
}

const MEN_AVATAR = require('../../assets/avatar-men.png');
const WOMEN_AVATAR = require('../../assets/avatar-women.png');

export function getProfileAvatarSource(gender?: ProfileGender) {
  return gender === 'women' ? WOMEN_AVATAR : MEN_AVATAR;
}

const SESSION_STORAGE_KEY = '@civicroad_citizen_session';

let currentSession: CitizenSession | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

export function isValidIndianMobile(digits: string): boolean {
  return /^\d{10}$/.test(digits) && !/^0{10}$/.test(digits);
}

export function formatIndianPhone(digits: string): string {
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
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
      const raw = await AsyncStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        currentSession = JSON.parse(raw) as CitizenSession;
        notifyListeners();
      }
    } catch {
      // Ignore storage read errors
    }
    return currentSession;
  },

  async registerWithMobile(rawDigits: string, gender: ProfileGender = 'men'): Promise<CitizenSession> {
    const digits = rawDigits.replace(/\D/g, '');
    if (!isValidIndianMobile(digits)) {
      throw new Error('Please enter a valid 10-digit mobile number.');
    }

    const id = `+91${digits}`;
    const session: CitizenSession = {
      id,
      phone: formatIndianPhone(digits),
      digits,
      gender,
      registeredAt: new Date().toISOString(),
    };

    currentSession = session;
    notifyListeners();

    await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session)).catch(() => {});

    // Recognize/register the citizen ID in Firestore in the background
    setDoc(
      doc(db, 'citizens', id),
      {
        id,
        phone: session.phone,
        digits,
        gender,
        registeredAt: session.registeredAt,
        lastActiveAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});

    return session;
  },

  async setGender(gender: ProfileGender): Promise<void> {
    if (!currentSession) {
      currentSession = {
        id: '+919823045678',
        phone: '+91 98230 45678',
        digits: '9823045678',
        gender,
        registeredAt: new Date().toISOString(),
      };
    } else {
      currentSession = { ...currentSession, gender };
    }
    notifyListeners();

    await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(currentSession)).catch(() => {});
    if (currentSession.id) {
      setDoc(
        doc(db, 'citizens', currentSession.id),
        { gender, lastActiveAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    }
  },

  async setGoogleSession(user: {
    uid: string;
    displayName?: string | null;
    email?: string | null;
  }): Promise<CitizenSession> {
    const session: CitizenSession = {
      id: user.uid,
      phone: currentSession?.phone || '',
      name: user.displayName || undefined,
      email: user.email || undefined,
      registeredAt: new Date().toISOString(),
    };

    currentSession = session;
    notifyListeners();

    await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session)).catch(() => {});
    return session;
  },
};
