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
export const db = getDatabase(app);
if (EMULATED) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
}
goOffline(db);

/** The database is connected only while somebody holds it. Returns the release. */
let holders = 0;
export function hold() {
  if (holders++ === 0) goOnline(db);
  let done = false;
  return () => {
    if (!done && --holders === 0) goOffline(db);
    done = true;
  };
}

export interface User {
  uid: string;
  name: string;
  email: string;
}

const toUser = (): User | null => {
  const u = auth.currentUser;
  return u && { uid: u.uid, name: u.displayName || 'Rider', email: u.email ?? '' };
};

export const ready = async () => (await auth.authStateReady(), toUser());
/** Set while a new account has no name yet, so it is not announced half made. */
let joining = false;
const listeners: ((u: User | null) => void)[] = [];
export function onUser(f: (u: User | null) => void) {
  listeners.push(f);
  onAuthStateChanged(auth, () => joining || f(toUser()));
}

export async function google() {
  await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
}
export async function signIn(email: string, password: string) {
  await signInWithEmailAndPassword(auth, email, password);
}
export async function signUp(email: string, password: string, name: string) {
  joining = true;
  try {
    await createUserWithEmailAndPassword(auth, email, password);
    if (name) await rename(name);
  } finally {
    joining = false;
    for (const f of listeners) f(toUser());
  }
}
export const rename = (displayName: string) => updateProfile(auth.currentUser!, { displayName });
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email);
export const leave = () => signOut(auth);

/** Runs `job` with the database connected; gives up when there is no answer. */
async function online<T>(job: (cancelled: () => boolean) => Promise<T>): Promise<T> {
  let late = false;
  let timer = 0;
  const release = hold();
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
    release();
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
  const { Social } = await import('./social');
  // The parts other people see first; before the friends rules exist there are none.
  await online(() => Social.erase(u.uid)).catch((e) => {
    if (!/permission/i.test(String((e as { code?: string }).code ?? e))) throw e;
  });
  await online(() => remove(ref(db, `users/${u.uid}`)));
  await deleteUser(u);
}
