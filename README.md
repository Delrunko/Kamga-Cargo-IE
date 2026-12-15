# Kamga Cargo – Facturier (React + Vite, PWA)

## Lancer
```
npm install
npm run dev        # développement
npm run build      # production (dossier dist/, à héberger sur Cloudflare Pages ou Firebase Hosting)
```
Comptes de démo : admin/admin123 · caisse/caisse123 · agent/agent123

## Ce qui est fait
- Colis modifiables avant tout reçu, suivi client, recherche et filtres.
- Reçus et devis annulables avec motif, numéro conservé et filigrane ; les reçus annulés ne comptent plus dans les totaux.
- Encaissements par espèces, Orange Money, MTN MoMo ou virement ; clôture journalière par caissier, fiche imprimable et journal d’activité.
- Magasinage paramétrable (3 jours gratuits par défaut), remises motivées, notification WhatsApp modifiable.
- Export CSV compatible Excel (UTF-8/BOM, point-virgule), rapports jour/semaine/mois et graphiques.
- Impression classique/PDF et module BLE ESC/POS (mode test des octets). Logo personnalisable et QR de suivi du colis sur les reçus.
- Stockage local versionné et migration des données `kc_db_v1` vers le schéma courant ; connexion Supabase optionnelle pour partager les données entre utilisateurs.
- `qrcode-generator` est l’unique nouvelle dépendance, utilisée pour générer localement les QR de suivi sans service externe.
- Rôles : admin (tous les droits), secrétaire (exploitation, journal, rapports et validation; réglages et attribution admin/secrétaire réservés à l’admin), caissier, agent local (toutes les filières), agent maritime, agent aérien et magasinier (statuts et dates d’arrivée/retrait uniquement).
- PWA installable sur téléphone/PC, fonctionne hors ligne (compteur « en attente de synchro »).

### QR de suivi des reçus
Le QR ouvre la page de suivi du colis lié au reçu. En mode Supabase, cette page récupère le statut et la date d’arrivée sans connexion au compte; elle ne rend pas les coordonnées du client ni les montants publics. Exécuter `supabase/migrations/20261208_qr_suivi.sql` après les migrations principales pour activer le suivi public.

En production, le QR utilise automatiquement le domaine du site. Si les reçus sont créés depuis un serveur local ou une autre adresse, définir `VITE_PUBLIC_APP_URL` avec l’URL publique complète de l’application dans l’environnement de build (voir `.env.example`).

### Validation des formulaires
Les attributs HTML `required` ont été retirés : l’interface valide chaque saisie avant envoi, mais cette validation navigateur n’est pas une frontière de sécurité. Exécuter `supabase/migrations/20261210_form_input_validation.sql` après les migrations existantes pour faire aussi vérifier côté base les coordonnées, colis, documents, postes, conteneurs, notes et clôtures; les contraintes SQL et contrôles RPC existants restent également actifs.

## À faire ensuite (connexion à la base)
1. Créer un projet Supabase. Dans **Project Settings → API**, copier l’URL du projet et sa clé `anon`/publishable dans un fichier `.env.local` (copie de `.env.example`), puis redémarrer Vite. Activer les inscriptions e-mail et régler **Authentication → URL Configuration → Site URL** sur l’adresse du site. Ne jamais utiliser la clé `service_role` côté navigateur.
2. Dans **SQL Editor**, exécuter dans l’ordre `supabase/schema.sql`, `supabase/migrations/20261201_remote_operations.sql`, `supabase/migrations/20261201_signup_approval.sql`, `supabase/migrations/20261201_operational_roles.sql`, puis `supabase/migrations/20261202_integrity_guards.sql`. Ces migrations ajoutent l’inscription avec validation, les rôles opérationnels, les séparations de filière et les protections serveur des reçus/clôtures.
3. Créer le premier compte admin dans **Authentication → Users**, puis associer son profil dans SQL Editor, en remplaçant les valeurs :
   ```sql
   insert into public.profiles (id, email, nom, role)
   values ('UUID_DE_AUTH_USERS', 'admin@kamga-cargo.cm', 'Administrateur', 'admin')
   on conflict (id) do update
     set email = excluded.email, nom = excluded.nom, role = 'admin', status = 'active';
   ```
   Ensuite, l’inscription se fait depuis la page de connexion. Les nouveaux profils restent en attente; l’admin peut attribuer tous les rôles, la secrétaire peut valider les rôles opérationnels. Les agents maritime/aérien sont limités à leur filière; l’agent local voit les deux. Le magasinier ne peut modifier que les statuts et les dates de traitement. Aucun secret serveur n’est exposé au navigateur.
4. Lancer `npm run dev`. La connexion utilise l’adresse e-mail et le mot de passe Supabase. À la première connexion, l’application propose d’importer les données locales; les doublons de documents par numéro sont signalés et ne remplacent pas un document existant. Ensuite, le bouton **Synchroniser** pousse les changements puis recharge les données partagées. Les reçus/devis prennent un numéro via RPC avant leur création. En cas d’indisponibilité réseau, les données restent en cache local et la synchronisation peut être relancée.
5. Pour l’hébergement, définir `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` dans l’environnement de build. Ne pas publier de secrets Supabase côté client.

L’accès réseau Supabase utilise `fetch` vers Auth et PostgREST; aucune dépendance client supplémentaire n’est nécessaire. Le mode local de démonstration reste actif tant que les deux variables Vite ne sont pas configurées.

## Imprimante Bluetooth
Pour tester une imprimante, utiliser un navigateur compatible Web Bluetooth (généralement Chrome sur Android) et une imprimante BLE exposant le service FFE0/FFE1 ou 18F0 ; le mode test affiche les octets sans connexion.

Attention : les mots de passe de démo sont en clair, uniquement pour tester en local.