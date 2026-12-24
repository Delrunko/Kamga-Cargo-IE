import { useEffect, useRef, useState } from 'react';
import { syncAll, loadRemoteData, logout, clearSession, saveSession } from './db.js';
import { SESSION_EXPIRED_EVENT, SESSION_EXPIRED_MESSAGE } from './supabase.js';

// Délais entre deux tentatives après un échec : 5 s, 15 s, 1 min, puis 5 min.
const BACKOFF_SECONDS = [5, 15, 60, 300];
const DEBOUNCE_MS = 1500;
const PERIODIC_MS = 60000;
const MERGE_KEYS = ['clients', 'colis', 'docs', 'activity', 'closures', 'conteneurs', 'colisEvents'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Vrai s'il reste quelque chose à envoyer au serveur.
export const hasUnsent = data => Boolean(data) && (
  Boolean(data.settingsDirty)
  || ['clients', 'colis', 'docs', 'activity', 'closures', 'conteneurs']
    .some(key => (data[key] || []).some(item => !item.remoteId || item.synced === false))
  || (data.docs || []).some(doc => doc.remoteId && doc.annule && !doc.annuleSynced)
  || (data.colisEvents || []).some(event => event.type === 'note' && !event.remoteId)
);

// Fusionne les données rechargées avec l'état le plus récent : tout ce qui a été créé ou modifié
// sur cet appareil PENDANT la synchronisation est conservé au lieu d'être écrasé.
function mergeAfterSync(previous, remote, base) {
  const next = { ...remote };
  for (const key of MERGE_KEYS) {
    const baseById = new Map((base[key] || []).map(item => [item.id, item]));
    const remoteItems = Array.isArray(remote[key]) ? remote[key] : [];
    const remoteIds = new Set(remoteItems.map(item => item.id));
    const changed = new Map();
    const created = [];
    for (const item of previous[key] || []) {
      const before = baseById.get(item.id);
      if (!before) { if (!remoteIds.has(item.id)) created.push(item); }
      else if (!same(item, before)) changed.set(item.id, item);
    }
    const leftovers = [...changed.values()].filter(item => !remoteIds.has(item.id));
    next[key] = [...created, ...remoteItems.map(item => changed.get(item.id) || item), ...leftovers];
  }
  if (previous.settingsDirty && !same(previous.settings, base.settings)) {
    next.settings = previous.settings;
    next.settingsDirty = true;
  }
  return next;
}

export function useAutoSync({ d, setD, user, setUser, remoteState, setRemoteState }) {
  const [syncState, setSyncState] = useState('idle');
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const [sessionMessage, setSessionMessage] = useState('');
  const dataRef = useRef(d);
  const userRef = useRef(user);
  const runRef = useRef(null);
  const control = useRef({ running: false, again: false, failures: 0, timer: null });
  dataRef.current = d;
  userRef.current = user;

  // Planifie une synchronisation ; si une est déjà planifiée, on garde la plus proche du délai déjà en cours.
  const schedule = delay => {
    const state = control.current;
    if (state.timer) return;
    state.timer = setTimeout(() => { state.timer = null; runRef.current?.(); }, delay);
  };

  runRef.current = async () => {
    const state = control.current;
    const current = userRef.current;
    if (!current?.remote) return;
    if (state.running) { state.again = true; return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    state.running = true;
    setSyncState(previous => (previous === 'error' || hasUnsent(dataRef.current) ? 'syncing' : previous));
    try {
      const base = structuredClone(dataRef.current);
      const work = structuredClone(base);
      const result = await syncAll(work);
      if (!result.ok) throw new Error(result.msg || 'Synchronisation incomplète.');
      const remote = await loadRemoteData(work);
      const me = (remote.users || []).find(profile => profile.id === current.id);
      if (me && me.status && me.status !== 'active') {
        try { await logout(); } catch (error) { console.error('Déconnexion du compte inactif impossible.', error); }
        clearSession();
        setUser(null);
        setRemoteState('local');
        setSessionMessage('Votre compte n’est plus actif. Contactez l’administrateur.');
        return;
      }
      setD(previous => mergeAfterSync(previous, remote, base));
      if (me && !same([me.role, me.posteId, me.permissions, me.nom], [current.role, current.posteId, current.permissions, current.nom])) {
        saveSession(me);
        setUser(me);
      }
      state.failures = 0;
      setRemoteState(previous => (previous === 'error' ? 'connected' : previous));
      setSyncState('idle');
    } catch (error) {
      console.error('Synchronisation automatique en échec.', error);
      if (!error?.sessionExpired) {
        state.failures += 1;
        setSyncState('error');
        schedule(BACKOFF_SECONDS[Math.min(state.failures, BACKOFF_SECONDS.length) - 1] * 1000);
      }
    } finally {
      state.running = false;
      if (state.again) { state.again = false; schedule(500); }
    }
  };

  // Session expirée ou fermée ailleurs : retour à l'écran de connexion, données locales conservées.
  useEffect(() => {
    const onExpired = event => {
      clearSession();
      setUser(null);
      setRemoteState('local');
      setSessionMessage(event.detail?.message || SESSION_EXPIRED_MESSAGE);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // Retour du réseau : on tente tout de suite.
  useEffect(() => {
    const goOnline = () => { setOnline(true); schedule(300); };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const active = Boolean(user?.remote) && remoteState !== 'loading';

  // Retour sur l'onglet, puis une fois par minute tant que l'onglet est visible.
  useEffect(() => {
    if (!active) return undefined;
    const state = control.current;
    state.failures = 0;
    const onVisible = () => { if (document.visibilityState === 'visible') schedule(300); };
    document.addEventListener('visibilitychange', onVisible);
    const interval = setInterval(() => { if (document.visibilityState === 'visible') schedule(0); }, PERIODIC_MS);
    if (remoteState === 'error') schedule(5000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(interval);
      clearTimeout(state.timer);
      state.timer = null;
    };
  }, [active, user?.id, remoteState === 'error']);

  // Après chaque modification locale : envoi automatique (regroupé sur 1,5 seconde).
  useEffect(() => {
    if (active && hasUnsent(d)) schedule(DEBOUNCE_MS);
  }, [d, active]);

  return { syncState, online, sessionMessage, setSessionMessage };
}