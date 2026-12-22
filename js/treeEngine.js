(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  ST.NODE_W = 220;
  ST.NODE_H = 88;

  const VALID_VISIBILITY = new Set(['visible', 'mystery', 'hidden']);

  function makeEventId() {
    return 'evt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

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

  /**
   * Returns a Set of all node IDs that depend (directly or transitively) on rootId.
   */
  function getDescendantIds(nodes, rootId) {
    const childrenMap = new Map();
    nodes.forEach((n) => {
      (n.prerequisites || []).forEach((raw) => {
        const p = ST.Schema.normalizePrereq(raw);
        if (!p) return;
        if (!childrenMap.has(p.nodeId)) childrenMap.set(p.nodeId, []);
        childrenMap.get(p.nodeId).push(n.id);
      });
    });

    const descendants = new Set();
    const queue = [rootId];
    while (queue.length > 0) {
      const cur = queue.shift();
      (childrenMap.get(cur) || []).forEach((childId) => {
        if (!descendants.has(childId)) {
          descendants.add(childId);
          queue.push(childId);
        }
      });
    }
    return descendants;
  }

  /**
   * Evaluates every node's status, unlock requirements, affordability, exclusions, and visibility.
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
      const nextLevel = currentLevel < maxLevel ? node.levels[currentLevel] : null;
      const nextCost = nextLevel ? nextLevel.cost : null;

      const prereqDetails = (node.prerequisites || [])
        .map(ST.Schema.normalizePrereq)
        .filter((p) => p && nodeMap.has(p.nodeId))
        .map((p) => {
          const parent = nodeMap.get(p.nodeId);
          const parentLevel = parent ? parent.currentLevel || 0 : 0;
          return {
            nodeId: p.nodeId,
            parentName: parent ? parent.name : p.nodeId,
            minLevel: p.minLevel,
            parentLevel,
            met: parentLevel >= p.minLevel,
          };
        });

      let prereqsMet = true;
      if (prereqDetails.length > 0) {
        prereqsMet =
          node.prerequisiteMode === 'any'
            ? prereqDetails.some((d) => d.met)
            : prereqDetails.every((d) => d.met);
      }

      const exclusiveIds = Array.from(exclusionMap.get(node.id) || []);
      const isExcluded =
        currentLevel === 0 &&
        exclusiveIds.some((id) => {
          const other = nodeMap.get(id);
          return other && (other.currentLevel || 0) > 0;
        });

      let status = 'locked';
      if (currentLevel >= maxLevel) {
        status = 'maxed';
      } else if (currentLevel > 0) {
        status = 'partial';
      } else if (isExcluded) {
        status = 'excluded';
      } else if (prereqsMet) {
        status = nextCost !== null && state.availableGold >= nextCost ? 'affordable' : 'available';
      }

      const canPurchaseNext =
        nextCost !== null &&
        !isExcluded &&
        (currentLevel > 0 || prereqsMet) &&
        state.availableGold >= nextCost;

      // Hidden and mystery nodes stay hidden/masked until the DM explicitly changes visibility
      const rawVisibility = node.visibility || 'visible';
      const isHiddenForViewer = !isDmView && rawVisibility === 'hidden';
      const isMysteryForViewer = !isDmView && rawVisibility === 'mystery';

      evaluatedMap.set(node.id, {
        node,
        maxLevel,
        currentLevel,
        nextLevel,
        nextCost,
        prereqDetails,
        prereqsMet,
        exclusiveIds,
        isExcluded,
        status,
        canPurchaseNext,
        rawVisibility,
        isHiddenForViewer,
        isMysteryForViewer,
        canAffordNext: nextCost !== null && state.availableGold >= nextCost,
      });
    });

    // Prerequisite edges (only between visible nodes for current viewer)
    const edges = [];
    nodes.forEach((node) => {
      const childEval = evaluatedMap.get(node.id);
      if (childEval.isHiddenForViewer) return;

      (node.prerequisites || [])
        .map(ST.Schema.normalizePrereq)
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

    // Deduplicated mutual-exclusion links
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
        exclusionLinks.push({ aId: node.id, bId: otherId });
      });
    });

    // Active perks & rank stats (do not leak hidden or mystery node ranks to players)
    const activePerks = [];
    let totalRanksPurchased = 0;
    let totalRanksPossible = 0;

    nodes.forEach((node) => {
      const ev = evaluatedMap.get(node.id);
      if (ev.isHiddenForViewer || ev.isMysteryForViewer) return;
      totalRanksPossible += ev.maxLevel;
      if (ev.currentLevel > 0) {
        totalRanksPurchased += ev.currentLevel;
        activePerks.push({
          node,
          currentLevel: ev.currentLevel,
          maxLevel: ev.maxLevel,
          effect: node.levels[ev.currentLevel - 1].effect,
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
      },
    };
  }

  /**
   * Purchases the next level of a node (auto-deducts gold, adds to spentGold, logs history).
   */
  function purchaseNextLevel(state, nodeId) {
    const evalResult = evaluateTree(state, { isDmView: true });
    const ev = evalResult.evaluatedMap.get(nodeId);
    if (!ev) return { ok: false, error: 'Node not found.' };
    if (!ev.nextLevel) return { ok: false, error: 'Upgrade is already at maximum level.' };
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

    const nextState = ST.Util.clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    const newLevel = target.currentLevel + 1;
    const cost = target.levels[newLevel - 1].cost;

    target.currentLevel = newLevel;
    nextState.availableGold = Math.max(0, nextState.availableGold - cost);
    nextState.spentGold = (nextState.spentGold || 0) + cost;

    nextState.history = [
      {
        id: makeEventId(),
        timestamp: new Date().toISOString(),
        type: 'purchase',
        nodeId: target.id,
        level: newLevel,
        cost,
        summary: `Unlocked ${target.name} — Lv ${newLevel} for ${ST.Util.formatGold(
          cost,
          nextState.currencyName
        )}`,
        availableAfter: nextState.availableGold,
      },
      ...(nextState.history || []),
    ].slice(0, 250);

    return { ok: true, state: nextState };
  }

  /**
   * DM-only undo of the highest purchased rank (refunds the actual cost paid from history, or level cost).
   */
  function undoLastLevel(state, nodeId) {
    const nextState = ST.Util.clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    if (!target || target.currentLevel <= 0) {
      return { ok: false, error: 'Node has no purchased levels to undo.' };
    }

    const removedLevel = target.currentLevel;
    const matchingEvt = (nextState.history || []).find(
      (evt) => evt.type === 'purchase' && evt.nodeId === nodeId && evt.level === removedLevel
    );
    const lvlObj = target.levels[removedLevel - 1];
    const refundCost =
      matchingEvt && typeof matchingEvt.cost === 'number'
        ? matchingEvt.cost
        : lvlObj
        ? lvlObj.cost
        : 0;

    target.currentLevel = removedLevel - 1;
    if (refundCost > 0) {
      nextState.availableGold = (nextState.availableGold || 0) + refundCost;
      nextState.spentGold = Math.max(0, (nextState.spentGold || 0) - refundCost);
    }

    nextState.history = [
      {
        id: makeEventId(),
        timestamp: new Date().toISOString(),
        type: 'undo',
        nodeId: target.id,
        level: removedLevel,
        delta: refundCost,
        summary: `DM undid ${target.name} Lv ${removedLevel} (refunded ${ST.Util.formatGold(
          refundCost,
          nextState.currencyName
        )})`,
        availableAfter: nextState.availableGold,
      },
      ...(nextState.history || []),
    ].slice(0, 250);

    return { ok: true, state: nextState };
  }

  /**
   * DM gold adjustment (+delta, -delta, or absolute set).
   */
  function adjustGold(state, { mode, amount }) {
    const num = Math.round(ST.Schema.parseStrictNumber(amount));
    if (!Number.isFinite(num)) {
      return { ok: false, error: 'Please enter a valid gold amount.' };
    }

    const nextState = ST.Util.clone(state);
    const prev = nextState.availableGold || 0;
    let nextVal = prev;

    if (mode === 'set') {
      if (num < 0) return { ok: false, error: 'Available gold cannot be negative.' };
      nextVal = num;
    } else {
      nextVal = Math.max(0, prev + num);
    }

    const delta = nextVal - prev;
    if (delta === 0 && mode !== 'set') {
      return { ok: false, error: 'No change in gold.' };
    }

    nextState.availableGold = nextVal;
    const sign = delta >= 0 ? '+' : '';
    const summary =
      mode === 'set'
        ? `Available gold set to ${ST.Util.formatGold(nextVal, nextState.currencyName)} (${sign}${delta.toLocaleString()})`
        : `Party gold ${sign}${ST.Util.formatGold(delta, nextState.currencyName)}`;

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

    return { ok: true, state: nextState, delta };
  }

  function setNodeVisibility(state, nodeId, visibility) {
    if (!VALID_VISIBILITY.has(visibility)) {
      return { ok: false, error: 'Invalid visibility option.' };
    }
    const existing = state.nodes.find((n) => n.id === nodeId);
    if (!existing) return { ok: false, error: 'Node not found.' };
    if ((existing.visibility || 'visible') === visibility) {
      return { ok: true, state, unchanged: true };
    }
    const nextState = ST.Util.clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    target.visibility = visibility;
    return { ok: true, state: nextState };
  }

  function moveNode(state, nodeId, x, y) {
    const nextState = ST.Util.clone(state);
    const target = nextState.nodes.find((n) => n.id === nodeId);
    if (!target) return { ok: false, error: 'Node not found.' };
    target.x = Math.round(x);
    target.y = Math.round(y);
    return { ok: true, state: nextState };
  }

  function generateUniqueNodeId(state, baseName) {
    const existing = new Set((state.nodes || []).map((n) => n.id));
    const base = ST.Util.slugify(baseName);
    if (!existing.has(base)) return base;
    let i = 2;
    while (existing.has(`${base}-${i}`)) i++;
    return `${base}-${i}`;
  }

  function createNode(state, pos) {
    const nextState = ST.Util.clone(state);
    const grid = nextState.gridSize || 40;
    const rawX = pos && Number.isFinite(pos.x) ? pos.x : 200;
    const rawY = pos && Number.isFinite(pos.y) ? pos.y : 200;
    const id = generateUniqueNodeId(nextState, 'new-upgrade');

    nextState.nodes.push({
      id,
      name: 'New Upgrade',
      icon: 'sparkles',
      x: Math.round(rawX / grid) * grid,
      y: Math.round(rawY / grid) * grid,
      currentLevel: 0,
      visibility: 'visible',
      revealRequirement: '',
      prerequisites: [],
      prerequisiteMode: 'all',
      exclusiveWith: [],
      levels: [{ cost: 100, effect: 'Describe what this upgrade grants to the party.' }],
    });

    return { ok: true, state: nextState, nodeId: id };
  }

  /**
   * Updates an existing node's editable fields, prevents cycles, and keeps exclusions symmetric.
   */
  function updateNode(state, nodeId, patch) {
    const nextState = ST.Util.clone(state);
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
      const cost = Math.round(ST.Schema.parseStrictNumber(lvl.cost));
      const effect = String(lvl.effect || '').trim();
      if (!Number.isFinite(cost) || cost < 0) {
        return { ok: false, error: `Level ${i + 1} cost must be 0 or greater.` };
      }
      if (!effect) {
        return { ok: false, error: `Level ${i + 1} effect cannot be empty.` };
      }
      cleanLevels.push({ cost, effect });
    }

    const x = ST.Schema.parseStrictNumber(patch.x);
    const y = ST.Schema.parseStrictNumber(patch.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { ok: false, error: 'Grid X and Y must be valid numbers.' };
    }

    const validIds = new Set(nextState.nodes.map((n) => n.id));
    const descendants = getDescendantIds(nextState.nodes, nodeId);
    const cleanPrereqs = [];
    const seenPrereqIds = new Set();

    for (let i = 0; i < (patch.prerequisites || []).length; i++) {
      const norm = ST.Schema.normalizePrereq(patch.prerequisites[i]);
      if (!norm || norm.nodeId === nodeId || !validIds.has(norm.nodeId)) continue;
      if (descendants.has(norm.nodeId)) {
        return { ok: false, error: 'That prerequisite would create a circular dependency.' };
      }
      if (seenPrereqIds.has(norm.nodeId)) continue;
      seenPrereqIds.add(norm.nodeId);
      const parent = nextState.nodes.find((n) => n.id === norm.nodeId);
      const clampedMin = Math.max(
        1,
        Math.min(norm.minLevel, parent ? parent.levels.length : norm.minLevel)
      );
      cleanPrereqs.push({ nodeId: norm.nodeId, minLevel: clampedMin });
    }

    const nextExclusiveSet = new Set(
      (patch.exclusiveWith || [])
        .map((id) => String(id || '').trim())
        .filter((id) => id && id !== nodeId && validIds.has(id) && !seenPrereqIds.has(id))
    );

    const vis = VALID_VISIBILITY.has(patch.visibility)
      ? patch.visibility
      : existing.visibility || 'visible';
    const nextCurrentLevel = Math.min(existing.currentLevel || 0, cleanLevels.length);
    const sessionChanged =
      vis !== (existing.visibility || 'visible') || nextCurrentLevel !== (existing.currentLevel || 0);

    nextState.nodes[idx] = {
      ...existing,
      name,
      icon: String(patch.icon || '').trim() || 'sparkles',
      x: Math.round(x),
      y: Math.round(y),
      visibility: vis,
      revealRequirement: String(patch.revealRequirement || '').trim(),
      prerequisites: cleanPrereqs,
      prerequisiteMode: patch.prerequisiteMode === 'any' ? 'any' : 'all',
      exclusiveWith: Array.from(nextExclusiveSet),
      levels: cleanLevels,
      currentLevel: nextCurrentLevel,
    };

    // Keep exclusiveWith symmetric and clamp child minLevels if this node's levels shrank
    nextState.nodes.forEach((other) => {
      if (other.id === nodeId) return;
      const otherSet = new Set(other.exclusiveWith || []);
      if (nextExclusiveSet.has(other.id)) {
        otherSet.add(nodeId);
      } else {
        otherSet.delete(nodeId);
      }
      other.exclusiveWith = Array.from(otherSet);
      other.prerequisites = (other.prerequisites || [])
        .map(ST.Schema.normalizePrereq)
        .filter(Boolean)
        .map((p) =>
          p.nodeId === nodeId
            ? { nodeId: p.nodeId, minLevel: Math.min(p.minLevel, cleanLevels.length) }
            : p
        );
    });

    return { ok: true, state: nextState, sessionChanged };
  }

  function duplicateNode(state, nodeId) {
    const nextState = ST.Util.clone(state);
    const source = nextState.nodes.find((n) => n.id === nodeId);
    if (!source) return { ok: false, error: 'Node not found.' };

    const grid = nextState.gridSize || 40;
    const newId = generateUniqueNodeId(nextState, `${source.id}-copy`);
    const copy = ST.Util.clone(source);
    copy.id = newId;
    copy.name = `${source.name} (Copy)`;
    copy.x = Math.round((source.x + grid) / grid) * grid;
    copy.y = Math.round((source.y + grid) / grid) * grid;
    copy.currentLevel = 0;
    copy.exclusiveWith = [];

    nextState.nodes.push(copy);
    return { ok: true, state: nextState, nodeId: newId };
  }

  function deleteNode(state, nodeId) {
    const nextState = ST.Util.clone(state);
    if (!nextState.nodes.some((n) => n.id === nodeId)) {
      return { ok: false, error: 'Node not found.' };
    }

    nextState.nodes = nextState.nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => ({
        ...n,
        prerequisites: (n.prerequisites || [])
          .map(ST.Schema.normalizePrereq)
          .filter((p) => p && p.nodeId !== nodeId),
        exclusiveWith: (n.exclusiveWith || []).filter((exId) => exId !== nodeId),
      }));

    return { ok: true, state: nextState };
  }

  function updateCampaignSettings(state, settings) {
    const nextState = ST.Util.clone(state);
    const name = String(settings.campaignName || '').trim();
    if (!name) return { ok: false, error: 'Campaign name cannot be empty.' };

    const currency = String(settings.currencyName || '').trim() || 'gp';
    const grid = Math.round(ST.Schema.parseStrictNumber(settings.gridSize));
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
   * Lean top-to-bottom layered auto-arrange:
   * - All root/standalone nodes sit on Row 0; children placed by longest-path depth
   * - Connected components stay grouped; mutually exclusive pairs sit adjacent with extra OR gap
   * - Alternating barycenter + adjacent-swap crossing minimization keeps connections clean
   * - Snaps cleanly to gridSize with guaranteed zero overlaps
   */
  function autoArrangeNodes(state) {
    const nextState = ST.Util.clone(state);
    const nodes = nextState.nodes || [];
    if (nodes.length === 0) return { ok: true, state: nextState, previousPositions: {} };

    const previousPositions = {};
    nodes.forEach((n) => {
      previousPositions[n.id] = { x: n.x, y: n.y };
    });

    const grid = Math.max(10, Number(nextState.gridSize) || 40);
    const snap = (v) => Math.round(v / grid) * grid;
    const ceilGrid = (v) => Math.ceil(v / grid) * grid;

    const rowPitch = Math.max(ceilGrid(200), grid * 4);
    const stdStep = ceilGrid(ST.NODE_W + 16);
    const exclStep = ceilGrid(ST.NODE_W + 52);

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const exclMap = buildExclusionMap(nodes);
    const parentsOf = new Map(nodes.map((n) => [n.id, []]));
    const childrenOf = new Map(nodes.map((n) => [n.id, []]));

    nodes.forEach((n) => {
      (n.prerequisites || [])
        .map(ST.Schema.normalizePrereq)
        .filter((p) => p && p.nodeId !== n.id && nodeMap.has(p.nodeId))
        .forEach((p) => {
          if (!parentsOf.get(n.id).includes(p.nodeId)) parentsOf.get(n.id).push(p.nodeId);
          if (!childrenOf.get(p.nodeId).includes(n.id)) childrenOf.get(p.nodeId).push(n.id);
        });
    });

    // 1. Longest-path row assignment (cycle-safe) + align exclusive pairs
    const rowOf = new Map();
    const visiting = new Set();
    function computeRow(id) {
      if (rowOf.has(id)) return rowOf.get(id);
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let r = 0;
      (parentsOf.get(id) || []).forEach((pId) => {
        r = Math.max(r, computeRow(pId) + 1);
      });
      visiting.delete(id);
      rowOf.set(id, r);
      return r;
    }
    nodes.forEach((n) => computeRow(n.id));

    for (let pass = 0; pass < nodes.length; pass++) {
      let changed = false;
      nodes.forEach((n) => {
        (exclMap.get(n.id) || []).forEach((otherId) => {
          const maxR = Math.max(rowOf.get(n.id), rowOf.get(otherId));
          if (rowOf.get(n.id) !== maxR || rowOf.get(otherId) !== maxR) {
            rowOf.set(n.id, maxR);
            rowOf.set(otherId, maxR);
            changed = true;
          }
        });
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

    // 2. Group connected components preserving existing left-to-right average X
    const compOf = new Map();
    const compMeta = [];
    nodes.forEach((start) => {
      if (compOf.has(start.id)) return;
      const cid = compMeta.length;
      const q = [start.id];
      const members = [];
      compOf.set(start.id, cid);
      while (q.length > 0) {
        const cur = q.shift();
        members.push(cur);
        [...(parentsOf.get(cur) || []), ...(childrenOf.get(cur) || []), ...exclMap.get(cur)].forEach(
          (nb) => {
            if (nodeMap.has(nb) && !compOf.has(nb)) {
              compOf.set(nb, cid);
              q.push(nb);
            }
          }
        );
      }
      const avgX = members.reduce((s, id) => s + (nodeMap.get(id).x || 0), 0) / members.length;
      compMeta.push({ id: cid, avgX });
    });
    compMeta.sort((a, b) => a.avgX - b.avgX);
    const compRank = new Map(compMeta.map((c, idx) => [c.id, idx]));

    // 3. Bucket into rows and order via barycenter + adjacent-swap crossing minimization
    let maxRow = 0;
    rowOf.forEach((r) => {
      if (r > maxRow) maxRow = r;
    });
    const rows = Array.from({ length: maxRow + 1 }, () => []);
    nodes.forEach((n) => rows[rowOf.get(n.id)].push(n.id));

    rows.forEach((row) =>
      row.sort(
        (a, b) =>
          compRank.get(compOf.get(a)) - compRank.get(compOf.get(b)) ||
          (nodeMap.get(a).x || 0) - (nodeMap.get(b).x || 0)
      )
    );

    function groupUnits(rowIds, scoreMap) {
      const inRow = new Set(rowIds);
      const seen = new Set();
      const units = [];
      rowIds.forEach((id) => {
        if (seen.has(id)) return;
        const group = [];
        const q = [id];
        seen.add(id);
        while (q.length > 0) {
          const cur = q.shift();
          group.push(cur);
          exclMap.get(cur).forEach((otherId) => {
            if (inRow.has(otherId) && !seen.has(otherId)) {
              seen.add(otherId);
              q.push(otherId);
            }
          });
        }
        if (scoreMap) group.sort((a, b) => scoreMap.get(a) - scoreMap.get(b));
        const score = scoreMap
          ? group.reduce((s, g) => s + scoreMap.get(g), 0) / group.length
          : 0;
        units.push({ ids: group, comp: compRank.get(compOf.get(group[0])), score });
      });
      return units;
    }

    function countCrossings(rA, rB) {
      if (!rA || !rB) return 0;
      const posA = new Map(rA.map((id, i) => [id, i]));
      const posB = new Map(rB.map((id, i) => [id, i]));
      const pairs = [];
      rA.forEach((u) => {
        (childrenOf.get(u) || []).forEach((v) => {
          if (posB.has(v)) pairs.push([posA.get(u), posB.get(v)]);
        });
      });
      let count = 0;
      for (let i = 0; i < pairs.length; i++) {
        for (let j = i + 1; j < pairs.length; j++) {
          if (
            (pairs[i][0] < pairs[j][0] && pairs[i][1] > pairs[j][1]) ||
            (pairs[i][0] > pairs[j][0] && pairs[i][1] < pairs[j][1])
          ) {
            count++;
          }
        }
      }
      return count;
    }

    function rowCrossings(r) {
      return (
        (r > 0 ? countCrossings(rows[r - 1], rows[r]) : 0) +
        (r < maxRow ? countCrossings(rows[r], rows[r + 1]) : 0)
      );
    }

    // 4 alternating barycenter passes
    for (let iter = 0; iter < 4; iter++) {
      for (let r = 1; r <= maxRow; r++) {
        const pos = new Map();
        for (let pr = 0; pr < r; pr++) rows[pr].forEach((id, i) => pos.set(id, i));
        const scores = new Map();
        rows[r].forEach((id, i) => {
          const ps = (parentsOf.get(id) || []).filter((p) => pos.has(p));
          scores.set(id, ps.length ? ps.reduce((s, p) => s + pos.get(p), 0) / ps.length : i);
        });
        const units = groupUnits(rows[r], scores).sort((a, b) => a.comp - b.comp || a.score - b.score);
        rows[r] = units.flatMap((u) => u.ids);
      }
      for (let r = maxRow - 1; r >= 0; r--) {
        const pos = new Map();
        for (let cr = r + 1; cr <= maxRow; cr++) rows[cr].forEach((id, i) => pos.set(id, i));
        const scores = new Map();
        rows[r].forEach((id, i) => {
          const cs = (childrenOf.get(id) || []).filter((c) => pos.has(c));
          scores.set(id, cs.length ? cs.reduce((s, c) => s + pos.get(c), 0) / cs.length : i);
        });
        const units = groupUnits(rows[r], scores).sort((a, b) => a.comp - b.comp || a.score - b.score);
        rows[r] = units.flatMap((u) => u.ids);
      }
    }

    // Adjacent-swap + exclusive-pair-flip polish until crossings stop dropping
    for (let sweep = 0; sweep < 6; sweep++) {
      let improved = false;
      for (let r = 0; r <= maxRow; r++) {
        const units = groupUnits(rows[r], null);
        let best = rowCrossings(r);
        if (best === 0) continue;

        units.forEach((u) => {
          if (u.ids.length === 2) {
            u.ids.reverse();
            rows[r] = units.flatMap((x) => x.ids);
            const c = rowCrossings(r);
            if (c < best) {
              best = c;
              improved = true;
            } else {
              u.ids.reverse();
              rows[r] = units.flatMap((x) => x.ids);
            }
          }
        });

        for (let i = 0; i < units.length - 1; i++) {
          if (units[i].comp !== units[i + 1].comp) continue;
          const tmp = units[i];
          units[i] = units[i + 1];
          units[i + 1] = tmp;
          rows[r] = units.flatMap((x) => x.ids);
          const c = rowCrossings(r);
          if (c < best) {
            best = c;
            improved = true;
          } else {
            units[i + 1] = units[i];
            units[i] = tmp;
            rows[r] = units.flatMap((x) => x.ids);
          }
        }
      }
      if (!improved) break;
    }

    // 4. Horizontal coordinate assignment with symmetric centering & guaranteed zero overlaps
    function stepBetween(prevId, currId) {
      if (exclMap.get(prevId).has(currId)) return exclStep;
      if (compOf.get(prevId) !== compOf.get(currId)) return stdStep + grid;
      return stdStep;
    }

    // Centered 1D packing (Pool Adjacent Violators): preserves order & minimum spacing
    // while centering merged blocks on their weighted average target X (no rightward drift).
    function placeRowCentered(rowIds, targets, weights, xMap) {
      if (rowIds.length === 0) return;
      const blocks = [];
      for (let i = 0; i < rowIds.length; i++) {
        const id = rowIds[i];
        const w = weights.has(id) ? weights.get(id) : 1;
        const t = targets.get(id);
        let blk = {
          start: i,
          end: i,
          offsets: [0],
          weightedSum: w * t,
          totalWeight: w,
          x0: t,
        };
        while (blocks.length > 0) {
          const prev = blocks[blocks.length - 1];
          const gap = stepBetween(rowIds[prev.end], rowIds[blk.start]);
          const prevRight = prev.x0 + prev.offsets[prev.offsets.length - 1];
          if (prevRight + gap <= blk.x0 + 1e-6) break;

          const shift = prev.offsets[prev.offsets.length - 1] + gap;
          for (let k = 0; k < blk.offsets.length; k++) {
            prev.offsets.push(blk.offsets[k] + shift);
          }
          prev.weightedSum += blk.weightedSum - blk.totalWeight * shift;
          prev.totalWeight += blk.totalWeight;
          prev.end = blk.end;
          prev.x0 = prev.weightedSum / prev.totalWeight;
          blk = blocks.pop();
        }
        blocks.push(blk);
      }
      blocks.forEach((b) => {
        for (let i = b.start; i <= b.end; i++) {
          xMap.set(rowIds[i], b.x0 + b.offsets[i - b.start]);
        }
      });
    }

    const xOf = new Map();
    rows.forEach((row) => {
      if (row.length === 0) return;
      let cursor = 0;
      const xs = [0];
      for (let i = 1; i < row.length; i++) {
        cursor += stepBetween(row[i - 1], row[i]);
        xs.push(cursor);
      }
      const mid = (xs[0] + xs[xs.length - 1]) / 2;
      row.forEach((id, i) => xOf.set(id, xs[i] - mid));
    });

    // Alternating top-down + bottom-up passes, ending bottom-up so parents sit centered over children
    for (let pass = 0; pass < 3; pass++) {
      for (let r = 1; r <= maxRow; r++) {
        const row = rows[r];
        const targets = new Map();
        const weights = new Map();
        row.forEach((id) => {
          const ps = parentsOf.get(id) || [];
          if (ps.length) {
            targets.set(id, ps.reduce((s, p) => s + xOf.get(p), 0) / ps.length);
            weights.set(id, 1);
          } else {
            targets.set(id, xOf.get(id));
            weights.set(id, 0.001);
          }
        });
        placeRowCentered(row, targets, weights, xOf);
      }

      for (let r = maxRow - 1; r >= 0; r--) {
        const row = rows[r];
        const targets = new Map();
        const weights = new Map();
        row.forEach((id) => {
          const cs = childrenOf.get(id) || [];
          if (cs.length) {
            targets.set(id, cs.reduce((s, c) => s + xOf.get(c), 0) / cs.length);
            weights.set(id, 1);
          } else {
            targets.set(id, xOf.get(id));
            weights.set(id, (parentsOf.get(id) || []).length ? 0.2 : 0.001);
          }
        });
        // Keep standalone nodes (no parents or children) tucked beside adjacent anchored nodes
        for (let i = 0; i < row.length; i++) {
          const id = row[i];
          if (weights.get(id) > 0.01) continue;
          if (i + 1 < row.length && weights.get(row[i + 1]) >= 1) {
            targets.set(id, targets.get(row[i + 1]) - stepBetween(id, row[i + 1]));
          } else if (i > 0 && weights.get(row[i - 1]) >= 1) {
            targets.set(id, targets.get(row[i - 1]) + stepBetween(row[i - 1], id));
          }
        }
        placeRowCentered(row, targets, weights, xOf);
      }
    }

    // Final grid snap + strict spacing verification
    rows.forEach((row) => {
      row.forEach((id) => xOf.set(id, snap(xOf.get(id))));
      for (let i = 1; i < row.length; i++) {
        const minX = xOf.get(row[i - 1]) + stepBetween(row[i - 1], row[i]);
        if (xOf.get(row[i]) < minX) xOf.set(row[i], minX);
      }
    });

    let minX = Infinity;
    nodes.forEach((n) => {
      if (xOf.get(n.id) < minX) minX = xOf.get(n.id);
    });
    const offsetX = Number.isFinite(minX) ? -minX : 0;

    nextState.nodes.forEach((n) => {
      n.x = snap(xOf.get(n.id) + offsetX);
      n.y = grid + rowOf.get(n.id) * rowPitch;
    });

    return { ok: true, state: nextState, previousPositions };
  }

  function restoreNodePositions(state, positionsMap) {
    const nextState = ST.Util.clone(state);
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
    getDescendantIds,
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
