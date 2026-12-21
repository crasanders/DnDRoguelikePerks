(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function initApp() {
    const storage = ST.createStorageAdapter();

    // App State
    let state = null;
    let evalResult = null;
    let isDmUnlocked = false;
    let dmPassphrase = '';
    let isAdminSignedIn = false;
    let adminEmail = '';
    let previewAsPlayer = false;
    let activeDrawer = null; // null | { type: 'node', nodeId } | { type: 'perks' } | { type: 'history' } | { type: 'costs' }
    let costsSortMode = 'cost-desc';
    let didInitialFit = false;
    let isSaving = false;

    // DOM refs
    const campaignTitleEl = document.getElementById('campaign-title');
    const campaignSubtitleEl = document.getElementById('campaign-subtitle');
    const availableGoldEl = document.getElementById('available-gold');
    const perksCountEl = document.getElementById('perks-count');
    const dmGoldBtn = document.getElementById('dm-gold-btn');
    const dmUnlockBtn = document.getElementById('dm-unlock-btn');
    const dmToolbarEl = document.getElementById('dm-toolbar');
    const roleBadgeEl = document.getElementById('role-badge');
    const adminAddNodeBtn = document.getElementById('admin-add-node-btn');
    const adminArrangeBtn = document.getElementById('admin-arrange-btn');
    const adminCostsBtn = document.getElementById('admin-costs-btn');
    const adminSettingsBtn = document.getElementById('admin-settings-btn');
    const dmJsonBtn = document.getElementById('dm-json-btn');
    const dmPreviewBtn = document.getElementById('dm-preview-btn');
    const dmLockBtn = document.getElementById('dm-lock-btn');
    const dmPreviewBanner = document.getElementById('preview-banner');
    const dmSeedBanner = document.getElementById('seed-banner');
    const drawerEl = document.getElementById('side-drawer');
    const goldPopoverEl = document.getElementById('gold-popover');
    const legendPopoverEl = document.getElementById('legend-popover');
    const toastContainerEl = document.getElementById('toast-container');

    // DM Modal
    const dmModalEl = document.getElementById('dm-modal');
    const dmPassInput = document.getElementById('dm-passphrase-input');
    const dmPassError = document.getElementById('dm-passphrase-error');
    const dmPassHint = document.getElementById('dm-passphrase-hint');
    const dmPassSubmit = document.getElementById('dm-passphrase-submit');

    // Admin Modal
    const adminModalEl = document.getElementById('admin-modal');
    const adminEmailInput = document.getElementById('admin-email-input');
    const adminPassInput = document.getElementById('admin-password-input');
    const adminSignInError = document.getElementById('admin-signin-error');
    const adminSignInHint = document.getElementById('admin-signin-hint');
    const adminSignInSubmit = document.getElementById('admin-signin-submit');

    // Campaign Settings Modal
    const settingsModalEl = document.getElementById('settings-modal');
    const settingsNameInput = document.getElementById('settings-name-input');
    const settingsSubtitleInput = document.getElementById('settings-subtitle-input');
    const settingsCurrencyInput = document.getElementById('settings-currency-input');
    const settingsGridInput = document.getElementById('settings-grid-input');
    const settingsErrorEl = document.getElementById('settings-error');

    // JSON Editor Modal
    const jsonModalEl = document.getElementById('json-modal');
    const jsonTextarea = document.getElementById('json-editor-textarea');
    const jsonStatusEl = document.getElementById('json-validation-status');
    const jsonErrorsEl = document.getElementById('json-validation-errors');
    const jsonPublishBtn = document.getElementById('json-publish-btn');
    const jsonFileInput = document.getElementById('json-file-input');

    function getElevatedRole() {
      if (isAdminSignedIn) return 'admin';
      if (isDmUnlocked) return 'dm';
      return 'player';
    }

    function canManageSession() {
      return (isAdminSignedIn || isDmUnlocked) && !previewAsPlayer;
    }

    function canEditStructure() {
      return isAdminSignedIn && !previewAsPlayer;
    }

    function getAuthContext() {
      return {
        role: getElevatedRole(),
        dmPassphrase,
        adminEmail,
      };
    }

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function clearAdminHash() {
      if (global.location.hash && global.location.hash.toLowerCase() === '#admin') {
        try {
          global.history.replaceState(
            null,
            '',
            global.location.pathname + global.location.search
          );
        } catch (_) {
          global.location.hash = '';
        }
      }
    }

    function showToast(message, tone, action) {
      const el = document.createElement('div');
      el.className = `toast toast--${tone || 'info'}`;
      const msgSpan = document.createElement('span');
      msgSpan.textContent = message;
      el.appendChild(msgSpan);

      let dismissTimer = null;
      function dismiss() {
        if (dismissTimer) clearTimeout(dismissTimer);
        el.classList.remove('is-visible');
        global.setTimeout(() => el.remove(), 220);
      }

      if (action && action.label && typeof action.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toast-action-btn';
        btn.textContent = action.label;
        btn.addEventListener('click', () => {
          action.onClick();
          dismiss();
        });
        el.appendChild(btn);
      }

      toastContainerEl.appendChild(el);
      requestAnimationFrame(() => el.classList.add('is-visible'));
      dismissTimer = global.setTimeout(dismiss, action ? 6000 : 2800);
    }

    // Visual Admin Node Editor (mounted inside side drawer when Admin edits a node)
    const adminEditor = ST.createAdminNodeEditor(drawerEl, {
      onSaveNode(nodeId, draftPatch) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.updateNode(state, nodeId, draftPatch);
        if (res.ok) {
          commitFullState(res.state, { toast: 'Upgrade saved' });
        } else {
          showToast(res.error, 'error');
        }
      },
      onDuplicateNode(nodeId) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.duplicateNode(state, nodeId);
        if (res.ok) {
          activeDrawer = { type: 'node', nodeId: res.nodeId };
          commitFullState(res.state, { toast: 'Upgrade duplicated' });
          canvas.focusNode(res.nodeId);
        } else {
          showToast(res.error, 'error');
        }
      },
      onDeleteNode(nodeId) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.deleteNode(state, nodeId);
        if (res.ok) {
          activeDrawer = null;
          commitFullState(res.state, { toast: 'Upgrade deleted' });
        } else {
          showToast(res.error, 'error');
        }
      },
    });

    function createAndEditNodeAt(x, y) {
      if (!canEditStructure() || !state) return;
      if (!adminEditor.confirmDiscardIfDirty()) return;
      const res = ST.Engine.createNode(state, { x, y });
      if (res.ok) {
        activeDrawer = { type: 'node', nodeId: res.nodeId };
        commitFullState(res.state, { toast: 'Added new upgrade' });
        requestAnimationFrame(() => {
          const nameInput = drawerEl.querySelector('[data-node-field="name"]');
          if (nameInput) {
            nameInput.focus();
            nameInput.select();
          }
        });
      }
    }

    // Canvas Controller
    const canvas = ST.createCanvasController(document.getElementById('canvas-viewport'), {
      onNodeSelect(nodeId) {
        if (
          canEditStructure() &&
          adminEditor.getCurrentNodeId() !== nodeId &&
          !adminEditor.confirmDiscardIfDirty()
        ) {
          return;
        }
        activeDrawer = { type: 'node', nodeId };
        renderDrawer();
        canvas.render(state, evalResult, {
          selectedNodeId: nodeId,
          isDmView: canManageSession(),
          canDragNodes: canEditStructure(),
        });
      },
      onBackgroundClick() {
        if (activeDrawer && activeDrawer.type === 'node') {
          if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
          closeDrawer();
        }
        goldPopoverEl.classList.add('hidden');
      },
      onNodeMove(nodeId, x, y) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.moveNode(state, nodeId, x, y);
        if (res.ok) {
          commitFullState(res.state, { silent: true });
        }
      },
      onCanvasDoubleClick(x, y) {
        createAndEditNodeAt(x, y);
      },
    });

    function closeDrawer() {
      activeDrawer = null;
      adminEditor.clear();
      drawerEl.classList.remove('is-open');
      if (state && evalResult) {
        canvas.render(state, evalResult, {
          selectedNodeId: null,
          isDmView: canManageSession(),
          canDragNodes: canEditStructure(),
        });
      }
    }

    function renderDrawer() {
      if (!activeDrawer || !state || !evalResult) {
        adminEditor.clear();
        drawerEl.classList.remove('is-open');
        return;
      }

      if (activeDrawer.type === 'node') {
        const ev = evalResult.evaluatedMap.get(activeDrawer.nodeId);
        if (!ev || ev.isHiddenForViewer) {
          closeDrawer();
          return;
        }
        if (canEditStructure()) {
          adminEditor.loadNode(state, evalResult, activeDrawer.nodeId);
        } else {
          adminEditor.clear();
          ST.Panels.renderNodeDetailDrawer(drawerEl, state, evalResult, activeDrawer.nodeId, {
            canManageSession: canManageSession(),
            canEditStructure: false,
          });
        }
      } else if (activeDrawer.type === 'perks') {
        adminEditor.clear();
        ST.Panels.renderActivePerksDrawer(drawerEl, state, evalResult);
      } else if (activeDrawer.type === 'history') {
        adminEditor.clear();
        ST.Panels.renderHistoryDrawer(drawerEl, state, evalResult);
      } else if (activeDrawer.type === 'costs') {
        if (!canEditStructure()) {
          closeDrawer();
          return;
        }
        adminEditor.clear();
        ST.Panels.renderAdminCostsDrawer(drawerEl, state, evalResult, {
          sortBy: costsSortMode,
        });
      }
      drawerEl.classList.add('is-open');
    }

    function renderAll() {
      if (!state) return;
      const role = getElevatedRole();
      const isElevated = role !== 'player';
      const sessionEdit = canManageSession();
      const structureEdit = canEditStructure();

      evalResult = ST.Engine.evaluateTree(state, { isDmView: sessionEdit });

      const currency = state.currencyName || 'gp';
      campaignTitleEl.textContent = state.campaignName || 'Party Skill Tree';
      document.title = `${state.campaignName || 'Party Skill Tree'} — Skill Tree`;
      campaignSubtitleEl.textContent = state.subtitle || '';
      campaignSubtitleEl.classList.toggle('hidden', !state.subtitle);

      availableGoldEl.textContent = `${state.availableGold.toLocaleString()} ${currency}`;
      perksCountEl.textContent = String(evalResult.stats.unlockedNodesCount);

      dmUnlockBtn.classList.toggle('hidden', isElevated);
      dmToolbarEl.classList.toggle('hidden', !isElevated);
      dmGoldBtn.classList.toggle('hidden', !sessionEdit);
      dmPreviewBanner.classList.toggle('hidden', !(isElevated && previewAsPlayer));
      dmPreviewBtn.classList.toggle('is-active', previewAsPlayer);

      if (roleBadgeEl) {
        roleBadgeEl.textContent = role === 'admin' ? 'Admin' : 'DM';
        roleBadgeEl.className = `role-pill ${
          role === 'admin' ? 'role-pill--admin' : 'role-pill--dm'
        }`;
        roleBadgeEl.title =
          role === 'admin' && adminEmail ? `Signed in as ${adminEmail}` : 'DM Session Mode';
      }

      if (adminAddNodeBtn) {
        adminAddNodeBtn.classList.toggle('hidden', !structureEdit);
      }
      if (adminArrangeBtn) {
        adminArrangeBtn.classList.toggle('hidden', !structureEdit);
      }
      if (adminCostsBtn) {
        adminCostsBtn.classList.toggle('hidden', !structureEdit);
        adminCostsBtn.classList.toggle(
          'is-active',
          Boolean(activeDrawer && activeDrawer.type === 'costs')
        );
      }
      if (adminSettingsBtn) {
        adminSettingsBtn.classList.toggle('hidden', !structureEdit);
      }
      if (dmJsonBtn) {
        dmJsonBtn.classList.toggle('hidden', !structureEdit);
      }

      if (dmLockBtn) {
        dmLockBtn.textContent = role === 'admin' ? 'Sign Out' : 'Lock';
        dmLockBtn.title = role === 'admin' ? 'Sign out of Admin mode' : 'Lock DM mode';
      }

      dmSeedBanner.classList.toggle('hidden', !(isAdminSignedIn && storage.needsSeed()));

      const selectedNodeId =
        activeDrawer && activeDrawer.type === 'node' ? activeDrawer.nodeId : null;
      canvas.render(state, evalResult, {
        selectedNodeId,
        isDmView: sessionEdit,
        canDragNodes: structureEdit,
      });

      renderDrawer();

      if (!didInitialFit) {
        didInitialFit = true;
        requestAnimationFrame(() => canvas.fitToView(false));
      }
    }

    async function commitWithScope(scope, nextState, opts) {
      if (isSaving) return;
      const prevState = state;
      state = nextState;
      renderAll();

      isSaving = true;
      try {
        const authContext = getAuthContext();
        if (scope === 'full') {
          await storage.saveFullState(nextState, authContext);
        } else {
          await storage.saveSessionState(nextState, authContext);
        }
        if (!opts || !opts.silent) {
          showToast((opts && opts.toast) || 'Saved and synced', 'success');
        }
      } catch (err) {
        console.error('Failed to save campaign state:', err);
        state = prevState;
        renderAll();
        showToast(
          (err && err.message) || 'Save failed — check your permissions or Firestore rules.',
          'error'
        );
      } finally {
        isSaving = false;
      }
    }

    function commitSessionState(nextState, opts) {
      return commitWithScope('session', nextState, opts);
    }

    function commitFullState(nextState, opts) {
      return commitWithScope('full', nextState, opts);
    }

    // Drawer delegated actions
    drawerEl.addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-node]');
      if (jumpBtn) {
        const targetId = jumpBtn.getAttribute('data-jump-node');
        if (targetId) {
          activeDrawer = { type: 'node', nodeId: targetId };
          renderAll();
          canvas.focusNode(targetId);
        }
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      const action = actionBtn.getAttribute('data-action');
      const nodeId = actionBtn.getAttribute('data-node-id');

      if (action === 'close-drawer') {
        if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
        closeDrawer();
      } else if (action === 'purchase-next' && nodeId && canManageSession()) {
        const res = ST.Engine.purchaseNextLevel(state, nodeId);
        if (res.ok) {
          commitSessionState(res.state, { toast: 'Upgrade unlocked!' });
        } else {
          showToast(res.error, 'error');
        }
      } else if (action === 'grant-free' && nodeId && canManageSession()) {
        const res = ST.Engine.purchaseNextLevel(state, nodeId, { free: true, force: true });
        if (res.ok) {
          commitSessionState(res.state, { toast: 'Free level granted!' });
        } else {
          showToast(res.error, 'error');
        }
      } else if (action === 'undo-level' && nodeId && canManageSession()) {
        const res = ST.Engine.undoLastLevel(state, nodeId, { refund: true });
        if (res.ok) {
          commitSessionState(res.state, { toast: 'Level undone and gold refunded.' });
        } else {
          showToast(res.error, 'error');
        }
      } else if (action === 'set-visibility' && nodeId && canManageSession()) {
        const vis = actionBtn.getAttribute('data-visibility');
        const res = ST.Engine.setNodeVisibility(state, nodeId, vis);
        if (res.ok) {
          commitSessionState(res.state, { silent: true });
        }
      } else if (action === 'set-costs-sort') {
        const sort = actionBtn.getAttribute('data-sort');
        if (sort) {
          costsSortMode = sort;
          renderDrawer();
        }
      }
    });

    // Top bar buttons
    document.getElementById('perks-btn').addEventListener('click', () => {
      if (activeDrawer && activeDrawer.type === 'perks') {
        closeDrawer();
      } else {
        if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
        activeDrawer = { type: 'perks' };
        renderAll();
      }
    });

    document.getElementById('history-btn').addEventListener('click', () => {
      if (activeDrawer && activeDrawer.type === 'history') {
        closeDrawer();
      } else {
        if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
        activeDrawer = { type: 'history' };
        renderAll();
      }
    });

    if (adminAddNodeBtn) {
      adminAddNodeBtn.addEventListener('click', () => {
        const center = canvas.getViewportCenterWorld();
        createAndEditNodeAt(center.x, center.y);
      });
    }

    if (adminArrangeBtn) {
      adminArrangeBtn.addEventListener('click', async () => {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.autoArrangeNodes(state);
        if (!res.ok) return;
        const prevPositions = res.previousPositions;
        await commitFullState(res.state, { silent: true });
        requestAnimationFrame(() => canvas.fitToView(true));
        showToast('Nodes auto-arranged', 'success', {
          label: 'Undo',
          onClick() {
            if (!canEditStructure() || !state) return;
            const restored = ST.Engine.restoreNodePositions(state, prevPositions);
            if (restored.ok) {
              commitFullState(restored.state, { toast: 'Previous layout restored' });
              requestAnimationFrame(() => canvas.fitToView(true));
            }
          },
        });
      });
    }

    if (adminCostsBtn) {
      adminCostsBtn.addEventListener('click', () => {
        if (!canEditStructure()) return;
        if (activeDrawer && activeDrawer.type === 'costs') {
          closeDrawer();
        } else {
          if (!adminEditor.confirmDiscardIfDirty()) return;
          activeDrawer = { type: 'costs' };
          renderAll();
        }
      });
    }

    // ---- Campaign Settings Modal (Admin only) ----
    function openSettingsModal() {
      if (!state || !canEditStructure()) return;
      settingsErrorEl.textContent = '';
      settingsNameInput.value = state.campaignName || '';
      settingsSubtitleInput.value = state.subtitle || '';
      settingsCurrencyInput.value = state.currencyName || 'gp';
      settingsGridInput.value = String(state.gridSize || 40);
      settingsModalEl.classList.remove('hidden');
      settingsNameInput.focus();
    }

    function closeSettingsModal() {
      settingsModalEl.classList.add('hidden');
    }

    if (adminSettingsBtn) {
      adminSettingsBtn.addEventListener('click', openSettingsModal);
    }
    document.getElementById('settings-modal-close').addEventListener('click', closeSettingsModal);
    document.getElementById('settings-modal-cancel').addEventListener('click', closeSettingsModal);

    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!canEditStructure() || !state) return;
      settingsErrorEl.textContent = '';
      const res = ST.Engine.updateCampaignSettings(state, {
        campaignName: settingsNameInput.value,
        subtitle: settingsSubtitleInput.value,
        currencyName: settingsCurrencyInput.value,
        gridSize: settingsGridInput.value,
      });
      if (res.ok) {
        await commitFullState(res.state, { toast: 'Campaign settings saved' });
        closeSettingsModal();
      } else {
        settingsErrorEl.textContent = res.error;
      }
    });

    // Canvas controls
    document.getElementById('zoom-in-btn').addEventListener('click', () => canvas.zoomIn());
    document.getElementById('zoom-out-btn').addEventListener('click', () => canvas.zoomOut());
    document.getElementById('fit-view-btn').addEventListener('click', () => canvas.fitToView(true));
    document.getElementById('legend-btn').addEventListener('click', () => {
      legendPopoverEl.classList.toggle('hidden');
    });

    // Gold Popover (DM & Admin)
    const goldAmountInput = document.getElementById('gold-custom-amount');

    dmGoldBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      goldPopoverEl.classList.toggle('hidden');
      if (!goldPopoverEl.classList.contains('hidden')) {
        goldAmountInput.value = '';
        goldAmountInput.focus();
      }
    });

    goldPopoverEl.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    document.getElementById('gold-add-btn').addEventListener('click', () => {
      const val = Number(goldAmountInput.value);
      if (!val || !canManageSession()) return;
      const res = ST.Engine.adjustGold(state, {
        mode: 'delta',
        amount: Math.abs(val),
      });
      if (res.ok) {
        goldAmountInput.value = '';
        commitSessionState(res.state, {
          toast: `Added ${Math.abs(val).toLocaleString()} ${state.currencyName}`,
        });
      }
    });

    document.getElementById('gold-sub-btn').addEventListener('click', () => {
      const val = Number(goldAmountInput.value);
      if (!val || !canManageSession()) return;
      const res = ST.Engine.adjustGold(state, {
        mode: 'delta',
        amount: -Math.abs(val),
      });
      if (res.ok) {
        goldAmountInput.value = '';
        commitSessionState(res.state, {
          toast: `Removed ${Math.abs(val).toLocaleString()} ${state.currencyName}`,
        });
      }
    });

    document.getElementById('gold-set-btn').addEventListener('click', () => {
      if (goldAmountInput.value === '' || !canManageSession()) return;
      const val = Number(goldAmountInput.value);
      const res = ST.Engine.adjustGold(state, {
        mode: 'set',
        amount: val,
      });
      if (res.ok) {
        goldAmountInput.value = '';
        goldPopoverEl.classList.add('hidden');
        commitSessionState(res.state, {
          toast: `Available gold set to ${val.toLocaleString()} ${state.currencyName}`,
        });
      } else {
        showToast(res.error, 'error');
      }
    });

    document.addEventListener('click', (e) => {
      if (!goldPopoverEl.contains(e.target) && e.target !== dmGoldBtn) {
        goldPopoverEl.classList.add('hidden');
      }
      if (!legendPopoverEl.contains(e.target) && !e.target.closest('#legend-btn')) {
        legendPopoverEl.classList.add('hidden');
      }
    });

    // ---- DM Passphrase Modal ----
    function openDmModal() {
      dmPassError.textContent = '';
      dmPassInput.value = '';
      if (storage.getMode() === 'local') {
        dmPassHint.textContent = `Local Mode active — default DM passphrase is "${storage.getLocalPassphraseHint()}" (configurable in config.js).`;
      } else {
        dmPassHint.textContent =
          'Session controls only (unlock/undo perks, adjust gold, toggle visibility). Verified against Firestore secrets/dm.';
      }
      dmModalEl.classList.remove('hidden');
      dmPassInput.focus();
    }

    function closeDmModal() {
      dmModalEl.classList.add('hidden');
    }

    dmUnlockBtn.addEventListener('click', openDmModal);
    document.getElementById('dm-modal-close').addEventListener('click', closeDmModal);
    document.getElementById('dm-modal-cancel').addEventListener('click', closeDmModal);

    document.getElementById('dm-passphrase-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      dmPassError.textContent = '';
      dmPassSubmit.disabled = true;
      dmPassSubmit.textContent = 'Verifying...';
      const candidate = dmPassInput.value;
      const res = await storage.verifyDmPassphrase(candidate);
      dmPassSubmit.disabled = false;
      dmPassSubmit.textContent = 'Unlock DM Mode';
      if (res.ok) {
        isDmUnlocked = true;
        dmPassphrase = candidate;
        previewAsPlayer = false;
        closeDmModal();
        renderAll();
        showToast('DM Mode unlocked', 'success');
      } else {
        dmPassError.textContent = res.error || 'Invalid passphrase.';
      }
    });

    // ---- Admin Sign-In Modal (#admin URL hash) ----
    function openAdminModal() {
      adminSignInError.textContent = '';
      adminEmailInput.value = '';
      adminPassInput.value = '';
      if (storage.getMode() === 'local') {
        const hint = storage.getLocalAdminHint();
        adminSignInHint.textContent = `Local Mode active — default Admin login is ${hint.email} / ${hint.password} (configurable in config.js).`;
      } else {
        adminSignInHint.textContent =
          'Sign in with your Firebase Admin email and password to edit JSON and arrange nodes on the grid.';
      }
      adminModalEl.classList.remove('hidden');
      adminEmailInput.focus();
    }

    function closeAdminModal() {
      adminModalEl.classList.add('hidden');
      clearAdminHash();
    }

    document.getElementById('admin-modal-close').addEventListener('click', closeAdminModal);
    document.getElementById('admin-modal-cancel').addEventListener('click', closeAdminModal);

    document.getElementById('admin-signin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      adminSignInError.textContent = '';
      adminSignInSubmit.disabled = true;
      adminSignInSubmit.textContent = 'Signing In...';
      const res = await storage.signInAdmin(adminEmailInput.value, adminPassInput.value);
      adminSignInSubmit.disabled = false;
      adminSignInSubmit.textContent = 'Sign In';
      if (res.ok) {
        isAdminSignedIn = true;
        adminEmail = res.email || adminEmailInput.value.trim();
        previewAsPlayer = false;
        closeAdminModal();
        renderAll();
        showToast('Signed in to Admin Mode', 'success');
      } else {
        adminSignInError.textContent = res.error || 'Admin sign-in failed.';
      }
    });

    function checkAdminHash() {
      if (global.location.hash && global.location.hash.toLowerCase() === '#admin') {
        if (isAdminSignedIn) {
          clearAdminHash();
          previewAsPlayer = false;
          renderAll();
        } else {
          openAdminModal();
        }
      }
    }

    global.addEventListener('hashchange', checkAdminHash);

    // ---- Lock / Sign Out & Preview ----
    dmLockBtn.addEventListener('click', async () => {
      if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
      const wasAdmin = isAdminSignedIn;
      if (wasAdmin) {
        await storage.signOutAdmin();
        isAdminSignedIn = false;
        adminEmail = '';
      }
      isDmUnlocked = false;
      dmPassphrase = '';
      previewAsPlayer = false;
      storage.clearSavedDmPassphrase();
      clearAdminHash();
      adminEditor.clear();
      goldPopoverEl.classList.add('hidden');
      closeSettingsModal();
      closeJsonModal();
      renderAll();
      showToast(
        wasAdmin ? 'Signed out of Admin Mode' : 'Returned to view-only Player Mode',
        'info'
      );
    });

    dmPreviewBtn.addEventListener('click', () => {
      if (!previewAsPlayer && !adminEditor.confirmDiscardIfDirty()) return;
      previewAsPlayer = !previewAsPlayer;
      goldPopoverEl.classList.add('hidden');
      renderAll();
    });

    document.getElementById('exit-preview-btn').addEventListener('click', () => {
      previewAsPlayer = false;
      renderAll();
    });

    document.getElementById('seed-remote-btn').addEventListener('click', () => {
      if (!isAdminSignedIn || !state) return;
      commitFullState(state, { toast: 'Starter tree published to Firestore!' });
    });

    // ---- Live JSON Editor Modal (Admin only) ----
    let parsedCandidateState = null;

    function validateEditorContent() {
      const text = jsonTextarea.value;
      let raw;
      try {
        raw = JSON.parse(text);
      } catch (err) {
        parsedCandidateState = null;
        jsonStatusEl.className = 'json-status json-status--error';
        jsonStatusEl.textContent = 'Invalid JSON syntax';
        jsonErrorsEl.innerHTML = `<div class="json-err-item">${escapeHtml(err.message)}</div>`;
        jsonErrorsEl.classList.remove('hidden');
        jsonPublishBtn.disabled = true;
        return;
      }

      const check = ST.Schema.validateAndNormalize(raw);
      if (!check.valid) {
        parsedCandidateState = null;
        jsonStatusEl.className = 'json-status json-status--error';
        jsonStatusEl.textContent = `${check.errors.length} schema error${check.errors.length > 1 ? 's' : ''}`;
        jsonErrorsEl.innerHTML = check.errors
          .map((msg) => `<div class="json-err-item">• ${escapeHtml(msg)}</div>`)
          .join('');
        jsonErrorsEl.classList.remove('hidden');
        jsonPublishBtn.disabled = true;
        return;
      }

      parsedCandidateState = check.data;
      const warnCount = (check.warnings || []).length;
      jsonStatusEl.className = 'json-status json-status--valid';
      jsonStatusEl.textContent = `Valid · ${check.data.nodes.length} nodes${
        warnCount ? ` · ${warnCount} warning${warnCount > 1 ? 's' : ''}` : ''
      }`;
      if (warnCount > 0) {
        jsonErrorsEl.innerHTML = check.warnings
          .map((msg) => `<div class="json-warn-item">⚠ ${escapeHtml(msg)}</div>`)
          .join('');
        jsonErrorsEl.classList.remove('hidden');
      } else {
        jsonErrorsEl.innerHTML = '';
        jsonErrorsEl.classList.add('hidden');
      }
      jsonPublishBtn.disabled = false;
    }

    function openJsonModal() {
      if (!state || !canEditStructure()) return;
      if (!adminEditor.confirmDiscardIfDirty()) return;
      jsonTextarea.value = ST.Schema.serializeForEditor(state);
      validateEditorContent();
      jsonModalEl.classList.remove('hidden');
      jsonTextarea.focus();
    }

    function closeJsonModal() {
      jsonModalEl.classList.add('hidden');
    }

    if (dmJsonBtn) {
      dmJsonBtn.addEventListener('click', openJsonModal);
    }
    document.getElementById('json-modal-close').addEventListener('click', closeJsonModal);
    document.getElementById('json-modal-cancel').addEventListener('click', closeJsonModal);

    jsonTextarea.addEventListener('input', validateEditorContent);

    // Support Tab key in JSON editor
    jsonTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = jsonTextarea.selectionStart;
        const end = jsonTextarea.selectionEnd;
        jsonTextarea.value =
          jsonTextarea.value.substring(0, start) + '  ' + jsonTextarea.value.substring(end);
        jsonTextarea.selectionStart = jsonTextarea.selectionEnd = start + 2;
        validateEditorContent();
      }
    });

    document.getElementById('json-format-btn').addEventListener('click', () => {
      try {
        const parsed = JSON.parse(jsonTextarea.value);
        jsonTextarea.value = JSON.stringify(parsed, null, 2);
        validateEditorContent();
      } catch (_) {
        showToast('Fix JSON syntax errors before formatting.', 'error');
      }
    });

    document.getElementById('json-export-btn').addEventListener('click', () => {
      const content = parsedCandidateState
        ? ST.Schema.serializeForEditor(parsedCandidateState)
        : jsonTextarea.value;
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = (state.campaignName || 'skill-tree')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `${slug || 'skill-tree'}-${dateStr}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported JSON backup', 'info');
    });

    document.getElementById('json-import-btn').addEventListener('click', () => {
      jsonFileInput.value = '';
      jsonFileInput.click();
    });

    jsonFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        jsonTextarea.value = String(reader.result || '');
        validateEditorContent();
        showToast(`Loaded "${file.name}" — review and click Publish Live.`, 'info');
      };
      reader.readAsText(file);
    });

    document.getElementById('json-reset-btn').addEventListener('click', () => {
      if (
        !global.confirm(
          'Load the starter D&D Roguelite tree into the editor? (Not saved until you click Publish Live.)'
        )
      ) {
        return;
      }
      jsonTextarea.value = ST.Schema.serializeForEditor(ST.createStarterData());
      validateEditorContent();
    });

    jsonPublishBtn.addEventListener('click', async () => {
      if (!parsedCandidateState || !canEditStructure()) return;
      await commitFullState(parsedCandidateState, { toast: 'Skill tree updated live!' });
      closeJsonModal();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (canEditStructure() && activeDrawer && activeDrawer.type === 'node') {
          e.preventDefault();
          if (adminEditor.isDirty()) {
            adminEditor.saveCurrentDraft();
          }
          return;
        }
      }

      const tag = document.activeElement && document.activeElement.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (!jsonModalEl.classList.contains('hidden')) {
          closeJsonModal();
        } else if (!settingsModalEl.classList.contains('hidden')) {
          closeSettingsModal();
        } else if (!adminModalEl.classList.contains('hidden')) {
          closeAdminModal();
        } else if (!dmModalEl.classList.contains('hidden')) {
          closeDmModal();
        } else if (!goldPopoverEl.classList.contains('hidden')) {
          goldPopoverEl.classList.add('hidden');
        } else if (activeDrawer) {
          if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
          closeDrawer();
        }
        return;
      }

      if (isTyping) return;
      if (e.key === 'f' || e.key === 'F') {
        canvas.fitToView(true);
      } else if (e.key === '=' || e.key === '+') {
        canvas.zoomIn();
      } else if (e.key === '-') {
        canvas.zoomOut();
      }
    });

    // Restore DM passphrase session if previously unlocked in this tab
    async function restoreDmSession() {
      const saved = storage.getSavedDmPassphrase();
      if (!saved) return;
      const check = await storage.verifyDmPassphrase(saved);
      if (check.ok) {
        isDmUnlocked = true;
        dmPassphrase = saved;
        renderAll();
      } else {
        storage.clearSavedDmPassphrase();
      }
    }

    // Start live campaign subscription
    storage.subscribe(
      (nextData) => {
        state = nextData;
        renderAll();
      },
      (status) => {
        if (status && status.error) {
          console.warn('Sync status:', status.error);
        }
        renderAll();
      }
    );

    // Subscribe to persisted Admin Auth state, then check #admin hash
    storage.subscribeAdminAuth((authState) => {
      isAdminSignedIn = Boolean(authState && authState.signedIn);
      adminEmail = (authState && authState.email) || '';
      renderAll();
      checkAdminHash();
    });

    restoreDmSession();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})(window);
