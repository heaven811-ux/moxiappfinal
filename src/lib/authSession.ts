import { auth } from './firebase';
import type { UserRole } from '../types/motoya';

export interface PhoneAuthSession {
  uid: string;
  token: string;
  phone: string;
  email: string;
  displayName: string;
  role: UserRole;
  expiresAtMs: number;
}

let activePhoneSession: PhoneAuthSession | null = null;
const sessionListeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of sessionListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

export function getPhoneAuthSession(): PhoneAuthSession | null {
  if (!activePhoneSession) return null;
  if (activePhoneSession.expiresAtMs <= Date.now()) {
    activePhoneSession = null;
    return null;
  }
  return activePhoneSession;
}

export function setPhoneAuthSession(session: PhoneAuthSession | null): void {
  activePhoneSession = session;
  notifyListeners();
}

export function clearPhoneAuthSession(): void {
  if (!activePhoneSession) return;
  activePhoneSession = null;
  notifyListeners();
}

if (typeof window !== 'undefined') {
  window.addEventListener('moxi:clear-phone-session', () => {
    clearPhoneAuthSession();
  });
}

export function subscribePhoneAuthSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export async function getActiveAuthToken(): Promise<string | null> {
  const firebaseUser = auth.currentUser;
  if (firebaseUser) {
    let timer: number | undefined;
    try {
      return await Promise.race([
        firebaseUser.getIdToken(),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => {
            reject(new Error('No se pudo validar tu sesión con Google a tiempo. Intenta de nuevo.'));
          }, 8_000);
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    }
  }
  const phoneSession = getPhoneAuthSession();
  return phoneSession ? phoneSession.token : null;
}

export async function getActiveAuthHeaders(
  missingSessionMsg = 'Debes iniciar sesión primero.'
): Promise<Record<string, string>> {
  const token = await getActiveAuthToken();
  if (!token) {
    throw new Error(missingSessionMsg);
  }
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}
