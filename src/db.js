// Couche locale isolée, prête à devenir asynchrone lors du branchement Supabase.
import { authRequest, restRequest, publicRpcRequest, saveLocalSession, clearLocalSession, signIn, signUp, supabaseConfigured, supabaseConfigurationError, getFriendlyErrorMessage, getTechnicalErrorMessage } from './supabase.js';
import {
  LOCAL_ROLE_SCOPE, LOCAL_SYSTEM_POSTES, PERMISSION_CATALOG,
  localPermissionsForRole, localScopeForRole
} from './permissions.js';
const KEY = 'kc_db_local';
const LEGACY_KEYS = ['kc_db_v1'];
const SESSION_KEY = 'kc_user';
export const SCHEMA_VERSION = 5;

const localPostes = LOCAL_SYSTEM_POSTES.map(poste => ({
  ...poste, description: '', createdAt: new Date(0).toISOString()
}));
const localPostePermissions = LOCAL_SYSTEM_POSTES.flatMap(poste =>
  localPermissionsForRole(poste.role).map(permissionKey => ({
    posteId: poste.id, permissionKey
  }))
);

const seed = () => ({
  schemaVersion: SCHEMA_VERSION,
  localUsers: null,
  users: [
    { id: 'u1', login: 'admin', pass: 'admin123', nom: 'Administrateur', role: 'admin' },
    { id: 'u2', login: 'caisse', pass: 'caisse123', nom: 'Caissier', role: 'caissier' },
    { id: 'u3', login: 'agent', pass: 'agent123', nom: 'Agent', role: 'agent' }
  ],
  permissions: PERMISSION_CATALOG,
  postes: localPostes,
  postePermissions: localPostePermissions,
  clients: [], colis: [], conteneurs: [], colisEvents: [], docs: [], activity: [], closures: [],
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
  const postes = Array.isArray(data.postes) ? data.postes : localPostes;
  const postePermissions = Array.isArray(data.postePermissions) ? data.postePermissions : localPostePermissions;
  const permissions = Array.isArray(data.permissions) ? data.permissions : PERMISSION_CATALOG;
  const savedUsers = Array.isArray(data.users) ? data.users : base.users;
  const users = savedUsers.map(user => {
    if (user.remote) return user;
    const poste = postes.find(item => item.id === user.posteId || item.role === user.role)
      || LOCAL_SYSTEM_POSTES.find(item => item.role === user.role);
    const permissionKeys = postePermissions
      .filter(item => item.posteId === poste?.id)
      .map(item => item.permissionKey);
    return {
      ...user,
      posteId: poste?.id || '',
      posteName: poste?.nom || '',
      portee: poste?.portee || LOCAL_ROLE_SCOPE[user.role] || 'tout',
      permissions: poste?.code === 'admin'
        ? permissions.map(item => item.key)
        : permissionKeys.length ? permissionKeys : localPermissionsForRole(user.role)
    };
  });
  return {
    ...base,
    ...data,
    schemaVersion: SCHEMA_VERSION,
    localUsers: Array.isArray(data.localUsers) ? data.localUsers :
      (Array.isArray(data.users) ? data.users : base.users),
    users,
    permissions,
    postes,
    postePermissions,
    clients: Array.isArray(data.clients) ? data.clients : [],
    colis: Array.isArray(data.colis) ? data.colis.map(c => ({
      ...c, transport: ['maritime', 'aerien'].includes(c.transport) ? c.transport : ''
    })) : [],
    conteneurs: Array.isArray(data.conteneurs) ? data.conteneurs : [],
    colisEvents: Array.isArray(data.colisEvents) ? data.colisEvents : [],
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
export async function loadPublicTracking(reference) {
  if (typeof reference !== 'string' || !reference.trim()) {
    throw new Error('La référence du colis est invalide.');
  }
  return publicRpcRequest('suivi_colis_public', { p_reference: reference.trim() });
}
const enrichRemoteProfiles = (profiles, postes, postePermissions, permissions) => {
  const posteById = new Map(postes.map(poste => [poste.id, poste]));
  const permissionsByPoste = new Map();
  for (const assignment of postePermissions) {
    if (!permissionsByPoste.has(assignment.poste_id)) permissionsByPoste.set(assignment.poste_id, []);
    permissionsByPoste.get(assignment.poste_id).push(assignment.permission_key);
  }
  const allKeys = permissions.map(permission => permission.key);
  return profiles.map(profile => {
    const poste = posteById.get(profile.poste_id);
    const permissionKeys = poste?.code === 'admin'
      ? allKeys : permissionsByPoste.get(profile.poste_id) || [];
    return {
      ...profile,
      id: profile.id, nom: profile.nom || profile.email, login: profile.email || '',
      email: profile.email || '', role: profile.role, status: profile.status,
      posteId: profile.poste_id || '', posteName: poste?.nom || '',
      portee: poste?.portee || 'tout', permissions: permissionKeys, remote: true
    };
  });
};

async function loadRemotePosteData() {
  const [permissions, postes, postePermissions] = await Promise.all([
    restRequest('permissions', { query: '?select=key,libelle,groupe&order=groupe.asc,libelle.asc' }),
    restRequest('postes', { query: '?select=id,code,nom,description,systeme,portee,created_at&order=nom.asc' }),
    restRequest('poste_permissions', { query: '?select=poste_id,permission_key' })
  ]);
  return { permissions, postes, postePermissions };
}

export async function authenticate(login, password, localUsers) {
  if (supabaseConfigured) {
    const signedIn = await signIn(login, password);
    if (!signedIn) return null;
    const posteData = await loadRemotePosteData();
    return enrichRemoteProfiles([{
      ...signedIn, email: signedIn.email, poste_id: signedIn.posteId
    }], posteData.postes, posteData.postePermissions, posteData.permissions)[0];
  }
  const found = localUsers.find(user => user.login === login && user.pass === password);
  if (!found) return null;
  const data = load();
  const profile = data.users.find(user => user.id === found.id) || found;
  if (profile.status === 'disabled') throw new Error("Ce compte a été désactivé. Contactez l'administrateur.");
  const poste = data.postes.find(item => item.id === profile.posteId)
    || localPostes.find(item => item.role === profile.role);
  return {
    id: found.id, nom: profile.nom || found.nom, role: profile.role || found.role, remote: false,
    posteId: poste?.id || '', posteName: poste?.nom || '',
    portee: profile.portee || poste?.portee || localScopeForRole(found.role),
    permissions: profile.permissions || localPermissionsForRole(found.role)
  };
}
export async function loadRemoteProfile(profileId) {
  if (!supabaseConfigured) return null;
  const [profile] = await restRequest('profiles', {
    query: '?select=id,nom,email,role,status,poste_id&id=eq.' + encodeURIComponent(profileId)
  });
  if (!profile || profile.status !== 'active') return profile || null;
  const posteData = await loadRemotePosteData();
  return enrichRemoteProfiles([profile], posteData.postes, posteData.postePermissions, posteData.permissions)[0];
}
export async function registerRemoteUser(nom, email, password) {
  return signUp(nom.trim(), email.trim().toLowerCase(), password);
}
export async function reviewRemoteRegistration(profileId, { approve, posteId }) {
  if (!supabaseConfigured) throw new Error('Cette action est indisponible.');
  if (approve && (!posteId || typeof posteId !== 'string')) throw new Error('Choisissez un poste.');
  const reviewer = loadSession();
  if (!reviewer?.remote) throw new Error('Connectez-vous avec un compte autorisé.');
  const [profile] = await restRequest('profiles', {
    method: 'PATCH',
    query: '?id=eq.' + encodeURIComponent(profileId) + '&status=eq.pending',
    prefer: 'return=representation',
    body: {
      status: approve ? 'active' : 'rejected',
      ...(approve ? { poste_id: posteId } : {}),
      reviewed_by: reviewer.id,
      reviewed_at: new Date().toISOString()
    }
  });
  if (!profile) throw new Error('Cette inscription a déjà été traitée ou vous n’avez pas les droits nécessaires.');
  return profile;
}
export async function loadPendingRegistrations() {
  if (!supabaseConfigured) return [];
  const [profiles, posteData] = await Promise.all([
    restRequest('profiles', { query: '?select=id,nom,email,role,status,poste_id&status=eq.pending&order=nom.asc' }),
    loadRemotePosteData()
  ]);
  return enrichRemoteProfiles(profiles, posteData.postes, posteData.postePermissions, posteData.permissions);
}
export async function updateRemoteProfile(profileId, values) {
  const [profile] = await restRequest('profiles', {
    method: 'PATCH',
    query: '?id=eq.' + encodeURIComponent(profileId),
    prefer: 'return=representation',
    body: values
  });
  if (!profile) throw new Error('La modification du compte n’a pas été enregistrée.');
  return profile;
}
export async function loadRemoteClientAccess() {
  return restRequest('rpc/lister_acces_clients', { method: 'POST', body: {} });
}
export async function importRemoteClients(lines) {
  return restRequest('rpc/importer_clients', {
    method: 'POST', body: { p_lignes: lines }
  });
}
export async function generateRemoteClientAccess(clientIds) {
  return restRequest('rpc/generer_acces_clients', {
    method: 'POST', body: { p_client_ids: clientIds }
  });
}
export async function resetRemoteClientAccess(clientId) {
  return restRequest('rpc/reinitialiser_acces_client', {
    method: 'POST', body: { p_client_id: clientId }
  });
}
export async function disableRemoteClientAccess(clientId) {
  return restRequest('rpc/desactiver_acces_client', {
    method: 'POST', body: { p_client_id: clientId }
  });
}
export async function saveRemotePostePermissions(posteId, permissionKeys) {
  return restRequest('rpc/save_poste_permissions', {
    method: 'POST',
    body: { p_poste_id: posteId, p_permission_keys: permissionKeys }
  });
}
export async function saveRemotePoste(poste) {
  const { id, ...values } = poste;
  const records = await restRequest('postes', {
    method: id ? 'PATCH' : 'POST',
    query: id ? '?id=eq.' + encodeURIComponent(id) : '',
    prefer: 'return=representation',
    body: values
  });
  if (!records?.[0]) throw new Error('Le poste n’a pas été enregistré.');
  return records[0];
}
export async function deleteRemotePoste(posteId) {
  await restRequest('postes', {
    method: 'DELETE', query: '?id=eq.' + encodeURIComponent(posteId)
  });
}
export async function logout() {
  if (supabaseConfigured) {
    try { await authRequest('/auth/v1/logout', { method: 'POST' }); }
    finally { clearSession(); }
  } else clearSession();
}

export async function loadRemoteData(localData) {
  if (!supabaseConfigured) return localData;
  const sessionUser = loadSession();
  const canManageUsers = !Array.isArray(sessionUser?.permissions)
    || sessionUser.permissions.includes('utilisateurs.gerer');
  const profileQuery = canManageUsers
    ? '?select=id,nom,email,role,status,poste_id'
    : '?select=id,nom,email,role,status,poste_id&id=eq.' + encodeURIComponent(sessionUser?.id || '');
  const [profiles, clients, parcels, docs, activity, closures, settings, containers, parcelEvents, containerSummaries, posteData] = await Promise.all([
    restRequest('profiles', { query: profileQuery }),
    restRequest('clients', { query: '?select=*' }),
    restRequest('colis', { query: '?select=*' }),
    restRequest('docs', { query: '?select=*,profiles!docs_par_fkey(nom)' }),
    restRequest('activity', { query: '?select=*&order=date.desc' }),
    restRequest('closures', { query: '?select=*&order=date.desc' }),
    restRequest('settings', { query: '?select=data&id=eq.global' }),
    restRequest('conteneurs', { query: '?select=*' }),
    restRequest('colis_events', { query: '?select=*&order=created_at.desc' }),
    restRequest('conteneurs_resume', { query: '?select=conteneur_id,nb_colis,poids_total_kg,cbm_total' }),
    loadRemotePosteData()
  ]);
  const clientById = new Map(clients.map(client => [client.id, client]));
  const parcelById = new Map(parcels.map(parcel => [parcel.id, parcel]));
  const containerById = new Map(containers.map(container => [container.id, container.local_id || container.id]));
  const containerSummaryById = new Map(containerSummaries.map(summary => [summary.conteneur_id, summary]));
  return migrate({
    ...localData,
    localUsers: localData.localUsers,
    users: enrichRemoteProfiles(profiles, posteData.postes, posteData.postePermissions, posteData.permissions),
    permissions: posteData.permissions,
    postes: posteData.postes.map(poste => ({
      id: poste.id, code: poste.code || '', nom: poste.nom, description: poste.description || '',
      systeme: !!poste.systeme, portee: poste.portee || 'tout', remote: true
    })),
    postePermissions: posteData.postePermissions.map(item => ({
      posteId: item.poste_id, permissionKey: item.permission_key
    })),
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
        motifRemise: c.motif_remise || '', conteneurId: containerById.get(c.conteneur_id) || c.conteneur_id || null,
        emballage: c.emballage ?? null, poidsKg: c.poids_kg == null ? null : Number(c.poids_kg), synced: true
      };
    }),
    conteneurs: containers.map(container => {
      const summary = containerSummaryById.get(container.id);
      return {
        id: container.local_id || container.id, remoteId: container.id, numero: container.numero,
        mode: container.mode, statut: container.statut, dateDepart: container.date_depart,
        dateArriveePrevue: container.date_arrivee_prevue, dateArrivee: container.date_arrivee,
        notes: container.notes, createdBy: container.created_by, createdAt: container.created_at,
        updatedAt: container.updated_at, nbColis: Number(summary?.nb_colis || 0),
        poidsTotalKg: Number(summary?.poids_total_kg || 0), cbmTotal: Number(summary?.cbm_total || 0),
        synced: true
      };
    }),
    colisEvents: parcelEvents.map(event => ({
      id: event.local_id || event.id, remoteId: event.id,
      colisId: parcelById.get(event.colis_id)?.local_id || event.colis_id,
      conteneurId: containerById.get(event.conteneur_id) || event.conteneur_id || null,
      type: event.type, message: event.message, visibleClient: !!event.visible_client, createdBy: event.created_by,
      createdAt: event.created_at, synced: true
    })),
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
      id: item.local_id || item.id, remoteId: item.id, date: item.date,
      userId: item.user_id || null, utilisateur: item.utilisateur,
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
  if (typeof result !== 'string' || !result) throw new Error('Aucun numéro valide n’a été attribué.');
  return result;
}

export async function syncAll(data, { syncSettings = true } = {}) {
  if (!supabaseConfigured) {
    const technicalDetails = supabaseConfigurationError || 'Configuration du service distant absente.';
    console.error('Mise à jour impossible.', technicalDetails);
    return {
      ok: false,
      msg: getFriendlyErrorMessage(new Error(technicalDetails)),
      technicalDetails,
      failedSteps: ['configuration']
    };
  }
  const failures = [];
  const failedSteps = [];
  const recordFailure = (step, error) => {
    failedSteps.push(step);
    failures.push({ step, error });
    console.error('Échec de l’étape de synchronisation « ' + step + ' ».', error);
  };
  const runStep = async (step, action) => {
    try { return await action(); }
    catch (error) {
      recordFailure(step, error);
      return null;
    }
  };
  const sessionUser = loadSession();
  const currentProfileId = sessionUser?.remote ? sessionUser.id : null;
  const clientByLocalId = new Map(data.clients.filter(client => client.remoteId).map(client => [client.id, client.remoteId]));
  await runStep('clients', async () => {
    for (const client of data.clients.filter(item => !item.remoteId)) {
      const remoteId = await restRequest('rpc/resolve_client_id', {
        method: 'POST',
        body: { p_local_id: client.id, p_nom: client.nom, p_tel: client.tel }
      });
      if (typeof remoteId !== 'string' || !remoteId) {
        throw new Error('L’association du client « ' + client.nom + ' » à son identifiant a échoué.');
      }
      clientByLocalId.set(client.id, remoteId);
    }
  });

  const containerByLocalId = new Map();
  for (const container of data.conteneurs) {
      if (container.remoteId) {
        containerByLocalId.set(container.id, container.remoteId);
        containerByLocalId.set(container.remoteId, container.remoteId);
      }
  }
  const newContainers = data.conteneurs.filter(container => !container.remoteId);
  const insertedContainers = await runStep('conteneurs_insert', async () => {
      if (!newContainers.length) return [];
      return restRequest('conteneurs', {
        method: 'POST', query: '?on_conflict=local_id',
        prefer: 'resolution=ignore-duplicates,return=representation',
        body: newContainers.map(container => ({
          local_id: container.id, numero: container.numero, mode: container.mode,
          statut: container.statut || 'chargement', date_depart: container.dateDepart || null,
          date_arrivee_prevue: container.dateArriveePrevue || null,
          date_arrivee: container.dateArrivee || null, notes: container.notes || null,
          created_by: currentProfileId
        }))
      });
  });
  for (const container of insertedContainers || []) {
      if (container.local_id && container.id) containerByLocalId.set(container.local_id, container.id);
  }

  await runStep('conteneurs_update', async () => {
    for (const container of data.conteneurs.filter(item => item.remoteId && !item.synced)) {
      await restRequest('conteneurs', {
        method: 'PATCH', query: '?id=eq.' + encodeURIComponent(container.remoteId),
        prefer: 'return=minimal',
        body: {
          numero: container.numero, mode: container.mode, statut: container.statut,
          date_depart: container.dateDepart || null,
          date_arrivee_prevue: container.dateArriveePrevue || null,
          date_arrivee: container.dateArrivee || null, notes: container.notes || null
        }
      });
    }
  });

  const unresolvedContainerIds = data.conteneurs
    .filter(container => !containerByLocalId.has(container.id))
    .map(container => container.id);
  if (unresolvedContainerIds.length) {
    const resolvedContainers = await runStep('conteneurs_resolve', () => restRequest('conteneurs', {
      query: '?select=id,local_id&local_id=in.(' + unresolvedContainerIds.map(encodeURIComponent).join(',') + ')'
    }));
    for (const container of resolvedContainers || []) {
      if (container.local_id && container.id) containerByLocalId.set(container.local_id, container.id);
    }
  }

  const parcelContainerId = parcel => parcel.conteneurId
    ? containerByLocalId.get(parcel.conteneurId) || null
    : null;
  const parcelCanSync = parcel =>
    (!parcel.conteneurId || parcelContainerId(parcel)) &&
    (!parcel.clientId || clientByLocalId.has(parcel.clientId));
  const invalidParcels = data.colis.filter(parcel => !parcelCanSync(parcel));
  if (invalidParcels.length) {
    recordFailure('colis_relations', new Error(
      'Association distante introuvable pour les colis : ' + invalidParcels.map(parcel => parcel.ref).join(', ')
    ));
  }
  const newParcels = data.colis.filter(parcel => !parcel.remoteId);
  const readyParcels = newParcels.filter(parcelCanSync);
  const insertedParcels = await runStep('colis_insert', async () => {
      if (!readyParcels.length) return [];
      return restRequest('colis', {
        method: 'POST', query: '?on_conflict=local_id',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: readyParcels.map(parcel => ({
        local_id: parcel.id, ref: parcel.ref, client_id: clientByLocalId.get(parcel.clientId), transport: parcel.transport || null,
        nom: parcel.nom, tel: parcel.tel, cartons: parcel.cartons, cbm: parcel.cbm,
        prix_unitaire: parcel.pu, forfait: parcel.forfait, montant: parcel.montant,
        arrivee: parcel.arrivee || null, statut: parcel.statut, date_arrivee: parcel.dateArrivee || null,
        date_retrait: parcel.dateRetrait || null, remise_magasinage: parcel.remiseMagasinage || 0,
        motif_remise: parcel.motifRemise || '', conteneur_id: parcelContainerId(parcel),
        emballage: parcel.emballage || null, poids_kg: parcel.poidsKg ?? null
        }))
      });
  });
  const parcelByLocalId = new Map();
  for (const parcel of data.colis) {
    if (parcel.remoteId) {
      parcelByLocalId.set(parcel.id, parcel.remoteId);
      parcelByLocalId.set(parcel.remoteId, parcel.remoteId);
    }
  }
  for (const parcel of insertedParcels || []) {
    if (parcel.local_id && parcel.id) parcelByLocalId.set(parcel.local_id, parcel.id);
  }
  await runStep('colis_update', async () => {
    for (const parcel of data.colis) {
      if (!parcel.remoteId || parcel.synced || !parcelCanSync(parcel)) continue;
      await restRequest('colis', {
        method: 'PATCH', query: '?id=eq.' + encodeURIComponent(parcel.remoteId),
        prefer: 'return=minimal',
        body: {
          ref: parcel.ref, client_id: clientByLocalId.get(parcel.clientId), transport: parcel.transport || null,
          nom: parcel.nom, tel: parcel.tel, cartons: parcel.cartons, cbm: parcel.cbm,
          prix_unitaire: parcel.pu, forfait: parcel.forfait, montant: parcel.montant,
          arrivee: parcel.arrivee || null, statut: parcel.statut,
          date_arrivee: parcel.dateArrivee || null, date_retrait: parcel.dateRetrait || null,
          remise_magasinage: parcel.remiseMagasinage || 0, motif_remise: parcel.motifRemise || '',
          conteneur_id: parcelContainerId(parcel), emballage: parcel.emballage || null,
          poids_kg: parcel.poidsKg ?? null
        }
      });
    }
  });

  await runStep('colis_events_notes', async () => {
    const pendingNotes = data.colisEvents.filter(event => event.type === 'note' && !event.remoteId);
    const unlinkedNotes = pendingNotes.filter(event =>
      !parcelByLocalId.has(event.colisId) ||
      (event.conteneurId && !containerByLocalId.has(event.conteneurId))
    );
    if (unlinkedNotes.length) {
      recordFailure('colis_events_notes_relations', new Error(
        'Colis ou conteneur distant introuvable pour les notes.'
      ));
    }
    const readyNotes = pendingNotes.filter(event => !unlinkedNotes.includes(event));
    if (readyNotes.length) await restRequest('colis_events', {
      method: 'POST', query: '?on_conflict=local_id',
      prefer: 'resolution=ignore-duplicates,return=minimal',
      body: readyNotes.map(event => ({
        local_id: event.id, colis_id: parcelByLocalId.get(event.colisId),
        conteneur_id: event.conteneurId ? containerByLocalId.get(event.conteneurId) : null,
        type: 'note', message: event.message, visible_client: !!event.visibleClient, created_by: currentProfileId
      }))
    });
  });

  let docs = [];
  await runStep('docs_insert', async () => {
    const pendingDocs = data.docs.filter(doc => !doc.remoteId);
    const unlinkedDocs = pendingDocs.filter(doc => doc.colisId && !parcelByLocalId.has(doc.colisId));
    if (unlinkedDocs.length) {
      recordFailure('docs_colis', new Error(
        'Colis distant introuvable pour les documents : ' + unlinkedDocs.map(doc => doc.numero).join(', ')
      ));
    }
    const readyDocs = pendingDocs.filter(doc => !doc.colisId || parcelByLocalId.has(doc.colisId));
    docs = readyDocs.length ? await restRequest('docs', {
      method: 'POST', query: '?on_conflict=local_id',
      prefer: 'resolution=ignore-duplicates,return=representation',
      body: readyDocs.map(doc => ({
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
  });

  await runStep('activity_insert', async () => {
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
  });

  await runStep('closures_insert', async () => {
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
  });

  if (syncSettings && data.settingsDirty && sessionUser?.permissions?.includes('reglages.modifier')) {
    const settingsSynced = await runStep('settings', async () => {
      await restRequest('settings', {
        method: 'POST', query: '?on_conflict=id',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: { id: 'global', data: data.settings, updated_by: sessionUser.id }
      });
      return true;
    });
    if (settingsSynced !== null) data.settingsDirty = false;
  }

  await runStep('docs_cancellation', async () => {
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
  });

  const duplicateContainerNumber = failures.some(({ step, error }) => {
    const details = getTechnicalErrorMessage(error);
    return step === 'conteneurs_insert' && String(error?.code || '') === '23505'
      && /conteneurs_numero_key|key\s*\(numero\)/i.test(details);
  });
  return {
    ok: failedSteps.length === 0,
    msg: duplicateContainerNumber ? 'Ce numéro de conteneur existe déjà.'
      : failures.length ? getFriendlyErrorMessage(failures[0].error) : 'Données mises à jour.',
    technicalDetails: failures.map(({ step, error }) => step + ': ' + getTechnicalErrorMessage(error)).join('\n'),
    failedSteps,
    synced: { colis: data.colis.length, docs: docs.length }
  };
}
