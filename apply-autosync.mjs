// Applique à src/App.jsx les modifications de la synchronisation automatique.
// Usage (à la racine du projet) :  node apply-autosync.mjs src/App.jsx
// - Une copie de sauvegarde est créée : src/App.jsx.avant-autosync.bak
// - Si un seul endroit ne correspond pas, RIEN n'est modifié et le message dit lequel.
import fs from 'node:fs';

const target = process.argv[2] || 'src/App.jsx';
if (!fs.existsSync(target)) {
  console.error('Fichier introuvable : ' + target + '\nLancez la commande depuis la racine du projet : node apply-autosync.mjs src/App.jsx');
  process.exit(1);
}

const original = fs.readFileSync(target, 'utf8');
if (original.includes('useAutoSync')) {
  console.log('Les modifications sont déjà appliquées. Rien à faire.');
  process.exit(0);
}

const usesCrlf = original.includes('\r\n');
let text = original.replace(/\r\n/g, '\n');

function replaceOnce(label, from, to, { optional = false } = {}) {
  const count = text.split(from).length - 1;
  if (count !== 1) {
    if (optional) { console.warn('Ignorée (facultative) : ' + label); return; }
    throw new Error('Étape « ' + label + ' » : ' + count + ' occurrence(s) trouvée(s), 1 attendue.');
  }
  text = text.replace(from, () => to);
  console.log('OK : ' + label);
}

try {
  // 1. Import du module
  replaceOnce(
    'import de useAutoSync',
    "import { getFriendlyErrorMessage } from './supabase.js';",
    "import { getFriendlyErrorMessage } from './supabase.js';\nimport { useAutoSync } from './useAutoSync.js';"
  );

  // 2. Écran de connexion : message de session expirée
  replaceOnce(
    'paramètre sessionMessage de Login',
    'function Login({ users, onLogin, onSignUp, remote }) {',
    'function Login({ users, onLogin, onSignUp, remote, sessionMessage }) {'
  );
  replaceOnce(
    'message initial de Login',
    "const [l, setL] = useState(''), [p, setP] = useState(''), [err, setErr] = useState('');",
    "const [l, setL] = useState(''), [p, setP] = useState(''), [err, setErr] = useState(sessionMessage || '');"
  );

  // 3. Appel du module dans App
  replaceOnce(
    'appel de useAutoSync',
    '  const mainRef = useRef();',
    '  const mainRef = useRef();\n' +
    '  const { syncState, online, sessionMessage, setSessionMessage } = useAutoSync({\n' +
    '    d, setD, user, setUser, remoteState, setRemoteState\n' +
    '  });'
  );

  // 4. Utilisation de Login
  replaceOnce(
    'propriété sessionMessage sur Login',
    'remote={isSupabaseConfigured()} onLogin={async (login, password) => {',
    'remote={isSupabaseConfigured()} sessionMessage={sessionMessage} onLogin={async (login, password) => {'
  );
  replaceOnce(
    'effacement du message après connexion',
    '    if (!signedIn) return null;',
    "    if (!signedIn) return null;\n    setSessionMessage('');"
  );

  // 5. Suppression de la fonction synchronize (bouton manuel)
  {
    const start = text.indexOf('  const synchronize = async () => {');
    const end = text.indexOf('  const recus = d.docs.filter(');
    if (start < 0 || end < 0 || end <= start) {
      throw new Error('Étape « suppression de synchronize » : fonction introuvable.');
    }
    const block = text.slice(start, end);
    if (!block.includes('loadRemoteData(d)') || block.length > 2500) {
      throw new Error('Étape « suppression de synchronize » : le bloc trouvé ne correspond pas à la fonction attendue.');
    }
    text = text.slice(0, start) + text.slice(end);
    console.log('OK : suppression de la fonction synchronize');
  }

  // 6. Libellé d'état de la synchronisation
  replaceOnce(
    'libellé de synchronisation',
    '    + (d.settingsDirty ? 1 : 0);',
    '    + (d.settingsDirty ? 1 : 0);\n' +
    "  const syncClass = !user.remote ? 'local' : syncState === 'error' ? 'error' : syncState === 'syncing' ? 'loading' : 'connected';\n" +
    "  const syncLabel = !user.remote ? 'Mode local'\n" +
    "    : !online ? 'Hors ligne · ' + pending + ' en attente'\n" +
    "    : syncState === 'syncing' ? 'Synchronisation…'\n" +
    "    : syncState === 'error' ? 'Synchronisation en échec · ' + pending + ' en attente'\n" +
    "    : pending > 0 ? pending + ' en attente d’envoi' : 'À jour';"
  );

  // 7. En-tête : le bouton « Mettre à jour » disparaît, l'indicateur reste
  {
    const startMarker = "<span className={'remote-status '+remoteState}>";
    const endMarker = 'Mettre à jour</button>';
    const start = text.indexOf(startMarker);
    const endAt = start < 0 ? -1 : text.indexOf(endMarker, start);
    if (start < 0 || endAt < 0 || endAt - start > 900) {
      throw new Error('Étape « en-tête » : indicateur ou bouton « Mettre à jour » introuvable.');
    }
    const end = endAt + endMarker.length;
    text = text.slice(0, start)
      + '<span className={\'remote-status \' + syncClass} role="status" aria-live="polite">{syncLabel}</span>'
      + text.slice(end);
    console.log('OK : bouton « Mettre à jour » retiré, indicateur automatique ajouté');
  }

  // 8. Déconnexion : efface aussi le message de session (facultatif)
  replaceOnce(
    'message effacé à la déconnexion',
    'finally { clearSession(); setUser(null); } }}>↗</button>',
    "finally { clearSession(); setUser(null); setSessionMessage(''); } }}>↗</button>",
    { optional: true }
  );
} catch (error) {
  console.error('\nAucune modification enregistrée.\n' + error.message);
  process.exit(1);
}

const backup = target + '.avant-autosync.bak';
fs.writeFileSync(backup, original, 'utf8');
fs.writeFileSync(target, usesCrlf ? text.replace(/\n/g, '\r\n') : text, 'utf8');
console.log('\nTerminé. Sauvegarde : ' + backup);
console.log('Étape suivante : npm run build');