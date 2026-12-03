import { useState, useEffect, useRef } from 'react';
import { load, save, uid, syncAll, addActivity, loadSession, saveSession, clearSession, authenticate, registerRemoteUser, reviewRemoteRegistration, loadPendingRegistrations, isSupabaseConfigured, getSupabaseConfigurationError, loadRemoteData, loadRemoteProfile, nextRemoteNumber, logout, saveRemotePoste, saveRemotePostePermissions, deleteRemotePoste, updateRemoteProfile } from './db.js';
import { getFriendlyErrorMessage } from './supabase.js';
import { Recu, Devis, printDoc, fmt, dt } from './Docs.jsx';
import { fx, reduce } from './fx.js';
import { exportCsv } from './exports.js';
import { bluetoothAvailable, connectPrinter, printReceiptBluetooth, bytesAsHex } from './bluetooth.js';
import { trackingUrl } from './qr.js';

const TRANSPORTS = { maritime: 'Maritime', aerien: 'Aérien' };
const CONTAINER_STATUSES = [
  { value: 'chargement', label: 'Chargement' },
  { value: 'en_route', label: 'En route' },
  { value: 'arrive', label: 'Arrivé' },
  { value: 'decharge', label: 'Déchargé' }
];
const EVENT_LABELS = { affecte: 'Affecté', depart: 'Parti', arrivee: 'Arrivé', decharge: 'Déchargé', statut: 'Statut modifié', note: 'Note' };
const MEASURE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const TITLES = { dash: 'Tableau de bord', colis: 'Colis', docs: 'Documents', users: 'Utilisateurs', postes: 'Postes', caisse: 'Clôture de caisse', journal: 'Journal d’activité', clients: 'Clients', reports: 'Rapports', conteneurs: 'Conteneurs' };
const ICON = { dash: '▣', colis: '▤', docs: '▥', users: '♙', postes: '⚙', caisse: '€', journal: '≡', clients: '♙', reports: '▥', conteneurs: '▦' };
const today = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const isIsoDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};
const STAT = ['En transit', 'Arrivé', 'Retiré'];
const PAYMENTS = ['Espèces', 'Orange Money', 'MTN MoMo', 'Virement'];
const storageInfo = (c, settings, date = today()) => {
  if (!c.dateArrivee || !settings.storageRate) return { days: 0, fee: 0 };
  const day = value => { const [y, m, d] = value.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const endDate = c.statut === 'Retiré' && c.dateRetrait ? c.dateRetrait : date;
  const days = Math.max(0, Math.floor((day(endDate) - day(c.dateArrivee)) / 86400000));
  return { days, fee: Math.max(0, days - Number(settings.freeDays || 0)) * Number(settings.storageRate || 0) };
};
const trackingFromHash = () => {
  const match = window.location.hash.match(/^#\/suivi\/(.+)$/);
  if (!match) return '';
  try { return decodeURIComponent(match[1]); } catch { return ''; }
};

function Footer() {
  return <footer className="app-footer">Réalisé par <a href="https://groupe-bigdatacenter.com/" target="_blank" rel="noopener noreferrer">BigDataCenter &amp; IA</a></footer>;
}

function Login({ users, onLogin, onSignUp, remote }) {
  const [l, setL] = useState(''), [p, setP] = useState(''), [err, setErr] = useState('');
  const [nom, setNom] = useState(''), [mode, setMode] = useState('login'), [notice, setNotice] = useState('');
  useEffect(() => { fx(g => { g.timeline().from('.login', { y: 50, opacity: 0, duration: .6, ease: 'power3.out' })
    .from('.login .stripe', { scaleX: 0, transformOrigin: 'left', duration: .5, ease: 'power2.out' }, '-=.2')
    .from('.login form > *', { y: 14, opacity: 0, stagger: .08, duration: .35, clearProps: 'all' }, '-=.2'); }); }, []);
  const go = async ev => {
    ev.preventDefault();
    try {
      if (mode === 'signup') {
        await onSignUp(nom, l, p);
        setNotice('Demande envoyée. Votre compte sera accessible après validation par l’administrateur.');
        setMode('login'); setP(''); setErr('');
        return;
      }
      const u = await onLogin(l, p);
      if (!u) throw new Error('Identifiant ou mot de passe incorrect.');
    } catch (error) {
      console.error('Échec de connexion ou de demande de compte.', error);
      setNotice('');
      setErr(getFriendlyErrorMessage(error));
      fx(g => g.fromTo('.login', { x: -10 }, { x: 0, duration: .5, ease: 'elastic.out(1,.3)' }));
    }
  };
  return <div className="auth-shell"><div className="login card"><div className="stripe"/><h2>Kamga Cargo</h2><p>{mode === 'signup' ? 'Créez une demande de compte pour accéder au facturier.' : 'Connectez-vous pour ouvrir le facturier.'}</p>
    <form onSubmit={go}>{mode === 'signup' && <input aria-label="Nom complet" placeholder="Nom complet" value={nom} onChange={x => setNom(x.target.value)} required/>}
      <input aria-label={remote ? 'Adresse e-mail' : 'Identifiant'} placeholder={remote ? 'Adresse e-mail' : 'Identifiant'} type={remote ? 'email' : 'text'} value={l} onChange={x => setL(x.target.value)} required/>
      <input aria-label="Mot de passe" type="password" placeholder="Mot de passe" value={p} onChange={x => setP(x.target.value)} minLength={mode === 'signup' ? 8 : undefined} required/>
      <button>{mode === 'signup' ? 'Envoyer ma demande' : 'Se connecter'}</button></form>
    <p className="err" role="alert">{err}</p>{notice && <p className="success-message" role="status">{notice}</p>}
    {remote ? <><button className="sec auth-switch" type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setErr(''); setNotice(''); }}>
      {mode === 'signup' ? 'J’ai déjà un compte' : 'Créer une demande de compte'}</button>
      <small>Connectez-vous avec votre adresse e-mail.</small>
      <small>Les nouveaux comptes doivent être validés par l’administrateur ou la secrétaire.</small></> :
      <small>Mode local de démonstration : admin/admin123 · caisse/caisse123 · agent/agent123</small>}</div><Footer/></div>;
}

function Panel({ children }) {
  const r = useRef();
  useEffect(() => { fx(g => g.from(r.current, { height: 0, opacity: 0, duration: .45, ease: 'power2.out', clearProps: 'all' })); }, []);
  return <div ref={r} className="panel">{children}</div>;
}

function Kpi({ v, l, unit = 'FCFA' }) {
  const r = useRef();
  useEffect(() => { const el = r.current; fx(g => { const o = { v: 0 }; g.to(o, { v, duration: 1.1, ease: 'power2.out', onUpdate: () => { el.textContent = fmt(Math.round(o.v)) + (unit ? ' ' + unit : ''); } }); }); }, [v, unit]);
  return <div className="card kpi rise"><b ref={r}>{fmt(v)}{unit ? ' ' + unit : ''}</b>{l}</div>;
}

function Toast({ m, done }) {
  const r = useRef();
  useEffect(() => {
    if (!m) return;
    if (!window.gsap || reduce()) { const t = setTimeout(done, 1800); return () => clearTimeout(t); }
    const tl = window.gsap.timeline({ onComplete: done });
    tl.fromTo(r.current, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: .35, ease: 'back.out(2)' }).to(r.current, { opacity: 0, y: 20, duration: .3, delay: 1.6 });
    return () => tl.kill();
  }, [m]);
  return m ? <div ref={r} className="toast" role="status">{m}</div> : null;
}

function EventTimeline({ events, users }) {
  const sortedEvents = [...events].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  if (!sortedEvents.length) return <p className="timeline-empty">Aucune étape enregistrée.</p>;
  return <ol className="event-timeline">{sortedEvents.map(event => {
    const author = users.find(person => person.id === event.createdBy)?.nom || 'Équipe';
    const timestamp = new Date(event.createdAt);
    return <li key={event.id} className={'event-' + event.type}>
      <span className="event-marker" aria-hidden="true"/>
      <div><b>{EVENT_LABELS[event.type] || 'Étape'}</b>
        {event.message && <p>{event.message}</p>}
        <small>{Number.isNaN(timestamp.getTime()) ? '' : timestamp.toLocaleString('fr-FR')} · {author}</small>
      </div>
    </li>;
  })}</ol>;
}

function ParcelJournal({ parcel, events, users, onAddNote }) {
  const parcelEvents = events.filter(event => event.colisId === parcel.id);
  const noteId = 'note-' + parcel.id;
  const submitNote = event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (onAddNote(parcel, new FormData(form).get('message'))) form.reset();
  };
  return <details className="parcel-journal">
    <summary>Journal du colis ({parcelEvents.length})</summary>
    <EventTimeline events={parcelEvents} users={users}/>
    <form className="journal-note" onSubmit={submitNote}>
      <label htmlFor={noteId}>Ajouter une note</label>
      <textarea id={noteId} name="message" rows="2" maxLength="1000" required/>
      <button type="submit">Ajouter la note</button>
    </form>
  </details>;
}

export default function App() {
  const [d, setD] = useState(load);
  const [user, setUser] = useState(loadSession);
  const [tab, setTab] = useState('colis'), [view, setView] = useState(null), [ticket, setTicket] = useState(false);
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [toast, setToast] = useState('');
  const [approvalPostes, setApprovalPostes] = useState({});
  const [selectedPosteId, setSelectedPosteId] = useState('');
  const [postePermissionDraft, setPostePermissionDraft] = useState([]);
  const [posteError, setPosteError] = useState('');
  const [userEdits, setUserEdits] = useState({});
  const [pendingRegistrations, setPendingRegistrations] = useState([]);
  const [registrationError, setRegistrationError] = useState('');
  const [selectedContainerId, setSelectedContainerId] = useState('');
  const [containerStatusFilter, setContainerStatusFilter] = useState('');
  const [showContainerForm, setShowContainerForm] = useState(false);
  const [showUnassignedParcels, setShowUnassignedParcels] = useState(false);
  const [containerFormError, setContainerFormError] = useState('');
  const [lastId, setLastId] = useState(null), [editId, setEditId] = useState(null), [activityFilter, setActivityFilter] = useState('');
  const [closureDate, setClosureDate] = useState(today()), [counted, setCounted] = useState('');
  const [selectedClient, setSelectedClient] = useState(null), [filters, setFilters] = useState({ from: '', to: '', receipt: '', status: '', client: '', mode: '', cashier: '' });
  const [trackingRef, setTrackingRef] = useState(() => decodeURIComponent((location.hash.match(/^#\/suivi\/(.+)$/) || [])[1] || ''));
  const [printer, setPrinter] = useState(null), [printerMessage, setPrinterMessage] = useState(''), [printerTest, setPrinterTest] = useState(true), [bytePreview, setBytePreview] = useState('');
  const [reportPeriod, setReportPeriod] = useState('jour'), [printClosureId, setPrintClosureId] = useState('');
  const [remoteState, setRemoteState] = useState(() => isSupabaseConfigured() && loadSession()?.remote ? 'loading' : 'local');
  const mainRef = useRef();
  const reportError = (context, error) => {
    console.error(context, error);
    return getFriendlyErrorMessage(error);
  };
  useEffect(() => { if (!d.loadError) save(d); }, [d]);
  useEffect(() => {
    if (!user || user.remote || Array.isArray(user.permissions)) return;
    const storedUser = d.users.find(profile => profile.id === user.id);
    if (!storedUser) return;
    const hydratedUser = {
      ...user, nom: storedUser.nom, role: storedUser.role, posteId: storedUser.posteId,
      posteName: storedUser.posteName, portee: storedUser.portee, permissions: storedUser.permissions
    };
    saveSession(hydratedUser);
    setUser(hydratedUser);
  }, [user?.id, user?.remote, user?.permissions, d.users]);
  useEffect(() => {
    const assigned = d.postePermissions.filter(item => item.posteId === selectedPosteId)
      .map(item => item.permissionKey);
    setPostePermissionDraft(assigned);
  }, [selectedPosteId, d.postePermissions]);
  useEffect(() => {
    const updateRoute = () => setTrackingRef(trackingFromHash());
    window.addEventListener('hashchange', updateRoute);
    return () => window.removeEventListener('hashchange', updateRoute);
  }, []);
  useEffect(() => {
    if (!user?.remote) { setRemoteState('local'); return; }
    let active = true;
    setRemoteState('loading');
    (async () => {
      try {
        const currentProfile = await loadRemoteProfile(user.id);
        if (!currentProfile || currentProfile.status !== 'active') {
          try { await logout(); } catch (error) { console.error('Déconnexion du compte non actif impossible.', error); }
          clearSession();
          if (active) {
            setUser(null);
            setRemoteState('local');
          }
          return;
        }
        saveSession(currentProfile);
        if (active) setUser(currentProfile);
        const result = await syncAll(d);
        if (!result.ok) {
          const error = new Error(result.msg);
          throw error;
        }
        const remoteData = await loadRemoteData(d);
        if (active) {
          setD(remoteData);
          const currentProfile = remoteData.users.find(profile => profile.id === user.id);
          if (currentProfile) {
            saveSession(currentProfile);
            setUser(currentProfile);
          }
          setPendingRegistrations(remoteData.users.filter(profile => profile.status === 'pending'));
          setRemoteState('connected');
        }
      } catch (error) {
        const message = reportError('Chargement des données impossible.', error);
        if (active) { setRemoteState('error'); setToast('Vos données locales sont conservées. ' + message); }
      }
    })();
    return () => { active = false; };
  }, [user?.id]);
  const upd = f => setD(prev => { const next = structuredClone(prev); f(next); return next; });
  useEffect(() => {
    if (!user?.remote || !user.permissions?.includes('utilisateurs.gerer')) {
      setPendingRegistrations([]);
      return;
    }
    let active = true;
    const refreshRequests = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const pending = await loadPendingRegistrations();
        if (active) {
          setRegistrationError('');
          setPendingRegistrations(pending);
          setD(prev => ({
            ...prev,
            users: [...prev.users.filter(profile => profile.status !== 'pending'), ...pending]
          }));
        }
      } catch (error) {
        const message = reportError('Chargement des demandes de compte impossible.', error);
        if (active) setRegistrationError(message);
      }
    };
    refreshRequests();
    const timer = setInterval(refreshRequests, 15000);
    document.addEventListener('visibilitychange', refreshRequests);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshRequests);
    };
  }, [user?.id, user?.permissions]);

  useEffect(() => {
    if (!user || !mainRef.current) return;
    fx(g => {
      const tl = g.timeline();
      tl.from(mainRef.current.querySelectorAll('.rise'), { y: 22, opacity: 0, duration: .5, stagger: .055, ease: 'power2.out', clearProps: 'all' });
      if (tab === 'dash') tl.from('.hero-route', { strokeDashoffset: 280, duration: 1.4, ease: 'power2.out' }, '-=.45');
    });
  }, [tab, user]);
  useEffect(() => { if (lastId) fx(g => g.fromTo('.fresh', { backgroundColor: '#fff3b0', x: -24, opacity: 0 }, { backgroundColor: '#ffffff', x: 0, opacity: 1, duration: .9, ease: 'power2.out', clearProps: 'x,opacity,backgroundColor' })); }, [lastId]);
  useEffect(() => { if (view) fx(g => { g.from('.modal', { opacity: 0, duration: .25 }); g.from('.sheet', { y: 60, scale: .95, opacity: 0, duration: .5, ease: 'power3.out', clearProps: 'all' }); }); }, [view]);
  useEffect(() => { const h = e => { const b = e.target.closest('button'); if (b) fx(g => g.fromTo(b, { scale: .93 }, { scale: 1, duration: .4, ease: 'back.out(3)', clearProps: 'transform' })); }; document.addEventListener('click', h); return () => document.removeEventListener('click', h); }, []);

  if (d.loadError) return <main className="storage-error" role="alert"><h1>Données locales protégées</h1><p>{d.loadError}</p>
    {d.loadErrorBackup && <button onClick={() => {
      const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([d.loadErrorBackup], { type: 'application/json' }));
      link.download = 'kamga-cargo-sauvegarde-locale.json'; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }}>Télécharger la sauvegarde brute</button>}</main>;
  if (trackingRef) {
    const shipment = d.colis.find(c => c.ref === trackingRef);
    return <div className="tracking-page"><header>{d.settings.logo && <img className="company-logo" src={d.settings.logo} alt="Logo Kamga Cargo"/>}<h1>Suivi de colis — Kamga Cargo</h1></header>
      {shipment ? <section className="card"><h2>Référence {shipment.ref}</h2><p className="tracking-status">{shipment.statut}</p>
        {shipment.dateArrivee && <p>Arrivé le {dt(shipment.dateArrivee)}</p>}</section> : <p className="card">Aucun colis trouvé pour cette référence.</p>}
      <a href="#">Retour à l’application</a></div>;
  }
  const configurationError = getSupabaseConfigurationError();
  if (configurationError) return <main className="storage-error" role="alert">
    <h1>Connexion indisponible</h1><p>{configurationError}</p>
    <p>Vos données restent conservées sur cet appareil.</p>
  </main>;
  if (!user || (isSupabaseConfigured() && !user.remote)) return <Login users={d.users} remote={isSupabaseConfigured()} onLogin={async (login, password) => {
    const signedIn = await authenticate(login, password, d.localUsers || d.users);
    if (!signedIn) return null;
    if (signedIn.remote) {
      const localCount = d.colis.length + d.docs.length + d.clients.length + d.activity.length + d.closures.length;
      if (localCount && !window.confirm('Importer les données de cet appareil avant de charger les données partagées ? ' + d.colis.length + ' colis, ' + d.docs.length + ' documents, ' + d.clients.length + ' clients, ' + d.activity.length + ' entrées du journal et ' + d.closures.length + ' clôtures. Les numéros et données existants seront conservés; un conflit sera signalé sans effacement.')) {
        await logout();
        throw new Error('Connexion annulée; vos données locales sont inchangées.');
      }
      saveSession(signedIn);
      setRemoteState('loading');
    }
    upd(n => addActivity(n, signedIn, 'Connexion', 'Session ouverte'));
    saveSession(signedIn); setUser(signedIn); setTab(signedIn.permissions?.includes('tableau.voir') ? 'dash' : 'colis');
    return signedIn;
  }} onSignUp={registerRemoteUser}/>;
  if (user?.remote && remoteState === 'loading') return <main className="remote-loading" role="status" aria-live="polite">
    <div className="sync-spinner" aria-hidden="true"/><h1>Chargement de vos données…</h1>
    <p>Veuillez patienter.</p>
  </main>;
  const can = permission => Array.isArray(user.permissions) && user.permissions.includes(permission);
  const parcelMode = ['maritime', 'aerien'].includes(user.portee) ? user.portee : '';
  const isStorekeeper = user.portee === 'magasinier';
  const isAdmin = can('postes.gerer');
  const canSeeParcel = parcel => !parcelMode || !parcel.transport || parcel.transport === parcelMode;
  const canOperateParcel = parcel => !parcelMode || parcel.transport === parcelMode;
  const canChangeParcel = parcel => (can('colis.statut') || can('colis.modifier')) && canOperateParcel(parcel);
  const canEditParcel = parcel => can('colis.modifier') && canSeeParcel(parcel)
    && canOperateParcel(parcel) && !hasReceipt(parcel);
  const hasReceipt = c => d.docs.some(x => x.type === 'recu' && x.colisId === c.id);
  const reviewRegistration = async (profile, approve) => {
    if (!isAdmin) return;
    const posteId = approvalPostes[profile.id] || '';
    const action = approve ? 'Valider' : 'Refuser';
    if (approve && !posteId) { setToast('Choisissez un poste avant de valider.'); return; }
    if (!window.confirm(action + ' la demande de compte de ' + profile.nom + ' ?')) return;
    try {
      await reviewRemoteRegistration(profile.id, { approve, posteId });
      setPendingRegistrations(prev => prev.filter(item => item.id !== profile.id));
      upd(n => {
        const target = n.users.find(item => item.id === profile.id);
        const poste = n.postes.find(item => item.id === posteId);
        if (target) {
          target.status = approve ? 'active' : 'rejected';
          if (approve && poste) {
            target.posteId = poste.id; target.posteName = poste.nom;
          }
        }
        addActivity(n, user, approve ? 'Validation' : 'Refus', 'Compte ' + profile.login);
      });
      setToast(approve ? 'Compte activé' : 'Demande refusée');
    } catch (error) { alert('Impossible de traiter cette demande. ' + reportError('Traitement de demande impossible.', error)); }
  };
  const saveUserChanges = async profile => {
    if (!isAdmin) return;
    const draft = userEdits[profile.id] || {};
    const posteId = draft.posteId ?? profile.posteId;
    const nom = String(draft.nom ?? profile.nom).trim();
    if (!nom) { setToast('Le nom est obligatoire.'); return; }
    if (!posteId || !d.postes.some(poste => poste.id === posteId)) {
      setToast('Choisissez un poste valide.'); return;
    }
    if (!window.confirm('Enregistrer les modifications du compte de ' + profile.nom + ' ?')) return;
    try {
      if (profile.remote) await updateRemoteProfile(profile.id, { nom, poste_id: posteId || null });
      const poste = d.postes.find(item => item.id === posteId);
      const permissions = poste
        ? d.postePermissions.filter(item => item.posteId === poste.id).map(item => item.permissionKey)
        : [];
      upd(data => {
        const target = data.users.find(item => item.id === profile.id);
        if (!target) return;
        Object.assign(target, { nom, posteId, posteName: poste?.nom || '' });
        target.permissions = permissions;
        addActivity(data, user, 'Modification', 'Compte ' + profile.login);
      });
      if (profile.id === user.id && poste) {
        const updatedUser = {
          ...user, nom, posteId, posteName: poste.nom,
          portee: poste.portee || 'tout', permissions
        };
        saveSession(updatedUser);
        setUser(updatedUser);
      }
      setUserEdits(prev => { const next = { ...prev }; delete next[profile.id]; return next; });
      setToast('Compte mis à jour');
    } catch (error) { alert('Impossible de modifier ce compte. ' + reportError('Modification de compte impossible.', error)); }
  };
  const toggleUserStatus = async profile => {
    if (!isAdmin || profile.id === user.id) return;
    const status = profile.status === 'disabled' ? 'active' : 'disabled';
    const assignedPosteId = userEdits[profile.id]?.posteId ?? profile.posteId;
    if (status === 'active' && !assignedPosteId) { setToast('Attribuez un poste avant de réactiver ce compte.'); return; }
    const action = status === 'disabled' ? 'Désactiver' : 'Réactiver';
    if (!window.confirm(action + ' le compte de ' + profile.nom + ' ?')) return;
    try {
      if (profile.remote) await updateRemoteProfile(profile.id, { status });
      upd(data => {
        const target = data.users.find(item => item.id === profile.id);
        if (target) target.status = status;
        addActivity(data, user, 'Modification', 'Statut du compte ' + profile.login);
      });
      setToast(status === 'disabled' ? 'Compte désactivé' : 'Compte réactivé');
    } catch (error) { alert('Impossible de modifier le statut du compte. ' + reportError('Modification du statut impossible.', error)); }
  };
  const savePoste = async event => {
    if (!isAdmin) return;
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const name = String(values.nom || '').trim();
    if (!name) { setPosteError('Le nom du poste est obligatoire.'); return; }
    const existing = d.postes.find(item => item.id === selectedPosteId);
    if (d.postes.some(item => item.id !== existing?.id && item.nom.trim().toLowerCase() === name.toLowerCase())) {
      setPosteError('Un poste porte déjà ce nom.'); return;
    }
    const poste = { id: existing?.id, nom: name, description: String(values.description || '').trim(), portee: values.portee || 'tout' };
    if (!window.confirm((existing ? 'Enregistrer les modifications du poste ' : 'Créer le poste ') + name + ' ?')) return;
    try {
      const saved = user.remote ? await saveRemotePoste(poste) : { ...poste, id: poste.id || uid(), systeme: false };
      upd(data => {
        const index = data.postes.findIndex(item => item.id === saved.id);
        if (index >= 0) data.postes[index] = { ...data.postes[index], ...saved };
        else data.postes.push({ ...saved, systeme: false });
        addActivity(data, user, existing ? 'Modification' : 'Création', 'Poste ' + name);
      });
      setSelectedPosteId(saved.id);
      setPosteError('');
      setToast('Poste enregistré');
      form.reset();
    } catch (error) { setPosteError(reportError('Enregistrement du poste impossible.', error)); }
  };
  const savePostePermissionsAction = async () => {
    if (!isAdmin) return;
    const poste = d.postes.find(item => item.id === selectedPosteId);
    if (!poste) return;
    const selected = postePermissionDraft;
    if (poste.code !== 'admin' && selected.includes('postes.gerer')) {
      setPosteError('La gestion des postes est réservée à l’administrateur.');
      return;
    }
    if (!window.confirm('Enregistrer les fonctions du poste ' + poste.nom + ' ?')) return;
    try {
      if (user.remote) await saveRemotePostePermissions(poste.id, selected);
      upd(data => {
        data.postePermissions = data.postePermissions.filter(item => item.posteId !== poste.id)
          .concat(selected.map(permissionKey => ({ posteId: poste.id, permissionKey })));
        for (const profile of data.users) if (profile.posteId === poste.id) {
          profile.permissions = selected;
        }
        addActivity(data, user, 'Modification', 'Fonctions du poste ' + poste.nom);
      });
      setToast('Fonctions enregistrées');
    } catch (error) { setPosteError(reportError('Enregistrement des fonctions impossible.', error)); }
  };
  const deletePoste = async poste => {
    if (!isAdmin) return;
    const assigned = d.users.some(profile => profile.posteId === poste.id);
    if (poste.systeme || assigned) { setToast(poste.systeme ? 'Un poste système ne peut pas être supprimé.' : 'Ce poste est encore attribué à un compte.'); return; }
    if (!window.confirm('Supprimer le poste ' + poste.nom + ' ? Cette action est définitive.')) return;
    try {
      if (user.remote) await deleteRemotePoste(poste.id);
      upd(data => {
        data.postes = data.postes.filter(item => item.id !== poste.id);
        data.postePermissions = data.postePermissions.filter(item => item.posteId !== poste.id);
        addActivity(data, user, 'Suppression', 'Poste ' + poste.nom);
      });
      if (selectedPosteId === poste.id) setSelectedPosteId('');
      setToast('Poste supprimé');
    } catch (error) { alert('Impossible de supprimer ce poste. ' + reportError('Suppression du poste impossible.', error)); }
  };
  const synchronize = async () => {
    setRemoteState('loading');
    const result = await syncAll(d);
    if (!result.ok) {
      setRemoteState(user.remote ? 'error' : 'local');
      alert(result.msg + '\n' + pending + ' élément(s) en attente.');
      return;
    }
    if (user.remote) {
      try {
        const remoteData = await loadRemoteData(d);
        setD(remoteData);
        setPendingRegistrations(remoteData.users.filter(profile => profile.status === 'pending'));
        setRemoteState('connected');
      } catch (error) {
        setRemoteState('error');
        alert('Les données ont été envoyées, mais leur rechargement a échoué. ' + reportError('Rechargement des données impossible.', error));
      }
    } else { setRemoteState('local'); alert(result.msg + '\n' + pending + ' élément(s) en attente.'); }
  };
  const recus = d.docs.filter(x => x.type === 'recu' && !x.annule);
  const paye = c => recus.filter(x => x.colisId === c.id).reduce((s, x) => s + x.avance, 0);
  const frais = c => storageInfo(c, d.settings).fee;
  const remise = c => Number(c.remiseMagasinage || 0);
  const totalDu = c => Math.max(0, c.montant + frais(c) - remise(c));
  const reste = c => Math.max(0, totalDu(c) - paye(c));
  const pending = [...d.colis, ...d.docs, ...d.activity, ...d.closures].filter(x => !x.remoteId).length
    + d.conteneurs.filter(container => !container.remoteId || !container.synced).length
    + d.colisEvents.filter(event => event.type === 'note' && !event.remoteId).length
    + (d.settingsDirty ? 1 : 0);
  const closeView = () => window.gsap && !reduce() ? window.gsap.to('.modal', { opacity: 0, duration: .2, onComplete: () => setView(null) }) : setView(null);

  const createContainer = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const numero = String(values.numero || '').trim().toUpperCase();
    const mode = parcelMode || values.mode;
    if (!numero) { setContainerFormError('Le numéro du conteneur est obligatoire.'); return; }
    if (d.conteneurs.some(container => String(container.numero || '').trim().toUpperCase() === numero)) {
      setContainerFormError('Ce numéro de conteneur existe déjà.');
      return;
    }
    if (!['maritime', 'aerien'].includes(mode)) {
      setContainerFormError('Choisissez un mode de transport.');
      return;
    }
    const id = uid();
    const createdAt = new Date().toISOString();
    upd(data => {
      data.conteneurs.unshift({
        id, numero, mode, statut: 'chargement',
        dateDepart: values.dateDepart || '', dateArriveePrevue: values.dateArriveePrevue || '',
        dateArrivee: '', notes: String(values.notes || '').trim(), createdBy: user.id,
        createdAt, updatedAt: createdAt, synced: false
      });
      addActivity(data, user, 'Création', 'Conteneur ' + numero);
    });
    setContainerFormError('');
    setShowContainerForm(false);
    setSelectedContainerId(id);
    setToast('Conteneur créé · en attente d’envoi');
  };

  const changeContainerStatus = (container, status) => {
    const label = CONTAINER_STATUSES.find(item => item.value === status)?.label || status;
    const action = status === 'en_route' ? 'le départ'
      : status === 'arrive' ? 'l’arrivée' : 'le déchargement';
    if (!window.confirm('Confirmer ' + action + ' du conteneur ' + container.numero + ' ?')) return;
    upd(data => {
      const target = data.conteneurs.find(item => item.id === container.id);
      if (!target) return;
      target.statut = status;
      if (status === 'en_route') target.dateDepart = today();
      if (status === 'arrive') target.dateArrivee = today();
      target.synced = false;
      addActivity(data, user, 'Modification', 'Conteneur ' + container.numero + ' : ' + label);
    });
    setToast('Statut du conteneur mis à jour');
  };

  const assignParcel = (container, parcel) => {
    if (!canEditParcel(parcel)) return;
    if (parcel.transport && parcel.transport !== container.mode) {
      setToast('La voie du colis ne correspond pas au conteneur.');
      return;
    }
    upd(data => {
      const target = data.colis.find(item => item.id === parcel.id);
      if (!target) return;
      target.conteneurId = container.id;
      target.synced = false;
      addActivity(data, user, 'Modification', 'Colis ' + parcel.ref + ' affecté au conteneur ' + container.numero);
    });
    setShowUnassignedParcels(false);
    setToast('Colis affecté au conteneur');
  };

  const saveContainerParcel = (parcel, event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const cartons = Number(values.cartons);
    const poidsKg = Number(values.poidsKg);
    if (!['caisse', 'colis', 'carton'].includes(values.emballage)) {
      setToast('Choisissez la nature de l’emballage.');
      return;
    }
    if (!Number.isInteger(cartons) || cartons < 1) {
      setToast('Le nombre d’unités doit être un entier supérieur ou égal à 1.');
      return;
    }
    if (values.poidsKg === '' || !Number.isFinite(poidsKg) || poidsKg < 0) {
      setToast('Le poids doit être supérieur ou égal à 0 kg.');
      return;
    }
    upd(data => {
      const target = data.colis.find(item => item.id === parcel.id);
      if (!target) return;
      target.emballage = values.emballage;
      target.cartons = cartons;
      target.poidsKg = poidsKg;
      target.synced = false;
      addActivity(data, user, 'Modification', 'Emballage et poids du colis ' + parcel.ref);
    });
    setToast('Informations du colis enregistrées');
  };

  const addParcelNote = (parcel, message) => {
    const note = String(message || '').trim();
    if (!note) { setToast('Saisissez une note.'); return false; }
    const createdAt = new Date().toISOString();
    upd(data => {
      data.colisEvents.unshift({
        id: uid(), colisId: parcel.id, conteneurId: parcel.conteneurId || null,
        type: 'note', message: note, createdBy: user.id, createdAt, synced: false
      });
      addActivity(data, user, 'Note', 'Colis ' + parcel.ref);
    });
    setToast('Note ajoutée · en attente d’envoi');
    return true;
  };

  const addColis = f => {
    const id = editId || uid();
    upd(n => {
      let c = n.clients.find(x => x.tel === f.tel);
      if (!c) { c = { id: uid(), nom: f.nom, tel: f.tel }; n.clients.push(c); }
      const cbm = +f.cbm || 0, pu = +f.pu || n.settings.prixCbm, forfait = +f.forfait || 0;
      const values = { id, ref: f.ref, transport: parcelMode || f.transport || '', clientId: c.id, nom: c.nom, tel: c.tel, cartons: +f.cartons || 1, cbm, pu, forfait,
        montant: forfait || Math.round(cbm * pu), arrivee: f.arrivee, creeLe: editId ? n.colis.find(x => x.id === id)?.creeLe : today(),
        statut: editId ? (n.colis.find(x => x.id === id)?.statut || STAT[0]) : STAT[0], synced: false };
      if (editId) { Object.assign(n.colis.find(x => x.id === id), values); addActivity(n, user, 'Modification', 'Colis ' + f.ref); }
      else { n.colis.unshift(values); addActivity(n, user, 'Création', 'Colis ' + f.ref); }
    });
    setOpen(false); setEditId(null); setLastId(id); setToast((editId ? 'Colis ' : 'Colis ') + f.ref + (editId ? ' modifié' : ' enregistré'));
  };

  const makeDoc = async (c, type) => {
    let avance = 0, modePaiement = '';
    if (type === 'recu') {
      const resteColis = reste(c);
      const value = window.prompt('Montant encaissé (FCFA) — reste à payer : ' + fmt(resteColis), String(resteColis));
      const a = value && /^\d+$/.test(value) ? Number(value) : NaN;
      if (!Number.isSafeInteger(a) || a <= 0 || a > resteColis) { if (value !== null) alert('Montant invalide. Saisissez un montant entier en FCFA, sans texte ni décimales.'); return; }
      modePaiement = window.prompt('Mode de paiement : ' + PAYMENTS.join(', '), PAYMENTS[0]) || '';
      if (!PAYMENTS.includes(modePaiement)) { alert('Mode de paiement invalide.'); return; }
      if (d.closures.some(x => x.date === today() && x.caissierId === user.id)) { alert('Votre caisse est clôturée pour aujourd’hui : aucun reçu ne peut être créé.'); return; }
      avance = a;
    }
    const key = type === 'recu' ? 'nextRecu' : 'nextDevis', num = d.settings[key];
    let numero;
    try {
      numero = user.remote ? await nextRemoteNumber(type) :
        (type === 'recu' ? String(num).padStart(7, '0') : 'D-' + String(num).padStart(4, '0'));
    } catch (error) {
      alert('Impossible de créer le document. ' + reportError('Réservation de numéro impossible.', error));
      return;
    }
    const fee = frais(c), discount = remise(c);
    const doc = { id: uid(), type, numero, colisId: c.id, ref: c.ref, nom: c.nom, tel: c.tel, cartons: c.cartons, cbm: c.cbm, pu: c.pu,
      forfait: c.forfait, montant: c.montant, fraisMagasinage: fee, remiseMagasinage: discount, motifRemise: c.motifRemise || '',
      totalDu: c.montant + fee - discount, reste: Math.max(0, c.montant + fee - discount - paye(c) - avance),
      avance, modePaiement, arrivee: c.arrivee, date: today(), lieu: 'Dla', par: user.nom, parId: user.id, synced: false };
    upd(n => { n.settings[key] = num + 1; n.docs.unshift(doc); addActivity(n, user, 'Création', (type === 'recu' ? 'Reçu ' : 'Devis ') + numero); });
    setLastId(doc.id); setToast((type === 'recu' ? 'Reçu ' : 'Devis ') + numero + ' créé'); setView(doc);
  };

  const cancelDoc = doc => {
    if (doc.type === 'recu' && !can('document.annuler')) return;
    if (doc.type === 'devis' && !can('devis.annuler')) return;
    if (!window.confirm('Confirmer l’annulation du document ' + doc.numero + ' ? Le numéro sera conservé.')) return;
    const reason = window.prompt('Motif obligatoire de l’annulation :');
    if (!reason || !reason.trim()) { alert('Le motif est obligatoire.'); return; }
    upd(n => {
      const target = n.docs.find(x => x.id === doc.id);
      target.annule = true; target.annuleSynced = false; target.motifAnnulation = reason.trim(); target.annuleLe = new Date().toISOString();
      target.annulePar = user.nom; target.annuleParId = user.remote ? user.id : null;
      addActivity(n, user, 'Annulation', (doc.type === 'recu' ? 'Reçu ' : 'Devis ') + doc.numero + ' — ' + reason.trim());
    });
    if (view?.id === doc.id) setView({ ...doc, annule: true, motifAnnulation: reason.trim() });
    setToast('Document ' + doc.numero + ' annulé');
  };

  const changeStatus = (c, status) => {
    let dateArrivee = c.dateArrivee;
    if (status === 'Arrivé' && c.statut !== 'Arrivé') {
      dateArrivee = window.prompt('Date réelle d’arrivée (AAAA-MM-JJ) :', today());
      if (!isIsoDate(dateArrivee)) { alert('Date d’arrivée invalide. Saisissez une date réelle au format AAAA-MM-JJ.'); return; }
      if (dateArrivee > today()) { alert('La date réelle d’arrivée ne peut pas être dans le futur.'); return; }
    }
    upd(n => { const x = n.colis.find(y => y.id === c.id); x.statut = status; x.dateArrivee = dateArrivee;
      x.dateRetrait = status === 'Retiré' && c.statut !== 'Retiré' ? today() : status !== 'Retiré' ? '' : x.dateRetrait; x.synced = false;
      addActivity(n, user, 'Modification', 'Statut du colis ' + c.ref + ' : ' + status); });
  };

  const whatsappLink = c => {
    let phone = String(c.tel || '').replace(/\D/g, '');
    if (phone.startsWith('0')) phone = phone.slice(1);
    if (!phone.startsWith('237')) phone = '237' + phone;
    const message = (d.settings.whatsappTemplate || '')
      .replaceAll('{nom}', c.nom).replaceAll('{ref}', c.ref)
      .replaceAll('{reste}', fmt(reste(c))).replaceAll('{jours}', String(d.settings.freeDays));
    return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message);
  };
  const grantDiscount = c => {
    const remainingFee = Math.max(0, frais(c) - remise(c));
    const amount = Number(window.prompt('Montant de la remise de magasinage (FCFA) — maximum : ' + fmt(remainingFee), String(remainingFee)));
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remainingFee) { alert('Montant de remise invalide. Il ne peut pas dépasser les frais de magasinage restants.'); return; }
    const reason = window.prompt('Motif obligatoire de la remise :');
    if (!reason || !reason.trim()) { alert('Le motif est obligatoire.'); return; }
    if (!window.confirm('Accorder une remise de ' + fmt(amount) + ' FCFA ?')) return;
    upd(n => { const x = n.colis.find(y => y.id === c.id); x.remiseMagasinage = amount; x.motifRemise = reason.trim();
      addActivity(n, user, 'Modification', 'Remise de magasinage — colis ' + c.ref + ' — ' + reason.trim()); });
  };

  const createClosure = ev => {
    ev.preventDefault();
    if (closureDate > today()) { alert('La caisse ne peut pas être clôturée pour une date future.'); return; }
    if (!window.confirm('Clôturer définitivement la caisse de ' + user.nom + ' pour le ' + dt(closureDate) + ' ?')) return;
    if (d.closures.some(x => x.date === closureDate && x.caissierId === user.id)) { alert('Cette journée est déjà clôturée.'); return; }
    const dayReceipts = d.docs.filter(x => x.type === 'recu' && !x.annule && x.date === closureDate && (x.parId ? x.parId === user.id : x.par === user.nom));
    const expected = dayReceipts.reduce((s, x) => s + x.avance, 0);
    const countedAmount = Number(counted);
    if (!Number.isFinite(countedAmount) || countedAmount < 0) { alert('Saisissez un montant compté valide.'); return; }
    const byMode = Object.fromEntries(PAYMENTS.map(mode => [mode, dayReceipts.filter(x => x.modePaiement === mode).reduce((s, x) => s + x.avance, 0)]));
    const closure = { id: uid(), date: closureDate, caissierId: user.id, caissier: user.nom, recus: dayReceipts.length, expected, counted: countedAmount, variance: countedAmount - expected, byMode };
    upd(n => { n.closures.unshift(closure); addActivity(n, user, 'Clôture', 'Caisse du ' + dt(closureDate) + ' — écart ' + fmt(closure.variance) + ' FCFA'); });
    setToast('Caisse clôturée'); setCounted('');
  };
  const logSettingChange = label => upd(n => addActivity(n, user, 'Modification', 'Paramètre : ' + label));
  const uploadLogo = ev => {
    const file = ev.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1024 * 1024) {
      alert('Choisissez une image PNG, JPEG ou WebP de moins de 1 Mo.'); ev.target.value = ''; return;
    }
    if (!window.confirm('Remplacer le logo utilisé sur les documents ?')) { ev.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      upd(n => { n.settings.logo = String(reader.result); n.settingsDirty = true; addActivity(n, user, 'Modification', 'Logo de la société'); });
      setToast('Logo enregistré');
    };
    reader.onerror = () => alert('Impossible de lire ce fichier image.');
    reader.readAsDataURL(file);
  };
  const connectBluetooth = async () => {
    try { const connection = await connectPrinter(); setPrinter(connection); setPrinterMessage('Imprimante connectée : ' + (connection.device.name || 'appareil BLE')); }
    catch (error) { setPrinterMessage(reportError('Connexion à l’imprimante impossible.', error) + (bluetoothAvailable() ? '' : ' Utilisez « Imprimer / Enregistrer en PDF ».')); }
  };
  const bluetoothPrint = async () => {
    try {
      const bytes = await printReceiptBluetooth(view, printer, printerTest);
      setBytePreview(bytesAsHex(bytes));
      setPrinterMessage(printerTest ? 'Mode test : octets ESC/POS préparés, aucun envoi à l’imprimante.' : 'Reçu envoyé à l’imprimante.');
    } catch (error) { setPrinterMessage(reportError('Impression impossible.', error) + ' Utilisez « Imprimer / Enregistrer en PDF ».'); }
  };

  const tabPermissions = {
    dash: 'tableau.voir', colis: 'colis.lire', clients: 'client.lire',
    caisse: 'cloture.lire', reports: 'rapports.voir', journal: 'journal.voir',
    users: 'utilisateurs.gerer', postes: 'postes.gerer', conteneurs: 'conteneur.lire'
  };
  const tabs = ['dash', 'colis', 'docs', 'clients', 'caisse', 'reports', 'journal', 'users', 'postes', 'conteneurs']
    .filter(k => k === 'docs' ? can('devis.voir') || can('recu.voir') : can(tabPermissions[k]));
  const list = d.colis.filter(c => canSeeParcel(c) && (c.ref + c.nom + c.tel).toLowerCase().includes(q.toLowerCase())
    && (!filters.from || (c.creeLe || c.arrivee || '') >= filters.from)
    && (!filters.to || (c.creeLe || c.arrivee || '') <= filters.to)
    && (!filters.status || c.statut === filters.status)
    && (!filters.client || c.nom.toLowerCase().includes(filters.client.toLowerCase())));
  const visibleClients = d.clients.filter(c => !parcelMode || d.colis.some(p => canSeeParcel(p) && (p.clientId === c.id || p.tel === c.tel)));
  const visibleContainers = d.conteneurs.filter(container =>
    (!parcelMode || container.mode === parcelMode) &&
    (!containerStatusFilter || container.statut === containerStatusFilter)
  );
  const selectedContainer = d.conteneurs.find(container =>
    container.id === selectedContainerId && (!parcelMode || container.mode === parcelMode)
  );
  const selectedContainerParcels = selectedContainer
    ? d.colis.filter(parcel => parcel.conteneurId === selectedContainer.id && canSeeParcel(parcel))
    : [];
  const selectedContainerEvents = selectedContainer
    ? d.colisEvents.filter(event =>
      event.conteneurId === selectedContainer.id ||
      selectedContainerParcels.some(parcel => parcel.id === event.colisId)
    )
    : [];
  const availableContainerParcels = selectedContainer
    ? d.colis.filter(parcel => !parcel.conteneurId && canSeeParcel(parcel) &&
      canOperateParcel(parcel) && (!parcel.transport || parcel.transport === selectedContainer.mode) &&
      canEditParcel(parcel))
    : [];
  const containerMetrics = container => {
    const parcels = d.colis.filter(parcel => parcel.conteneurId === container.id);
    const hasPendingParcel = parcels.some(parcel => !parcel.synced);
    if (container.remoteId && !hasPendingParcel) return {
      nbColis: Number(container.nbColis || 0),
      poidsTotalKg: Number(container.poidsTotalKg || 0),
      cbmTotal: Number(container.cbmTotal || 0)
    };
    return {
      nbColis: parcels.length,
      poidsTotalKg: parcels.reduce((sum, parcel) => sum + Number(parcel.poidsKg || 0), 0),
      cbmTotal: parcels.reduce((sum, parcel) => sum + Number(parcel.cbm || 0), 0)
    };
  };
  const canManageContainers = can('conteneur.creer');
  const filteredDocs = d.docs.filter(x => can(x.type === 'devis' ? 'devis.voir' : 'recu.voir') && canSeeParcel(d.colis.find(c => c.id === x.colisId) || {})
    && (!filters.from || x.date >= filters.from) && (!filters.to || x.date <= filters.to)
    && (!filters.receipt || x.numero.toLowerCase().includes(filters.receipt.toLowerCase()))
    && (!filters.client || x.nom.toLowerCase().includes(filters.client.toLowerCase()))
    && (!filters.mode || x.modePaiement === filters.mode)
    && (!filters.cashier || (x.par || '').toLowerCase().includes(filters.cashier.toLowerCase()))
    && (!filters.status || (filters.status === 'Annulé' ? x.annule : filters.status === 'Valide' ? !x.annule : true)));
  const reportNow = new Date(today() + 'T00:00:00');
  let reportStart = new Date(reportNow), reportEnd = new Date(reportNow);
  if (reportPeriod === 'semaine') {
    reportStart.setDate(reportNow.getDate() - ((reportNow.getDay() + 6) % 7));
    reportEnd.setDate(reportStart.getDate() + 6);
  } else if (reportPeriod === 'mois') {
    reportStart.setDate(1); reportEnd = new Date(reportNow.getFullYear(), reportNow.getMonth() + 1, 0);
  }
  const dateKey = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  const reportReceipts = recus.filter(x => x.date >= dateKey(reportStart) && x.date <= dateKey(reportEnd));
  const reportTotal = reportReceipts.reduce((s, x) => s + x.avance, 0);
  const reportBuckets = Array.from({ length: Math.max(1, Math.round((reportEnd - reportStart) / 86400000) + 1) }, (_, index) => {
    const date = new Date(reportStart); date.setDate(date.getDate() + index);
    const key = dateKey(date);
    return { date: key, label: date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }), amount: reportReceipts.filter(x => x.date === key).reduce((s, x) => s + x.avance, 0) };
  });
  const exportData = kind => {
    const rows = kind === 'colis' ? d.colis.map(c => ({ reference: c.ref, voie: TRANSPORTS[c.transport] || 'Non précisée', client: c.nom, telephone: c.tel, cartons: c.cartons, cbm: c.cbm, montant: c.montant, statut: c.statut, date_creation: c.creeLe || '', date_arrivee: c.dateArrivee || '' }))
      : kind === 'recus' ? d.docs.filter(x => x.type === 'recu').map(x => ({ numero: x.numero, date: x.date, client: x.nom, reference: x.ref, montant: x.avance, paiement: x.modePaiement || '', caissier: x.par, statut: x.annule ? 'Annulé' : 'Valide', motif_annulation: x.motifAnnulation || '' }))
        : kind === 'clotures' ? d.closures.map(x => ({ date: x.date, caissier: x.caissier, recus: x.recus, attendu: x.expected, compte: x.counted, ecart: x.variance, ...x.byMode }))
          : d.activity.map(x => ({ date_heure: x.date, utilisateur: x.utilisateur, action: x.action, element: x.element }));
    exportCsv('kamga-cargo-' + kind + '-' + today() + '.csv', rows);
  };
  const jour = recus.filter(x => x.date === today()).reduce((s, x) => s + x.avance, 0);
  const total = recus.reduce((s, x) => s + x.avance, 0);
  const creances = d.colis.reduce((s, c) => s + reste(c), 0);
  const statusCounts = Object.fromEntries(STAT.map(status => [status, d.colis.filter(c => c.statut === status).length]));
  const recentParcels = d.colis.slice(0, 4);
  const recentActivity = d.activity.slice(0, 3);
  const formattedToday = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return <div className="shell">
    <aside className="side"><div className="brand">{d.settings.logo ? <img className="brand-logo" src={d.settings.logo} alt="Logo Kamga Cargo"/> : <i>KC</i>}<span>Kamga Cargo<small>LOGISTICS SUITE</small></span></div>
      <p className="nav-caption">ESPACE DE TRAVAIL</p>
      <nav className="side-nav" aria-label="Navigation principale">{tabs.map(k => <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}><span className="nav-icon">{ICON[k]}</span>{TITLES[k]}{k === 'colis' && pending > 0 && <span className="nav-count">{pending}</span>}</button>)}</nav>
      <div className="sidebar-status"><span className="status-light"/>Espace de travail<small>{pending} élément(s) à envoyer</small></div>
      <div className="sidebar-user"><span className="avatar">{user.nom.slice(0, 1).toUpperCase()}</span><span>{user.nom}<small>{user.posteName || 'Équipe'}</small></span></div>
    </aside>
    <div className="content"><div className="top"><div className="top-heading"><span className="top-kicker">KAMGA CARGO <i>/</i> OPÉRATIONS</span><h1>{TITLES[tab]}</h1></div>
      <div className="top-actions"><span className="today-label">{formattedToday}</span><span className={'remote-status '+remoteState}>{remoteState === 'connected' ? 'En ligne' : remoteState === 'loading' ? 'Chargement…' : remoteState === 'error' ? 'Hors ligne' : 'Mode local'} · {pending} en attente</span>
        <button className="sync-button" onClick={synchronize} disabled={remoteState === 'loading'}><span className="sync-dot"/>Mettre à jour</button>
        <button className="logout-button" aria-label="Quitter la session" title="Quitter la session" onClick={async () => { try { await logout(); } catch (error) { alert(reportError('Déconnexion impossible.', error)); } finally { clearSession(); setUser(null); } }}>↗</button></div></div>
      <main ref={mainRef}>
        {tab === 'dash' && can('tableau.voir') && <>
          <section className="dash-hero rise">
            <div className="hero-copy"><p className="eyebrow"><span className="eyebrow-line"/>VOTRE COCKPIT LOGISTIQUE</p>
              <h2>Bonjour, {user.nom.split(' ')[0]}<span>.</span></h2>
              <p>Gardez le cap sur chaque expédition. Voici l’essentiel de vos opérations aujourd’hui.</p>
              <div className="hero-actions">{can('colis.creer') && <button onClick={() => { setTab('colis'); setOpen(true); setEditId(null); setSelectedClient(null); }}>＋ Nouveau colis</button>}
                <button className="hero-secondary" onClick={() => setTab('colis')}>Suivre les expéditions <span>↗</span></button></div>
            </div>
            <div className="hero-visual" aria-hidden="true"><div className="hero-orbit orbit-one"/><div className="hero-orbit orbit-two"/>
              <svg className="route-map" viewBox="0 0 360 220" fill="none"><path className="hero-route" d="M56 157C105 157 93 71 158 71s47 90 104 90 29-78 54-78" stroke="currentColor" strokeWidth="2" strokeDasharray="5 7"/>
                <circle cx="56" cy="157" r="8" fill="#e9b65a"/><circle cx="158" cy="71" r="7" fill="#fff"/><circle cx="262" cy="161" r="7" fill="#fff"/><circle cx="316" cy="83" r="9" fill="#e9b65a"/>
                <circle cx="56" cy="157" r="17" stroke="#e9b65a" strokeOpacity=".35"/><circle cx="316" cy="83" r="19" stroke="#e9b65a" strokeOpacity=".3"/></svg>
              <div className="route-label route-start">DOUALA <small>ORIGINE</small></div><div className="route-label route-end">DESTINATION <small>EN ROUTE</small></div>
              <div className="route-card"><span className="route-card-icon">↗</span><span>Votre activité<small>{d.colis.length} expéditions suivies</small></span><b>LIVE</b></div>
            </div>
            <div className="hero-grain"/>
          </section>
          <div className="section-heading rise"><div><p className="eyebrow">VUE D’ENSEMBLE</p><h2>Les chiffres clés</h2></div><span className="overview-date">{formattedToday}</span></div>
          <div className="kpis"><Kpi v={jour} l="Encaissé aujourd’hui"/><Kpi v={total} l="Total encaissé"/>
            <Kpi v={creances} l="Créances à recouvrer"/><Kpi v={d.colis.length} unit="" l="Colis enregistrés"/></div>
          {can('utilisateurs.gerer') && pendingRegistrations.length > 0 && <section className="card rise" role="status">
            <h2>{pendingRegistrations.length} demande(s) de compte en attente</h2>
            <p>{pendingRegistrations.slice(0, 3).map(profile => profile.nom).join(' · ')}
              {pendingRegistrations.length > 3 ? ' · …' : ''}</p>
            <button onClick={() => setTab('users')}>Voir et traiter les demandes</button>
            <small>Actualisation automatique toutes les 15 secondes.</small>
          </section>}
          {can('utilisateurs.gerer') && registrationError && <p className="card err" role="alert">
            Impossible d’actualiser les demandes de compte. {registrationError}
          </p>}
          <div className="dash-grid">
            <section className="dash-panel recent-panel rise"><div className="panel-heading"><div><p className="eyebrow">SUIVI EN TEMPS RÉEL</p><h2>Dernières expéditions</h2></div>
              <button className="text-action" onClick={() => setTab('colis')}>Tout voir <span>↗</span></button></div>
              {recentParcels.length ? <div className="parcel-list">{recentParcels.map(c => <button className="dash-parcel" key={c.id} onClick={() => { setQ(c.ref); setTab('colis'); }}>
                <span className={'parcel-icon ' + (c.statut === 'Arrivé' ? 'arrived' : c.statut === 'Retiré' ? 'picked' : '')}>↗</span>
                <span className="parcel-info"><b>{c.ref} <small>{c.nom}</small></b><small>{c.cartons} carton(s) · {c.cbm} CBM</small></span>
                <span className={'parcel-status ' + (c.statut === 'Arrivé' ? 'arrived' : c.statut === 'Retiré' ? 'picked' : '')}><i/>{c.statut}</span>
                <span className="parcel-balance">{fmt(reste(c))}<small>FCFA à régler</small></span><span className="parcel-arrow">→</span>
              </button>)}</div> : <div className="dash-empty"><span>↗</span><b>Tout commence ici</b><p>Enregistrez votre premier colis pour suivre son parcours.</p>{can('colis.creer') && <button onClick={() => { setTab('colis'); setOpen(true); }}>Créer un colis</button>}</div>}
            </section>
            <section className="dash-panel status-panel rise"><div className="panel-heading"><div><p className="eyebrow">FLUX LOGISTIQUE</p><h2>État des colis</h2></div><span className="live-tag"><i/> EN DIRECT</span></div>
              <div className="status-total"><b>{d.colis.length}</b><span>expéditions au total</span></div>
              <div className="status-track" aria-label={statusCounts[STAT[0]] + ' en transit, ' + statusCounts[STAT[1]] + ' arrivés, ' + statusCounts[STAT[2]] + ' retirés'}>
                {STAT.map((status, index) => <span key={status} className={'track-segment segment-' + index} style={{ width: (d.colis.length ? Math.max(statusCounts[status] / d.colis.length * 100, statusCounts[status] ? 3 : 0) : 0) + '%' }}/>)}
              </div>
              <div className="status-legend">{STAT.map((status, index) => <button key={status} onClick={() => { setFilters({ ...filters, status }); setTab('colis'); }}>
                <i className={'legend-dot dot-' + index}/><span>{status}</span><b>{statusCounts[status]}</b></button>)}</div>
              <div className="activity-mini"><div className="activity-mini-heading"><b>Activité récente</b>{can('journal.voir') && <button onClick={() => setTab('journal')}>Journal ↗</button>}</div>
                {recentActivity.length ? recentActivity.map(item => <div className="activity-line" key={item.id}><span/><p><b>{item.utilisateur}</b> {item.action.toLowerCase()}<small>{item.element}</small></p></div>) : <p className="activity-empty">Les événements apparaîtront ici.</p>}</div>
            </section>
          </div>
        </>}

        {tab === 'colis' && <>
          <div className="tools rise"><input aria-label="Rechercher un colis" placeholder="Rechercher (référence, nom, téléphone)" value={q} onChange={e => setQ(e.target.value)}/>
            {can('colis.creer') && !isStorekeeper && <button onClick={() => { setOpen(o => !o); setEditId(null); setSelectedClient(null); }}>{open ? 'Fermer' : '+ Nouveau colis'}</button>}</div>
          <div className="filters rise"><label>Du<input aria-label="Date de début des colis" type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })}/></label>
            <label>Au<input aria-label="Date de fin des colis" type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })}/></label>
            <label>Statut<select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">Tous</option>{STAT.map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Client<input placeholder="Nom du client" value={filters.client} onChange={e => setFilters({ ...filters, client: e.target.value })}/></label></div>
          {open && can('colis.creer') && !isStorekeeper && <Panel><form className="card grid" key={editId || 'new'} onSubmit={ev => { ev.preventDefault(); addColis(Object.fromEntries(new FormData(ev.target))); }}>
            <input name="ref" placeholder="Référence (ex. K16)" required defaultValue={d.colis.find(x => x.id === editId)?.ref || ''}/>
            {parcelMode ? <label>Voie<input value={TRANSPORTS[parcelMode]} readOnly/><input type="hidden" name="transport" value={parcelMode}/></label> :
              <label>Voie de transport<select name="transport" required defaultValue={d.colis.find(x => x.id === editId)?.transport || ''}>
                <option value="" disabled>Choisir la voie</option><option value="maritime">Maritime</option><option value="aerien">Aérien</option>
              </select></label>}
            <input name="nom" placeholder="Nom du client" required defaultValue={d.colis.find(x => x.id === editId)?.nom || selectedClient?.nom || ''}/>
            <input name="tel" placeholder="Téléphone" required defaultValue={d.colis.find(x => x.id === editId)?.tel || selectedClient?.tel || ''}/>
            <input name="cartons" type="number" min="1" placeholder="Cartons" defaultValue={d.colis.find(x => x.id === editId)?.cartons || ''}/>
            <input name="cbm" type="number" step="0.01" min="0" placeholder="CBM" required defaultValue={d.colis.find(x => x.id === editId)?.cbm || ''}/>
            <input name="pu" type="number" placeholder={'Prix du CBM (' + fmt(d.settings.prixCbm) + ')'} defaultValue={d.colis.find(x => x.id === editId)?.pu || ''}/>
            <input name="forfait" type="number" placeholder="Forfait (optionnel)" defaultValue={d.colis.find(x => x.id === editId)?.forfait || ''}/>
            <input name="arrivee" type="date" aria-label="Arrivée probable" defaultValue={d.colis.find(x => x.id === editId)?.arrivee || ''}/>
            <button>{editId ? 'Enregistrer les modifications' : 'Enregistrer le colis'}</button>
          </form></Panel>}
          {list.length === 0 && <p className="empty rise">{isStorekeeper ? 'Aucun colis à traiter.' : 'Aucun colis. Utilisez « Nouveau colis » pour enregistrer le premier.'}</p>}
          {list.map(c => <div className={'card colis rise' + (c.id === lastId ? ' fresh' : '')} key={c.id}>
            <div><b>{c.ref}</b> · {c.nom} · {c.tel}<br/>{c.cartons} carton(s) · {c.cbm} CBM · <b>{fmt(c.montant)} FCFA</b>
              {frais(c) > 0 && <> · magasinage {fmt(frais(c))} FCFA</>} · reste {fmt(reste(c))} FCFA<br/>
              <small>{TRANSPORTS[c.transport] || 'Voie non précisée'} · {c.statut}{c.dateArrivee ? ' · arrivé le ' + dt(c.dateArrivee) : ''}{frais(c) > 0 ? ' · ' + storageInfo(c, d.settings).days + ' jour(s) de stockage' : ''}</small>
              <ParcelJournal parcel={c} events={d.colisEvents} users={d.users} onAddNote={addParcelNote}/></div>
            <div className="acts"><select aria-label={'Statut ' + c.ref} value={c.statut} disabled={!canChangeParcel(c)} onChange={e => changeStatus(c, e.target.value)}>{STAT.map(s => <option key={s}>{s}</option>)}</select>
              {canEditParcel(c) && <button className="sec" onClick={() => { setEditId(c.id); setOpen(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Modifier</button>}
              {can('reglages.modifier') && c.statut === 'Arrivé' && frais(c) > remise(c) && <button className="sec" onClick={() => grantDiscount(c)}>Accorder une remise</button>}
              {can('whatsapp.envoyer') && c.statut === 'Arrivé' && <a className="button-link" href={whatsappLink(c)} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
              {can('devis.creer') && canOperateParcel(c) && <button className="sec" onClick={() => makeDoc(c, 'devis')}>Créer un devis</button>}
              {can('recu.creer') && reste(c) > 0 && <button onClick={() => makeDoc(c, 'recu')}>Encaisser (reçu)</button>}
            </div></div>)}
        </>}

        {tab === 'conteneurs' && can('conteneur.lire') && <>
          {!selectedContainer ? <>
            <div className="tools container-tools rise">
              <label>Filtrer par statut<select value={containerStatusFilter} onChange={event => setContainerStatusFilter(event.target.value)}>
                <option value="">Tous les statuts</option>
                {CONTAINER_STATUSES.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}
              </select></label>
              {canManageContainers && <button onClick={() => { setContainerFormError(''); setShowContainerForm(value => !value); }}>
                {showContainerForm ? 'Fermer' : '+ Nouveau conteneur'}
              </button>}
            </div>
            {showContainerForm && canManageContainers && <Panel><form className="card grid container-form" onSubmit={createContainer}>
              <label>Numéro du conteneur<input name="numero" maxLength="80" autoComplete="off" required/></label>
              {parcelMode
                ? <label>Mode de transport<input value={TRANSPORTS[parcelMode]} readOnly/><input type="hidden" name="mode" value={parcelMode}/></label>
                : <label>Mode de transport<select name="mode" defaultValue="" required>
                  <option value="" disabled>Choisir un mode</option>
                  <option value="maritime">Maritime</option><option value="aerien">Aérien</option>
                </select></label>}
              <label>Date de départ<input name="dateDepart" type="date"/></label>
              <label>Arrivée prévue<input name="dateArriveePrevue" type="date"/></label>
              <label className="container-notes-field">Notes<textarea name="notes" rows="2" maxLength="1000"/></label>
              {containerFormError && <p className="container-form-error" role="alert">{containerFormError}</p>}
              <button type="submit">Créer le conteneur</button>
            </form></Panel>}
            {visibleContainers.length === 0
              ? <p className="empty rise">Aucun conteneur pour ce filtre.</p>
              : <div className="container-list">{visibleContainers.map(container => {
                const metrics = containerMetrics(container);
                const status = CONTAINER_STATUSES.find(item => item.value === container.statut);
                return <button type="button" className="container-card card rise" key={container.id} onClick={() => setSelectedContainerId(container.id)}>
                  <span className="container-card-heading"><b>{container.numero}</b>
                    <span className={'container-status status-' + container.statut}><i aria-hidden="true"/>{status?.label || container.statut}</span>
                  </span>
                  <span className="container-mode">{TRANSPORTS[container.mode] || 'Mode non précisé'}</span>
                  <span className="container-dates">
                    <span>Départ : {container.dateDepart ? dt(container.dateDepart) : '—'}</span>
                    <span>Arrivée prévue : {container.dateArriveePrevue ? dt(container.dateArriveePrevue) : '—'}</span>
                  </span>
                  <span className="container-metrics">
                    <span><b>{metrics.nbColis}</b> colis</span>
                    <span><b>{MEASURE.format(metrics.poidsTotalKg)}</b> kg</span>
                    <span><b>{MEASURE.format(metrics.cbmTotal)}</b> CBM</span>
                  </span>
                  {(!container.remoteId || !container.synced) && <span className="container-pending">En attente d’envoi</span>}
                </button>;
              })}</div>}
          </> : <>
            <div className="container-detail-tools rise">
              <button type="button" className="sec" onClick={() => { setSelectedContainerId(''); setShowUnassignedParcels(false); }}>← Tous les conteneurs</button>
              {(!selectedContainer.remoteId || !selectedContainer.synced) && <span className="container-pending">En attente d’envoi</span>}
            </div>
            <section className="card container-detail rise">
              <div className="container-detail-heading">
                <div><p className="eyebrow">{TRANSPORTS[selectedContainer.mode] || 'Transport'}</p><h2>{selectedContainer.numero}</h2></div>
                <span className={'container-status status-' + selectedContainer.statut}>
                  <i aria-hidden="true"/>{CONTAINER_STATUSES.find(item => item.value === selectedContainer.statut)?.label || selectedContainer.statut}
                </span>
              </div>
              <div className="container-dates">
                <span>Départ : {selectedContainer.dateDepart ? dt(selectedContainer.dateDepart) : '—'}</span>
                <span>Arrivée prévue : {selectedContainer.dateArriveePrevue ? dt(selectedContainer.dateArriveePrevue) : '—'}</span>
                <span>Arrivée réelle : {selectedContainer.dateArrivee ? dt(selectedContainer.dateArrivee) : '—'}</span>
              </div>
              {selectedContainer.notes && <p className="container-detail-notes">{selectedContainer.notes}</p>}
              <div className="container-status-actions">
                {!isStorekeeper && can('conteneur.statut') && selectedContainer.statut === 'chargement' &&
                  <button onClick={() => changeContainerStatus(selectedContainer, 'en_route')}>Signaler le départ</button>}
                {can('conteneur.statut') && selectedContainer.statut === 'en_route' &&
                  <button onClick={() => changeContainerStatus(selectedContainer, 'arrive')}>Signaler l’arrivée</button>}
                {can('conteneur.statut') && selectedContainer.statut === 'arrive' &&
                  <button onClick={() => changeContainerStatus(selectedContainer, 'decharge')}>Marquer déchargé</button>}
              </div>
            </section>

            <section className="card container-parcels-section rise">
              <div className="panel-heading"><div><p className="eyebrow">CONTENU</p><h2>Colis de ce conteneur</h2></div>
                {canManageContainers && <button onClick={() => setShowUnassignedParcels(value => !value)}>
                  {showUnassignedParcels ? 'Fermer' : '+ Ajouter un colis'}
                </button>}
              </div>
              {showUnassignedParcels && <div className="available-parcels">
                <h3>Colis non affectés</h3>
                {availableContainerParcels.length
                  ? availableContainerParcels.map(parcel => <div className="available-parcel" key={parcel.id}>
                    <span><b>{parcel.ref}</b> · {parcel.nom}<small>{TRANSPORTS[parcel.transport] || 'Voie non précisée'} · {parcel.cartons} unité(s)</small></span>
                    <button className="sec" onClick={() => assignParcel(selectedContainer, parcel)}>Ajouter</button>
                  </div>)
                  : <p>Aucun colis disponible pour ce conteneur.</p>}
              </div>}
              {selectedContainerParcels.length
                ? <div className="container-parcel-list">{selectedContainerParcels.map(parcel => <article className="container-parcel" key={parcel.id}>
                  <div className="container-parcel-heading"><div><b>{parcel.ref}</b><span>{parcel.nom}</span></div>
                    <small>{parcel.tel}</small></div>
                  {canEditParcel(parcel) ? <form className="container-parcel-form" onSubmit={event => saveContainerParcel(parcel, event)}>
                    <label>Nature de l’emballage<select name="emballage" defaultValue={parcel.emballage || ''} required>
                      <option value="" disabled>Choisir</option>
                      <option value="caisse">Caisse</option><option value="colis">Colis</option><option value="carton">Carton</option>
                    </select></label>
                    <label>Nombre d’unités<input name="cartons" type="number" min="1" step="1" defaultValue={parcel.cartons || 1} required/></label>
                    <label>Poids (kg)<input name="poidsKg" type="number" min="0" step="0.01" defaultValue={parcel.poidsKg ?? ''} required/></label>
                    <button type="submit">Enregistrer</button>
                  </form> : <p className="parcel-container-readonly">
                    {parcel.emballage ? 'Emballage : ' + parcel.emballage : 'Emballage non renseigné'} · {parcel.cartons} unité(s) · {parcel.poidsKg == null ? 'Poids non renseigné' : MEASURE.format(parcel.poidsKg) + ' kg'}
                  </p>}
                  <ParcelJournal parcel={parcel} events={d.colisEvents} users={d.users} onAddNote={addParcelNote}/>
                </article>)}</div>
                : <p className="empty">Aucun colis affecté à ce conteneur.</p>}
            </section>

            <section className="card container-events rise">
              <div className="panel-heading"><div><p className="eyebrow">SUIVI</p><h2>Journal des étapes</h2></div></div>
              <EventTimeline events={selectedContainerEvents} users={d.users}/>
            </section>
          </>}
        </>}

        {tab === 'docs' && <>
          <div className="filters rise"><label>Du<input type="date" aria-label="Date de début des documents" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })}/></label>
            <label>Au<input type="date" aria-label="Date de fin des documents" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })}/></label>
            <label>N° reçu / devis<input placeholder="Numéro" value={filters.receipt} onChange={e => setFilters({ ...filters, receipt: e.target.value })}/></label>
            <label>Client<input placeholder="Nom" value={filters.client} onChange={e => setFilters({ ...filters, client: e.target.value })}/></label>
            <label>Statut<select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">Tous</option><option>Valide</option><option>Annulé</option></select></label>
            <label>Mode de paiement<select value={filters.mode} onChange={e => setFilters({ ...filters, mode: e.target.value })}><option value="">Tous</option>{PAYMENTS.map(m => <option key={m}>{m}</option>)}</select></label>
            <label>Caissier<input placeholder="Nom du caissier" value={filters.cashier} onChange={e => setFilters({ ...filters, cashier: e.target.value })}/></label></div>
          {d.docs.length === 0 && <p className="empty rise">Aucun document. Créez un devis ou un reçu depuis un colis.</p>}
          {filteredDocs.map(x => <div className={'card colis rise' + (x.id === lastId ? ' fresh' : '')} key={x.id}>
            <div><b>{x.type === 'recu' ? 'Reçu' : 'Devis'} {x.numero}</b> · {x.nom} · {dt(x.date)}{x.annule ? <strong className="err"> · ANNULÉ</strong> : ''}<br/>
              {x.ref} · {x.type === 'recu' ? 'payé ' + fmt(x.avance) + ' FCFA · ' + (x.modePaiement || '—') : 'total ' + fmt(x.montant) + ' FCFA'} · caissier : {x.par} {x.synced ? '' : '· en attente d’envoi'}</div>
            <div className="acts"><button className="sec" onClick={() => setView(x)}>Voir / imprimer</button>
              {!x.annule && ((x.type === 'recu' && can('document.annuler')) || (x.type === 'devis' && can('devis.annuler'))) &&
                <button className="danger" onClick={() => cancelDoc(x)}>Annuler</button>}</div></div>)}
        </>}

        {tab === 'caisse' && can('cloture.lire') && <>
          {can('cloture.faire') && <form className="card grid rise" onSubmit={createClosure}><label>Date à clôturer<input type="date" value={closureDate} onChange={e => setClosureDate(e.target.value)} required/></label>
            <label>Montant compté (FCFA)<input type="number" min="0" value={counted} onChange={e => setCounted(e.target.value)} required/></label><button>Clôturer ma caisse</button></form>}
          {d.closures.filter(x => can('cloture.tout_voir') || x.caissierId === user.id).map(x => <div className={'card rise' + (printClosureId === x.id ? ' print-closure' : '')} key={x.id}>
            <h3>Caisse du {dt(x.date)} · {x.caissier}</h3><p>{x.recus} reçu(s) · attendu {fmt(x.expected)} FCFA · compté {fmt(x.counted)} FCFA · écart <b>{fmt(x.variance)} FCFA</b></p>
            <div className="payment-totals">{PAYMENTS.map(m => <span key={m}>{m} : {fmt(x.byMode?.[m] || 0)} FCFA</span>)}</div>
            <button className="sec no-print" onClick={() => { setPrintClosureId(x.id); setTimeout(() => window.print(), 50); }}>Imprimer la fiche</button></div>)}
        </>}

        {tab === 'clients' && can('client.lire') && <>
          <div className="tools rise"><input placeholder="Rechercher un client (nom ou téléphone)" aria-label="Rechercher un client" value={q} onChange={e => setQ(e.target.value)}/>
            {selectedClient && <button className="sec" onClick={() => setSelectedClient(null)}>Retour à la liste</button>}</div>
          {!selectedClient && visibleClients.filter(c => (c.nom + c.tel).toLowerCase().includes(q.toLowerCase())).map(c => {
            const parcels = d.colis.filter(x => canSeeParcel(x) && (x.clientId === c.id || x.tel === c.tel));
            return <button key={c.id} className="card client-row rise" onClick={() => setSelectedClient(c)}><b>{c.nom}</b> · {c.tel} · {parcels.length} colis · dû {fmt(parcels.reduce((s, x) => s + reste(x), 0))} FCFA</button>;
          })}
          {selectedClient && <section className="card rise"><h2>{selectedClient.nom}</h2><p>{selectedClient.tel}</p>
            {can('colis.creer') && !isStorekeeper && <button onClick={() => { setTab('colis'); setEditId(null); setOpen(true); }}>Nouveau colis</button>}
            <h3>Colis et paiements</h3>
            {d.colis.filter(x => canSeeParcel(x) && (x.clientId === selectedClient.id || x.tel === selectedClient.tel)).map(c => <div className="history-item" key={c.id}>
              <b>{c.ref}</b> · {c.statut} · reste {fmt(reste(c))} FCFA
              {d.docs.filter(x => x.type === 'recu' && x.colisId === c.id).map(x => <p key={x.id}>{dt(x.date)} · reçu {x.numero} · {fmt(x.avance)} FCFA · {x.modePaiement}{x.annule ? ' · ANNULÉ' : ''}</p>)}
            </div>)}
            <strong>Total dû : {fmt(d.colis.filter(x => canSeeParcel(x) && (x.clientId === selectedClient.id || x.tel === selectedClient.tel)).reduce((s, x) => s + reste(x), 0))} FCFA</strong>
          </section>}
          {!selectedClient && visibleClients.length === 0 && <p className="empty rise">Aucun client enregistré.</p>}
        </>}

        {tab === 'reports' && can('rapports.voir') && <section className="report-area rise">
          <div className="tools no-print"><label>Période<select value={reportPeriod} onChange={e => setReportPeriod(e.target.value)}>
            <option value="jour">Aujourd’hui</option><option value="semaine">Cette semaine</option><option value="mois">Ce mois</option></select></label>
            <button className="sec" onClick={() => window.print()}>Imprimer le rapport</button></div>
          <h2>Encaissements — {dt(dateKey(reportStart))}{reportPeriod !== 'jour' ? ' au ' + dt(dateKey(reportEnd)) : ''}</h2>
          <p>{reportReceipts.length} reçu(s) valide(s) · <b>{fmt(reportTotal)} FCFA</b></p>
          <div className="chart" role="img" aria-label="Graphique des encaissements par jour">
            {reportBuckets.map(b => <div className="chart-col" key={b.date} title={b.date + ' : ' + fmt(b.amount) + ' FCFA'}>
              <span>{b.amount ? fmt(b.amount) : ''}</span><div style={{ height: Math.max(2, Math.round(b.amount / Math.max(1, ...reportBuckets.map(x => x.amount)) * 150)) + 'px' }}/><small>{b.label}</small></div>)}
          </div>
          <h3>Exports CSV (Excel, séparateur point-virgule)</h3>
          <div className="acts no-print"><button onClick={() => exportData('colis')}>Exporter les colis</button>
            <button onClick={() => exportData('recus')}>Exporter les reçus</button>
            <button onClick={() => exportData('clotures')}>Exporter les clôtures</button>
            <button onClick={() => exportData('journal')}>Exporter le journal</button></div>
        </section>}

        {tab === 'journal' && can('journal.voir') && <>
          <div className="tools rise"><input type="search" placeholder="Filtrer par utilisateur, action ou élément" value={activityFilter} onChange={e => setActivityFilter(e.target.value)}/></div>
          {d.activity.filter(x => (x.utilisateur + x.action + x.element).toLowerCase().includes(activityFilter.toLowerCase())).map(x =>
            <div className="card rise" key={x.id}><b>{new Date(x.date).toLocaleString('fr-FR')}</b> · {x.utilisateur}<br/>{x.action} — {x.element}</div>)}
        </>}

        {tab === 'users' && can('utilisateurs.gerer') && <>
          <p className="card rise">Un compte désactivé ne peut plus se connecter ni agir ; son historique est conservé.</p>
          {user.remote && <>
            <h2>Demandes en attente</h2>
            {registrationError && <p className="card err" role="alert">Impossible d’actualiser les demandes : {registrationError}</p>}
            {pendingRegistrations.map(profile => <div className="card colis rise" key={profile.id}>
              <div><b>{profile.nom}</b> · {profile.login} · En attente de validation</div>
              <div className="acts">
                {isAdmin ? <>
                  <select aria-label={'Poste pour ' + profile.nom} value={approvalPostes[profile.id] || ''} onChange={event => setApprovalPostes(prev => ({ ...prev, [profile.id]: event.target.value }))}>
                    <option value="">Choisir un poste</option>
                    {d.postes.map(poste => <option key={poste.id} value={poste.id}>{poste.nom}</option>)}
                  </select>
                  <button onClick={() => reviewRegistration(profile, true)}>Valider</button>
                  <button className="danger" onClick={() => reviewRegistration(profile, false)}>Refuser</button>
                </> : <span>Seul l’administrateur peut traiter les demandes.</span>}
              </div>
            </div>)}
            {pendingRegistrations.length === 0 && <p className="empty rise">Aucune demande en attente.</p>}
          </>}
          <h2>Comptes</h2>
          {d.users.map(profile => {
            const draft = userEdits[profile.id] || {};
            const statusLabel = profile.status === 'pending' ? 'en attente'
              : profile.status === 'rejected' ? 'refusé'
                : profile.status === 'disabled' ? 'désactivé' : 'actif';
            return <div className="card user-admin-card rise" key={profile.id}>
              <div className="user-admin-fields">
                <label>Nom<input value={draft.nom ?? profile.nom} disabled={!isAdmin}
                  onChange={event => setUserEdits(prev => ({ ...prev, [profile.id]: { ...prev[profile.id], nom: event.target.value } }))}/></label>
                <label>Adresse e-mail<input value={profile.login} readOnly/></label>
                <label>Poste<select value={draft.posteId ?? profile.posteId ?? ''} required disabled={!isAdmin || ['pending', 'rejected'].includes(profile.status)}
                  onChange={event => setUserEdits(prev => ({ ...prev, [profile.id]: { ...prev[profile.id], posteId: event.target.value } }))}>
                  <option value="" disabled>Choisir un poste</option>{d.postes.map(poste => <option key={poste.id} value={poste.id}>{poste.nom}</option>)}
                </select></label>
              </div>
              <div className="user-admin-actions"><span>État : <b>{statusLabel}</b> · {profile.posteName || 'Aucun poste'}</span>
                {isAdmin && ['active', 'disabled'].includes(profile.status) && <button className="sec" onClick={() => saveUserChanges(profile)}>Enregistrer</button>}
                {isAdmin && profile.status === 'disabled' && <button onClick={() => toggleUserStatus(profile)}>Réactiver</button>}
                {isAdmin && profile.status === 'active' && profile.id !== user.id && <button className="danger" onClick={() => toggleUserStatus(profile)}>Désactiver</button>}
              </div>
            </div>;
          })}
          {!isAdmin && <p className="card">La modification des comptes est réservée à l’administrateur.</p>}
          {can('reglages.modifier') && <>
            <label className="card rise">Prix du CBM par défaut (FCFA)<input type="number" value={d.settings.prixCbm} onChange={e => upd(n => { n.settings.prixCbm = +e.target.value || 0; n.settingsDirty = true; })} onBlur={() => logSettingChange('prix du CBM')}/></label>
            <label className="card rise">Jours gratuits de magasinage<input type="number" min="0" value={d.settings.freeDays} onChange={e => upd(n => { n.settings.freeDays = +e.target.value || 0; n.settingsDirty = true; })} onBlur={() => logSettingChange('jours gratuits de magasinage')}/></label>
            <label className="card rise">Tarif par jour supplémentaire (FCFA)<input type="number" min="0" value={d.settings.storageRate} onChange={e => upd(n => { n.settings.storageRate = +e.target.value || 0; n.settingsDirty = true; })} onBlur={() => logSettingChange('tarif de magasinage')}/></label>
            <label className="card rise">Modèle de message WhatsApp
            <textarea rows="4" value={d.settings.whatsappTemplate} onChange={e => upd(n => { n.settings.whatsappTemplate = e.target.value; n.settingsDirty = true; })} onBlur={() => logSettingChange('modèle WhatsApp')}/>
              <small>Variables : {'{nom}'}, {'{ref}'}, {'{reste}'}, {'{jours}'}</small></label>
            <label className="card rise">Logo (PNG, JPEG ou WebP, 1 Mo maximum)
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadLogo}/>
              {d.settings.logo && <img className="settings-logo" src={d.settings.logo} alt="Aperçu du logo"/>}</label>
          </>}
        </>}
        {tab === 'postes' && can('postes.gerer') && <>
          <form className="card grid rise" onSubmit={savePoste}>
            <label>Poste à modifier<select value={selectedPosteId} onChange={event => setSelectedPosteId(event.target.value)}>
              <option value="">Créer un nouveau poste</option>
              {d.postes.map(poste => <option key={poste.id} value={poste.id}>{poste.nom}</option>)}
            </select></label>
            <label>Nom<input name="nom" key={'poste-name-' + selectedPosteId} defaultValue={d.postes.find(poste => poste.id === selectedPosteId)?.nom || ''} required/></label>
            <label>Description<input name="description" key={'poste-desc-' + selectedPosteId} defaultValue={d.postes.find(poste => poste.id === selectedPosteId)?.description || ''}/></label>
            <label>Portée{d.postes.find(poste => poste.id === selectedPosteId)?.systeme
              ? <><input value={d.postes.find(poste => poste.id === selectedPosteId)?.portee || 'tout'} readOnly/>
                <input type="hidden" name="portee" value={d.postes.find(poste => poste.id === selectedPosteId)?.portee || 'tout'}/></>
              : <select name="portee" key={'poste-scope-' + selectedPosteId} defaultValue={d.postes.find(poste => poste.id === selectedPosteId)?.portee || 'tout'}>
                <option value="tout">Toutes les activités</option><option value="maritime">Transport maritime</option>
                <option value="aerien">Transport aérien</option><option value="magasinier">Traitement des arrivées</option>
              </select>}</label>
            {posteError && <p className="err" role="alert">{posteError}</p>}
            <button type="submit">{selectedPosteId ? 'Enregistrer le poste' : 'Créer le poste'}</button>
          </form>
          {selectedPosteId && <section className="card rise">
            <div className="panel-heading"><div><p className="eyebrow">AUTORISATIONS</p><h2>Fonctions attribuées</h2></div>
              <button onClick={savePostePermissionsAction}>Enregistrer les fonctions</button></div>
            {[...new Set(d.permissions.map(permission => permission.groupe))].map(group => <fieldset className="permission-group" key={group}>
              <legend>{group}</legend>
              <div className="permission-grid">{d.permissions.filter(permission => permission.groupe === group).map(permission => {
                const selectedPoste = d.postes.find(poste => poste.id === selectedPosteId);
                const protectedPermission = permission.key === 'postes.gerer' && selectedPoste?.code !== 'admin'
                  || selectedPoste?.code === 'admin' && ['postes.gerer', 'utilisateurs.gerer'].includes(permission.key);
                return <label key={permission.key}><input type="checkbox" checked={postePermissionDraft.includes(permission.key)}
                  disabled={protectedPermission} onChange={event => setPostePermissionDraft(current =>
                    event.target.checked ? [...current, permission.key] : current.filter(key => key !== permission.key))}/>
                  {permission.libelle}</label>;
              })}</div>
            </fieldset>)}
          </section>}
          <h2>Postes enregistrés</h2>
          {d.postes.map(poste => <div className="card colis rise" key={poste.id}>
            <div><b>{poste.nom}</b>{poste.systeme ? ' · Poste système' : ''}<br/><small>{poste.description || 'Aucune description'} · Portée : {poste.portee || 'tout'}</small></div>
            {!poste.systeme && <button className="danger" onClick={() => deletePoste(poste)}>Supprimer</button>}
          </div>)}
        </>}
      </main><Footer/>
    </div>
    <Toast m={toast} done={() => setToast('')}/>
    {view && <div className="modal"><div className="bar no-print">
      <select aria-label="Format d’impression" value={ticket ? 't' : 's'} onChange={e => setTicket(e.target.value === 't')}><option value="s">Format standard</option><option value="t">Ticket 58 mm</option></select>
      <button onClick={() => printDoc(view, ticket)}>Imprimer / Enregistrer en PDF</button>
      {view.type === 'recu' && <>
        <button className="sec" onClick={connectBluetooth}>Connecter l’imprimante</button>
        <label className="test-toggle"><input type="checkbox" checked={printerTest} onChange={e => setPrinterTest(e.target.checked)}/> Mode test (afficher les octets)</label>
        <button onClick={bluetoothPrint}>Imprimer sur l’imprimante</button>
        {printerMessage && <span role="status">{printerMessage}</span>}
        {bytePreview && <details className="byte-preview"><summary>Octets ESC/POS préparés</summary><code>{bytePreview}</code></details>}
      </>}
      {!view.annule && view.type === 'recu' && can('document.annuler') && <button className="danger" onClick={() => cancelDoc(view)}>Annuler le reçu</button>}
      <button className="sec" onClick={closeView}>Fermer</button></div>
      {view.type === 'recu' ? <Recu d={view} t={ticket} logo={d.settings.logo} qrUrl={trackingUrl(view.ref)}/> :
        <Devis d={view} t={ticket} logo={d.settings.logo} qrUrl={trackingUrl(view.ref)}/>}</div>}
  </div>;
}
