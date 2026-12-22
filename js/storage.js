(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const LOCAL_STORAGE_KEY = 'dnd_roguelite_skill_tree_v1';
  const SESSION_PASS_KEY = 'dnd_roguelite_dm_passphrase';
  const LOCAL_ADMIN_KEY = 'dnd_roguelite_local_admin_session';
  const FIREBASE_VERSION = '11.3.1';
  const VALID_VISIBILITY = new Set(['visible', 'mystery', 'hidden']);

  function isFirebaseConfigured() {
    const cfg = global.SKILL_TREE_CONFIG && global.SKILL_TREE_CONFIG.firebase;
    return Boolean(cfg && cfg.apiKey && cfg.projectId && cfg.appId);
  }

  function getCampaignId() {
    const raw = (global.SKILL_TREE_CONFIG && global.SKILL_TREE_CONFIG.campaignId) || 'main';
    return String(raw).replace(/\//g, '').trim() || 'main';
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

  function getNormalizedStarter() {
    const check = ST.Schema.validateAndNormalize(ST.createStarterData());
    return check.valid ? check.data : ST.createStarterData();
  }

  function extractDefinition(fullState) {
    return {
      campaignName: fullState.campaignName,
      subtitle: fullState.subtitle,
      currencyName: fullState.currencyName,
      gridSize: fullState.gridSize,
      nodes: (fullState.nodes || []).map((n) => ({
        id: n.id,
        name: n.name,
        icon: n.icon,
        x: n.x,
        y: n.y,
        currentLevel: 0,
        visibility: 'visible',
        revealRequirement: n.revealRequirement || '',
        prerequisites: n.prerequisites || [],
        prerequisiteMode: n.prerequisiteMode || 'all',
        exclusiveWith: n.exclusiveWith || [],
        levels: n.levels || [],
      })),
    };
  }

  function extractSession(fullState) {
    const nodeLevels = {};
    const nodeVisibility = {};
    (fullState.nodes || []).forEach((n) => {
      nodeLevels[n.id] = n.currentLevel || 0;
      nodeVisibility[n.id] = n.visibility || 'visible';
    });

    return {
      availableGold: fullState.availableGold,
      spentGold: fullState.spentGold,
      nodeLevels,
      nodeVisibility,
      history: fullState.history || [],
    };
  }

  /**
   * Merges the Admin definition doc and DM session doc back into one unified state object.
   * Clamps nodeLevels to the current levels array length so concurrent doc snapshots stay valid.
   */
  function mergeState(defDoc, sessionDoc) {
    if (!defDoc) return getNormalizedStarter();
    const merged = ST.Util.clone(defDoc);

    if (sessionDoc) {
      if (typeof sessionDoc.availableGold === 'number' && Number.isFinite(sessionDoc.availableGold)) {
        merged.availableGold = sessionDoc.availableGold;
      }
      if (typeof sessionDoc.spentGold === 'number' && Number.isFinite(sessionDoc.spentGold)) {
        merged.spentGold = sessionDoc.spentGold;
      }
      if (Array.isArray(sessionDoc.history)) {
        merged.history = sessionDoc.history;
      }
      const levelsMap = sessionDoc.nodeLevels || {};
      const visMap = sessionDoc.nodeVisibility || {};
      if (Array.isArray(merged.nodes)) {
        merged.nodes = merged.nodes.map((n) => {
          const maxLen = Array.isArray(n.levels) ? n.levels.length : 0;
          const rawLvl =
            typeof levelsMap[n.id] === 'number' && Number.isFinite(levelsMap[n.id])
              ? Math.floor(levelsMap[n.id])
              : n.currentLevel || 0;
          const rawVis = typeof visMap[n.id] === 'string' ? visMap[n.id] : n.visibility || 'visible';
          return {
            ...n,
            currentLevel: Math.max(0, Math.min(rawLvl, maxLen)),
            visibility: VALID_VISIBILITY.has(rawVis) ? rawVis : 'visible',
          };
        });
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
    let fbInitPromise = null;
    let mode = useFirebase ? 'firebase' : 'local';
    let needsRemoteSeed = false;
    let isSigningInAdmin = false;

    let cachedDefDoc = null;
    let cachedSessionDoc = null;
    let hasDefSnap = false;
    let hasSessionSnap = false;

    function ensureFirebase() {
      if (db && auth) return Promise.resolve();
      if (!fbInitPromise) {
        fbInitPromise = Promise.all([
          import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
          import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`),
          import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
        ])
          .then(([appMod, fsMod, authMod]) => {
            fb = { appMod, fsMod, authMod };
            const existing = appMod.getApps();
            const app =
              existing.length > 0
                ? existing[0]
                : appMod.initializeApp(global.SKILL_TREE_CONFIG.firebase);
            db = fsMod.getFirestore(app);
            auth = authMod.getAuth(app);
          })
          .catch((err) => {
            fbInitPromise = null;
            throw err;
          });
      }
      return fbInitPromise;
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

    async function subscribe(onData, onError) {
      if (useFirebase) {
        try {
          await ensureFirebase();
          const { doc, onSnapshot } = fb.fsMod;
          const campId = getCampaignId();
          const defRef = doc(db, 'campaigns', campId);
          const sessionRef = doc(db, 'campaigns', campId, 'state', 'session');

          function emitMerged() {
            if (!hasDefSnap || !hasSessionSnap) return;
            if (!cachedDefDoc) {
              needsRemoteSeed = true;
              onData(getNormalizedStarter());
              return;
            }
            needsRemoteSeed = false;
            const merged = mergeState(cachedDefDoc, cachedSessionDoc);
            if (merged) {
              onData(merged);
            } else if (onError) {
              onError('Remote campaign data failed schema validation.');
            }
          }

          const handleErr = (err) => {
            console.error('Firestore listener error:', err);
            if (onError) onError((err && err.message) || 'Firestore connection failed.');
          };

          onSnapshot(
            defRef,
            (snap) => {
              hasDefSnap = true;
              cachedDefDoc = snap.exists() ? snap.data() : null;
              emitMerged();
            },
            handleErr
          );

          onSnapshot(
            sessionRef,
            (snap) => {
              hasSessionSnap = true;
              cachedSessionDoc = snap.exists() ? snap.data() : null;
              emitMerged();
            },
            handleErr
          );
          return;
        } catch (err) {
          console.error('Firebase initialization failed; falling back to Local Mode.', err);
          mode = 'local';
          if (onError) onError('Firebase failed to load — running in Local Mode.');
        }
      }

      // Local Mode with cross-tab storage event sync
      onData(readLocalState());

      global.addEventListener('storage', (evt) => {
        if (evt.key === LOCAL_STORAGE_KEY && evt.newValue) {
          try {
            const parsed = JSON.parse(evt.newValue);
            const check = ST.Schema.validateAndNormalize(parsed);
            if (check.valid) onData(check.data);
          } catch (_) {}
        }
      });
    }

    // ---- DM Passphrase Auth ----
    async function verifyDmPassphrase(passphrase) {
      const candidate = String(passphrase || '');
      if (!candidate) return { ok: false, error: 'Please enter the DM passphrase.' };

      if (mode === 'firebase') {
        try {
          await ensureFirebase();
          const { doc, setDoc, serverTimestamp } = fb.fsMod;
          await setDoc(doc(db, 'secrets', 'auth'), {
            passphrase: candidate,
            campaignId: getCampaignId(),
            writtenAt: serverTimestamp(),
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
      const { doc, setDoc, serverTimestamp } = fb.fsMod;
      await setDoc(doc(db, 'secrets', 'adminCheck'), {
        checkedAt: serverTimestamp(),
      });
    }

    async function subscribeAdminAuth(onChange) {
      if (mode === 'firebase') {
        try {
          await ensureFirebase();
          const { onAuthStateChanged, signOut } = fb.authMod;
          onAuthStateChanged(auth, async (user) => {
            if (isSigningInAdmin) return;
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

      try {
        const savedEmail = global.localStorage.getItem(LOCAL_ADMIN_KEY);
        onChange(savedEmail ? { signedIn: true, email: savedEmail } : { signedIn: false, email: '' });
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
        isSigningInAdmin = true;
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
          return { ok: false, error: (err && err.message) || 'Admin sign-in failed.' };
        } finally {
          isSigningInAdmin = false;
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
          await fb.authMod.signOut(auth);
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
     * Saves live session state ONLY (gold, ranks, visibility, history).
     * Allowed for signed-in Admin OR valid atomic DM passphrase batch.
     */
    async function saveSessionState(state, authContext) {
      if (mode === 'firebase') {
        await ensureFirebase();
        const { doc, setDoc, writeBatch, serverTimestamp } = fb.fsMod;
        const campId = getCampaignId();
        const sessionRef = doc(db, 'campaigns', campId, 'state', 'session');
        const sessionData = { ...extractSession(state), writtenAt: serverTimestamp() };

        if (authContext && authContext.role === 'admin') {
          await setDoc(sessionRef, sessionData);
          return { ok: true };
        }

        const passphrase = authContext && authContext.dmPassphrase;
        if (!passphrase) {
          throw new Error('DM passphrase is missing. Please unlock DM mode again.');
        }

        const batch = writeBatch(db);
        batch.set(doc(db, 'secrets', 'auth'), {
          passphrase,
          campaignId: campId,
          writtenAt: serverTimestamp(),
        });
        batch.set(sessionRef, sessionData);
        await batch.commit();
        return { ok: true };
      }

      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
      return { ok: true };
    }

    /**
     * Saves campaign definition ONLY (structure, costs, coordinates, metadata).
     * Prevents Admin layout/text edits from overwriting concurrent DM session state.
     */
    async function saveDefinitionState(state, authContext) {
      if (!authContext || authContext.role !== 'admin') {
        throw new Error('Admin sign-in is required to modify campaign structure or layout.');
      }

      if (mode === 'firebase') {
        await ensureFirebase();
        const { doc, setDoc, serverTimestamp } = fb.fsMod;
        await setDoc(doc(db, 'campaigns', getCampaignId()), {
          ...extractDefinition(state),
          writtenAt: serverTimestamp(),
        });
        needsRemoteSeed = false;
        return { ok: true };
      }

      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
      return { ok: true };
    }

    /**
     * Saves BOTH campaign definition AND session state atomically (JSON publish, starter seed, node visibility/level edit).
     */
    async function saveFullState(state, authContext) {
      if (!authContext || authContext.role !== 'admin') {
        throw new Error('Admin sign-in is required to modify campaign structure or layout.');
      }

      if (mode === 'firebase') {
        await ensureFirebase();
        const { doc, writeBatch, serverTimestamp } = fb.fsMod;
        const campId = getCampaignId();
        const ts = serverTimestamp();
        const batch = writeBatch(db);
        batch.set(doc(db, 'campaigns', campId), { ...extractDefinition(state), writtenAt: ts });
        batch.set(doc(db, 'campaigns', campId, 'state', 'session'), {
          ...extractSession(state),
          writtenAt: ts,
        });
        await batch.commit();
        needsRemoteSeed = false;
        return { ok: true };
      }

      global.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
      return { ok: true };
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
      saveDefinitionState,
      saveFullState,
      getMode: () => mode,
      needsSeed: () => needsRemoteSeed,
      getLocalPassphraseHint: getLocalPassphrase,
      getLocalAdminHint: getLocalAdminCreds,
    };
  }

  ST.createStorageAdapter = createStorageAdapter;
})(window);
