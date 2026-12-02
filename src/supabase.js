const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const supabaseConfigurationError = (() => {
  if (!url && !anonKey) {
    return import.meta.env.PROD
      ? 'Supabase n’est pas configuré dans cette version publiée. Définissez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY dans l’environnement de build, puis redéployez.'
      : '';
  }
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
let refreshInFlight = null;
const SESSION_KEY = 'kc_user';
const REQUEST_TIMEOUT_MS = 15000;
const supabaseErrorMessage = (status, data) => {
  const raw = String(data?.message || data?.msg || data?.error_description || data?.error || data || '').trim();
  const code = String(data?.code || data?.error_code || '').trim();
  const diagnostic = (code + ' ' + raw).toLowerCase();
  let message = '';
  if (diagnostic.includes('email not confirmed')) {
    message = 'Adresse e-mail non confirmée. Ouvrez le lien reçu par e-mail ou demandez à l’administrateur de confirmer ce compte dans Supabase > Authentication > Users.';
  } else if (diagnostic.includes('invalid login credentials') || diagnostic.includes('invalid_credentials')) {
    message = 'Adresse e-mail ou mot de passe incorrect.';
  } else if (diagnostic.includes('user already registered') || diagnostic.includes('already been registered')) {
    message = 'Cette adresse e-mail possède déjà un compte. Connectez-vous ou utilisez la récupération du mot de passe.';
  } else if (diagnostic.includes('signup is disabled') || diagnostic.includes('signups not allowed')) {
    message = 'Les inscriptions sont désactivées dans Supabase. Activez les nouvelles inscriptions dans Authentication > Settings.';
  } else if (diagnostic.includes('invalid api key') || diagnostic.includes('no api key found')) {
    message = 'La clé publique Supabase est absente ou invalide. Vérifiez VITE_SUPABASE_ANON_KEY dans la configuration de déploiement.';
  } else if (diagnostic.includes('project not found') || diagnostic.includes('invalid project')) {
    message = 'Le projet Supabase est introuvable. Vérifiez VITE_SUPABASE_URL et le projet ciblé.';
  } else if (diagnostic.includes('password should be at least') || diagnostic.includes('password must be at least')) {
    message = 'Le mot de passe est trop court. Choisissez un mot de passe plus long.';
  } else if (diagnostic.includes('email rate limit') || diagnostic.includes('rate limit exceeded')) {
    message = 'Trop de tentatives ou d’e-mails demandés. Patientez quelques minutes avant de réessayer.';
  } else if (diagnostic.includes('email address') && diagnostic.includes('invalid')) {
    message = 'L’adresse e-mail n’est pas valide.';
  } else if (diagnostic.includes('invalid refresh token') || diagnostic.includes('refresh_token_not_found') || diagnostic.includes('jwt expired') || diagnostic.includes('invalid jwt')) {
    message = 'Votre session Supabase a expiré. Déconnectez-vous puis reconnectez-vous.';
  } else if (diagnostic.includes('cashier_day_closed')) {
    message = 'Cette caisse est déjà clôturée pour cette date. Aucun reçu antidaté ne peut être ajouté.';
  } else if (diagnostic.includes('closure_totals_stale')) {
    message = 'Les reçus ont changé pendant la clôture. Actualisez les données puis recommencez le comptage.';
  } else if (diagnostic.includes('parcel_locked_after_receipt')) {
    message = 'Ce colis ne peut plus être modifié car un reçu existe déjà. Seuls son statut et ses dates de traitement restent modifiables.';
  } else if (diagnostic.includes('pgrst204') || diagnostic.includes('column') && diagnostic.includes('not found')) {
    message = 'Une colonne Supabase manque. Vérifiez que toutes les migrations SQL ont été exécutées.';
  } else if (diagnostic.includes('pgrst205') || diagnostic.includes('schema cache') || diagnostic.includes('does not exist')) {
    message = 'Une table ou une fonction Supabase manque. Exécutez les migrations SQL dans l’ordre, puis actualisez le schéma API.';
  } else if (diagnostic.includes('pgrst202') || diagnostic.includes('function') && diagnostic.includes('not found')) {
    message = 'La fonction Supabase demandée est absente. Exécutez les migrations de numérotation et rechargez le schéma API.';
  } else if (diagnostic.includes('42501') || diagnostic.includes('row-level security') || diagnostic.includes('permission denied') || diagnostic.includes('not allowed')) {
    message = 'Supabase a refusé cette action. Vérifiez le rôle actif du compte et les politiques de sécurité RLS.';
  } else if (diagnostic.includes('23505') || diagnostic.includes('duplicate key') || diagnostic.includes('already exists')) {
    message = 'Cette valeur existe déjà dans Supabase. Vérifiez le numéro de document, la référence ou le téléphone.';
  } else if (diagnostic.includes('23503') || diagnostic.includes('foreign key')) {
    message = 'Une donnée liée est introuvable dans Supabase. Synchronisez d’abord le client ou le colis associé.';
  } else if (diagnostic.includes('23514') || diagnostic.includes('check constraint')) {
    message = 'Une valeur n’est pas acceptée par le schéma Supabase. Vérifiez la version des migrations et les données saisies.';
  } else if (diagnostic.includes('pgrst100')) {
    message = 'La requête envoyée à Supabase n’est pas valide. Actualisez l’application; si le problème persiste, signalez-le à l’administrateur.';
  }
  if (message) return 'Supabase : ' + message + (status ? ' (HTTP ' + status + ').' : '');
  const detail = raw ? ' Détail reçu : ' + raw.slice(0, 240) : '';
  return 'Supabase : une erreur inattendue est survenue' + (status ? ' (HTTP ' + status + ')' : '') + '.' + detail;
};
const parseResponse = async response => {
  const body = await response.text();
  let data;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  if (!response.ok) {
    throw new Error(supabaseErrorMessage(response.status, data || response.statusText));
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
      throw new Error('Supabase ne répond pas après 15 secondes. Vérifiez la connexion puis réessayez.');
    }
    if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
      throw new Error('Supabase est injoignable. Vérifiez votre connexion Internet et l’URL du projet.');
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
    if (!current?.refresh_token) throw new Error('Session Supabase expirée. Reconnectez-vous.');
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
  if (!current?.access_token) throw new Error('Connectez-vous à Supabase.');
  if (current.expires_at && current.expires_at < Date.now() + 30000) current = await refreshSession();
  return current.access_token;
}

export async function authRequest(path, { method = 'GET', body } = {}) {
  if (!supabaseConfigured) throw new Error(supabaseConfigurationError || 'Supabase n’est pas configuré. Copiez .env.example vers .env.local et renseignez l’URL et la clé anon.');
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

export async function signIn(email, password) {
  if (!supabaseConfigured) return null;
  const result = await authRequest('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  persistSession({
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: Date.now() + result.expires_in * 1000
  });
  const [profile] = await restRequest('profiles', { query: '?select=id,nom,email,role,status&id=eq.' + encodeURIComponent(result.user.id) });
  if (!profile) {
    await signOut();
    throw new Error('Aucun profil Kamga Cargo associé à ce compte. Demandez à l’administrateur de vérifier votre inscription.');
  }
  if (profile.status !== 'active') {
    await signOut();
    throw new Error(profile.status === 'rejected'
      ? 'Votre demande de compte a été refusée. Contactez l’administrateur.'
      : 'Votre compte est en attente de validation par l’administrateur ou la secrétaire.');
  }
  return { id: profile.id, nom: profile.nom || result.user.email, role: profile.role, email: result.user.email, remote: true, access_token: result.access_token, refresh_token: result.refresh_token, expires_at: Date.now() + result.expires_in * 1000 };
}

export async function signUp(nom, email, password) {
  if (!supabaseConfigured) throw new Error('L’inscription nécessite une connexion Supabase.');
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
  session = user?.remote ? { ...readSession(), ...user } : null;
  localStorage.setItem(SESSION_KEY, JSON.stringify(user));
}

export function clearLocalSession() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
}
