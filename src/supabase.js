import { useAutoSync } from './useAutoSync.js';

const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

const GENERIC_ERROR = "Une erreur est survenue. Réessayez ou contactez l'administrateur.";
const NETWORK_ERROR = 'Connexion impossible. Vérifiez votre connexion internet.';
const AUTHORIZATION_ERROR = "Vous n'avez pas l'autorisation d'effectuer cette action.";
const configurationDetails = (() => {
  if (!url && !anonKey) {
    return import.meta.env.PROD
      ? 'Adresse du service et clé publique absentes de la configuration de production.'
      : '';
  }
  if (!url || !anonKey) return 'Configuration de connexion incomplète.';
  try {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname))) {
      return 'L’adresse du service distant doit utiliser HTTPS.';
    }
  } catch {
    return 'L’adresse du service distant n’est pas valide.';
  }
  return '';
})();
if (configurationDetails) console.error('Configuration du service distant incorrecte.', configurationDetails);
export const supabaseConfigurationError = configurationDetails ? GENERIC_ERROR : '';
export const supabaseConfigured = Boolean(url && anonKey && !supabaseConfigurationError);

let session = null;
let refreshInFlight = null;
const SESSION_KEY = 'kc_user';
const REQUEST_TIMEOUT_MS = 15000;
const userError = (userMessage, technicalMessage, metadata = {}) =>
  Object.assign(new Error(userMessage), { userMessage, technicalMessage, ...metadata });

export function getFriendlyErrorMessage(error) {
  if (error?.userMessage) return error.userMessage;
  const status = Number(error?.status || 0);
  const diagnostic = String(error?.technicalMessage || error?.message || error || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();
  if (status === 429 || diagnostic.includes('over_email_send_rate_limit') || diagnostic.includes('email rate limit') || diagnostic.includes('rate limit exceeded')) {
    return 'Trop de tentatives. Réessayez dans quelques minutes.';
  }
  if (code.includes('email_not_confirmed') || diagnostic.includes('email not confirmed')) {
    return "Votre compte n'est pas encore activé. Contactez l'administrateur.";
  }
  if (code.includes('invalid_credentials') || diagnostic.includes('invalid login credentials') || diagnostic.includes('identifiant ou mot de passe incorrect') || diagnostic.includes('e-mail ou mot de passe incorrect')) {
    return 'E-mail ou mot de passe incorrect.';
  }
  if (status === 401 || status === 403 || code.includes('42501') || diagnostic.includes('rls') || diagnostic.includes('row-level security') || diagnostic.includes('permission denied') || diagnostic.includes('not allowed')) {
    return AUTHORIZATION_ERROR;
  }
  if (error?.name === 'AbortError' || /network|failed to fetch|timeout|timed out/i.test(diagnostic) || error instanceof TypeError && /fetch|network/i.test(error.message)) {
    return NETWORK_ERROR;
  }
  return GENERIC_ERROR;
}

export function getTechnicalErrorMessage(error) {
  if (typeof error === 'string') return error;
  return error?.technicalMessage || error?.message || String(error || '');
}

const supabaseError = (status, data) => {
  const raw = String(data?.message || data?.msg || data?.error_description || data?.error || data || '').trim();
  const code = String(data?.code || data?.error_code || '').trim();
  const error = userError(
    getFriendlyErrorMessage({ status, code, technicalMessage: raw }),
    ['status=' + status, code && 'code=' + code, raw].filter(Boolean).join(' — '),
    { status, code }
  );
  console.error('Erreur renvoyée par le service distant.', { status, code, message: raw });
  return error;
};
const parseResponse = async response => {
  const body = await response.text();
  let data;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  if (!response.ok) {
    throw supabaseError(response.status, data || response.statusText);
  }
  return data;
};
async function request(endpoint, options) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, { ...options, signal: controller.signal });
    return await parseResponse(response);
  } catch (error) {
    if (error.name === 'AbortError') {
      console.error('La requête distante a dépassé le délai maximal.', error);
      throw userError(NETWORK_ERROR, 'Délai maximal de requête dépassé.', { name: error.name });
    }
    if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
      console.error('La requête distante a échoué au niveau réseau.', error);
      throw userError(NETWORK_ERROR, error.message, { name: error.name });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function persistSession(value) {
  session = value;
  localStorage.setItem(SESSION_KEY, JSON.stringify(value));
}

function readSession() {
  if (session) return session;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch (error) {
    console.error('Session Supabase illisible.', error);
  }
  return session;
}

async function refreshSession() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const current = readSession();
    if (!current?.refresh_token) throw userError(GENERIC_ERROR, 'Jeton de renouvellement absent.');
    const refreshed = await request(url + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: current.refresh_token })
    });
    persistSession({
      ...current,
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token,
      expires_at: Date.now() + refreshed.expires_in * 1000
    });
    return readSession();
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

async function accessToken() {
  let current = readSession();
  if (!current?.access_token) throw userError(GENERIC_ERROR, 'Jeton de session absent.');
  if (current.expires_at && current.expires_at < Date.now() + 30000) current = await refreshSession();
  return current.access_token;
}

export async function authRequest(path, { method = 'GET', body } = {}) {
  if (!supabaseConfigured) throw userError(GENERIC_ERROR, configurationDetails || 'Configuration du service distant absente.');
  const headers = { apikey: anonKey, 'Content-Type': 'application/json' };
  if (!['/auth/v1/token?grant_type=password', '/auth/v1/signup'].includes(path)) headers.Authorization = 'Bearer ' + await accessToken();
  return request(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export async function restRequest(table, { method = 'GET', query = '', body, prefer = '' } = {}) {
  const headers = { apikey: anonKey, Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  return request(url + '/rest/v1/' + table + query, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
}

export async function publicRpcRequest(name, body) {
  if (!supabaseConfigured) {
    throw userError(GENERIC_ERROR, configurationDetails || 'Configuration du service distant absente.');
  }
  return request(url + '/rest/v1/rpc/' + encodeURIComponent(name), {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: 'Bearer ' + anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

export async function signIn(email, password) {
  if (!supabaseConfigured) return null;
  const result = await authRequest('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  persistSession({
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: Date.now() + result.expires_in * 1000
  });
  const [profile] = await restRequest('profiles', { query: '?select=id,nom,email,role,status,poste_id&id=eq.' + encodeURIComponent(result.user.id) });
  if (!profile) {
    try { await signOut(); } catch (error) { console.error('Nettoyage de session après connexion refusée impossible.', error); }
    throw userError(GENERIC_ERROR, 'Aucun profil associé à ce compte.');
  }
  if (profile.status === 'pending' || profile.status === 'rejected') {
    const message = profile.status === 'rejected'
      ? "Votre demande de compte n'a pas été acceptée. Contactez l'administrateur."
      : "Votre demande est en attente de validation par l'administrateur.";
    try { await signOut(); } catch (error) { console.error('Nettoyage de session après connexion refusée impossible.', error); }
    throw userError(message, 'Compte non actif : status=' + String(profile.status));
  }
  if (profile.status === 'disabled') {
    try { await signOut(); } catch (error) { console.error('Nettoyage de session après connexion refusée impossible.', error); }
    throw userError("Ce compte a été désactivé. Contactez l'administrateur.", 'Compte désactivé.');
  }
  if (profile.status !== 'active') {
    try { await signOut(); } catch (error) { console.error('Nettoyage de session après connexion refusée impossible.', error); }
    throw userError(GENERIC_ERROR, 'Statut de compte non reconnu.');
  }
  return { id: profile.id, nom: profile.nom || result.user.email, role: profile.role, posteId: profile.poste_id || '', email: result.user.email, remote: true, access_token: result.access_token, refresh_token: result.refresh_token, expires_at: Date.now() + result.expires_in * 1000 };
}

export async function signUp(nom, email, password) {
  if (!supabaseConfigured) throw userError(GENERIC_ERROR, configurationDetails || 'Configuration du service distant absente.');
  return authRequest('/auth/v1/signup', {
    method: 'POST',
    body: { email, password, data: { nom } }
  });
}

export async function signOut() {
  if (supabaseConfigured && readSession()?.access_token) {
    try { await authRequest('/auth/v1/logout', { method: 'POST' }); }
    finally { session = null; localStorage.removeItem(SESSION_KEY); }
  } else {
    session = null;
    localStorage.removeItem(SESSION_KEY);
  }
}

export function saveLocalSession(user) {
  const savedUser = user?.remote ? { ...readSession(), ...user } : user;
  session = user?.remote ? savedUser : null;
  localStorage.setItem(SESSION_KEY, JSON.stringify(savedUser));
}

export function clearLocalSession() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
}
