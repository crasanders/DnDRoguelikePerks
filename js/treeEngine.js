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

      // Visibility resolution: hidden and mystery stay hidden/masked until explicitly revealed by the DM
      const rawVisibility = node.visibility || 'visible';
      const playerHidden = rawVisibility === 'hidden';
      const playerMystery = rawVisibility === 'mystery';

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
      if (ev.isHiddenForViewer) return;
      totalRanksPossible += ev.maxLevel;
      if (ev.currentLevel > 0 && !ev.isMysteryForViewer) {
        totalRanksPurchased += ev.currentLevel;
        const currentLvlObj = node.levels[ev.currentLevel - 1];
        activePerks.push({
          node,
          currentLevel: ev.currentLevel,
          maxLevel: ev.maxLevel,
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

    const summary = freeGrant
      ? `DM granted ${target.name} — Lv ${newLevel} for free`
      : `Unlocked ${target.name} — Lv ${newLevel} for ${cost.toLocaleString()} ${nextState.currencyName}`;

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
      x,
      y,
      currentLevel: 0,
      visibility: 'visible',
      revealRequirement: '',
      prerequisites: [],
      prerequisiteMode: 'all',
      exclusiveWith: [],
      levels: [
        {
          cost: 100,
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
      cleanLevels.push({ cost, effect });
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
      x,
      y,
      visibility: vis,
      revealRequirement: String(patch.revealRequirement || '').trim(),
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

  /**
   * Auto-arranges all nodes into a clean top-to-bottom layered DAG layout:
   * - All root/standalone nodes sit on the top row (row 0)
   * - Longest-path depth placement so multi-parent merges sit below all parents
   * - Barycenter ordering minimizes edge crossings while preserving left-to-right intent
   * - Mutually exclusive pairs are aligned on the same row and kept adjacent with extra gap for the OR badge
   * - Snapped cleanly to gridSize with guaranteed zero overlaps
   */
  function autoArrangeNodes(state) {
    const nextState = clone(state);
    const nodes = nextState.nodes || [];
    if (nodes.length === 0) return { ok: true, state: nextState, previousPositions: {} };

    const previousPositions = {};
    nodes.forEach((n) => {
      previousPositions[n.id] = { x: n.x, y: n.y };
    });

    const NODE_W = 220;
    const grid = Math.max(10, Number(nextState.gridSize) || 40);
    const snap = (v) => Math.round(v / grid) * grid;
    const ceilGrid = (v) => Math.ceil(v / grid) * grid;

    const rowPitch = Math.max(ceilGrid(200), grid * 4);
    const stdStep = ceilGrid(NODE_W + 60);
    const exclStep = ceilGrid(NODE_W + 100);
    const compGapBonus = grid;

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const exclMap = buildExclusionMap(nodes);
    const parentsOf = new Map(nodes.map((n) => [n.id, []]));
    const childrenOf = new Map(nodes.map((n) => [n.id, []]));

    nodes.forEach((n) => {
      (n.prerequisites || [])
        .map(normalizePrereq)
        .filter((p) => p && p.nodeId !== n.id && nodeMap.has(p.nodeId))
        .forEach((p) => {
          if (!parentsOf.get(n.id).includes(p.nodeId)) {
            parentsOf.get(n.id).push(p.nodeId);
          }
          if (!childrenOf.get(p.nodeId).includes(n.id)) {
            childrenOf.get(p.nodeId).push(n.id);
          }
        });
    });

    // 1. Longest-path row assignment (cycle-safe)
    const rowOf = new Map();
    const visiting = new Set();

    function computeRow(id) {
      if (rowOf.has(id)) return rowOf.get(id);
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const parents = parentsOf.get(id) || [];
      let r = 0;
      parents.forEach((pId) => {
        r = Math.max(r, computeRow(pId) + 1);
      });
      visiting.delete(id);
      rowOf.set(id, r);
      return r;
    }

    nodes.forEach((n) => computeRow(n.id));

    // Align mutually exclusive pairs to the same row, then re-push descendants down
    for (let pass = 0; pass < nodes.length; pass++) {
      let changed = false;
      nodes.forEach((n) => {
        (exclMap.get(n.id) || []).forEach((otherId) => {
          const rA = rowOf.get(n.id);
          const rB = rowOf.get(otherId);
          if (rA !== rB) {
            const maxR = Math.max(rA, rB);
            rowOf.set(n.id, maxR);
            rowOf.set(otherId, maxR);
            changed = true;
          }
        });
      });
      nodes.forEach((n) => {
        const myRow = rowOf.get(n.id);
        (childrenOf.get(n.id) || []).forEach((cId) => {
          if (rowOf.get(cId) <= myRow) {
            rowOf.set(cId, myRow + 1);
            changed = true;
          }
        });
      });
      if (!changed) break;
    }

    // 2. Identify connected components (preserve existing left-to-right average X)
    const compOf = new Map();
    const compMeta = [];
    let compIdx = 0;

    nodes.forEach((start) => {
      if (compOf.has(start.id)) return;
      const queue = [start.id];
      const members = [];
      compOf.set(start.id, compIdx);
      while (queue.length > 0) {
        const cur = queue.shift();
        members.push(cur);
        const neighbors = [
          ...(parentsOf.get(cur) || []),
          ...(childrenOf.get(cur) || []),
          ...Array.from(exclMap.get(cur) || []),
        ];
        neighbors.forEach((nb) => {
          if (nodeMap.has(nb) && !compOf.has(nb)) {
            compOf.set(nb, compIdx);
            queue.push(nb);
          }
        });
      }
      const avgX =
        members.reduce((sum, id) => sum + (nodeMap.get(id).x || 0), 0) / members.length;
      compMeta.push({ id: compIdx, members, avgX });
      compIdx++;
    });

    compMeta.sort((a, b) => a.avgX - b.avgX);
    const compRank = new Map(compMeta.map((c, idx) => [c.id, idx]));

    // 3. Group nodes into rows & insert virtual corridor spacers for skip-row edges
    let maxRow = 0;
    rowOf.forEach((r) => {
      if (r > maxRow) maxRow = r;
    });

    const rows = Array.from({ length: maxRow + 1 }, () => []);
    nodes.forEach((n) => {
      rows[rowOf.get(n.id)].push(n.id);
    });

    const isDummy = new Set();
    const dummyX = new Map();
    const layoutParentsOf = new Map(nodes.map((n) => [n.id, []]));
    const layoutChildrenOf = new Map(nodes.map((n) => [n.id, []]));
    let dummyCounter = 0;

    nodes.forEach((n) => {
      const cRow = rowOf.get(n.id);
      (parentsOf.get(n.id) || []).forEach((pId) => {
        const pRow = rowOf.get(pId);
        if (cRow - pRow <= 1) {
          layoutParentsOf.get(n.id).push(pId);
          layoutChildrenOf.get(pId).push(n.id);
          return;
        }
        // Split skip-row edge into single-row hops via virtual corridor nodes
        let prev = pId;
        const pX = nodeMap.get(pId).x || 0;
        const cX = n.x || 0;
        const comp = compOf.get(pId);
        const span = cRow - pRow;
        for (let r = pRow + 1; r < cRow; r++) {
          const dId = `__corridor_${dummyCounter++}`;
          isDummy.add(dId);
          rowOf.set(dId, r);
          compOf.set(dId, comp);
          dummyX.set(dId, pX + ((cX - pX) * (r - pRow)) / span);
          layoutParentsOf.set(dId, [prev]);
          layoutChildrenOf.set(dId, []);
          layoutChildrenOf.get(prev).push(dId);
          rows[r].push(dId);
          prev = dId;
        }
        layoutParentsOf.get(n.id).push(prev);
        layoutChildrenOf.get(prev).push(n.id);
      });
    });

    // Initial ordering within each row
    rows.forEach((row) => {
      row.sort((a, b) => {
        const ca = compRank.get(compOf.get(a));
        const cb = compRank.get(compOf.get(b));
        if (ca !== cb) return ca - cb;
        const xa = isDummy.has(a) ? dummyX.get(a) : nodeMap.get(a).x || 0;
        const xb = isDummy.has(b) ? dummyX.get(b) : nodeMap.get(b).x || 0;
        if (xa !== xb) return xa - xb;
        const na = isDummy.has(a) ? a : nodeMap.get(a).name;
        const nb = isDummy.has(b) ? b : nodeMap.get(b).name;
        return na.localeCompare(nb);
      });
    });

    // Helper: cluster same-row mutually exclusive nodes into atomic adjacent units
    function extractRowUnits(rowIds, scoreMap) {
      const inRow = new Set(rowIds);
      const visited = new Set();
      const units = [];

      rowIds.forEach((id) => {
        if (visited.has(id)) return;
        const group = [];
        const q = [id];
        visited.add(id);
        while (q.length > 0) {
          const cur = q.shift();
          group.push(cur);
          if (!isDummy.has(cur)) {
            (exclMap.get(cur) || []).forEach((otherId) => {
              if (inRow.has(otherId) && !visited.has(otherId)) {
                visited.add(otherId);
                q.push(otherId);
              }
            });
          }
        }
        if (scoreMap) {
          group.sort((a, b) => scoreMap.get(a) - scoreMap.get(b));
        }
        const avgScore = scoreMap
          ? group.reduce((s, gid) => s + scoreMap.get(gid), 0) / group.length
          : 0;
        units.push({
          ids: group,
          comp: compRank.get(compOf.get(group[0])),
          score: avgScore,
        });
      });

      return units;
    }

    function buildExclusiveUnits(rowIds, scoreMap) {
      const units = extractRowUnits(rowIds, scoreMap);
      units.sort((a, b) => a.comp - b.comp || a.score - b.score);
      return units.flatMap((u) => u.ids);
    }

    // Exact crossing counter between two adjacent rows
    function countBetweenRows(upperRow, lowerRow) {
      if (!upperRow || !lowerRow || upperRow.length < 2 || lowerRow.length < 2) return 0;
      const upperPos = new Map();
      upperRow.forEach((id, i) => upperPos.set(id, i));
      const lowerPos = new Map();
      lowerRow.forEach((id, i) => lowerPos.set(id, i));

      const edgePairs = [];
      upperRow.forEach((u) => {
        const uIdx = upperPos.get(u);
        (layoutChildrenOf.get(u) || []).forEach((v) => {
          if (lowerPos.has(v)) {
            edgePairs.push([uIdx, lowerPos.get(v)]);
          }
        });
      });

      let crossings = 0;
      for (let i = 0; i < edgePairs.length; i++) {
        const u1 = edgePairs[i][0];
        const v1 = edgePairs[i][1];
        for (let j = i + 1; j < edgePairs.length; j++) {
          const u2 = edgePairs[j][0];
          const v2 = edgePairs[j][1];
          if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) {
            crossings++;
          }
        }
      }
      return crossings;
    }

    function countRowLocalCrossings(rowGrid, r) {
      let total = 0;
      if (r > 0) total += countBetweenRows(rowGrid[r - 1], rowGrid[r]);
      if (r < maxRow) total += countBetweenRows(rowGrid[r], rowGrid[r + 1]);
      return total;
    }

    function countTotalCrossings(rowGrid) {
      let total = 0;
      for (let r = 0; r < maxRow; r++) {
        total += countBetweenRows(rowGrid[r], rowGrid[r + 1]);
      }
      return total;
    }

    function runBarycenter(rowGrid, passes) {
      for (let iter = 0; iter < passes; iter++) {
        // Top-down pass
        for (let r = 1; r <= maxRow; r++) {
          const posMap = new Map();
          rowGrid[r - 1].forEach((id, idx) => posMap.set(id, idx));
          const scores = new Map();
          rowGrid[r].forEach((id, idx) => {
            const ps = (layoutParentsOf.get(id) || []).filter((p) => posMap.has(p));
            scores.set(
              id,
              ps.length > 0 ? ps.reduce((s, p) => s + posMap.get(p), 0) / ps.length : idx
            );
          });
          rowGrid[r] = buildExclusiveUnits(rowGrid[r], scores);
        }

        // Bottom-up pass
        for (let r = maxRow - 1; r >= 0; r--) {
          const posMap = new Map();
          rowGrid[r + 1].forEach((id, idx) => posMap.set(id, idx));
          const scores = new Map();
          rowGrid[r].forEach((id, idx) => {
            const cs = (layoutChildrenOf.get(id) || []).filter((c) => posMap.has(c));
            scores.set(
              id,
              cs.length > 0 ? cs.reduce((s, c) => s + posMap.get(c), 0) / cs.length : idx
            );
          });
          rowGrid[r] = buildExclusiveUnits(rowGrid[r], scores);
        }
      }
    }

    // Optimize a single row's unit order & internal exclusive-pair orientation against exact crossings
    function optimizeRowExact(rowGrid, r) {
      const units = extractRowUnits(rowGrid[r], null);
      if (units.length <= 1 && units.every((u) => u.ids.length <= 1)) return false;

      let bestCross = countRowLocalCrossings(rowGrid, r);
      let improved = false;

      // Group units by connected component so separate subtrees stay cleanly grouped
      const byComp = new Map();
      units.forEach((u) => {
        if (!byComp.has(u.comp)) byComp.set(u.comp, []);
        byComp.get(u.comp).push(u);
      });
      const compKeys = Array.from(byComp.keys()).sort((a, b) => a - b);

      function flattenFromComps() {
        const out = [];
        compKeys.forEach((ck) => {
          byComp.get(ck).forEach((u) => {
            u.ids.forEach((id) => out.push(id));
          });
        });
        return out;
      }

      // First try flipping any multi-node mutually exclusive group internally
      compKeys.forEach((ck) => {
        const list = byComp.get(ck);
        list.forEach((u) => {
          if (u.ids.length === 2) {
            u.ids.reverse();
            rowGrid[r] = flattenFromComps();
            const c = countRowLocalCrossings(rowGrid, r);
            if (c < bestCross) {
              bestCross = c;
              improved = true;
            } else {
              u.ids.reverse();
              rowGrid[r] = flattenFromComps();
            }
          }
        });
      });

      // Optimize unit order within each component
      compKeys.forEach((ck) => {
        const list = byComp.get(ck);
        if (list.length <= 1) return;

        if (list.length <= 6) {
          // Exact permutation search (<= 720 permutations)
          let bestPerm = list.slice();

          function permute(start) {
            if (bestCross === 0) return;
            if (start === list.length) {
              rowGrid[r] = flattenFromComps();
              const c = countRowLocalCrossings(rowGrid, r);
              if (c < bestCross) {
                bestCross = c;
                bestPerm = list.slice();
                improved = true;
              }
              return;
            }
            for (let i = start; i < list.length; i++) {
              const tmp = list[start];
              list[start] = list[i];
              list[i] = tmp;
              permute(start + 1);
              list[i] = list[start];
              list[start] = tmp;
              if (bestCross === 0) return;
            }
          }

          permute(0);
          byComp.set(ck, bestPerm);
          rowGrid[r] = flattenFromComps();
        } else {
          // Pairwise swap hill-climbing for wide rows
          let swapped = true;
          while (swapped && bestCross > 0) {
            swapped = false;
            for (let i = 0; i < list.length; i++) {
              for (let j = i + 1; j < list.length; j++) {
                const tmp = list[i];
                list[i] = list[j];
                list[j] = tmp;
                rowGrid[r] = flattenFromComps();
                const c = countRowLocalCrossings(rowGrid, r);
                if (c < bestCross) {
                  bestCross = c;
                  swapped = true;
                  improved = true;
                } else {
                  list[j] = list[i];
                  list[i] = tmp;
                  rowGrid[r] = flattenFromComps();
                }
              }
            }
          }
        }
      });

      return improved;
    }

    function polishCrossings(rowGrid) {
      for (let sweep = 0; sweep < 10; sweep++) {
        if (countTotalCrossings(rowGrid) === 0) break;
        let anyImproved = false;
        for (let r = 0; r <= maxRow; r++) {
          if (optimizeRowExact(rowGrid, r)) anyImproved = true;
        }
        for (let r = maxRow; r >= 0; r--) {
          if (optimizeRowExact(rowGrid, r)) anyImproved = true;
        }
        if (!anyImproved) break;
      }
    }

    // 4. Multi-start crossing minimization (original X, DFS preorder, and reversed X)
    const candidateGrids = [];

    // Candidate A: existing left-to-right order
    candidateGrids.push(rows.map((r) => r.slice()));

    // Candidate B: DFS preorder from roots
    const dfsOrder = new Map();
    let dfsCounter = 0;
    const dfsSeen = new Set();
    function dfsVisit(id) {
      if (dfsSeen.has(id)) return;
      dfsSeen.add(id);
      dfsOrder.set(id, dfsCounter++);
      (layoutChildrenOf.get(id) || []).forEach(dfsVisit);
    }
    rows[0].forEach(dfsVisit);
    rows.forEach((r) => r.forEach(dfsVisit));
    candidateGrids.push(
      rows.map((r) =>
        r.slice().sort((a, b) => {
          const ca = compRank.get(compOf.get(a));
          const cb = compRank.get(compOf.get(b));
          return ca - cb || dfsOrder.get(a) - dfsOrder.get(b);
        })
      )
    );

    // Candidate C: reversed initial order within components
    candidateGrids.push(
      rows.map((r) => {
        const rev = r.slice().reverse();
        return rev.sort((a, b) => compRank.get(compOf.get(a)) - compRank.get(compOf.get(b)));
      })
    );

    let bestRows = candidateGrids[0];
    let bestCrossings = Infinity;

    candidateGrids.forEach((gridCandidate) => {
      runBarycenter(gridCandidate, 8);
      polishCrossings(gridCandidate);
      const c = countTotalCrossings(gridCandidate);
      if (c < bestCrossings) {
        bestCrossings = c;
        bestRows = gridCandidate;
      }
    });

    for (let r = 0; r <= maxRow; r++) {
      rows[r] = bestRows[r];
    }

    // 5. Horizontal coordinate assignment with guaranteed minimum gaps & open edge corridors
    const halfDummyStep = ceilGrid(NODE_W / 2 + 44);
    const dummyToDummyStep = Math.max(grid, 40);

    function requiredStepBetween(prevId, currId) {
      const aDum = isDummy.has(prevId);
      const bDum = isDummy.has(currId);
      if (aDum && bDum) return dummyToDummyStep;
      if (aDum || bDum) return halfDummyStep;
      if (exclMap.get(prevId) && exclMap.get(prevId).has(currId)) return exclStep;
      if (compOf.get(prevId) !== compOf.get(currId)) return stdStep + compGapBonus;
      return stdStep;
    }

    function enforceRowSpacing(rowIds, xMap) {
      if (rowIds.length <= 1) return;
      for (let i = 1; i < rowIds.length; i++) {
        const prev = rowIds[i - 1];
        const curr = rowIds[i];
        const minStep = requiredStepBetween(prev, curr);
        if (xMap.get(curr) < xMap.get(prev) + minStep) {
          xMap.set(curr, xMap.get(prev) + minStep);
        }
      }
    }

    const xOf = new Map();

    // Initial centered layout per row
    rows.forEach((row) => {
      if (row.length === 0) return;
      let cursor = 0;
      const localX = [0];
      for (let i = 1; i < row.length; i++) {
        cursor += requiredStepBetween(row[i - 1], row[i]);
        localX.push(cursor);
      }
      const spanMid = (localX[0] + localX[localX.length - 1]) / 2;
      row.forEach((id, i) => xOf.set(id, localX[i] - spanMid));
    });

    // Gentle alignment passes (align children toward parents, then parents toward children)
    for (let pass = 0; pass < 3; pass++) {
      // Bottom-up: center parents over their children
      for (let r = maxRow - 1; r >= 0; r--) {
        const row = rows[r];
        row.forEach((id) => {
          const cs = layoutChildrenOf.get(id) || [];
          if (cs.length > 0) {
            const avg = cs.reduce((s, c) => s + xOf.get(c), 0) / cs.length;
            xOf.set(id, avg);
          }
        });
        enforceRowSpacing(row, xOf);
        if (row.length > 0) {
          const targetMid =
            row.reduce((s, id) => {
              const cs = layoutChildrenOf.get(id) || [];
              return s + (cs.length ? cs.reduce((a, c) => a + xOf.get(c), 0) / cs.length : xOf.get(id));
            }, 0) / row.length;
          const curMid = (xOf.get(row[0]) + xOf.get(row[row.length - 1])) / 2;
          const shift = targetMid - curMid;
          if (Math.abs(shift) > 1) {
            row.forEach((id) => xOf.set(id, xOf.get(id) + shift));
          }
        }
      }

      // Top-down: align children under their parents
      for (let r = 1; r <= maxRow; r++) {
        const row = rows[r];
        row.forEach((id) => {
          const ps = layoutParentsOf.get(id) || [];
          if (ps.length > 0) {
            const avg = ps.reduce((s, p) => s + xOf.get(p), 0) / ps.length;
            xOf.set(id, avg);
          }
        });
        enforceRowSpacing(row, xOf);
        if (row.length > 0) {
          const targetMid =
            row.reduce((s, id) => {
              const ps = layoutParentsOf.get(id) || [];
              return s + (ps.length ? ps.reduce((a, p) => a + xOf.get(p), 0) / ps.length : xOf.get(id));
            }, 0) / row.length;
          const curMid = (xOf.get(row[0]) + xOf.get(row[row.length - 1])) / 2;
          const shift = targetMid - curMid;
          if (Math.abs(shift) > 1) {
            row.forEach((id) => xOf.set(id, xOf.get(id) + shift));
          }
        }
      }
    }

    // Final grid snap & strict zero-overlap verification per row (preserving corridors between real nodes)
    rows.forEach((row) => {
      row.forEach((id) => xOf.set(id, snap(xOf.get(id))));
      for (let i = 1; i < row.length; i++) {
        const prev = row[i - 1];
        const curr = row[i];
        const minStep = requiredStepBetween(prev, curr);
        if (xOf.get(curr) < xOf.get(prev) + minStep) {
          xOf.set(curr, xOf.get(prev) + minStep);
        }
      }
    });

    // Normalize coordinates so leftmost real node starts cleanly at x = 0 and top row at y = grid
    let minX = Infinity;
    nodes.forEach((n) => {
      const val = xOf.get(n.id);
      if (val < minX) minX = val;
    });
    const baseOffsetX = Number.isFinite(minX) ? -minX : 0;
    const baseOffsetY = grid;

    nextState.nodes.forEach((n) => {
      n.x = snap(xOf.get(n.id) + baseOffsetX);
      n.y = baseOffsetY + rowOf.get(n.id) * rowPitch;
    });

    return { ok: true, state: nextState, previousPositions };
  }

  /**
   * Restores saved (x, y) node coordinates (used by Undo after Auto-Arrange).
   */
  function restoreNodePositions(state, positionsMap) {
    const nextState = clone(state);
    nextState.nodes.forEach((n) => {
      if (positionsMap && positionsMap[n.id]) {
        n.x = Math.round(positionsMap[n.id].x);
        n.y = Math.round(positionsMap[n.id].y);
      }
    });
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
    autoArrangeNodes,
    restoreNodePositions,
  };
})(window);
