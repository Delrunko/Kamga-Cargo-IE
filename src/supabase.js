const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const supabaseConfigurationError = (() => {
  if (!url && !anonKey) return '';
  if (!url || !anonKey) return 'Configuration Supabase incomplète : renseignez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.';
  try {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname))) {
      return 'L’URL Supabase doit utiliser HTTPS (sauf pour un serveur local de développement).';
    }
  } catch {
    return 'VITE_SUPABASE_URL n’est pas une URL valide.';
  }
  return '';
})();
export const supabaseConfigured = Boolean(url && anonKey && !supabaseConfigurationError);

let session = null;
const SESSION_KEY = 'kc_user';
const parseResponse = async response => {
  const body = await response.text();
  let data;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  if (!response.ok) {
    const message = data?.message || data?.msg || data?.error_description || data?.error || response.statusText;
    throw new Error('Supabase (' + response.status + ') : ' + message);
  }
  return data;
};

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
  const current = readSession();
  if (!current?.refresh_token) throw new Error('Session Supabase expirée. Reconnectez-vous.');
  const response = await fetch(url + '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: current.refresh_token })
  });
  const refreshed = await parseResponse(response);
  persistSession({
    ...current,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token,
    expires_at: Date.now() + refreshed.expires_in * 1000
  });
  return readSession();
}

async function accessToken() {
  let current = readSession();
  if (!current?.access_token) throw new Error('Connectez-vous à Supabase.');
  if (current.expires_at && current.expires_at < Date.now() + 30000) current = await refreshSession();
  return current.access_token;
}

export async function authRequest(path, { method = 'GET', body } = {}) {
  if (!supabaseConfigured) throw new Error(supabaseConfigurationError || 'Supabase n’est pas configuré. Copiez .env.example vers .env.local et renseignez l’URL et la clé anon.');
  const headers = { apikey: anonKey, 'Content-Type': 'application/json' };
  if (path !== '/auth/v1/token?grant_type=password') headers.Authorization = 'Bearer ' + await accessToken();
  const response = await fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return parseResponse(response);
}

export async function restRequest(table, { method = 'GET', query = '', body, prefer = '' } = {}) {
  const headers = { apikey: anonKey, Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(url + '/rest/v1/' + table + query, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  return parseResponse(response);
}

export async function signIn(email, password) {
  if (!supabaseConfigured) return null;
  const result = await authRequest('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  persistSession({
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: Date.now() + result.expires_in * 1000
  });
  const [profile] = await restRequest('profiles', { query: '?select=id,nom,email,role&id=eq.' + encodeURIComponent(result.user.id) });
  if (!profile) {
    await signOut();
    throw new Error('Aucun profil Kamga Cargo associé à ce compte. Demandez à l’administrateur de créer le profil dans Supabase.');
  }
  return { id: profile.id, nom: profile.nom || result.user.email, role: profile.role, email: result.user.email, remote: true, access_token: result.access_token, refresh_token: result.refresh_token, expires_at: Date.now() + result.expires_in * 1000 };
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
  session = user?.remote ? { ...readSession(), ...user } : null;
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
}

export function clearLocalSession() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
}
