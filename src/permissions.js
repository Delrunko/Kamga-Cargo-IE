export const PERMISSION_CATALOG = [
  { key: 'tableau.voir', libelle: 'Voir le tableau de bord', groupe: 'Navigation' },
  { key: 'colis.lire', libelle: 'Consulter les colis', groupe: 'Colis' },
  { key: 'colis.creer', libelle: 'Créer un colis', groupe: 'Colis' },
  { key: 'colis.modifier', libelle: 'Modifier un colis', groupe: 'Colis' },
  { key: 'colis.statut', libelle: 'Changer le statut d’un colis', groupe: 'Colis' },
  { key: 'colis.note', libelle: 'Ajouter une note au journal d’un colis', groupe: 'Colis' },
  { key: 'devis.voir', libelle: 'Consulter les devis', groupe: 'Documents' },
  { key: 'devis.creer', libelle: 'Créer un devis', groupe: 'Documents' },
  { key: 'devis.annuler', libelle: 'Annuler un devis', groupe: 'Documents' },
  { key: 'recu.voir', libelle: 'Consulter les reçus', groupe: 'Documents' },
  { key: 'recu.creer', libelle: 'Créer un reçu', groupe: 'Documents' },
  { key: 'document.annuler', libelle: 'Annuler un reçu', groupe: 'Documents' },
  { key: 'client.lire', libelle: 'Consulter les clients', groupe: 'Clients' },
  { key: 'client.gerer', libelle: 'Gérer les clients', groupe: 'Clients' },
  { key: 'client.importer', libelle: 'Importer des clients', groupe: 'Clients' },
  { key: 'client.acces', libelle: 'Gérer les accès clients', groupe: 'Clients' },
  { key: 'conteneur.lire', libelle: 'Consulter les conteneurs', groupe: 'Conteneurs' },
  { key: 'conteneur.creer', libelle: 'Créer un conteneur', groupe: 'Conteneurs' },
  { key: 'conteneur.statut', libelle: 'Changer le statut d’un conteneur', groupe: 'Conteneurs' },
  { key: 'cloture.lire', libelle: 'Consulter les clôtures', groupe: 'Caisse' },
  { key: 'cloture.tout_voir', libelle: 'Consulter toutes les clôtures', groupe: 'Caisse' },
  { key: 'cloture.faire', libelle: 'Clôturer une caisse', groupe: 'Caisse' },
  { key: 'rapports.voir', libelle: 'Consulter les rapports', groupe: 'Rapports' },
  { key: 'journal.voir', libelle: 'Consulter le journal d’activité', groupe: 'Journal' },
  { key: 'journal.ecrire', libelle: 'Enregistrer une activité', groupe: 'Journal' },
  { key: 'reglages.modifier', libelle: 'Modifier les réglages', groupe: 'Administration' },
  { key: 'utilisateurs.gerer', libelle: 'Consulter les utilisateurs', groupe: 'Administration' },
  { key: 'postes.gerer', libelle: 'Gérer les postes et leurs fonctions', groupe: 'Administration' },
  { key: 'whatsapp.envoyer', libelle: 'Envoyer un message WhatsApp', groupe: 'Opérations' },
  { key: 'imprimante.utiliser', libelle: 'Utiliser l’imprimante de reçus', groupe: 'Opérations' }
];

const sharedParcelPermissions = [
  'colis.lire', 'colis.note', 'client.lire', 'journal.ecrire'
];

export const LOCAL_ROLE_PERMISSIONS = {
  admin: PERMISSION_CATALOG.map(permission => permission.key),
  secretaire: [
    'tableau.voir', 'colis.lire', 'colis.creer', 'colis.modifier', 'colis.statut', 'colis.note',
    'devis.voir', 'devis.creer', 'recu.voir', 'recu.creer', 'client.lire', 'client.gerer',
    'client.importer', 'client.acces',
    'conteneur.lire', 'conteneur.creer', 'conteneur.statut', 'cloture.lire', 'cloture.tout_voir',
    'cloture.faire', 'rapports.voir', 'journal.voir', 'journal.ecrire', 'utilisateurs.gerer',
    'whatsapp.envoyer', 'imprimante.utiliser'
  ],
  caissier: [
    ...sharedParcelPermissions, 'colis.creer', 'colis.modifier', 'devis.voir', 'devis.creer',
    'devis.annuler', 'recu.voir', 'recu.creer', 'client.gerer', 'cloture.lire', 'cloture.faire',
    'whatsapp.envoyer', 'imprimante.utiliser'
  ],
  agent: [
    ...sharedParcelPermissions, 'colis.creer', 'devis.voir', 'devis.creer',
    'client.gerer'
  ],
  agent_maritime: [
    ...sharedParcelPermissions, 'colis.creer', 'colis.modifier', 'devis.voir', 'devis.creer',
    'client.gerer', 'conteneur.lire', 'conteneur.creer', 'conteneur.statut'
  ],
  agent_aerien: [
    ...sharedParcelPermissions, 'colis.creer', 'colis.modifier', 'devis.voir', 'devis.creer',
    'client.gerer', 'conteneur.lire', 'conteneur.creer', 'conteneur.statut'
  ],
  magasinier: [
    ...sharedParcelPermissions, 'conteneur.lire', 'conteneur.statut'
  ]
};

export const LOCAL_ROLE_SCOPE = {
  admin: 'tout',
  secretaire: 'tout',
  caissier: 'tout',
  agent: 'tout',
  agent_maritime: 'maritime',
  agent_aerien: 'aerien',
  magasinier: 'magasinier'
};

export const LOCAL_SYSTEM_POSTES = [
  { id: 'local-post-admin', code: 'admin', nom: 'Administrateur', role: 'admin', systeme: true, portee: 'tout' },
  { id: 'local-post-secretary', code: 'secretaire', nom: 'Secrétaire', role: 'secretaire', systeme: true, portee: 'tout' },
  { id: 'local-post-cashier', code: 'caissier', nom: 'Caissier', role: 'caissier', systeme: true, portee: 'tout' },
  { id: 'local-post-agent', code: 'agent', nom: 'Agent local', role: 'agent', systeme: true, portee: 'tout' },
  { id: 'local-post-maritime', code: 'agent_maritime', nom: 'Agent maritime', role: 'agent_maritime', systeme: true, portee: 'maritime' },
  { id: 'local-post-aerial', code: 'agent_aerien', nom: 'Agent aérien', role: 'agent_aerien', systeme: true, portee: 'aerien' },
  { id: 'local-post-storekeeper', code: 'magasinier', nom: 'Magasinier', role: 'magasinier', systeme: true, portee: 'magasinier' }
];

export const localPermissionsForRole = role => LOCAL_ROLE_PERMISSIONS[role] || [];
export const localScopeForRole = role => LOCAL_ROLE_SCOPE[role] || 'tout';
export const legacyRoleForPost = poste => poste?.role || poste?.code || (poste?.portee === 'maritime'
  ? 'agent_maritime' : poste?.portee === 'aerien' ? 'agent_aerien'
    : poste?.portee === 'magasinier' ? 'magasinier' : 'agent');
