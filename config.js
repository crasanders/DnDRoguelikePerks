/**
 * Firebase Configuration (Optional — leave empty to run in Local Mode).
 *
 * To enable real-time cloud sync + Admin sign-in for your Roll20 party:
 * 1. Create a free Firebase project at https://console.firebase.google.com/
 * 2. Enable Cloud Firestore & Firebase Authentication (Email/Password).
 * 3. Paste your web app's firebaseConfig below.
 * 4. Deploy firestore.rules and create the `secrets/dm` document with
 *    `passphrase` (for DM session mode) and `adminEmail` (for Admin setup mode).
 * See README.md for the ~5-minute step-by-step guide.
 */
window.SKILL_TREE_CONFIG = {
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
  },
  // Firestore document ID under the `campaigns` collection (default: "main")
  campaignId: 'main',
  // Credentials used ONLY when running in Local Mode (when Firebase is not configured)
  localDmPassphrase: 'dm',
  localAdmin: {
    email: 'admin@local',
    password: 'admin',
  },
};
