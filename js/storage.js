(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const LOCAL_STORAGE_KEY = 'dnd_roguelite_skill_tree_v1';
  const SESSION_PASS_KEY = 'dnd_roguelite_dm_passphrase';
  const LOCAL_ADMIN_KEY = 'dnd_roguelite_local_admin_session';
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

  function getLocalAdminCreds() {
    const cfg = global.SKILL_TREE_CONFIG && global.SKILL_TREE_CONFIG.localAdmin;
    return {
      email: (cfg && cfg.email) || 'admin@local',
      password: (cfg && cfg.password) || 'admin',
    };
  }

  function stripUndefined(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function getNormalizedStarter() {
    const check = ST.Schema.validateAndNormalize(ST.createStarterData());
    return check.valid ? check.data : ST.createStarterData();
  }

  /**
   * Splits a unified campaign state into:
   * - definition: Admin-only tree structure, costs, descriptions, layout coordinates
   * - session: DM/Admin live session state (gold, node ranks, node visibility, history)
   */
  function splitState(fullState) {
    const clean = stripUndefined(fullState);
    const nodeLevels = {};
    const nodeVisibility = {};

    const defNodes = (clean.nodes || []).map((n) => {
      nodeLevels[n.id] = n.currentLevel || 0;
      nodeVisibility[n.id] = n.visibility || 'visible';
      return {
        id: n.id,
        name: n.name,
        icon: n.icon,
        category: n.category,
        description: n.description,
        x: n.x,
        y: n.y,
        currentLevel: 0,
        visibility: 'visible',
        prerequisites: n.prerequisites || [],
        prerequisiteMode: n.prerequisiteMode || 'all',
        exclusiveWith: n.exclusiveWith || [],
        levels: n.levels || [],
      };
    });

    return {
      definition: {
        campaignName: clean.campaignName,
        subtitle: clean.subtitle,
        currencyName: clean.currencyName,
        gridSize: clean.gridSize,
        nodes: defNodes,
      },
      session: {
        availableGold: clean.availableGold,
        spentGold: clean.spentGold,
        nodeLevels,
        nodeVisibility,
        history: clean.history || [],
      },
    };
  }

  /**
   * Merges the Admin definition doc and DM session doc back into one unified state object.
   * Backwards-compatible if sessionDoc does not exist yet.
   */
  function mergeState(defDoc, sessionDoc) {
    if (!defDoc) return getNormalizedStarter();
    const merged = stripUndefined(defDoc);

    if (sessionDoc) {
      if (typeof sessionDoc.availableGold === 'number') {
        merged.availableGold = sessionDoc.availableGold;
      }
      if (typeof sessionDoc.spentGold === 'number') {
        merged.spentGold = sessionDoc.spentGold;
      }
      if (Array.isArray(sessionDoc.history)) {
        merged.history = sessionDoc.history;
      }
      const levelsMap = sessionDoc.nodeLevels || {};
      const visMap = sessionDoc.nodeVisibility || {};
      if (Array.isArray(merged.nodes)) {
        merged.nodes = merged.nodes.map((n) => ({
          ...n,
          currentLevel:
            typeof levelsMap[n.id] === 'number' ? levelsMap[n.id] : n.currentLevel || 0,
          visibility:
            typeof visMap[n.id] === 'string' ? visMap[n.id] : n.visibility || 'visible',
        }));
      }
    }

    const check = ST.Schema.validateAndNormalize(merged);
    return check.valid ? check.data : null;
  }

  function createStorageAdapter() {
    const useFirebase = isFirebaseConfigured();
    let fb = null;
    let db = null;
    let auth = null;
    let unsubscribes = [];
    let authUnsub = null;
    let mode = useFirebase ? 'firebase' : 'local';
    let initialized = false;
    let needsRemoteSeed = false;
    let lastSessionUpdatedAt = 0;

    let cachedDefDoc = null;
    let cachedSessionDoc = null;
    let hasDefSnap = false;
    let hasSessionSnap = false;

    async function ensureFirebase() {
      if (db && auth) return;
      const [appMod, fsMod, authMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
      ]);
      fb = { appMod, fsMod, authMod };
      const existing = appMod.getApps();
      const app =
        existing.length > 0
          ? existing[0]
          : appMod.initializeApp(global.SKILL_TREE_CONFIG.firebase);
      db = fsMod.getFirestore(app);
      auth = authMod.getAuth(app);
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
      const starter = getNormalizedStarter();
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
          const campId = getCampaignId();
          const defRef = doc(db, 'campaigns', campId);
          const sessionRef = doc(db, 'campaigns', campId, 'state', 'session');

          function emitMerged() {
            if (!hasDefSnap || !hasSessionSnap) return;
            initialized = true;
            if (!cachedDefDoc) {
              needsRemoteSeed = true;
              onData(getNormalizedStarter());
              onStatus({
                mode: 'firebase',
                connected: true,
                needsRemoteSeed: true,
                label: 'Live Sync',
              });
              return;
            }
            needsRemoteSeed = false;
            const merged = mergeState(cachedDefDoc, cachedSessionDoc);
            if (merged) {
              onData(merged);
              onStatus({
                mode: 'firebase',
                connected: true,
                needsRemoteSeed: false,
                label: 'Live Sync',
              });
            } else {
              onStatus({
                mode: 'firebase',
                connected: true,
                error: 'Remote data failed validation.',
                label: 'Sync Warning',
              });
            }
          }

          const handleErr = (err) => {
            console.error('Firestore listener error:', err);
            onStatus({
              mode: 'firebase',
              connected: false,
              error: err.message || 'Firestore connection failed',
              label: 'Sync Error',
            });
          };

          const unsubDef = onSnapshot(
            defRef,
            (snap) => {
              hasDefSnap = true;
              cachedDefDoc = snap.exists() ? snap.data() : null;
              emitMerged();
            },
            handleErr
          );

          const unsubSession = onSnapshot(
            sessionRef,
            (snap) => {
              hasSessionSnap = true;
              cachedSessionDoc = snap.exists() ? snap.data() : null;
              if (
                cachedSessionDoc &&
                typeof cachedSessionDoc.updatedAt === 'number' &&
                cachedSessionDoc.updatedAt > lastSessionUpdatedAt
              ) {
                lastSessionUpdatedAt = cachedSessionDoc.updatedAt;
              }
              emitMerged();
            },
            handleErr
          );

          unsubscribes = [unsubDef, unsubSession];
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
      unsubscribes = [() => global.removeEventListener('storage', onStorage)];
    }

    // ---- DM Passphrase Auth ----
    async function verifyDmPassphrase(passphrase) {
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

    function getSavedDmPassphrase() {
      try {
        return global.sessionStorage.getItem(SESSION_PASS_KEY) || '';
      } catch (_) {
        return '';
      }
    }

    function clearSavedDmPassphrase() {
      try {
        global.sessionStorage.removeItem(SESSION_PASS_KEY);
      } catch (_) {}
    }

    // ---- Admin Email/Password Auth ----
    async function verifyAdminFirestoreGate() {
      const { doc, setDoc } = fb.fsMod;
      await setDoc(doc(db, 'secrets', 'adminCheck'), {
        checkedAt: Date.now(),
      });
    }

    async function subscribeAdminAuth(onChange) {
      if (mode === 'firebase') {
        try {
          await ensureFirebase();
          const { onAuthStateChanged, signOut } = fb.authMod;
          authUnsub = onAuthStateChanged(auth, async (user) => {
            if (!user) {
              onChange({ signedIn: false, email: '' });
              return;
            }
            try {
              await verifyAdminFirestoreGate();
              onChange({ signedIn: true, email: user.email || '' });
            } catch (err) {
              console.warn('Signed-in user is not authorized as Admin:', err);
              await signOut(auth).catch(() => {});
              onChange({ signedIn: false, email: '' });
            }
          });
          return;
        } catch (err) {
          console.error('Firebase Auth listener error:', err);
        }
      }

      // Local Mode persisted Admin session
      try {
        const savedEmail = global.localStorage.getItem(LOCAL_ADMIN_KEY);
        if (savedEmail) {
          onChange({ signedIn: true, email: savedEmail });
        } else {
          onChange({ signedIn: false, email: '' });
        }
      } catch (_) {
        onChange({ signedIn: false, email: '' });
      }
    }

    async function signInAdmin(email, password) {
      const trimmedEmail = String(email || '').trim();
      const pass = String(password || '');
      if (!trimmedEmail || !pass) {
        return { ok: false, error: 'Please enter your Admin email and password.' };
      }

      if (mode === 'firebase') {
        try {
          await ensureFirebase();
          const { signInWithEmailAndPassword, signOut } = fb.authMod;
          const cred = await signInWithEmailAndPassword(auth, trimmedEmail, pass);
          try {
            await verifyAdminFirestoreGate();
          } catch (_) {
            await signOut(auth).catch(() => {});
            return {
              ok: false,
              error:
                'This account is not authorized as Admin. Verify secrets/dm.adminEmail in Firestore.',
            };
          }
          return { ok: true, email: (cred.user && cred.user.email) || trimmedEmail };
        } catch (err) {
          const code = err && err.code ? err.code : '';
          if (
            code === 'auth/invalid-credential' ||
            code === 'auth/wrong-password' ||
            code === 'auth/user-not-found' ||
            code === 'auth/invalid-email'
          ) {
            return { ok: false, error: 'Invalid Admin email or password.' };
          }
          if (code === 'auth/too-many-requests') {
            return { ok: false, error: 'Too many failed attempts. Try again shortly.' };
          }
          return {
            ok: false,
            error: (err && err.message) || 'Admin sign-in failed.',
          };
        }
      }

      const localCreds = getLocalAdminCreds();
      if (
        trimmedEmail.toLowerCase() === localCreds.email.toLowerCase() &&
        pass === localCreds.password
      ) {
        try {
          global.localStorage.setItem(LOCAL_ADMIN_KEY, localCreds.email);
        } catch (_) {}
        return { ok: true, email: localCreds.email };
      }
      return {
        ok: false,
        error: `Invalid local Admin credentials (default in config.js: ${localCreds.email} / ${localCreds.password}).`,
      };
    }

    async function signOutAdmin() {
      if (mode === 'firebase') {
        try {
          await ensureFirebase();
          const { signOut } = fb.authMod;
          await signOut(auth);
        } catch (err) {
          console.error('Admin sign-out error:', err);
        }
        return;
      }
      try {
        global.localStorage.removeItem(LOCAL_ADMIN_KEY);
      } catch (_) {}
    }

    // ---- Scoped Saves ----
    /**
     * Saves live session state ONLY (availableGold, spentGold, nodeLevels, nodeVisibility, history).
     * Allowed for both DM (passphrase batch) and signed-in Admin.
     */
    async function saveSessionState(state, authContext) {
      const clean = stripUndefined(state);
      const { session } = splitState(clean);
      const updatedAt = Math.max(Date.now(), lastSessionUpdatedAt + 1);
      lastSessionUpdatedAt = updatedAt;

      if (mode === 'firebase') {
        await ensureFirebase();
        const { doc, setDoc, writeBatch } = fb.fsMod;
        const sessionRef = doc(db, 'campaigns', getCampaignId(), 'state', 'session');

        if (authContext && authContext.role === 'admin') {
          await setDoc(sessionRef, { ...session, updatedAt });
          return { ok: true };
        }

        const passphrase = authContext && authContext.dmPassphrase;
        const batch = writeBatch(db);
        batch.set(doc(db, 'secrets', 'auth'), {
          passphrase,
          updatedAt,
        });
        batch.set(sessionRef, { ...session, updatedAt });
        await batch.commit();
        return { ok: true };
      }

      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(clean));
      return { ok: true };
    }

    /**
     * Saves BOTH campaign definition AND session state atomically.
     * Strictly requires Admin sign-in in Firebase mode.
     */
    async function saveFullState(state, authContext) {
      if (!authContext || authContext.role !== 'admin') {
        throw new Error('Admin sign-in is required to modify campaign structure or layout.');
      }

      const clean = stripUndefined(state);
      const { definition, session } = splitState(clean);
      const updatedAt = Math.max(Date.now(), lastSessionUpdatedAt + 1);
      lastSessionUpdatedAt = updatedAt;

      if (mode === 'firebase') {
        await ensureFirebase();
        const { doc, writeBatch } = fb.fsMod;
        const campId = getCampaignId();
        const batch = writeBatch(db);
        batch.set(doc(db, 'campaigns', campId), { ...definition, updatedAt });
        batch.set(doc(db, 'campaigns', campId, 'state', 'session'), { ...session, updatedAt });
        await batch.commit();
        needsRemoteSeed = false;
        return { ok: true };
      }

      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(clean));
      return { ok: true };
    }

    function destroy() {
      unsubscribes.forEach((fn) => {
        if (typeof fn === 'function') fn();
      });
      unsubscribes = [];
      if (typeof authUnsub === 'function') {
        authUnsub();
        authUnsub = null;
      }
    }

    return {
      subscribe,
      subscribeAdminAuth,
      verifyDmPassphrase,
      getSavedDmPassphrase,
      clearSavedDmPassphrase,
      signInAdmin,
      signOutAdmin,
      saveSessionState,
      saveFullState,
      getMode: () => mode,
      isInitialized: () => initialized,
      needsSeed: () => needsRemoteSeed,
      getLocalPassphraseHint: getLocalPassphrase,
      getLocalAdminHint: getLocalAdminCreds,
      destroy,
    };
  }

  ST.createStorageAdapter = createStorageAdapter;
})(window);
