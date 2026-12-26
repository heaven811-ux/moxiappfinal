import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BROWSER_RESET_FLAG_KEY = 'motoya_clean_supabase_v1';

function deleteIndexedDbSafe(dbName: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, 2500);
    try {
      const req = indexedDB.deleteDatabase(dbName);
      req.onsuccess = done;
      req.onerror = done;
      req.onblocked = done;
    } catch {
      done();
    }
  });
}

export function clearBrowserTestStoragePreservingSession(): number {
  let clearedCount = 0;
  try {
    if (typeof window !== 'undefined') {
      const localKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key) localKeys.push(key);
      }
      for (const key of localKeys) {
        if (key === BROWSER_RESET_FLAG_KEY || key.startsWith('firebase:')) continue;
        window.localStorage.removeItem(key);
        clearedCount += 1;
      }
      window.localStorage.setItem(BROWSER_RESET_FLAG_KEY, '1');

      const sessionKeys: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const key = window.sessionStorage.key(i);
        if (key) sessionKeys.push(key);
      }
      for (const key of sessionKeys) {
        if (key.startsWith('firebase:')) continue;
        window.sessionStorage.removeItem(key);
        clearedCount += 1;
      }
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return clearedCount;
}

export async function resetBrowserSessionAndStorage(): Promise<void> {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('moxi:clear-phone-session'));
  }
  try {
    await signOut(auth);
  } catch {
    // Ignore signOut error if no active session
  }

  try {
    if (typeof window !== 'undefined') {
      window.localStorage.clear();
      window.localStorage.setItem(BROWSER_RESET_FLAG_KEY, '1');
      window.sessionStorage.clear();
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }

  await Promise.all([
    deleteIndexedDbSafe('firebaseLocalStorageDb'),
    deleteIndexedDbSafe('firebase-heartbeat-database'),
  ]);
}
