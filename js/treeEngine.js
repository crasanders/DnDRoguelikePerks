(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function makeEventId() {
    return 'evt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  /**
   * Builds a symmetric map of mutually exclusive node IDs so specifying
   * exclusiveWith on either node enforces mutual exclusion on both.
   */
  function buildExclusionMap(nodes) {
    const map = new Map();
    nodes.forEach((n) => map.set(n.id, new Set()));
    nodes.forEach((n) => {
      (n.exclusiveWith || []).forEach((otherId) => {
        if (map.has(otherId) && otherId !== n.id) {
          map.get(n.id).add(otherId);
          map.get(otherId).add(n.id);
        }
      });
    });
    return map;
  }

  function normalizePrereq(p) {
    if (typeof p === 'string' && p.trim()) {
      return { nodeId: p.trim(), minLevel: 1 };
    }
    if (p && typeof p === 'object' && typeof p.nodeId === 'string' && p.nodeId.trim()) {
      const min = p.minLevel === undefined ? 1 : Number(p.minLevel);
      if (!Number.isFinite(min) || min < 1) return null;
      return { nodeId: p.nodeId.trim(), minLevel: Math.floor(min) };
    }
    return null;
  }

  /**
   * Evaluates every node's computed status, unlock reasons, affordability,
   * mutual exclusions, and visibility for the current viewer (DM vs Player).
   */
  function evaluateTree(state, options) {
    const isDmView = Boolean(options && options.isDmView);
    const nodes = state.nodes || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const exclusionMap = buildExclusionMap(nodes);

    const evaluatedMap = new Map();

    nodes.forEach((node) => {
      const maxLevel = node.levels.length;
      const currentLevel = Math.max(0, Math.min(node.currentLevel || 0, maxLevel));
      const nextLevelIndex = currentLevel < maxLevel ? currentLevel : -1;
      const nextLevel = nextLevelIndex >= 0 ? node.levels[nextLevelIndex] : null;
      const nextCost = nextLevel ? nextLevel.cost : null;

      // Evaluate prerequisites
      const prereqDetails = (node.prerequisites || [])
        .map(normalizePrereq)
        .filter((p) => p && nodeMap.has(p.nodeId))
        .map((p) => {
          const parent = nodeMap.get(p.nodeId);
          const parentLevel = parent ? parent.currentLevel || 0 : 0;
          const met = parentLevel >= p.minLevel;
          return {
            nodeId: p.nodeId,
            parentName: parent ? parent.name : p.nodeId,
            minLevel: p.minLevel,
            parentLevel,
            met,
          };
        });

      let prereqsMet = true;
      if (prereqDetails.length > 0) {
        prereqsMet =
          node.prerequisiteMode === 'any'
            ? prereqDetails.some((d) => d.met)
            : prereqDetails.every((d) => d.met);
      }

      // Evaluate mutual exclusions
      const exclusiveIds = Array.from(exclusionMap.get(node.id) || []);
      const blockingExclusions = exclusiveIds
        .map((id) => nodeMap.get(id))
        .filter((other) => other && (other.currentLevel || 0) > 0);
      const isExcluded = currentLevel === 0 && blockingExclusions.length > 0;

      // Status determination
      let status = 'locked';
      if (currentLevel >= maxLevel) {
        status = 'maxed';
      } else if (currentLevel > 0) {
        status = 'partial';
      } else if (isExcluded) {
        status = 'excluded';
      } else if (prereqsMet) {
        status = nextCost !== null && state.availableGold >= nextCost ? 'affordable' : 'available';
      } else {
        status = 'locked';
      }

      const canPurchaseNext =
        nextCost !== null &&
        !isExcluded &&
        (currentLevel > 0 || prereqsMet) &&
        state.availableGold >= nextCost;

      // Visibility resolution
      const rawVisibility = node.visibility || 'visible';
      let playerHidden = false;
      let playerMystery = false;

      if (rawVisibility === 'hidden' && currentLevel === 0) {
        playerHidden = true;
      } else if (rawVisibility === 'mystery' && currentLevel === 0 && !prereqsMet) {
        playerMystery = true;
      }

      const isHiddenForViewer = !isDmView && playerHidden;
      const isMysteryForViewer = !isDmView && playerMystery;

      evaluatedMap.set(node.id, {
        node,
        maxLevel,
        currentLevel,
        nextLevel,
        nextCost,
        prereqDetails,
        prereqsMet,
        exclusiveIds,
        blockingExclusions,
        isExcluded,
        status,
        canPurchaseNext,
        rawVisibility,
        isHiddenForViewer,
        isMysteryForViewer,
        canAffordNext: nextCost !== null && state.availableGold >= nextCost,
      });
    });

    // Build prerequisite edges (only between visible nodes for current viewer)
    const edges = [];
    nodes.forEach((node) => {
      const childEval = evaluatedMap.get(node.id);
      if (childEval.isHiddenForViewer) return;

      (node.prerequisites || [])
        .map(normalizePrereq)
        .filter(Boolean)
        .forEach((p) => {
          const parentEval = evaluatedMap.get(p.nodeId);
          if (!parentEval || parentEval.isHiddenForViewer) return;

          const parentMet = parentEval.currentLevel >= p.minLevel;
          let edgeState = 'locked';
          if (childEval.isExcluded) {
            edgeState = 'excluded';
          } else if (parentMet && childEval.currentLevel > 0) {
            edgeState = 'purchased';
          } else if (parentMet) {
            edgeState = 'unlocked';
          }

          edges.push({
            fromId: p.nodeId,
            toId: node.id,
            minLevel: p.minLevel,
            mode: node.prerequisiteMode || 'all',
            state: edgeState,
          });
        });
    });

    // Build deduplicated mutual-exclusion visual links
    const exclusionLinks = [];
    const seenPairs = new Set();
    nodes.forEach((node) => {
      const evalA = evaluatedMap.get(node.id);
      if (evalA.isHiddenForViewer) return;
      (exclusionMap.get(node.id) || []).forEach((otherId) => {
        const evalB = evaluatedMap.get(otherId);
        if (!evalB || evalB.isHiddenForViewer) return;
        const pairKey = [node.id, otherId].sort().join('::');
        if (seenPairs.has(pairKey)) return;
        seenPairs.add(pairKey);
        exclusionLinks.push({
          aId: node.id,
          bId: otherId,
          resolved: evalA.currentLevel > 0 || evalB.currentLevel > 0,
        });
      });
    });

    // Summary stats
    const activePerks = [];
    let totalRanksPurchased = 0;
    let totalRanksPossible = 0;

    nodes.forEach((node) => {
      const ev = evaluatedMap.get(node.id);
      if (!ev.isHiddenForViewer) {
        totalRanksPossible += ev.maxLevel;
      }
      if (ev.currentLevel > 0) {
        totalRanksPurchased += ev.currentLevel;
        const currentLvlObj = node.levels[ev.currentLevel - 1];
        activePerks.push({
          node,
          currentLevel: ev.currentLevel,
          maxLevel: ev.maxLevel,
          title: currentLvlObj.title || `Level ${ev.currentLevel}`,
          effect: currentLvlObj.effect,
          allUnlockedLevels: node.levels.slice(0, ev.currentLevel),
          isMaxed: ev.currentLevel >= ev.maxLevel,
        });
      }
    });

    return {
      nodeMap,
      evaluatedMap,
      edges,
      exclusionLinks,
      activePerks,
      stats: {
        totalRanksPurchased,
        totalRanksPossible,
        unlockedNodesCount: activePerks.length,
        visibleNodesCount: nodes.filter((n) => !evaluatedMap.get(n.id).isHiddenForViewer).length,
      },
    };
  }

  /**
   * Purchases the next level of a node (auto-deducts gold, adds to spentGold, logs history).
   */
  function purchaseNextLevel(state, nodeId, options) {
    const freeGrant = Boolean(options && options.free);
    const force = Boolean(options && options.force);
    const evalResult = evaluateTree(state, { isDmView: true });
    const ev = evalResult.evaluatedMap.get(nodeId);
    if (!ev) return { ok: false, error: 'Node not found.' };
    if (!ev.nextLevel) return { ok: false, error: 'Upgrade is already at maximum level.' };

    if (!force && !freeGrant) {
      if (ev.isExcluded) {
        return { ok: false, error: 'Upgrade is locked out by a mutually exclusive choice.' };
      }
      if (ev.currentLevel === 0 && !ev.prereqsMet) {
        return { ok: false, error: 'Prerequisites have not been met yet.' };
      }
      if (state.availableGold < ev.nextCost) {
        return {
          ok: false,
          error: `Not enough gold (needs ${ev.nextCost} ${state.currencyName}, party has ${state.availableGold} ${state.currencyName}).`,
        };
      }
    }

    const nextState = clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    const newLevel = target.currentLevel + 1;
    const lvlObj = target.levels[newLevel - 1];
    const cost = freeGrant ? 0 : lvlObj.cost;

    target.currentLevel = newLevel;
    if (!freeGrant) {
      nextState.availableGold = Math.max(0, nextState.availableGold - cost);
      nextState.spentGold = (nextState.spentGold || 0) + cost;
    }

    const lvlLabel = lvlObj.title ? ` (${lvlObj.title})` : '';
    const summary = freeGrant
      ? `DM granted ${target.name} — Lv ${newLevel}${lvlLabel} for free`
      : `Unlocked ${target.name} — Lv ${newLevel}${lvlLabel} for ${cost.toLocaleString()} ${nextState.currencyName}`;

    nextState.history = [
      {
        id: makeEventId(),
        timestamp: new Date().toISOString(),
        type: freeGrant ? 'grant' : 'purchase',
        nodeId: target.id,
        nodeName: target.name,
        level: newLevel,
        cost,
        summary,
        availableAfter: nextState.availableGold,
      },
      ...(nextState.history || []),
    ].slice(0, 250);

    return { ok: true, state: nextState };
  }

  /**
   * DM-only undo / refund one level of a node.
   */
  function undoLastLevel(state, nodeId, options) {
    const refund = options && options.refund !== undefined ? Boolean(options.refund) : true;
    const nextState = clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    if (!target || target.currentLevel <= 0) {
      return { ok: false, error: 'Node has no purchased levels to undo.' };
    }

    const removedLevel = target.currentLevel;
    const lvlObj = target.levels[removedLevel - 1];
    const cost = lvlObj ? lvlObj.cost : 0;

    target.currentLevel = removedLevel - 1;
    if (refund && cost > 0) {
      nextState.availableGold = (nextState.availableGold || 0) + cost;
      nextState.spentGold = Math.max(0, (nextState.spentGold || 0) - cost);
    }

    const summary = refund
      ? `DM undid ${target.name} Lv ${removedLevel} (refunded ${cost.toLocaleString()} ${nextState.currencyName})`
      : `DM removed ${target.name} Lv ${removedLevel} (no refund)`;

    nextState.history = [
      {
        id: makeEventId(),
        timestamp: new Date().toISOString(),
        type: 'undo',
        nodeId: target.id,
        nodeName: target.name,
        level: removedLevel,
        delta: refund ? cost : 0,
        summary,
        availableAfter: nextState.availableGold,
      },
      ...(nextState.history || []),
    ].slice(0, 250);

    return { ok: true, state: nextState };
  }

  /**
   * DM gold adjustment (+delta, -delta, or absolute set).
   */
  function adjustGold(state, { mode, amount, note }) {
    const num = Math.round(Number(amount));
    if (!Number.isFinite(num)) {
      return { ok: false, error: 'Invalid gold amount.' };
    }

    const nextState = clone(state);
    const prev = nextState.availableGold || 0;
    let nextVal = prev;
    let delta = 0;

    if (mode === 'set') {
      if (num < 0) return { ok: false, error: 'Available gold cannot be negative.' };
      nextVal = num;
      delta = nextVal - prev;
    } else {
      nextVal = Math.max(0, prev + num);
      delta = nextVal - prev;
    }

    if (delta === 0 && mode !== 'set') {
      return { ok: false, error: 'No change in gold.' };
    }

    nextState.availableGold = nextVal;
    const sign = delta >= 0 ? '+' : '';
    const reason = note && note.trim() ? ` — ${note.trim()}` : '';
    const summary =
      mode === 'set'
        ? `Available gold set to ${nextVal.toLocaleString()} ${nextState.currencyName} (${sign}${delta.toLocaleString()})${reason}`
        : `Party gold ${sign}${delta.toLocaleString()} ${nextState.currencyName}${reason}`;

    nextState.history = [
      {
        id: makeEventId(),
        timestamp: new Date().toISOString(),
        type: 'gold',
        delta,
        summary,
        availableAfter: nextVal,
      },
      ...(nextState.history || []),
    ].slice(0, 250);

    return { ok: true, state: nextState };
  }

  /**
   * Updates a node's visibility flag (DM quick toggle).
   */
  function setNodeVisibility(state, nodeId, visibility) {
    const nextState = clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    if (!target) return { ok: false, error: 'Node not found.' };
    target.visibility = visibility;
    return { ok: true, state: nextState };
  }

  /**
   * Moves a node on the canvas (snapped to grid).
   */
  function moveNode(state, nodeId, x, y) {
    const nextState = clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    if (!target) return { ok: false, error: 'Node not found.' };
    target.x = Math.round(x);
    target.y = Math.round(y);
    return { ok: true, state: nextState };
  }

  function slugify(str) {
    return (
      String(str || 'upgrade')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'upgrade'
    );
  }

  function generateUniqueNodeId(state, baseName) {
    const existing = new Set((state.nodes || []).map((n) => n.id));
    const base = slugify(baseName);
    if (!existing.has(base)) return base;
    let i = 2;
    while (existing.has(`${base}-${i}`)) i++;
    return `${base}-${i}`;
  }

  /**
   * Creates a new node at (x, y) snapped to gridSize.
   */
  function createNode(state, pos) {
    const nextState = clone(state);
    const grid = nextState.gridSize || 40;
    const rawX = pos && Number.isFinite(pos.x) ? pos.x : 200;
    const rawY = pos && Number.isFinite(pos.y) ? pos.y : 200;
    const x = Math.round(rawX / grid) * grid;
    const y = Math.round(rawY / grid) * grid;
    const id = generateUniqueNodeId(nextState, 'new-upgrade');

    const newNode = {
      id,
      name: 'New Upgrade',
      icon: 'sparkles',
      description: '',
      x,
      y,
      currentLevel: 0,
      visibility: 'visible',
      prerequisites: [],
      prerequisiteMode: 'all',
      exclusiveWith: [],
      levels: [
        {
          cost: 100,
          title: 'Level 1',
          effect: 'Describe what this upgrade grants to the party.',
        },
      ],
    };

    nextState.nodes.push(newNode);
    return { ok: true, state: nextState, nodeId: id };
  }

  /**
   * Updates an existing node's editable fields and synchronizes symmetric exclusions.
   */
  function updateNode(state, nodeId, patch) {
    const nextState = clone(state);
    const idx = nextState.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) return { ok: false, error: 'Node not found.' };

    const existing = nextState.nodes[idx];
    const name = String(patch.name || '').trim();
    if (!name) return { ok: false, error: 'Upgrade name cannot be empty.' };

    if (!Array.isArray(patch.levels) || patch.levels.length === 0) {
      return { ok: false, error: 'An upgrade must have at least one level.' };
    }

    const cleanLevels = [];
    for (let i = 0; i < patch.levels.length; i++) {
      const lvl = patch.levels[i];
      const cost = Math.round(Number(lvl.cost));
      const effect = String(lvl.effect || '').trim();
      if (!Number.isFinite(cost) || cost < 0) {
        return { ok: false, error: `Level ${i + 1} cost must be 0 or greater.` };
      }
      if (!effect) {
        return { ok: false, error: `Level ${i + 1} effect description cannot be empty.` };
      }
      const entry = { cost, effect };
      if (lvl.title && String(lvl.title).trim()) entry.title = String(lvl.title).trim();
      cleanLevels.push(entry);
    }

    const validIds = new Set(nextState.nodes.map((n) => n.id));
    const cleanPrereqs = [];
    const seenPrereqIds = new Set();
    (patch.prerequisites || []).forEach((p) => {
      const norm = normalizePrereq(p);
      if (!norm || norm.nodeId === nodeId || !validIds.has(norm.nodeId)) return;
      if (seenPrereqIds.has(norm.nodeId)) return;
      seenPrereqIds.add(norm.nodeId);
      const parent = nextState.nodes.find((n) => n.id === norm.nodeId);
      const clampedMin = Math.max(1, Math.min(norm.minLevel, parent ? parent.levels.length : norm.minLevel));
      cleanPrereqs.push({ nodeId: norm.nodeId, minLevel: clampedMin });
    });

    const nextExclusiveSet = new Set(
      (patch.exclusiveWith || [])
        .map((id) => String(id || '').trim())
        .filter((id) => id && id !== nodeId && validIds.has(id))
    );

    const x = Number.isFinite(Number(patch.x)) ? Math.round(Number(patch.x)) : existing.x;
    const y = Number.isFinite(Number(patch.y)) ? Math.round(Number(patch.y)) : existing.y;
    const vis = ['visible', 'mystery', 'hidden'].includes(patch.visibility)
      ? patch.visibility
      : existing.visibility || 'visible';
    const prereqMode = patch.prerequisiteMode === 'any' ? 'any' : 'all';

    nextState.nodes[idx] = {
      ...existing,
      name,
      icon: String(patch.icon || '').trim() || 'sparkles',
      description: String(patch.description || '').trim(),
      x,
      y,
      visibility: vis,
      prerequisites: cleanPrereqs,
      prerequisiteMode: prereqMode,
      exclusiveWith: Array.from(nextExclusiveSet),
      levels: cleanLevels,
      currentLevel: Math.min(existing.currentLevel || 0, cleanLevels.length),
    };

    // Keep exclusiveWith symmetric across all other nodes
    nextState.nodes.forEach((other) => {
      if (other.id === nodeId) return;
      const otherSet = new Set(other.exclusiveWith || []);
      if (nextExclusiveSet.has(other.id)) {
        otherSet.add(nodeId);
      } else {
        otherSet.delete(nodeId);
      }
      other.exclusiveWith = Array.from(otherSet);
    });

    // Also clamp any child node's minLevel referencing this node if levels shrank
    nextState.nodes.forEach((other) => {
      if (other.id === nodeId) return;
      other.prerequisites = (other.prerequisites || [])
        .map(normalizePrereq)
        .filter(Boolean)
        .map((p) =>
          p.nodeId === nodeId
            ? { nodeId: p.nodeId, minLevel: Math.min(p.minLevel, cleanLevels.length) }
            : p
        );
    });

    return { ok: true, state: nextState };
  }

  /**
   * Duplicates an existing node cleanly offset on the grid.
   */
  function duplicateNode(state, nodeId) {
    const nextState = clone(state);
    const source = nextState.nodes.find((n) => n.id === nodeId);
    if (!source) return { ok: false, error: 'Node not found.' };

    const grid = nextState.gridSize || 40;
    const newId = generateUniqueNodeId(nextState, `${source.id}-copy`);
    const copy = clone(source);
    copy.id = newId;
    copy.name = `${source.name} (Copy)`;
    copy.x = Math.round((source.x + grid) / grid) * grid;
    copy.y = Math.round((source.y + grid) / grid) * grid;
    copy.currentLevel = 0;
    copy.exclusiveWith = [];

    nextState.nodes.push(copy);
    return { ok: true, state: nextState, nodeId: newId };
  }

  /**
   * Deletes a node and strips dangling references from other nodes.
   */
  function deleteNode(state, nodeId) {
    const nextState = clone(state);
    const exists = nextState.nodes.some((n) => n.id === nodeId);
    if (!exists) return { ok: false, error: 'Node not found.' };

    nextState.nodes = nextState.nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => ({
        ...n,
        prerequisites: (n.prerequisites || [])
          .map(normalizePrereq)
          .filter((p) => p && p.nodeId !== nodeId),
        exclusiveWith: (n.exclusiveWith || []).filter((exId) => exId !== nodeId),
      }));

    return { ok: true, state: nextState };
  }

  /**
   * Updates campaign-level metadata (name, subtitle, currency, gridSize).
   */
  function updateCampaignSettings(state, settings) {
    const nextState = clone(state);
    const name = String(settings.campaignName || '').trim();
    if (!name) return { ok: false, error: 'Campaign name cannot be empty.' };

    const currency = String(settings.currencyName || '').trim() || 'gp';
    const grid = Math.round(Number(settings.gridSize));
    if (!Number.isFinite(grid) || grid < 10 || grid > 200) {
      return { ok: false, error: 'Grid snap size must be between 10 and 200 px.' };
    }

    nextState.campaignName = name;
    nextState.subtitle = String(settings.subtitle || '').trim();
    nextState.currencyName = currency;
    nextState.gridSize = grid;
    return { ok: true, state: nextState };
  }

  ST.Engine = {
    evaluateTree,
    purchaseNextLevel,
    undoLastLevel,
    adjustGold,
    setNodeVisibility,
    moveNode,
    createNode,
    updateNode,
    duplicateNode,
    deleteNode,
    updateCampaignSettings,
  };
})(window);
