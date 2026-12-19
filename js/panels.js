(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatGold(amount, currency) {
    return `${Number(amount || 0).toLocaleString()} ${currency || 'gp'}`;
  }

  function formatTimestamp(iso) {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch (_) {
      return '';
    }
  }

  function statusBadgeInfo(ev) {
    if (ev.isMysteryForViewer) return { label: 'Mystery', cls: 'pill--muted' };
    switch (ev.status) {
      case 'maxed':
        return { label: 'Maxed', cls: 'pill--emerald' };
      case 'partial':
        return { label: `Rank ${ev.currentLevel} / ${ev.maxLevel}`, cls: 'pill--sky' };
      case 'affordable':
        return { label: 'Available to Unlock', cls: 'pill--amber' };
      case 'available':
        return { label: 'Unlocked · Need Gold', cls: 'pill--slate' };
      case 'excluded':
        return { label: 'Locked Out', cls: 'pill--rose' };
      default:
        return { label: 'Locked', cls: 'pill--muted' };
    }
  }

  function renderNodeDetailDrawer(container, state, evalResult, nodeId, options) {
    const canManageSession = Boolean(options && options.canManageSession);
    const canEditStructure = Boolean(options && options.canEditStructure);
    const ev = evalResult.evaluatedMap.get(nodeId);
    if (!ev) {
      container.innerHTML = '';
      return;
    }

    const node = ev.node;
    const currency = state.currencyName || 'gp';
    const isMystery = ev.isMysteryForViewer;
    const badge = statusBadgeInfo(ev);

    const headerIcon = isMystery
      ? ST.Icons.render('help', 22)
      : ST.Icons.render(node.icon, 22);
    const headerTitle = isMystery ? 'Unknown Upgrade' : node.name;

    // Prerequisites block
    let prereqHtml = '';
    const validPrereqs = (ev.prereqDetails || []).filter(
      (p) => p && p.nodeId && Number.isFinite(p.minLevel) && p.minLevel >= 1
    );
    if (validPrereqs.length > 0) {
      const modeLabel =
        validPrereqs.length > 1
          ? node.prerequisiteMode === 'any'
            ? 'Requires ANY of'
            : 'Requires ALL of'
          : 'Requires';

      const chips = validPrereqs
        .map((p) => {
          const parentEval = evalResult.evaluatedMap.get(p.nodeId);
          const parentName =
            parentEval && parentEval.isMysteryForViewer ? 'Unknown Upgrade' : p.parentName;
          const icon = p.met ? ST.Icons.render('check', 13) : ST.Icons.render('lock', 13);
          return `
            <button type="button" class="rel-chip ${p.met ? 'is-met' : 'is-unmet'}" data-jump-node="${escapeHtml(
              p.nodeId
            )}">
              ${icon}
              <span>${escapeHtml(parentName)}</span>
              <span class="rel-chip-lvl">Lv ${p.parentLevel}/${p.minLevel}</span>
            </button>
          `;
        })
        .join('');

      prereqHtml = `
        <div class="detail-section">
          <div class="detail-section-label">${modeLabel}</div>
          <div class="rel-chip-list">${chips}</div>
        </div>
      `;
    }

    // Mutually exclusive block
    let exclHtml = '';
    if (!isMystery && ev.exclusiveIds.length > 0) {
      const chips = ev.exclusiveIds
        .map((otherId) => {
          const otherEv = evalResult.evaluatedMap.get(otherId);
          if (!otherEv || otherEv.isHiddenForViewer) return '';
          const otherName = otherEv.isMysteryForViewer ? 'Unknown Upgrade' : otherEv.node.name;
          const picked = otherEv.currentLevel > 0;
          return `
            <button type="button" class="rel-chip rel-chip--exclusive ${
              picked ? 'is-blocking' : ''
            }" data-jump-node="${escapeHtml(otherId)}">
              ${ST.Icons.render('ban', 13)}
              <span>${escapeHtml(otherName)}</span>
              ${picked ? '<span class="rel-chip-lvl">Chosen</span>' : ''}
            </button>
          `;
        })
        .filter(Boolean)
        .join('');

      if (chips) {
        exclHtml = `
          <div class="detail-section">
            <div class="detail-section-label">Mutually Exclusive With (Permanent)</div>
            <div class="rel-chip-list">${chips}</div>
          </div>
        `;
      }
    }

    // Levels list
    let levelsHtml = '';
    if (isMystery) {
      levelsHtml = `
        <div class="mystery-box">
          ${ST.Icons.render('help', 24)}
          <div>
            <div class="mystery-title">Details Hidden</div>
            <p class="mystery-text">Unlock this node's prerequisites to reveal its upgrade levels and gold costs.</p>
          </div>
        </div>
      `;
    } else {
      const cards = node.levels
        .map((lvl, idx) => {
          const rank = idx + 1;
          const isPurchased = rank <= ev.currentLevel;
          const isCurrentActive = rank === ev.currentLevel;
          const isNext = rank === ev.currentLevel + 1 && !ev.isExcluded;
          const isAffordableNext = isNext && (ev.prereqsMet || ev.currentLevel > 0) && state.availableGold >= lvl.cost;

          const cardClass = [
            'level-card',
            isPurchased ? 'is-purchased' : '',
            isCurrentActive ? 'is-active-rank' : '',
            isNext ? 'is-next' : '',
            isAffordableNext ? 'is-affordable' : '',
            ev.isExcluded && !isPurchased ? 'is-excluded' : '',
          ]
            .filter(Boolean)
            .join(' ');

          let statusTag = '';
          if (isCurrentActive) {
            statusTag = `<span class="level-tag level-tag--active">${ST.Icons.render('check', 12)} Active</span>`;
          } else if (isPurchased) {
            statusTag = `<span class="level-tag level-tag--done">${ST.Icons.render('check', 12)} Unlocked</span>`;
          } else if (isNext && ev.prereqsMet) {
            statusTag = `<span class="level-tag ${
              isAffordableNext ? 'level-tag--amber' : 'level-tag--slate'
            }">Next</span>`;
          } else if (isNext && ev.currentLevel > 0) {
            statusTag = `<span class="level-tag ${
              isAffordableNext ? 'level-tag--amber' : 'level-tag--slate'
            }">Next</span>`;
          }

          const titleText = lvl.title ? ` — ${escapeHtml(lvl.title)}` : '';
          const notesHtml = lvl.notes
            ? `<div class="level-notes">${escapeHtml(lvl.notes)}</div>`
            : '';

          return `
            <div class="${cardClass}">
              <div class="level-card-header">
                <div class="level-card-title">
                  <span class="level-num">Lv ${rank}</span>
                  <span class="level-subtitle">${titleText}</span>
                  ${statusTag}
                </div>
                <span class="level-cost ${
                  isPurchased ? 'is-paid' : isAffordableNext ? 'is-affordable' : ''
                }">${escapeHtml(formatGold(lvl.cost, currency))}</span>
              </div>
              <div class="level-effect">${escapeHtml(lvl.effect)}</div>
              ${notesHtml}
            </div>
          `;
        })
        .join('');

      levelsHtml = `
        <div class="detail-section">
          <div class="detail-section-label">Upgrade Levels (${ev.currentLevel} / ${ev.maxLevel})</div>
          <div class="level-list">${cards}</div>
        </div>
      `;
    }

    // DM / Admin Actions Panel
    let dmFooterHtml = '';
    if (canManageSession) {
      const nextRank = ev.currentLevel + 1;
      const canBuy = ev.canPurchaseNext;
      const hasNext = Boolean(ev.nextLevel);

      let buyDisabledReason = '';
      if (!hasNext) {
        buyDisabledReason = 'Maximum level reached';
      } else if (ev.isExcluded) {
        buyDisabledReason = 'Locked out by mutually exclusive choice';
      } else if (ev.currentLevel === 0 && !ev.prereqsMet) {
        buyDisabledReason = 'Prerequisites not met';
      } else if (state.availableGold < ev.nextCost) {
        buyDisabledReason = `Need ${formatGold(ev.nextCost - state.availableGold, currency)} more`;
      }

      const visOptions = ['visible', 'mystery', 'hidden']
        .map(
          (v) =>
            `<button type="button" class="vis-btn ${
              ev.rawVisibility === v ? 'is-active' : ''
            }" data-action="set-visibility" data-node-id="${escapeHtml(node.id)}" data-visibility="${v}">${
              v.charAt(0).toUpperCase() + v.slice(1)
            }</button>`
        )
        .join('');

      dmFooterHtml = `
        <div class="dm-action-box">
          <div class="dm-action-header">
            <span>${canEditStructure ? 'Admin &amp; DM Controls' : 'DM Controls'}</span>
            ${canEditStructure ? `<span class="dm-coords-chip">(${node.x}, ${node.y})</span>` : ''}
          </div>

          ${
            hasNext
              ? `<button type="button" class="btn btn--primary btn--full" data-action="purchase-next" data-node-id="${escapeHtml(
                  node.id
                )}" ${canBuy ? '' : 'disabled'}>
                  ${ST.Icons.render('coins', 15)}
                  <span>Purchase Level ${nextRank} (${escapeHtml(formatGold(ev.nextCost, currency))})</span>
                </button>`
              : `<div class="dm-maxed-banner">${ST.Icons.render('check', 15)} All levels purchased</div>`
          }

          ${
            buyDisabledReason && hasNext
              ? `<div class="dm-hint-line">${escapeHtml(buyDisabledReason)}</div>`
              : ''
          }

          <div class="dm-override-row">
            ${
              hasNext
                ? `<button type="button" class="btn btn--ghost btn--sm" data-action="grant-free" data-node-id="${escapeHtml(
                    node.id
                  )}" title="Unlock next level at 0 gold (bypasses gold & prereqs)">
                    ${ST.Icons.render('gift', 14)}
                    <span>Grant Free</span>
                  </button>`
                : ''
            }
            ${
              ev.currentLevel > 0
                ? `<button type="button" class="btn btn--ghost btn--sm btn--danger-subtle" data-action="undo-level" data-node-id="${escapeHtml(
                    node.id
                  )}" title="DM-only undo for misclicks (refunds gold)">
                    ${ST.Icons.render('rotateCcw', 14)}
                    <span>Undo Lv ${ev.currentLevel}</span>
                  </button>`
                : ''
            }
          </div>

          <div class="dm-vis-row">
            <span class="dm-vis-label">Player Visibility</span>
            <div class="vis-segmented">${visOptions}</div>
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title-group">
          <div class="drawer-icon drawer-icon--${isMystery ? 'mystery' : ev.status}">${headerIcon}</div>
          <div>
            ${
              !isMystery && node.category
                ? `<div class="drawer-category">${escapeHtml(node.category)}</div>`
                : ''
            }
            <h2 class="drawer-title">${escapeHtml(headerTitle)}</h2>
          </div>
        </div>
        <button type="button" class="icon-btn" data-action="close-drawer" aria-label="Close panel">
          ${ST.Icons.render('x', 18)}
        </button>
      </div>

      <div class="drawer-body">
        <div class="drawer-status-row">
          <span class="status-pill ${badge.cls}">${escapeHtml(badge.label)}</span>
          ${
            !isMystery && ev.currentLevel > 0
              ? `<span class="permanent-note">Permanent</span>`
              : ''
          }
        </div>

        ${
          !isMystery && node.description
            ? `<p class="drawer-description">${escapeHtml(node.description)}</p>`
            : ''
        }

        ${prereqHtml}
        ${exclHtml}
        ${levelsHtml}
      </div>

      ${dmFooterHtml}
    `;
  }

  function renderActivePerksDrawer(container, state, evalResult) {
    const currency = state.currencyName || 'gp';
    const perks = evalResult.activePerks;

    const listHtml =
      perks.length === 0
        ? `<div class="empty-state">No party upgrades unlocked yet.</div>`
        : perks
            .map(
              (p) => `
          <button type="button" class="perk-summary-card" data-jump-node="${escapeHtml(p.node.id)}">
            <div class="perk-summary-top">
              <div class="perk-summary-icon ${p.isMaxed ? 'is-maxed' : ''}">${ST.Icons.render(
                p.node.icon,
                18
              )}</div>
              <div class="perk-summary-head">
                <div class="perk-summary-name">${escapeHtml(p.node.name)}</div>
                <div class="perk-summary-lvl">${escapeHtml(p.title)}</div>
              </div>
              <span class="perk-summary-rank ${p.isMaxed ? 'is-maxed' : ''}">${
                p.isMaxed ? 'MAX' : `${p.currentLevel}/${p.maxLevel}`
              }</span>
            </div>
            <div class="perk-summary-effect">${escapeHtml(p.effect)}</div>
          </button>
        `
            )
            .join('');

    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title-group">
          <div class="drawer-icon drawer-icon--affordable">${ST.Icons.render('list', 20)}</div>
          <div>
            <div class="drawer-category">Party Overview</div>
            <h2 class="drawer-title">Active Perks</h2>
          </div>
        </div>
        <button type="button" class="icon-btn" data-action="close-drawer" aria-label="Close panel">
          ${ST.Icons.render('x', 18)}
        </button>
      </div>

      <div class="drawer-body">
        <div class="stats-grid">
          <div class="stat-tile">
            <div class="stat-label">Unlocked</div>
            <div class="stat-val">${evalResult.stats.unlockedNodesCount} <span class="stat-sub">perks</span></div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Total Ranks</div>
            <div class="stat-val">${evalResult.stats.totalRanksPurchased} <span class="stat-sub">/ ${evalResult.stats.totalRanksPossible}</span></div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Available</div>
            <div class="stat-val stat-val--amber">${escapeHtml(formatGold(state.availableGold, currency))}</div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Spent</div>
            <div class="stat-val">${escapeHtml(formatGold(state.spentGold, currency))}</div>
          </div>
        </div>

        <div class="detail-section">
          <div class="detail-section-label">Active Bonuses</div>
          <div class="perk-summary-list">${listHtml}</div>
        </div>
      </div>
    `;
  }

  function renderHistoryDrawer(container, state) {
    const currency = state.currencyName || 'gp';
    const items = state.history || [];

    const rows =
      items.length === 0
        ? `<div class="empty-state">No gold or upgrade activity logged yet.</div>`
        : items
            .map((evt) => {
              let iconName = 'coins';
              let tone = 'slate';
              let deltaLabel = '';

              if (evt.type === 'purchase') {
                iconName = 'sparkles';
                tone = 'amber';
                if (typeof evt.cost === 'number') {
                  deltaLabel = `-${evt.cost.toLocaleString()} ${currency}`;
                }
              } else if (evt.type === 'grant') {
                iconName = 'gift';
                tone = 'emerald';
                deltaLabel = 'Free';
              } else if (evt.type === 'undo') {
                iconName = 'rotateCcw';
                tone = 'rose';
                if (typeof evt.delta === 'number' && evt.delta > 0) {
                  deltaLabel = `+${evt.delta.toLocaleString()} ${currency}`;
                }
              } else if (evt.type === 'gold') {
                iconName = 'coins';
                tone = evt.delta >= 0 ? 'emerald' : 'rose';
                if (typeof evt.delta === 'number') {
                  deltaLabel = `${evt.delta >= 0 ? '+' : ''}${evt.delta.toLocaleString()} ${currency}`;
                }
              }

              const clickable = evt.nodeId ? ` data-jump-node="${escapeHtml(evt.nodeId)}"` : '';
              return `
                <div class="history-item ${evt.nodeId ? 'is-clickable' : ''}"${clickable}>
                  <div class="history-icon history-icon--${tone}">${ST.Icons.render(iconName, 15)}</div>
                  <div class="history-content">
                    <div class="history-summary">${escapeHtml(evt.summary)}</div>
                    <div class="history-meta">
                      <span>${escapeHtml(formatTimestamp(evt.timestamp))}</span>
                      ${
                        typeof evt.availableAfter === 'number'
                          ? `<span>Bal: ${escapeHtml(formatGold(evt.availableAfter, currency))}</span>`
                          : ''
                      }
                    </div>
                  </div>
                  ${
                    deltaLabel
                      ? `<span class="history-delta history-delta--${tone}">${escapeHtml(deltaLabel)}</span>`
                      : ''
                  }
                </div>
              `;
            })
            .join('');

    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title-group">
          <div class="drawer-icon drawer-icon--available">${ST.Icons.render('history', 20)}</div>
          <div>
            <div class="drawer-category">Campaign Ledger</div>
            <h2 class="drawer-title">Purchase & Gold History</h2>
          </div>
        </div>
        <button type="button" class="icon-btn" data-action="close-drawer" aria-label="Close panel">
          ${ST.Icons.render('x', 18)}
        </button>
      </div>

      <div class="drawer-body">
        <div class="history-list">${rows}</div>
      </div>
    `;
  }

  ST.Panels = {
    renderNodeDetailDrawer,
    renderActivePerksDrawer,
    renderHistoryDrawer,
  };
})(window);
