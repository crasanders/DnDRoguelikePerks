(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const LOCAL_STORAGE_KEY = 'dnd_roguelite_skill_tree_v1';
  const SESSION_PASS_KEY = 'dnd_roguelite_dm_passphrase';
  const FIREBASE_VERSION = '11.3.1';

  function isFirebaseConfigured() {
    const cfg = global.SKILL_TREE_CONFIG && global.SKILL_TREE_CONFIG.firebase;
    return Boolean(cfg && cfg.apiKey && cfg.projectId && cfg.appId);
  }

  function getCampaignId() {
    return (global.SKILL_TREE_CONFIG && global.SKILL_TREE_CONFIG.campaignId) || 'main';
  }

  function getLocalPassphrase() {
    return (global.SKILL_TREE_CONFIG && global.SKILL_TREE_CONFIG.localDmPassphrase) || 'dm';
  }

  function stripUndefined(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createStorageAdapter() {
    const useFirebase = isFirebaseConfigured();
    let fb = null;
    let db = null;
    let unsubscribe = null;
    let mode = useFirebase ? 'firebase' : 'local';
    let initialized = false;
    let needsRemoteSeed = false;
    let lastUpdatedAt = 0;

    async function ensureFirebase() {
      if (db) return;
      const appMod = await import(
        `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`
      );
      const fsMod = await import(
        `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`
      );
      fb = { appMod, fsMod };
      const existing = appMod.getApps();
      const app =
        existing.length > 0
          ? existing[0]
          : appMod.initializeApp(global.SKILL_TREE_CONFIG.firebase);
      db = fsMod.getFirestore(app);
    }

    function readLocalState() {
      try {
        const raw = global.localStorage.getItem(LOCAL_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const check = ST.Schema.validateAndNormalize(parsed);
          if (check.valid) return check.data;
        }
      } catch (err) {
        console.warn('Failed to parse local skill tree state; using starter data.', err);
      }
      const starterCheck = ST.Schema.validateAndNormalize(ST.createStarterData());
      const starter = starterCheck.valid ? starterCheck.data : ST.createStarterData();
      try {
        global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(starter));
      } catch (_) {}
      return starter;
    }

    async function subscribe(onData, onStatus) {
      if (useFirebase) {
        try {
          onStatus({ mode: 'firebase', connected: false, label: 'Connecting...' });
          await ensureFirebase();
          const { doc, onSnapshot } = fb.fsMod;
          const docRef = doc(db, 'campaigns', getCampaignId());

          unsubscribe = onSnapshot(
            docRef,
            (snap) => {
              initialized = true;
              if (snap.exists()) {
                needsRemoteSeed = false;
                const rawRemote = snap.data();
                if (typeof rawRemote.updatedAt === 'number' && rawRemote.updatedAt > lastUpdatedAt) {
                  lastUpdatedAt = rawRemote.updatedAt;
                }
                const check = ST.Schema.validateAndNormalize(rawRemote);
                if (check.valid) {
                  onData(check.data);
                } else {
                  console.error('Invalid remote Firestore campaign data:', check.errors);
                  onStatus({
                    mode: 'firebase',
                    connected: true,
                    error: 'Remote data failed validation.',
                    label: 'Sync Warning',
                  });
                }
              } else {
                needsRemoteSeed = true;
                const starterCheck = ST.Schema.validateAndNormalize(ST.createStarterData());
                onData(starterCheck.valid ? starterCheck.data : ST.createStarterData());
              }
              onStatus({
                mode: 'firebase',
                connected: true,
                needsRemoteSeed,
                label: 'Live Sync',
              });
            },
            (err) => {
              console.error('Firestore listener error:', err);
              onStatus({
                mode: 'firebase',
                connected: false,
                error: err.message || 'Firestore connection failed',
                label: 'Sync Error',
              });
            }
          );
          return;
        } catch (err) {
          console.error('Firebase initialization failed; falling back to Local Mode.', err);
          mode = 'local';
          onStatus({
            mode: 'local',
            connected: true,
            error: 'Firebase load failed — running in Local Mode.',
            label: 'Local Mode',
          });
        }
      }

      // Local Mode with cross-tab storage event sync
      initialized = true;
      onData(readLocalState());
      onStatus({
        mode: 'local',
        connected: true,
        label: 'Local Mode',
      });

      const onStorage = (evt) => {
        if (evt.key === LOCAL_STORAGE_KEY && evt.newValue) {
          try {
            const parsed = JSON.parse(evt.newValue);
            const check = ST.Schema.validateAndNormalize(parsed);
            if (check.valid) onData(check.data);
          } catch (_) {}
        }
      };
      global.addEventListener('storage', onStorage);
      unsubscribe = () => global.removeEventListener('storage', onStorage);
    }

    async function verifyPassphrase(passphrase) {
      const candidate = String(passphrase || '');
      if (!candidate) return { ok: false, error: 'Please enter the DM passphrase.' };

      if (mode === 'firebase') {
        try {
          await ensureFirebase();
          const { doc, setDoc } = fb.fsMod;
          await setDoc(doc(db, 'secrets', 'auth'), {
            passphrase: candidate,
            updatedAt: Date.now(),
          });
          try {
            global.sessionStorage.setItem(SESSION_PASS_KEY, candidate);
          } catch (_) {}
          return { ok: true };
        } catch (err) {
          const code = err && err.code ? err.code : '';
          if (code === 'permission-denied') {
            return { ok: false, error: 'Incorrect DM passphrase.' };
          }
          return {
            ok: false,
            error:
              'Could not verify passphrase against Firestore. Check your firestore.rules and secrets/dm document.',
          };
        }
      }

      if (candidate === getLocalPassphrase()) {
        try {
          global.sessionStorage.setItem(SESSION_PASS_KEY, candidate);
        } catch (_) {}
        return { ok: true };
      }
      return {
        ok: false,
        error: `Incorrect local passphrase (default in config.js is "${getLocalPassphrase()}").`,
      };
    }

    function getSavedPassphrase() {
      try {
        return global.sessionStorage.getItem(SESSION_PASS_KEY) || '';
      } catch (_) {
        return '';
      }
    }

    function clearSavedPassphrase() {
      try {
        global.sessionStorage.removeItem(SESSION_PASS_KEY);
      } catch (_) {}
    }

    async function saveState(state, passphrase) {
      const clean = stripUndefined(state);
      const updatedAt = Math.max(Date.now(), lastUpdatedAt + 1);
      lastUpdatedAt = updatedAt;

      if (mode === 'firebase') {
        await ensureFirebase();
        const { doc, writeBatch } = fb.fsMod;
        const batch = writeBatch(db);
        batch.set(doc(db, 'secrets', 'auth'), {
          passphrase,
          updatedAt,
        });
        batch.set(doc(db, 'campaigns', getCampaignId()), {
          ...clean,
          updatedAt,
        });
        await batch.commit();
        needsRemoteSeed = false;
        return { ok: true };
      }

      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(clean));
      return { ok: true };
    }

    function getMode() {
      return mode;
    }

    function destroy() {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
        unsubscribe = null;
      }
    }

    return {
      subscribe,
      verifyPassphrase,
      getSavedPassphrase,
      clearSavedPassphrase,
      saveState,
      getMode,
      isInitialized: () => initialized,
      needsSeed: () => needsRemoteSeed,
      getLocalPassphraseHint: getLocalPassphrase,
      destroy,
    };
  }

  ST.createStorageAdapter = createStorageAdapter;
})(window);
