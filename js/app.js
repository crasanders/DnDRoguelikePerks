(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function initApp() {
    const { escapeHtml, formatGold, slugify } = ST.Util;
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
    let saveQueue = Promise.resolve();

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
      return { role: getElevatedRole(), dmPassphrase };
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
      el.className = `toast ${tone ? `toast--${tone}` : ''}`.trim();
      const msgSpan = document.createElement('span');
      msgSpan.textContent = message;
      el.appendChild(msgSpan);

      let dismissed = false;
      let dismissTimer = null;
      function dismiss() {
        if (dismissed) return;
        dismissed = true;
        if (dismissTimer) global.clearTimeout(dismissTimer);
        el.classList.remove('is-visible');
        global.setTimeout(() => el.remove(), 220);
      }

      if (action && action.label && typeof action.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toast-action-btn';
        btn.textContent = action.label;
        btn.addEventListener('click', () => {
          if (dismissed) return;
          dismiss();
          action.onClick();
        });
        el.appendChild(btn);
      }

      toastContainerEl.appendChild(el);
      requestAnimationFrame(() => el.classList.add('is-visible'));
      dismissTimer = global.setTimeout(dismiss, action ? 6000 : 2800);
    }

    function syncToolbarActiveStates() {
      adminCostsBtn.classList.toggle(
        'is-active',
        Boolean(activeDrawer && activeDrawer.type === 'costs')
      );
    }

    // Visual Admin Node Editor
    const adminEditor = ST.createAdminNodeEditor(drawerEl, {
      async onSaveNode(nodeId, draftPatch) {
        if (!canEditStructure() || !state) return false;
        const res = ST.Engine.updateNode(state, nodeId, draftPatch);
        if (!res.ok) {
          showToast(res.error, 'error');
          return false;
        }
        const scope = res.sessionChanged ? 'full' : 'definition';
        return commitWithScope(scope, res.state, { toast: 'Upgrade saved' });
      },
      async onDuplicateNode(nodeId) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.duplicateNode(state, nodeId);
        if (!res.ok) {
          showToast(res.error, 'error');
          return;
        }
        activeDrawer = { type: 'node', nodeId: res.nodeId };
        const ok = await commitDefinitionState(res.state, { toast: 'Upgrade duplicated' });
        if (ok) canvas.focusNode(res.nodeId);
      },
      async onDeleteNode(nodeId) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.deleteNode(state, nodeId);
        if (!res.ok) {
          showToast(res.error, 'error');
          return;
        }
        activeDrawer = null;
        await commitDefinitionState(res.state, { toast: 'Upgrade deleted' });
      },
    });

    async function createAndEditNodeAt(x, y) {
      if (!canEditStructure() || !state) return;
      if (!adminEditor.confirmDiscardIfDirty()) return;
      const res = ST.Engine.createNode(state, { x, y });
      if (!res.ok) return;
      activeDrawer = { type: 'node', nodeId: res.nodeId };
      const ok = await commitDefinitionState(res.state, { toast: 'Added new upgrade' });
      if (ok) {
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
      },
      onNodeMove(nodeId, x, y) {
        if (!canEditStructure() || !state) return;
        const res = ST.Engine.moveNode(state, nodeId, x, y);
        if (res.ok) {
          commitDefinitionState(res.state, { silent: true });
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
      syncToolbarActiveStates();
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
        syncToolbarActiveStates();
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
        ST.Panels.renderAdminCostsDrawer(drawerEl, state, evalResult, { sortBy: costsSortMode });
      }
      drawerEl.classList.add('is-open');
      syncToolbarActiveStates();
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

      availableGoldEl.textContent = formatGold(state.availableGold, currency);
      perksCountEl.textContent = String(evalResult.stats.unlockedNodesCount);

      dmUnlockBtn.classList.toggle('hidden', isElevated);
      dmToolbarEl.classList.toggle('hidden', !isElevated);
      dmGoldBtn.classList.toggle('hidden', !sessionEdit);
      dmPreviewBanner.classList.toggle('hidden', !(isElevated && previewAsPlayer));
      dmPreviewBtn.classList.toggle('is-active', previewAsPlayer);

      roleBadgeEl.textContent = role === 'admin' ? 'Admin' : 'DM';
      roleBadgeEl.className = `role-pill ${
        role === 'admin' ? 'role-pill--admin' : 'role-pill--dm'
      }`;
      roleBadgeEl.title =
        role === 'admin' && adminEmail ? `Signed in as ${adminEmail}` : 'DM Session Mode';

      adminAddNodeBtn.classList.toggle('hidden', !structureEdit);
      adminArrangeBtn.classList.toggle('hidden', !structureEdit);
      adminCostsBtn.classList.toggle('hidden', !structureEdit);
      adminSettingsBtn.classList.toggle('hidden', !structureEdit);
      dmJsonBtn.classList.toggle('hidden', !structureEdit);

      dmLockBtn.textContent = role === 'admin' ? 'Sign Out' : 'Lock';
      dmLockBtn.title = role === 'admin' ? 'Sign out of Admin mode' : 'Lock DM mode';

      dmSeedBanner.classList.toggle('hidden', !(structureEdit && storage.needsSeed()));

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

    /**
     * Serialized optimistic state commit returning true on success, false on error.
     */
    function commitWithScope(scope, nextState, opts) {
      const prevState = state;
      state = nextState;
      renderAll();

      const run = async () => {
        try {
          const authContext = getAuthContext();
          if (scope === 'full') {
            await storage.saveFullState(nextState, authContext);
          } else if (scope === 'definition') {
            await storage.saveDefinitionState(nextState, authContext);
          } else {
            await storage.saveSessionState(nextState, authContext);
          }
          if (!opts || !opts.silent) {
            showToast((opts && opts.toast) || 'Saved and synced', 'success');
          }
          return true;
        } catch (err) {
          console.error('Failed to save campaign state:', err);
          state = prevState;
          renderAll();
          showToast(
            (err && err.message) || 'Save failed — check your permissions or Firestore rules.',
            'error'
          );
          return false;
        }
      };

      const resultPromise = saveQueue.then(run, run);
      saveQueue = resultPromise.then(() => undefined);
      return resultPromise;
    }

    function commitSessionState(nextState, opts) {
      return commitWithScope('session', nextState, opts);
    }

    function commitDefinitionState(nextState, opts) {
      return commitWithScope('definition', nextState, opts);
    }

    function commitFullState(nextState, opts) {
      return commitWithScope('full', nextState, opts);
    }

    // Drawer delegated actions
    drawerEl.addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-node]');
      if (jumpBtn) {
        const targetId = jumpBtn.getAttribute('data-jump-node');
        if (targetId && evalResult && evalResult.evaluatedMap.has(targetId)) {
          const ev = evalResult.evaluatedMap.get(targetId);
          if (!ev.isHiddenForViewer) {
            if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
            activeDrawer = { type: 'node', nodeId: targetId };
            renderDrawer();
            canvas.render(state, evalResult, {
              selectedNodeId: targetId,
              isDmView: canManageSession(),
              canDragNodes: canEditStructure(),
            });
            canvas.focusNode(targetId);
          }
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
        if (res.ok) commitSessionState(res.state, { toast: 'Upgrade unlocked!' });
        else showToast(res.error, 'error');
      } else if (action === 'undo-level' && nodeId && canManageSession()) {
        const res = ST.Engine.undoLastLevel(state, nodeId);
        if (res.ok) commitSessionState(res.state, { toast: 'Level undone and gold refunded.' });
        else showToast(res.error, 'error');
      } else if (action === 'set-visibility' && nodeId && canManageSession()) {
        const vis = actionBtn.getAttribute('data-visibility');
        const res = ST.Engine.setNodeVisibility(state, nodeId, vis);
        if (res.ok && !res.unchanged) commitSessionState(res.state, { silent: true });
      } else if (action === 'set-costs-sort') {
        const sort = actionBtn.getAttribute('data-sort');
        if (sort) {
          costsSortMode = sort;
          renderDrawer();
        }
      }
    });

    // Shared drawer toggle helper
    function toggleDrawer(type) {
      if (activeDrawer && activeDrawer.type === type) {
        closeDrawer();
        return;
      }
      if (canEditStructure() && !adminEditor.confirmDiscardIfDirty()) return;
      activeDrawer = { type };
      renderDrawer();
      if (state && evalResult) {
        canvas.render(state, evalResult, {
          selectedNodeId: null,
          isDmView: canManageSession(),
          canDragNodes: canEditStructure(),
        });
      }
    }

    document.getElementById('perks-btn').addEventListener('click', () => toggleDrawer('perks'));
    document.getElementById('history-btn').addEventListener('click', () => toggleDrawer('history'));
    adminCostsBtn.addEventListener('click', () => {
      if (canEditStructure()) toggleDrawer('costs');
    });

    adminAddNodeBtn.addEventListener('click', () => {
      const center = canvas.getViewportCenterWorld();
      createAndEditNodeAt(center.x, center.y);
    });

    adminArrangeBtn.addEventListener('click', async () => {
      if (!canEditStructure() || !state) return;
      const res = ST.Engine.autoArrangeNodes(state);
      if (!res.ok) return;
      const prevPositions = res.previousPositions;
      const ok = await commitDefinitionState(res.state, { silent: true });
      if (!ok) return;
      requestAnimationFrame(() => canvas.fitToView(true));
      showToast('Nodes auto-arranged', 'success', {
        label: 'Undo',
        async onClick() {
          if (!canEditStructure() || !state) return;
          const restored = ST.Engine.restoreNodePositions(state, prevPositions);
          if (restored.ok) {
            const restoredOk = await commitDefinitionState(restored.state, {
              toast: 'Previous layout restored',
            });
            if (restoredOk) requestAnimationFrame(() => canvas.fitToView(true));
          }
        },
      });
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

    goldPopoverEl.addEventListener('click', (e) => e.stopPropagation());

    function handleGoldDelta(sign) {
      if (!canManageSession() || !state) return;
      const raw = ST.Schema.parseStrictNumber(goldAmountInput.value);
      if (!Number.isFinite(raw) || raw <= 0) {
        showToast('Enter a positive gold amount.', 'error');
        return;
      }
      const res = ST.Engine.adjustGold(state, { mode: 'delta', amount: sign * raw });
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      goldAmountInput.value = '';
      const absDelta = Math.abs(res.delta);
      commitSessionState(res.state, {
        toast: `${res.delta >= 0 ? 'Added' : 'Removed'} ${formatGold(
          absDelta,
          state.currencyName
        )}`,
      });
    }

    document.getElementById('gold-add-btn').addEventListener('click', () => handleGoldDelta(1));
    document.getElementById('gold-sub-btn').addEventListener('click', () => handleGoldDelta(-1));

    document.getElementById('gold-set-btn').addEventListener('click', () => {
      if (!canManageSession() || !state) return;
      const res = ST.Engine.adjustGold(state, { mode: 'set', amount: goldAmountInput.value });
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      goldAmountInput.value = '';
      goldPopoverEl.classList.add('hidden');
      commitSessionState(res.state, {
        toast: `Available gold set to ${formatGold(res.state.availableGold, state.currencyName)}`,
      });
    });

    document.addEventListener('click', (e) => {
      if (!goldPopoverEl.contains(e.target) && e.target !== dmGoldBtn) {
        goldPopoverEl.classList.add('hidden');
      }
      if (!legendPopoverEl.contains(e.target) && !e.target.closest('#legend-btn')) {
        legendPopoverEl.classList.add('hidden');
      }
    });

    // Shared modal close wiring (close X, cancel button, and backdrop click)
    function bindModalClose(modalEl, closeBtnId, cancelBtnId, onClose) {
      document.getElementById(closeBtnId).addEventListener('click', onClose);
      document.getElementById(cancelBtnId).addEventListener('click', onClose);
      modalEl.addEventListener('click', (e) => {
        if (e.target === modalEl) onClose();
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

    adminSettingsBtn.addEventListener('click', openSettingsModal);
    bindModalClose(settingsModalEl, 'settings-modal-close', 'settings-modal-cancel', closeSettingsModal);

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
      if (!res.ok) {
        settingsErrorEl.textContent = res.error;
        return;
      }
      const ok = await commitDefinitionState(res.state, { toast: 'Campaign settings saved' });
      if (ok) closeSettingsModal();
    });

    // ---- DM Passphrase Modal ----
    function openDmModal() {
      dmPassError.textContent = '';
      dmPassInput.value = '';
      dmPassHint.textContent =
        storage.getMode() === 'local'
          ? `Local Mode active — default DM passphrase is "${storage.getLocalPassphraseHint()}" (configurable in config.js).`
          : 'Session controls only (unlock/undo perks, adjust gold, toggle visibility). Verified against Firestore secrets/dm.';
      dmModalEl.classList.remove('hidden');
      dmPassInput.focus();
    }

    function closeDmModal() {
      dmModalEl.classList.add('hidden');
    }

    dmUnlockBtn.addEventListener('click', openDmModal);
    bindModalClose(dmModalEl, 'dm-modal-close', 'dm-modal-cancel', closeDmModal);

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
      closeDmModal();
      adminSignInError.textContent = '';
      adminEmailInput.value = '';
      adminPassInput.value = '';
      if (storage.getMode() === 'local') {
        const hint = storage.getLocalAdminHint();
        adminSignInHint.textContent = `Local Mode active — default Admin login is ${hint.email} / ${hint.password} (configurable in config.js).`;
      } else {
        adminSignInHint.textContent =
          'Sign in with your Firebase Admin email and password to edit upgrades, JSON, and layout.';
      }
      adminModalEl.classList.remove('hidden');
      adminEmailInput.focus();
    }

    function closeAdminModal() {
      adminModalEl.classList.add('hidden');
      clearAdminHash();
    }

    bindModalClose(adminModalEl, 'admin-modal-close', 'admin-modal-cancel', closeAdminModal);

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
        wasAdmin ? 'Signed out of Admin Mode' : 'Returned to view-only Player Mode'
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
      if (!canEditStructure() || !state) return;
      commitFullState(state, { toast: 'Starter tree published to Firestore!' });
    });

    // ---- Live JSON Editor Modal (Admin only) ----
    let parsedCandidateState = null;

    function validateEditorContent() {
      let raw;
      try {
        raw = JSON.parse(jsonTextarea.value);
      } catch (err) {
        parsedCandidateState = null;
        jsonStatusEl.className = 'json-status json-status--error';
        jsonStatusEl.textContent = 'Invalid JSON syntax';
        jsonErrorsEl.innerHTML = `<div>${escapeHtml(err.message)}</div>`;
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
          .map((msg) => `<div>• ${escapeHtml(msg)}</div>`)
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

    dmJsonBtn.addEventListener('click', openJsonModal);
    bindModalClose(jsonModalEl, 'json-modal-close', 'json-modal-cancel', closeJsonModal);
    jsonTextarea.addEventListener('input', validateEditorContent);

    document.getElementById('json-format-btn').addEventListener('click', () => {
      try {
        jsonTextarea.value = JSON.stringify(JSON.parse(jsonTextarea.value), null, 2);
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
      const nameSource =
        (parsedCandidateState && parsedCandidateState.campaignName) || state.campaignName;
      a.href = url;
      a.download = `${slugify(nameSource || 'skill-tree')}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      global.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Exported JSON backup');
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
        showToast(`Loaded "${file.name}" — review and click Publish Live.`);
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
      const ok = await commitFullState(parsedCandidateState, { toast: 'Skill tree updated live!' });
      if (ok) closeJsonModal();
    });

    // ---- Boot (sequential init prevents Firebase fallback race) ----
    async function boot() {
      await storage.subscribe(
        (nextData) => {
          state = nextData;
          renderAll();
        },
        (errorMsg) => {
          showToast(errorMsg, 'error');
        }
      );

      await storage.subscribeAdminAuth((authState) => {
        isAdminSignedIn = Boolean(authState && authState.signedIn);
        adminEmail = (authState && authState.email) || '';
        renderAll();
        checkAdminHash();
      });

      const savedDm = storage.getSavedDmPassphrase();
      if (savedDm) {
        const check = await storage.verifyDmPassphrase(savedDm);
        if (check.ok) {
          isDmUnlocked = true;
          dmPassphrase = savedDm;
          renderAll();
        } else {
          storage.clearSavedDmPassphrase();
        }
      }
    }

    boot();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})(window);
