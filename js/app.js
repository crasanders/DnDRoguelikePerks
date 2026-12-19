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
    let activeDrawer = null; // null | { type: 'node', nodeId } | { type: 'perks' } | { type: 'history' }
    let didInitialFit = false;
    let isSaving = false;

    // DOM refs
    const campaignTitleEl = document.getElementById('campaign-title');
    const campaignSubtitleEl = document.getElementById('campaign-subtitle');
    const syncBadgeEl = document.getElementById('sync-badge');
    const syncLabelEl = document.getElementById('sync-label');
    const availableGoldEl = document.getElementById('available-gold');
    const spentGoldEl = document.getElementById('spent-gold');
    const perksCountEl = document.getElementById('perks-count');
    const dmGoldBtn = document.getElementById('dm-gold-btn');
    const dmUnlockBtn = document.getElementById('dm-unlock-btn');
    const dmToolbarEl = document.getElementById('dm-toolbar');
    const roleBadgeEl = document.getElementById('role-badge');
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

    // JSON Editor Modal
    const jsonModalEl = document.getElementById('json-modal');
    const jsonTextarea = document.getElementById('json-editor-textarea');
    const jsonStatusEl = document.getElementById('json-validation-status');
    const jsonErrorsEl = document.getElementById('json-validation-errors');
    const jsonPublishBtn = document.getElementById('json-publish-btn');
    const jsonFileInput = document.getElementById('json-file-input');
    const iconCheatSheetEl = document.getElementById('icon-cheatsheet');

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

    function showToast(message, tone) {
      const el = document.createElement('div');
      el.className = `toast toast--${tone || 'info'}`;
      el.textContent = message;
      toastContainerEl.appendChild(el);
      requestAnimationFrame(() => el.classList.add('is-visible'));
      global.setTimeout(() => {
        el.classList.remove('is-visible');
        global.setTimeout(() => el.remove(), 220);
      }, 2800);
    }

    // Canvas Controller
    const canvas = ST.createCanvasController(document.getElementById('canvas-viewport'), {
      onNodeSelect(nodeId) {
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
    });

    function closeDrawer() {
      activeDrawer = null;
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
        drawerEl.classList.remove('is-open');
        return;
      }

      if (activeDrawer.type === 'node') {
        const exists = state.nodes.some((n) => n.id === activeDrawer.nodeId);
        if (!exists) {
          closeDrawer();
          return;
        }
        ST.Panels.renderNodeDetailDrawer(drawerEl, state, evalResult, activeDrawer.nodeId, {
          canManageSession: canManageSession(),
          canEditStructure: canEditStructure(),
        });
      } else if (activeDrawer.type === 'perks') {
        ST.Panels.renderActivePerksDrawer(drawerEl, state, evalResult);
      } else if (activeDrawer.type === 'history') {
        ST.Panels.renderHistoryDrawer(drawerEl, state);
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
      spentGoldEl.textContent = `${state.spentGold.toLocaleString()} ${currency}`;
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
      }
    });

    // Top bar buttons
    document.getElementById('perks-btn').addEventListener('click', () => {
      if (activeDrawer && activeDrawer.type === 'perks') {
        closeDrawer();
      } else {
        activeDrawer = { type: 'perks' };
        renderAll();
      }
    });

    document.getElementById('history-btn').addEventListener('click', () => {
      if (activeDrawer && activeDrawer.type === 'history') {
        closeDrawer();
      } else {
        activeDrawer = { type: 'history' };
        renderAll();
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
    const goldNoteInput = document.getElementById('gold-custom-note');

    dmGoldBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      goldPopoverEl.classList.toggle('hidden');
      if (!goldPopoverEl.classList.contains('hidden')) {
        goldAmountInput.value = '';
        goldNoteInput.value = '';
        goldAmountInput.focus();
      }
    });

    goldPopoverEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const quickBtn = e.target.closest('[data-gold-delta]');
      if (quickBtn && canManageSession() && state) {
        const delta = Number(quickBtn.getAttribute('data-gold-delta'));
        const res = ST.Engine.adjustGold(state, {
          mode: 'delta',
          amount: delta,
          note: goldNoteInput.value,
        });
        if (res.ok) {
          goldNoteInput.value = '';
          commitSessionState(res.state, {
            toast: `Gold ${delta >= 0 ? '+' : ''}${delta.toLocaleString()} ${state.currencyName}`,
          });
        }
      }
    });

    document.getElementById('gold-add-btn').addEventListener('click', () => {
      const val = Number(goldAmountInput.value);
      if (!val || !canManageSession()) return;
      const res = ST.Engine.adjustGold(state, {
        mode: 'delta',
        amount: Math.abs(val),
        note: goldNoteInput.value,
      });
      if (res.ok) {
        goldAmountInput.value = '';
        goldNoteInput.value = '';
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
        note: goldNoteInput.value,
      });
      if (res.ok) {
        goldAmountInput.value = '';
        goldNoteInput.value = '';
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
        note: goldNoteInput.value,
      });
      if (res.ok) {
        goldAmountInput.value = '';
        goldNoteInput.value = '';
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
      goldPopoverEl.classList.add('hidden');
      closeJsonModal();
      renderAll();
      showToast(
        wasAdmin ? 'Signed out of Admin Mode' : 'Returned to view-only Player Mode',
        'info'
      );
    });

    dmPreviewBtn.addEventListener('click', () => {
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

    document.getElementById('json-icons-toggle').addEventListener('click', () => {
      iconCheatSheetEl.classList.toggle('hidden');
    });

    // Populate icon cheat sheet
    iconCheatSheetEl.innerHTML =
      `<div class="cheatsheet-title">Built-in icon keys (or use any emoji / image URL):</div>` +
      `<div class="cheatsheet-grid">` +
      ST.Icons.names
        .filter((n) => !['x', 'plus', 'minus', 'check', 'arrowUpRight'].includes(n))
        .map(
          (name) =>
            `<span class="cheatsheet-chip">${ST.Icons.render(name, 13)}<code>${name}</code></span>`
        )
        .join('') +
      `</div>`;

    jsonPublishBtn.addEventListener('click', async () => {
      if (!parsedCandidateState || !canEditStructure()) return;
      await commitFullState(parsedCandidateState, { toast: 'Skill tree updated live!' });
      closeJsonModal();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';

      if (e.key === 'Escape') {
        if (!jsonModalEl.classList.contains('hidden')) {
          closeJsonModal();
        } else if (!adminModalEl.classList.contains('hidden')) {
          closeAdminModal();
        } else if (!dmModalEl.classList.contains('hidden')) {
          closeDmModal();
        } else if (!goldPopoverEl.classList.contains('hidden')) {
          goldPopoverEl.classList.add('hidden');
        } else if (activeDrawer) {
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
        syncLabelEl.textContent = status.label || 'Connected';
        syncBadgeEl.className = `sync-badge sync-badge--${
          status.error ? 'error' : status.mode === 'firebase' ? 'live' : 'local'
        }`;
        if (status.error) {
          syncBadgeEl.title = status.error;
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
