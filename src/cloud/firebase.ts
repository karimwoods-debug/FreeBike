/** Firebase calls. Loaded only for people who use an account. */
import { FirebaseError, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider, browserLocalPersistence, browserPopupRedirectResolver, connectAuthEmulator, createUserWithEmailAndPassword,
  deleteUser, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword,
  signInWithPopup, signOut, updateProfile,
} from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, goOffline, goOnline, ref, remove, runTransaction, serverTimestamp } from 'firebase/database';
import { merge, parseSave, type CloudSave, type Link, type Progress } from './merge';

/** Public identifiers, not secrets: access is decided by firebase/database.rules.json. */
const CONFIG = {
  apiKey: 'AIzaSyCXVGJhw5iPa0iL1M9yWQpV1Sj8kkl5Iio',
  authDomain: 'freebike-fa096.firebaseapp.com',
  databaseURL: 'https://freebike-fa096-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'freebike-fa096',
  messagingSenderId: '62281428961',
  appId: '1:62281428961:web:732717045508a567d12ca0',
};
const EMULATED = import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATOR === '1';

const app = initializeApp(EMULATED ? { ...CONFIG, projectId: 'demo-freebike', databaseURL: 'http://127.0.0.1:9000/?ns=demo-freebike-default-rtdb' } : CONFIG);
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
const db = getDatabase(app);
if (EMULATED) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
}
goOffline(db); // connected only while syncing

export interface User {
  uid: string;
  name: string;
  email: string;
}

const toUser = (): User | null => {
  const u = auth.currentUser;
  return u && { uid: u.uid, name: u.displayName || u.email?.split('@')[0] || 'Rider', email: u.email ?? '' };
};

export const ready = async () => (await auth.authStateReady(), toUser());
export const onUser = (f: (u: User | null) => void) => onAuthStateChanged(auth, () => f(toUser()));

export async function google() {
  await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
}
export async function signIn(email: string, password: string) {
  await signInWithEmailAndPassword(auth, email, password);
}
export async function signUp(email: string, password: string, name: string) {
  await createUserWithEmailAndPassword(auth, email, password);
  if (name) await rename(name);
}
export const rename = (displayName: string) => updateProfile(auth.currentUser!, { displayName });
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email);
export const leave = () => signOut(auth);
export { toUser as currentUser };

/** Runs `job` with the database connected; gives up when there is no answer. */
async function online<T>(job: (cancelled: () => boolean) => Promise<T>): Promise<T> {
  let late = false;
  let timer = 0;
  goOnline(db);
  try {
    return await Promise.race([
      job(() => late),
      new Promise<never>((_, no) => {
        timer = window.setTimeout(() => {
          late = true;
          no(new Error('timeout'));
        }, 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    goOffline(db);
  }
}

/** Merges `local` into the online save in one atomic step and returns the result. */
export function push(local: Progress, link: Link): Promise<CloudSave> {
  let saved: CloudSave | null = null;
  let bad: unknown;
  return online(async (cancelled) => {
    const r = await runTransaction(ref(db, `users/${link.uid}/save`), (cur: { data: string } | null) => {
      if (cancelled()) return undefined;
      try {
        bad = undefined;
        saved = merge(local, link, cur && parseSave(cur.data));
        return { data: JSON.stringify(saved), at: serverTimestamp() };
      } catch (e) {
        bad = e;
        return undefined;
      }
    }, { applyLocally: false });
    if (bad) throw bad;
    if (!r.committed || !saved) throw new Error('timeout');
    return saved;
  });
}

/** Deletes everything stored online, then the account itself. */
export async function deleteAccount() {
  const u = auth.currentUser!;
  // Deleting needs a recent sign-in. Find out first, before any data is gone.
  const age = Date.now() - Date.parse(u.metadata.lastSignInTime ?? '');
  if (!(age < 4 * 60_000)) throw new FirebaseError('auth/requires-recent-login', '');
  await online(() => remove(ref(db, `users/${u.uid}`)));
  await deleteUser(u);
}
