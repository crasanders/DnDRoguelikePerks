(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function buildDraft(state, nodeId) {
    const node = state.nodes.find((n) => n.id === nodeId);
    if (!node) return null;

    const prereqs = (node.prerequisites || [])
      .map(ST.Schema.normalizePrereq)
      .filter((p) => p && state.nodes.some((n) => n.id === p.nodeId));

    return {
      id: node.id,
      name: node.name || '',
      icon: node.icon || 'sparkles',
      x: Number(node.x || 0),
      y: Number(node.y || 0),
      visibility: node.visibility || 'visible',
      revealRequirement: node.revealRequirement || '',
      prerequisites: prereqs,
      prerequisiteMode: node.prerequisiteMode === 'any' ? 'any' : 'all',
      exclusiveWith: (node.exclusiveWith || []).filter((id) =>
        state.nodes.some((n) => n.id === id)
      ),
      levels: ST.Util.clone(node.levels || [{ cost: 100, effect: '' }]),
    };
  }

  function createAdminNodeEditor(drawerEl, callbacks) {
    const { escapeHtml, formatGold, clone } = ST.Util;

    let activeState = null;
    let activeEval = null;
    let currentNodeId = null;
    let draft = null;
    let dirty = false;
    let saving = false;
    let showValidationErrors = false;
    let errorMessage = '';
    let lastLiveX = null;
    let lastLiveY = null;

    function isDirty() {
      return Boolean(dirty && draft);
    }

    function getCurrentNodeId() {
      return currentNodeId;
    }

    function clear() {
      currentNodeId = null;
      draft = null;
      dirty = false;
      saving = false;
      showValidationErrors = false;
      errorMessage = '';
      lastLiveX = null;
      lastLiveY = null;
    }

    function confirmDiscardIfDirty() {
      if (!isDirty()) return true;
      return global.confirm('You have unsaved changes to this upgrade. Discard them?');
    }

    function validateDraft() {
      if (!draft) return 'No node loaded.';
      if (!String(draft.name || '').trim()) return 'Upgrade name is required.';
      if (!Number.isFinite(ST.Schema.parseStrictNumber(draft.x))) {
        return 'Grid X must be a valid number.';
      }
      if (!Number.isFinite(ST.Schema.parseStrictNumber(draft.y))) {
        return 'Grid Y must be a valid number.';
      }
      if (!Array.isArray(draft.levels) || draft.levels.length === 0) {
        return 'At least one level is required.';
      }
      for (let i = 0; i < draft.levels.length; i++) {
        const lvl = draft.levels[i];
        const cost = ST.Schema.parseStrictNumber(lvl.cost);
        if (!Number.isFinite(cost) || cost < 0) {
          return `Level ${i + 1} cost must be 0 or greater.`;
        }
        if (!String(lvl.effect || '').trim()) {
          return `Level ${i + 1} effect cannot be empty.`;
        }
      }
      for (let i = 0; i < draft.prerequisites.length; i++) {
        const p = draft.prerequisites[i];
        const min = ST.Schema.parseStrictNumber(p.minLevel);
        const parent = activeState && activeState.nodes.find((n) => n.id === p.nodeId);
        const maxLvl = parent ? parent.levels.length : 1;
        if (!Number.isInteger(min) || min < 1 || min > maxLvl) {
          return `Prerequisite "${parent ? parent.name : p.nodeId}" min level must be 1–${maxLvl}.`;
        }
      }
      return '';
    }

    function safeIconPreview(iconVal) {
      const trimmed = String(iconVal || '').trim();
      // Avoid firing partial-URL image requests while typing https://...
      if (/^https?:\/\//i.test(trimmed) && !ST.Icons.extractLucideSlug(trimmed)) {
        if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(trimmed)) {
          return ST.Icons.render('sparkles', 20);
        }
      }
      return ST.Icons.render(trimmed, 20);
    }

    function updateFooterState() {
      const saveBtn = drawerEl.querySelector('[data-admin-action="save-node"]');
      const discardBtn = drawerEl.querySelector('[data-admin-action="discard-node"]');
      const dirtyPill = drawerEl.querySelector('#admin-dirty-pill');
      const errEl = drawerEl.querySelector('#admin-editor-error');
      const headerNameEl = drawerEl.querySelector('#admin-header-name');
      const headerIconEl = drawerEl.querySelector('#admin-header-icon');

      const validationErr = validateDraft();
      const displayErr = errorMessage || (showValidationErrors ? validationErr : '');

      if (saveBtn) {
        saveBtn.disabled = saving || !dirty || Boolean(validationErr);
        saveBtn.textContent = saving ? 'Saving...' : 'Save Changes';
      }
      if (discardBtn) {
        discardBtn.disabled = saving || !dirty;
      }
      if (dirtyPill) {
        dirtyPill.classList.toggle('hidden', !dirty);
      }
      if (errEl) {
        errEl.textContent = displayErr;
        errEl.classList.toggle('hidden', !displayErr);
      }
      if (headerNameEl && draft) {
        headerNameEl.textContent = draft.name.trim() || 'Untitled Upgrade';
      }
      if (headerIconEl && draft) {
        headerIconEl.innerHTML = safeIconPreview(draft.icon);
      }
    }

    function renderSessionBarHtml(ev, currency) {
      const hasNext = Boolean(ev.nextLevel);
      const nextRank = ev.currentLevel + 1;
      return `
        <div class="admin-session-top">
          <span class="admin-session-label">Session Rank</span>
          <span class="admin-session-rank">${ev.currentLevel} / ${ev.maxLevel}</span>
        </div>
        <div class="admin-session-actions">
          ${
            hasNext
              ? `<button type="button" class="btn btn--sm" data-action="purchase-next" data-node-id="${escapeHtml(
                  currentNodeId
                )}" ${ev.canPurchaseNext ? '' : 'disabled'}>
                  ${ST.Icons.render('coins', 13)}
                  <span>Buy Lv ${nextRank} (${escapeHtml(formatGold(ev.nextCost, currency))})</span>
                </button>`
              : ''
          }
          ${
            ev.currentLevel > 0
              ? `<button type="button" class="btn btn--ghost btn--sm btn--danger-subtle" data-action="undo-level" data-node-id="${escapeHtml(
                  currentNodeId
                )}" title="Undo rank &amp; refund gold">
                  ${ST.Icons.render('rotate-ccw', 13)}
                  <span>Undo Lv ${ev.currentLevel}</span>
                </button>`
              : ''
          }
        </div>
      `;
    }

    function render() {
      if (!activeState || !activeEval || !draft) return;
      const ev = activeEval.evaluatedMap.get(currentNodeId);
      if (!ev) return;

      const currency = activeState.currencyName || 'gp';
      const otherNodes = activeState.nodes.filter((n) => n.id !== currentNodeId);
      const descendants = ST.Engine.getDescendantIds(activeState.nodes, currentNodeId);
      const prereqIds = new Set(draft.prerequisites.map((p) => p.nodeId));
      const exclIds = new Set(draft.exclusiveWith);

      const sessionHtml = `<div class="admin-session-bar">${renderSessionBarHtml(
        ev,
        currency
      )}</div>`;

      const visButtons = ['visible', 'mystery', 'hidden']
        .map(
          (v) =>
            `<button type="button" class="vis-btn ${
              draft.visibility === v ? 'is-active' : ''
            }" data-admin-action="set-draft-visibility" data-visibility="${v}">${
              v.charAt(0).toUpperCase() + v.slice(1)
            }</button>`
        )
        .join('');

      const levelsHtml = draft.levels
        .map((lvl, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === draft.levels.length - 1;
          const canRemove = draft.levels.length > 1;
          return `
            <div class="admin-level-card" data-level-idx="${idx}">
              <div class="admin-level-head">
                <span class="admin-level-badge">Level ${idx + 1}</span>
                <div class="admin-level-tools">
                  <button type="button" class="mini-icon-btn" data-admin-action="move-level-up" data-idx="${idx}" ${
            isFirst ? 'disabled' : ''
          } title="Move up" aria-label="Move level ${idx + 1} up">↑</button>
                  <button type="button" class="mini-icon-btn" data-admin-action="move-level-down" data-idx="${idx}" ${
            isLast ? 'disabled' : ''
          } title="Move down" aria-label="Move level ${idx + 1} down">↓</button>
                  <button type="button" class="mini-icon-btn mini-icon-btn--danger" data-admin-action="remove-level" data-idx="${idx}" ${
            canRemove ? '' : 'disabled'
          } title="Remove level" aria-label="Remove level ${idx + 1}">×</button>
                </div>
              </div>
              <div class="field-group">
                <label class="field-label" for="admin-lvl-cost-${idx}">Cost (${escapeHtml(
            currency
          )})</label>
                <input id="admin-lvl-cost-${idx}" type="number" min="0" step="1" class="field-input field-input--sm" data-level-field="cost" data-idx="${idx}" value="${escapeHtml(
            lvl.cost
          )}" />
              </div>
              <div class="field-group">
                <label class="field-label" for="admin-lvl-effect-${idx}">Effect</label>
                <textarea id="admin-lvl-effect-${idx}" rows="2" class="field-textarea" data-level-field="effect" data-idx="${idx}" placeholder="What does this level grant?">${escapeHtml(
            lvl.effect
          )}</textarea>
              </div>
            </div>
          `;
        })
        .join('');

      const prereqRowsHtml = draft.prerequisites
        .map((p, idx) => {
          const parent = activeState.nodes.find((n) => n.id === p.nodeId);
          const maxMin = parent ? parent.levels.length : 1;
          return `
            <div class="admin-rel-row">
              <span class="admin-rel-name">${escapeHtml(parent ? parent.name : p.nodeId)}</span>
              <label class="admin-min-lvl">
                <span>Min Lv</span>
                <input type="number" min="1" max="${maxMin}" step="1" class="field-input field-input--xs" data-prereq-min-idx="${idx}" value="${escapeHtml(
            p.minLevel
          )}" />
              </label>
              <button type="button" class="mini-icon-btn mini-icon-btn--danger" data-admin-action="remove-prereq" data-idx="${idx}" title="Remove prerequisite" aria-label="Remove prerequisite">×</button>
            </div>
          `;
        })
        .join('');

      // Exclude descendants (prevents cycles) and mutually exclusive nodes from parent picker
      const availParents = otherNodes.filter(
        (n) => !prereqIds.has(n.id) && !descendants.has(n.id) && !exclIds.has(n.id)
      );
      const prereqSelectHtml =
        availParents.length > 0
          ? `<select class="field-select" data-admin-select="add-prereq" aria-label="Add prerequisite node">
              <option value="">+ Add prerequisite node...</option>
              ${availParents
                .map((n) => `<option value="${escapeHtml(n.id)}">${escapeHtml(n.name)}</option>`)
                .join('')}
            </select>`
          : `<div class="admin-empty-hint">No other eligible prerequisite nodes.</div>`;

      const prereqModeHtml =
        draft.prerequisites.length >= 2
          ? `<div class="admin-inline-row">
              <span class="field-label">Match Mode</span>
              <div class="vis-segmented">
                <button type="button" class="vis-btn ${
                  draft.prerequisiteMode === 'all' ? 'is-active' : ''
                }" data-admin-action="set-prereq-mode" data-mode="all">Require ALL</button>
                <button type="button" class="vis-btn ${
                  draft.prerequisiteMode === 'any' ? 'is-active' : ''
                }" data-admin-action="set-prereq-mode" data-mode="any">Require ANY</button>
              </div>
            </div>`
          : '';

      const exclChipsHtml = draft.exclusiveWith
        .map((exId) => {
          const other = activeState.nodes.find((n) => n.id === exId);
          return `
            <span class="admin-excl-chip">
              <span>${escapeHtml(other ? other.name : exId)}</span>
              <button type="button" class="mini-chip-x" data-admin-action="remove-exclusive" data-excl-id="${escapeHtml(
                exId
              )}" aria-label="Remove exclusion">×</button>
            </span>
          `;
        })
        .join('');

      const availExcl = otherNodes.filter((n) => !exclIds.has(n.id) && !prereqIds.has(n.id));
      const exclSelectHtml =
        availExcl.length > 0
          ? `<select class="field-select" data-admin-select="add-exclusive" aria-label="Add mutually exclusive node">
              <option value="">+ Add mutually exclusive node...</option>
              ${availExcl
                .map((n) => `<option value="${escapeHtml(n.id)}">${escapeHtml(n.name)}</option>`)
                .join('')}
            </select>`
          : '';

      const validationErr = validateDraft();
      const displayErr = errorMessage || (showValidationErrors ? validationErr : '');

      drawerEl.innerHTML = `
        <div class="drawer-header">
          <div class="drawer-title-group">
            <div id="admin-header-icon" class="drawer-icon drawer-icon--${ev.status}">${safeIconPreview(
        draft.icon
      )}</div>
            <div>
              <div class="drawer-category">
                Admin Editor <span id="admin-dirty-pill" class="unsaved-pill ${
                  dirty ? '' : 'hidden'
                }">Unsaved</span>
              </div>
              <h2 id="admin-header-name" class="drawer-title">${escapeHtml(
                draft.name.trim() || 'Untitled Upgrade'
              )}</h2>
            </div>
          </div>
          <button type="button" class="icon-btn" data-action="close-drawer" aria-label="Close panel">
            ${ST.Icons.render('x', 18)}
          </button>
        </div>

        <div class="drawer-body admin-drawer-body">
          ${sessionHtml}

          <div class="admin-section">
            <div class="detail-section-label">Upgrade Details</div>
            <div class="admin-stack">
              <div class="field-group">
                <label class="field-label" for="admin-field-name">Name</label>
                <input id="admin-field-name" type="text" class="field-input field-input--sm" data-node-field="name" value="${escapeHtml(
                  draft.name
                )}" placeholder="Upgrade name" />
              </div>

              <div class="field-group">
                <div class="field-label-row">
                  <label class="field-label" for="admin-field-icon">Icon (Lucide name/URL, emoji, or image URL)</label>
                  <a href="https://lucide.dev/icons" target="_blank" rel="noopener noreferrer" class="inline-link">Browse Lucide ↗</a>
                </div>
                <input id="admin-field-icon" type="text" class="field-input field-input--sm" data-node-field="icon" value="${escapeHtml(
                  draft.icon
                )}" placeholder="circle-arrow-right, 🧪, or image URL" />
              </div>

              <div class="admin-inline-row">
                <span class="field-label">Player Visibility</span>
                <div class="vis-segmented">${visButtons}</div>
              </div>

              <div class="field-group">
                <label class="field-label" for="admin-field-reveal">Reveal Requirement (shown when Mystery)</label>
                <input id="admin-field-reveal" type="text" class="field-input field-input--sm" data-node-field="revealRequirement" value="${escapeHtml(
                  draft.revealRequirement
                )}" placeholder="e.g. Defeat the Crypt Warden" />
              </div>

              <div class="admin-grid-2">
                <div class="field-group">
                  <label class="field-label" for="admin-field-x">Grid X</label>
                  <input id="admin-field-x" type="number" step="1" class="field-input field-input--sm" data-node-field="x" value="${escapeHtml(
                    draft.x
                  )}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="admin-field-y">Grid Y</label>
                  <input id="admin-field-y" type="number" step="1" class="field-input field-input--sm" data-node-field="y" value="${escapeHtml(
                    draft.y
                  )}" />
                </div>
              </div>
            </div>
          </div>

          <div class="admin-section">
            <div class="admin-section-head">
              <div class="detail-section-label">Upgrade Levels (${draft.levels.length})</div>
              <button type="button" class="btn btn--ghost btn--sm" data-admin-action="add-level">+ Add Level</button>
            </div>
            <div class="admin-stack">${levelsHtml}</div>
          </div>

          <div class="admin-section">
            <div class="detail-section-label">Prerequisites</div>
            <div class="admin-stack">
              ${prereqRowsHtml}
              ${prereqSelectHtml}
              ${prereqModeHtml}
            </div>
          </div>

          <div class="admin-section">
            <div class="detail-section-label">Mutually Exclusive With (Permanent Fork)</div>
            <div class="admin-stack">
              ${exclChipsHtml ? `<div class="admin-excl-list">${exclChipsHtml}</div>` : ''}
              ${exclSelectHtml}
            </div>
          </div>
        </div>

        <div class="dm-action-box">
          <div id="admin-editor-error" class="admin-error-banner ${
            displayErr ? '' : 'hidden'
          }">${escapeHtml(displayErr)}</div>

          <div class="admin-save-row">
            <button type="button" class="btn btn--primary" data-admin-action="save-node" ${
              saving || !dirty || Boolean(validationErr) ? 'disabled' : ''
            }>${saving ? 'Saving...' : 'Save Changes'}</button>
            <button type="button" class="btn btn--ghost" data-admin-action="discard-node" ${
              saving || !dirty ? 'disabled' : ''
            }>Discard</button>
          </div>

          <div class="dm-override-row">
            <button type="button" class="btn btn--ghost btn--sm" data-admin-action="duplicate-node">Duplicate</button>
            <button type="button" class="btn btn--ghost btn--sm btn--danger-subtle" data-admin-action="delete-node">Delete Node</button>
          </div>
        </div>
      `;
    }

    function loadNode(state, evalResult, nodeId, opts) {
      activeState = state;
      activeEval = evalResult;
      const forceReload = Boolean(opts && opts.forceReload);
      const liveNode = state.nodes.find((n) => n.id === nodeId);
      if (!liveNode) return;

      if (currentNodeId !== nodeId || !draft || forceReload) {
        currentNodeId = nodeId;
        draft = buildDraft(state, nodeId);
        dirty = false;
        showValidationErrors = false;
        errorMessage = '';
        lastLiveX = liveNode.x;
        lastLiveY = liveNode.y;
        render();
        return;
      }

      if (!dirty) {
        draft = buildDraft(state, nodeId);
        lastLiveX = liveNode.x;
        lastLiveY = liveNode.y;
        render();
        return;
      }

      // Preserve unsaved edits; only update x/y if the live node itself actually moved (e.g. canvas drag)
      if (liveNode.x !== lastLiveX || liveNode.y !== lastLiveY) {
        lastLiveX = liveNode.x;
        lastLiveY = liveNode.y;
        draft.x = liveNode.x;
        draft.y = liveNode.y;
        const xInput = drawerEl.querySelector('[data-node-field="x"]');
        const yInput = drawerEl.querySelector('[data-node-field="y"]');
        if (xInput) xInput.value = String(draft.x);
        if (yInput) yInput.value = String(draft.y);
      }

      const ev = evalResult.evaluatedMap.get(nodeId);
      if (ev) {
        const sessionBarEl = drawerEl.querySelector('.admin-session-bar');
        if (sessionBarEl) {
          sessionBarEl.innerHTML = renderSessionBarHtml(ev, state.currencyName || 'gp');
        }
        const headerIconEl = drawerEl.querySelector('#admin-header-icon');
        if (headerIconEl) {
          headerIconEl.className = `drawer-icon drawer-icon--${ev.status}`;
        }
      }
    }

    async function saveCurrentDraft() {
      if (!draft || !dirty || saving) return false;
      showValidationErrors = true;
      const validationErr = validateDraft();
      if (validationErr) {
        errorMessage = validationErr;
        updateFooterState();
        return false;
      }

      errorMessage = '';
      saving = true;
      updateFooterState();

      let ok = false;
      try {
        if (callbacks && callbacks.onSaveNode) {
          ok = Boolean(await callbacks.onSaveNode(currentNodeId, clone(draft)));
        }
      } finally {
        saving = false;
      }

      if (ok && activeState && activeEval && currentNodeId) {
        dirty = false;
        showValidationErrors = false;
        loadNode(activeState, activeEval, currentNodeId, { forceReload: true });
      } else {
        updateFooterState();
      }
      return ok;
    }

    drawerEl.addEventListener('input', (e) => {
      if (!draft) return;

      const nodeField = e.target.getAttribute('data-node-field');
      if (nodeField) {
        if (nodeField === 'x' || nodeField === 'y') {
          draft[nodeField] = e.target.value.trim() === '' ? '' : Number(e.target.value);
        } else if (nodeField === 'icon') {
          const slug = ST.Icons.extractLucideSlug(e.target.value);
          draft.icon = slug || e.target.value;
          if (slug) e.target.value = slug;
        } else {
          draft[nodeField] = e.target.value;
        }
        dirty = true;
        showValidationErrors = true;
        errorMessage = '';
        updateFooterState();
        return;
      }

      const levelField = e.target.getAttribute('data-level-field');
      if (levelField) {
        const idx = Number(e.target.getAttribute('data-idx'));
        if (draft.levels[idx]) {
          draft.levels[idx][levelField] =
            levelField === 'cost'
              ? e.target.value.trim() === ''
                ? ''
                : Number(e.target.value)
              : e.target.value;
          dirty = true;
          showValidationErrors = true;
          errorMessage = '';
          updateFooterState();
        }
        return;
      }

      const prereqMinAttr = e.target.getAttribute('data-prereq-min-idx');
      if (prereqMinAttr !== null) {
        const idx = Number(prereqMinAttr);
        if (draft.prerequisites[idx]) {
          draft.prerequisites[idx].minLevel =
            e.target.value.trim() === '' ? '' : Number(e.target.value);
          dirty = true;
          showValidationErrors = true;
          errorMessage = '';
          updateFooterState();
        }
      }
    });

    drawerEl.addEventListener('change', (e) => {
      if (!draft) return;
      const sel = e.target.getAttribute('data-admin-select');
      if (!sel || !e.target.value) return;

      if (sel === 'add-prereq') {
        if (!draft.prerequisites.some((p) => p.nodeId === e.target.value)) {
          draft.prerequisites.push({ nodeId: e.target.value, minLevel: 1 });
          dirty = true;
          render();
        }
      } else if (sel === 'add-exclusive') {
        if (!draft.exclusiveWith.includes(e.target.value)) {
          draft.exclusiveWith.push(e.target.value);
          dirty = true;
          render();
        }
      }
    });

    drawerEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-admin-action]');
      if (!btn || !draft) return;
      const action = btn.getAttribute('data-admin-action');

      if (action === 'set-draft-visibility') {
        draft.visibility = btn.getAttribute('data-visibility') || 'visible';
        dirty = true;
        render();
      } else if (action === 'add-level') {
        const last = draft.levels[draft.levels.length - 1];
        const lastCost = last ? ST.Schema.parseStrictNumber(last.cost) : NaN;
        const nextCost = Number.isFinite(lastCost) && lastCost > 0 ? Math.round(lastCost * 2) : 100;
        draft.levels.push({ cost: nextCost, effect: '' });
        dirty = true;
        showValidationErrors = false;
        render();
        const inputs = drawerEl.querySelectorAll('[data-level-field="effect"]');
        if (inputs.length) inputs[inputs.length - 1].focus();
      } else if (action === 'remove-level') {
        const idx = Number(btn.getAttribute('data-idx'));
        if (draft.levels.length > 1 && idx >= 0 && idx < draft.levels.length) {
          draft.levels.splice(idx, 1);
          dirty = true;
          render();
        }
      } else if (action === 'move-level-up') {
        const idx = Number(btn.getAttribute('data-idx'));
        if (idx > 0) {
          const tmp = draft.levels[idx - 1];
          draft.levels[idx - 1] = draft.levels[idx];
          draft.levels[idx] = tmp;
          dirty = true;
          render();
        }
      } else if (action === 'move-level-down') {
        const idx = Number(btn.getAttribute('data-idx'));
        if (idx < draft.levels.length - 1) {
          const tmp = draft.levels[idx + 1];
          draft.levels[idx + 1] = draft.levels[idx];
          draft.levels[idx] = tmp;
          dirty = true;
          render();
        }
      } else if (action === 'remove-prereq') {
        const idx = Number(btn.getAttribute('data-idx'));
        if (idx >= 0 && idx < draft.prerequisites.length) {
          draft.prerequisites.splice(idx, 1);
          dirty = true;
          render();
        }
      } else if (action === 'set-prereq-mode') {
        draft.prerequisiteMode = btn.getAttribute('data-mode') === 'any' ? 'any' : 'all';
        dirty = true;
        render();
      } else if (action === 'remove-exclusive') {
        const exId = btn.getAttribute('data-excl-id');
        draft.exclusiveWith = draft.exclusiveWith.filter((id) => id !== exId);
        dirty = true;
        render();
      } else if (action === 'save-node') {
        saveCurrentDraft();
      } else if (action === 'discard-node') {
        draft = buildDraft(activeState, currentNodeId);
        dirty = false;
        showValidationErrors = false;
        errorMessage = '';
        render();
      } else if (action === 'duplicate-node') {
        if (!confirmDiscardIfDirty()) return;
        if (callbacks && callbacks.onDuplicateNode) {
          callbacks.onDuplicateNode(currentNodeId);
        }
      } else if (action === 'delete-node') {
        const idToDelete = currentNodeId;
        const name = draft.name || idToDelete;
        if (
          !global.confirm(
            `Delete "${name}"? Any prerequisite or exclusive links referencing it will also be removed.`
          )
        ) {
          return;
        }
        clear();
        if (callbacks && callbacks.onDeleteNode) {
          callbacks.onDeleteNode(idToDelete);
        }
      }
    });

    return {
      loadNode,
      isDirty,
      confirmDiscardIfDirty,
      getCurrentNodeId,
      clear,
    };
  }

  ST.createAdminNodeEditor = createAdminNodeEditor;
})(window);
