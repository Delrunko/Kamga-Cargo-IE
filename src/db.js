// Couche locale isolée, prête à devenir asynchrone lors du branchement Supabase.
import { authRequest, restRequest, saveLocalSession, clearLocalSession, signIn, signUp, supabaseConfigured, supabaseConfigurationError } from './supabase.js';
const KEY = 'kc_db_local';
const LEGACY_KEYS = ['kc_db_v1'];
const SESSION_KEY = 'kc_user';
export const SCHEMA_VERSION = 3;

const seed = () => ({
  schemaVersion: SCHEMA_VERSION,
  localUsers: null,
  users: [
    { id: 'u1', login: 'admin', pass: 'admin123', nom: 'Administrateur', role: 'admin' },
    { id: 'u2', login: 'caisse', pass: 'caisse123', nom: 'Caissier', role: 'caissier' },
    { id: 'u3', login: 'agent', pass: 'agent123', nom: 'Agent', role: 'agent' }
  ],
  clients: [], colis: [], docs: [], activity: [], closures: [],
  settings: {
    prixCbm: 300000, nextRecu: 2167, nextDevis: 1, freeDays: 3, storageRate: 0,
    whatsappTemplate: 'Bonjour {nom}, votre colis {ref} est arrivé. Merci de le retirer sous {jours} jours. Reste à payer : {reste} FCFA.'
  }
});

function migrate(raw) {
  const base = seed();
  const data = raw && typeof raw === 'object' ? raw : {};
  if (Number(data.schemaVersion || 1) > SCHEMA_VERSION) throw new Error('Version de données locale plus récente que l’application.');
  const savedSettings = data.settings || {};
  const settingsDirty = Boolean(data.settingsDirty) || ['prixCbm', 'freeDays', 'storageRate', 'whatsappTemplate', 'logo']
    .some(key => savedSettings[key] !== undefined && savedSettings[key] !== base.settings[key]);
  return {
    ...base,
    ...data,
    schemaVersion: SCHEMA_VERSION,
    localUsers: Array.isArray(data.localUsers) ? data.localUsers :
      (Array.isArray(data.users) ? data.users : base.users),
    users: Array.isArray(data.users) ? data.users : base.users,
    clients: Array.isArray(data.clients) ? data.clients : [],
    colis: Array.isArray(data.colis) ? data.colis.map(c => ({
      ...c, transport: ['maritime', 'aerien'].includes(c.transport) ? c.transport : ''
    })) : [],
    docs: Array.isArray(data.docs) ? data.docs.map(d => ({ ...d, annule: !!d.annule })) : [],
    activity: Array.isArray(data.activity) ? data.activity : [],
    closures: Array.isArray(data.closures) ? data.closures : [],
    settings: { ...base.settings, ...savedSettings },
    settingsDirty
  };
}

export const load = () => {
  let raw;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) raw = LEGACY_KEYS.map(k => localStorage.getItem(k)).find(Boolean);
  } catch (error) {
    console.error('Accès aux données locales impossible.', error);
    return { ...seed(), loadError: 'Le stockage local est inaccessible. Aucune modification ne sera enregistrée.' };
  }
  try {
    const data = migrate(raw ? JSON.parse(raw) : seed());
    if (raw) localStorage.setItem(KEY, JSON.stringify(data));
    return data;
  } catch (error) {
    console.error('Impossible de lire ou migrer les données locales.', error);
    try { if (raw) localStorage.setItem(KEY + '_backup', raw); } catch (backupError) { console.error('Copie de secours locale impossible.', backupError); }
    return { ...seed(), loadError: 'Les données locales sont illisibles. L’application est en lecture seule pour protéger les données.', loadErrorBackup: raw || '' };
  }
};

export const save = data => localStorage.setItem(KEY, JSON.stringify(migrate(data)));
export const loadSession = () => {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)); }
  catch (error) { console.error('Session locale illisible.', error); return null; }
};
export const saveSession = user => saveLocalSession(user);
export const clearSession = () => clearLocalSession();
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const addActivity = (data, user, action, item) => {
  data.activity.unshift({
    id: uid(), date: new Date().toISOString(), utilisateur: user?.nom || 'Système',
    action, element: item
  });
};
export const isSupabaseConfigured = () => supabaseConfigured;
export const getSupabaseConfigurationError = () => supabaseConfigurationError;
export async function authenticate(login, password, localUsers) {
  if (supabaseConfigured) return signIn(login, password);
  const found = localUsers.find(user => user.login === login && user.pass === password);
  return found ? { id: found.id, nom: found.nom, role: found.role, remote: false } : null;
}
export async function registerRemoteUser(nom, email, password) {
  return signUp(nom.trim(), email.trim().toLowerCase(), password);
}
export async function reviewRemoteRegistration(profileId, { approve, role }) {
  if (!supabaseConfigured) throw new Error('La validation des inscriptions nécessite Supabase.');
  if (approve && !['admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien', 'magasinier'].includes(role)) throw new Error('Rôle invalide.');
  const reviewer = loadSession();
  if (!reviewer?.remote) throw new Error('Connectez-vous avec un compte Supabase autorisé.');
  const [profile] = await restRequest('profiles', {
    method: 'PATCH',
    query: '?id=eq.' + encodeURIComponent(profileId) + '&status=eq.pending',
    prefer: 'return=representation',
    body: {
      status: approve ? 'active' : 'rejected',
      ...(approve ? { role } : {}),
      reviewed_by: reviewer.id,
      reviewed_at: new Date().toISOString()
    }
  });
  if (!profile) throw new Error('Cette inscription a déjà été traitée ou vous n’avez pas les droits nécessaires.');
  return profile;
}
export async function loadPendingRegistrations() {
  if (!supabaseConfigured) return [];
  const profiles = await restRequest('profiles', {
    query: '?select=id,nom,email,role,status&status=eq.pending&order=nom.asc'
  });
  return profiles.map(profile => ({
    id: profile.id, nom: profile.nom || profile.email, login: profile.email || '',
    role: profile.role, status: profile.status, remote: true
  }));
}
export async function logout() {
  if (supabaseConfigured) {
    try { await authRequest('/auth/v1/logout', { method: 'POST' }); }
    finally { clearSession(); }
  } else clearSession();
}

export async function loadRemoteData(localData) {
  if (!supabaseConfigured) return localData;
  const [profiles, clients, parcels, docs, activity, closures, settings] = await Promise.all([
    restRequest('profiles', { query: '?select=id,nom,email,role,status' }),
    restRequest('clients', { query: '?select=*' }),
    restRequest('colis', { query: '?select=*' }),
    restRequest('docs', { query: '?select=*,profiles!docs_par_fkey(nom)' }),
    restRequest('activity', { query: '?select=*&order=date.desc' }),
    restRequest('closures', { query: '?select=*&order=date.desc' }),
    restRequest('settings', { query: '?select=data&id=eq.global' })
  ]);
  const clientById = new Map(clients.map(client => [client.id, client]));
  const parcelById = new Map(parcels.map(parcel => [parcel.id, parcel]));
  return migrate({
    ...localData,
    localUsers: localData.localUsers,
    users: profiles.map(profile => ({ id: profile.id, nom: profile.nom || profile.email, login: profile.email || '', role: profile.role, status: profile.status || 'active', remote: true })),
    clients: clients.map(c => ({ id: c.local_id || c.id, remoteId: c.id, nom: c.nom, tel: c.tel })),
    colis: parcels.map(c => {
      const client = clientById.get(c.client_id);
      return {
        id: c.local_id || c.id, remoteId: c.id, ref: c.ref,
        clientId: client?.local_id || client?.id, nom: client?.nom || c.nom || '',
        tel: client?.tel || c.tel || '', cartons: c.cartons, cbm: Number(c.cbm),
        pu: c.prix_unitaire, forfait: c.forfait, montant: c.montant, arrivee: c.arrivee,
        statut: c.statut, transport: c.transport || '', creeLe: c.created_at?.slice(0, 10), dateArrivee: c.date_arrivee,
        dateRetrait: c.date_retrait, remiseMagasinage: c.remise_magasinage || 0,
        motifRemise: c.motif_remise || '', synced: true
      };
    }),
    docs: docs.map(doc => {
      const parcel = parcelById.get(doc.colis_id);
      const client = parcel && clientById.get(parcel.client_id);
      return {
        id: doc.local_id || doc.id, remoteId: doc.id, type: doc.type, numero: doc.numero,
        colisId: parcel?.local_id || parcel?.id, ref: parcel?.ref || doc.ref,
        nom: client?.nom || doc.nom || '', tel: client?.tel || doc.tel || '',
        cartons: parcel?.cartons || doc.cartons, cbm: Number(parcel?.cbm ?? doc.cbm),
        pu: parcel?.prix_unitaire || doc.prix_unitaire, forfait: parcel?.forfait || doc.forfait,
        montant: doc.montant, avance: doc.avance, date: doc.date, lieu: doc.lieu, parId: doc.par,
        modePaiement: doc.mode_paiement, fraisMagasinage: doc.frais_magasinage || 0,
        remiseMagasinage: doc.remise_magasinage || 0, motifRemise: doc.motif_remise || '',
        totalDu: doc.total_du, reste: doc.reste, annule: !!doc.annule,
        motifAnnulation: doc.motif_annulation, annuleLe: doc.annule_le, annulePar: doc.annule_par,
        annuleSynced: !!doc.annule,
        par: doc.caissier_nom || doc.profiles?.nom || '', synced: true
      };
    }),
    activity: activity.map(item => ({
      id: item.local_id || item.id, remoteId: item.id, date: item.date, utilisateur: item.utilisateur,
      action: item.action, element: item.element, synced: true
    })),
    closures: closures.map(item => ({
      id: item.local_id || item.id, remoteId: item.id, date: item.date, caissierId: item.caissier_id,
      caissier: item.caissier, recus: item.recus, expected: item.expected_amount,
      counted: item.counted_amount, variance: item.variance, byMode: item.by_mode || {}
    })),
    settings: settings[0]?.data || localData.settings,
    settingsDirty: settings[0] ? false : localData.settingsDirty
  });
}

export async function nextRemoteNumber(type) {
  if (!supabaseConfigured) return null;
  const result = await restRequest('rpc/next_numero', { method: 'POST', body: { t: type } });
  if (typeof result !== 'string' || !result) throw new Error('Supabase n’a pas attribué de numéro valide.');
  return result;
}

export async function syncAll(data, { syncSettings = true } = {}) {
  if (!supabaseConfigured) return { ok: false, msg: 'Supabase non configuré. Les données restent enregistrées localement.' };
  try {
    const clientByLocalId = new Map(data.clients.filter(client => client.remoteId).map(client => [client.id, client.remoteId]));
    for (const client of data.clients.filter(item => !item.remoteId)) {
      const remoteId = await restRequest('rpc/resolve_client_id', {
        method: 'POST',
        body: { p_local_id: client.id, p_nom: client.nom, p_tel: client.tel }
      });
      if (typeof remoteId !== 'string' || !remoteId) {
        throw new Error('Supabase n’a pas pu associer le client « ' + client.nom + ' » à son identifiant distant.');
      }
      clientByLocalId.set(client.id, remoteId);
    }
    const newParcels = data.colis.filter(parcel => !parcel.remoteId);
    const insertedParcels = newParcels.length ? await restRequest('colis', {
      method: 'POST', query: '?on_conflict=local_id',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: newParcels.map(parcel => ({
        local_id: parcel.id, ref: parcel.ref, client_id: clientByLocalId.get(parcel.clientId), transport: parcel.transport || null,
        nom: parcel.nom, tel: parcel.tel, cartons: parcel.cartons, cbm: parcel.cbm,
        prix_unitaire: parcel.pu, forfait: parcel.forfait, montant: parcel.montant,
        arrivee: parcel.arrivee || null, statut: parcel.statut, date_arrivee: parcel.dateArrivee || null,
        date_retrait: parcel.dateRetrait || null, remise_magasinage: parcel.remiseMagasinage || 0,
        motif_remise: parcel.motifRemise || ''
      }))
    }) : [];
    const parcelByLocalId = new Map();
    for (const parcel of data.colis) {
      const remote = parcel.remoteId || insertedParcels.find(item => item.local_id === parcel.id)?.id;
      if (remote) parcelByLocalId.set(parcel.id, remote);
      if (parcel.remoteId && !parcel.synced) await restRequest('colis', {
        method: 'PATCH', query: '?id=eq.' + encodeURIComponent(parcel.remoteId),
        prefer: 'return=minimal',
        body: {
          ref: parcel.ref, client_id: clientByLocalId.get(parcel.clientId), transport: parcel.transport || null,
          nom: parcel.nom, tel: parcel.tel, cartons: parcel.cartons, cbm: parcel.cbm,
          prix_unitaire: parcel.pu, forfait: parcel.forfait, montant: parcel.montant,
          arrivee: parcel.arrivee || null, statut: parcel.statut,
          date_arrivee: parcel.dateArrivee || null, date_retrait: parcel.dateRetrait || null,
          remise_magasinage: parcel.remiseMagasinage || 0, motif_remise: parcel.motifRemise || ''
        }
      });
    }
    const sessionUser = loadSession();
    const currentProfileId = sessionUser?.remote ? sessionUser.id : null;
    const pendingDocs = data.docs.filter(doc => !doc.remoteId);
    const docs = pendingDocs.length ? await restRequest('docs', {
      method: 'POST', query: '?on_conflict=local_id',
      prefer: 'resolution=ignore-duplicates,return=representation',
      body: pendingDocs.map(doc => ({
        local_id: doc.id, type: doc.type, numero: doc.numero, colis_id: parcelByLocalId.get(doc.colisId),
        montant: doc.montant, avance: doc.avance, date: doc.date, lieu: doc.lieu || 'Dla',
        par: data.users.find(u => u.remote && (u.nom === doc.par || u.login === doc.par))?.id ||
          (sessionUser?.nom === doc.par ? currentProfileId : null),
        caissier_nom: doc.par || null, mode_paiement: doc.modePaiement || null,
        frais_magasinage: doc.fraisMagasinage || 0, remise_magasinage: doc.remiseMagasinage || 0,
        motif_remise: doc.motifRemise || '', total_du: doc.totalDu ?? doc.montant,
        reste: doc.reste ?? Math.max(0, (doc.totalDu ?? doc.montant) - doc.avance),
        annule: !!doc.annule, motif_annulation: doc.motifAnnulation || null,
        annule_le: doc.annuleLe || null,
        annule_par: doc.annuleParId ||
          data.users.find(u => u.remote && u.nom === doc.annulePar)?.id ||
          (sessionUser?.nom === doc.annulePar ? currentProfileId : null),
        cartons: doc.cartons, cbm: doc.cbm, prix_unitaire: doc.pu, forfait: doc.forfait,
        ref: doc.ref, nom: doc.nom, tel: doc.tel
      }))
    }) : [];
    const newActivity = data.activity.filter(item => !item.remoteId);
    if (newActivity.length) await restRequest('activity', {
      method: 'POST', query: '?on_conflict=local_id',
      prefer: 'resolution=ignore-duplicates,return=minimal',
      body: newActivity.map(item => ({
        local_id: item.id, date: item.date, utilisateur: item.utilisateur,
        action: item.action, element: item.element,
        user_id: data.users.find(u => u.remote && u.nom === item.utilisateur)?.id ||
          (sessionUser?.nom === item.utilisateur ? currentProfileId : null)
      }))
    });
    const newClosures = data.closures.filter(item => !item.remoteId);
    if (newClosures.length) await restRequest('closures', {
      method: 'POST', query: '?on_conflict=local_id',
      prefer: 'resolution=ignore-duplicates,return=minimal',
      body: newClosures.map(item => ({
        local_id: item.id, date: item.date,
        caissier_id: data.users.find(u => u.remote && u.nom === item.caissier)?.id ||
          (sessionUser?.nom === item.caissier ? currentProfileId : null),
        caissier: item.caissier, recus: item.recus, expected_amount: item.expected,
        counted_amount: item.counted, variance: item.variance, by_mode: item.byMode || {}
      }))
    });
    if (syncSettings && data.settingsDirty && sessionUser?.role === 'admin') await restRequest('settings', {
      method: 'POST', query: '?on_conflict=id',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { id: 'global', data: data.settings, updated_by: sessionUser.id }
    });
    if (syncSettings && sessionUser?.role === 'admin') data.settingsDirty = false;
    for (const doc of data.docs.filter(item => item.remoteId && item.annule && !item.annuleSynced)) {
      await restRequest('docs', {
        method: 'PATCH', query: '?id=eq.' + encodeURIComponent(doc.remoteId),
        prefer: 'return=minimal',
        body: {
          annule: true, motif_annulation: doc.motifAnnulation,
          annule_le: doc.annuleLe || new Date().toISOString(),
          annule_par: currentProfileId
        }
      });
    }
    return { ok: true, msg: 'Synchronisation Supabase terminée.', synced: { colis: data.colis.length, docs: docs.length } };
  } catch (error) {
    console.error('Échec de synchronisation Supabase.', error);
    return { ok: false, msg: error.message };
  }
}
