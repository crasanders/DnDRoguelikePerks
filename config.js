/**
 * Firebase Configuration (Optional — leave empty to run in Local Mode).
 *
 * To enable real-time cloud sync for your Roll20 party:
 * 1. Create a free Firebase project at https://console.firebase.google.com/
 * 2. Enable Cloud Firestore and paste your web app's firebaseConfig below.
 * 3. Deploy firestore.rules and create the `secrets/dm` document with your passphrase.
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
  // Passphrase used ONLY when running in Local Mode (when Firebase is not configured)
  localDmPassphrase: 'dm',
};
