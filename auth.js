// FIRELINE identity: guest-first, with a seam for Google sign-in.
//
// Rules this file keeps:
//  - A guest needs no account, no network, no console setup. Progress is stored locally.
//  - Progress is keyed to a profile id, not to a login. Linking Google later must not
//    throw that progress away, so nothing outside this file knows how the player signed in.
//  - The Google path stays inert until AUTH_CONFIG.firebase is filled in. The Firebase SDK
//    is only fetched at that moment, so the game ships with zero third-party requests.

const STORAGE_KEY = 'fireline.profile.v1';

// Drop the Firebase web app config here to switch Google sign-in on.
// Shape: { apiKey, authDomain, projectId, appId }
export const AUTH_CONFIG = {
  firebase: {
    apiKey: 'AIzaSyCOEIkfPnbnQ9GScTuWe4F6n2NOii_tuxI',
    authDomain: 'fireline-8c3d5.firebaseapp.com',
    projectId: 'fireline-8c3d5',
    storageBucket: 'fireline-8c3d5.firebasestorage.app',
    messagingSenderId: '383825886889',
    appId: '1:383825886889:web:137d660a86685a3c8033b8',
  },
};

const WORDS = ['Falcon', 'Cobra', 'Tiger', 'Raven', 'Wolf', 'Panther', 'Viper', 'Hawk'];

function randomId() {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function blankProfile() {
  return {
    id: 'g-' + randomId(),
    name: 'Guest ' + WORDS[Math.floor(Math.random() * WORDS.length)] + ' ' + (100 + Math.floor(Math.random() * 900)),
    kind: 'guest',
    email: null,
    createdAt: Date.now(),
    linked: false,
    stats: { matches: 0, wins: 0, kills: 0, bestRank: 0, bestTime: 0 },
  };
}

export function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.id && p.stats) return p;
    }
  } catch (e) { /* private mode, storage off: fall through to a fresh guest */ }
  const fresh = blankProfile();
  saveProfile(fresh);
  return fresh;
}

export function saveProfile(p) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch (e) { /* ignore */ }
  return p;
}

export function recordMatch(p, result, totalPlayers) {
  if (!p) return p;
  const s = p.stats;
  s.matches += 1;
  s.kills += result.kills || 0;
  if (result.win) s.wins += 1;
  if (!s.bestRank || (result.rank && result.rank < s.bestRank)) s.bestRank = result.rank;
  if ((result.time || 0) > s.bestTime) s.bestTime = Math.round(result.time || 0);
  return saveProfile(p);
}

export function googleConfigured() {
  return !!(AUTH_CONFIG.firebase && AUTH_CONFIG.firebase.apiKey);
}

// Guest -> Google without losing progress.
// Firebase anonymous accounts can be upgraded in place with linkWithPopup, which keeps the
// same uid, so anything already written against that uid stays. Until a config exists this
// reports not-configured instead of pretending to sign anyone in.
export async function signInWithGoogle(profile) {
  if (!googleConfigured()) {
    return { ok: false, reason: 'not-configured', message: 'Google sign-in is not switched on yet.' };
  }
  try {
    const { initializeApp } = await import('./firebase-app.js');
    const authMod = await import('./firebase-auth.js');
    const app = initializeApp(AUTH_CONFIG.firebase);
    const auth = authMod.getAuth(app);
    const provider = new authMod.GoogleAuthProvider();
    const current = auth.currentUser;
    let cred;
    if (current && current.isAnonymous) {
      cred = await authMod.linkWithPopup(current, provider); // keeps the uid
    } else if (current) {
      cred = await authMod.reauthenticateWithPopup(current, provider);
    } else {
      cred = await authMod.signInWithPopup(auth, provider);
    }
    const user = cred.user || (cred._tokenResponse ? auth.currentUser : null);
    if (!user) return { ok: false, reason: 'no-user', message: 'Google sign-in did not return a user.' };
    const next = {
      ...profile,
      kind: 'google',
      linked: true,
      id: user.uid,
      email: user.email || null,
      name: user.displayName || profile.name,
    };
    return { ok: true, profile: saveProfile(next) };
  } catch (err) {
    const code = (err && err.code) || 'unknown';
    const message = code === 'auth/credential-already-in-use'
      ? 'That Google account is already linked to another player on this device.'
      : code === 'auth/popup-closed-by-user'
        ? 'Google sign-in was closed before it finished.'
        : 'Google sign-in failed (' + code + ').';
    return { ok: false, reason: code, message };
  }
}

export function signOutOfGoogle(profile) {
  // Keep the progress, drop the identity: the player falls back to their guest profile.
  const next = { ...profile, kind: 'guest', linked: false, email: null, id: 'g-' + randomId() };
  return saveProfile(next);
}
