(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const VALID_VISIBILITY = new Set(['visible', 'mystery', 'hidden']);
  const VALID_PREREQ_MODE = new Set(['all', 'any']);

  /**
   * Strict finite number parser: rejects "", null, booleans, NaN, and Infinity.
   */
  function parseStrictNumber(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      return Number.isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  function normalizePrereq(p) {
    if (typeof p === 'string' && p.trim()) {
      return { nodeId: p.trim(), minLevel: 1 };
    }
    if (p && typeof p === 'object' && typeof p.nodeId === 'string' && p.nodeId.trim()) {
      const min = p.minLevel === undefined ? 1 : parseStrictNumber(p.minLevel);
      if (!Number.isInteger(min) || min < 1) return null;
      return { nodeId: p.nodeId.trim(), minLevel: min };
    }
    return null;
  }

  /**
   * Validates and normalizes a raw campaign JSON object.
   * Symmetrizes exclusiveWith, deduplicates prerequisites, and detects prerequisite cycles.
   */
  function validateAndNormalize(raw) {
    const errors = [];
    const warnings = [];

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { valid: false, errors: ['Root value must be a JSON object.'] };
    }

    const campaignName =
      typeof raw.campaignName === 'string' && raw.campaignName.trim()
        ? raw.campaignName.trim()
        : 'Party Skill Tree';

    const subtitle = typeof raw.subtitle === 'string' ? raw.subtitle.trim() : '';

    const currencyName =
      typeof raw.currencyName === 'string' && raw.currencyName.trim()
        ? raw.currencyName.trim()
        : 'gp';

    const availableGold =
      raw.availableGold === undefined ? 0 : parseStrictNumber(raw.availableGold);
    if (!Number.isFinite(availableGold) || availableGold < 0) {
      errors.push('"availableGold" must be a non-negative number.');
    }

    const spentGold = raw.spentGold === undefined ? 0 : parseStrictNumber(raw.spentGold);
    if (!Number.isFinite(spentGold) || spentGold < 0) {
      errors.push('"spentGold" must be a non-negative number.');
    }

    const gridSizeRaw = raw.gridSize === undefined ? 40 : parseStrictNumber(raw.gridSize);
    const gridSize =
      Number.isFinite(gridSizeRaw) && gridSizeRaw >= 10 && gridSizeRaw <= 200
        ? Math.round(gridSizeRaw)
        : 40;

    if (!Array.isArray(raw.nodes)) {
      errors.push('"nodes" must be an array.');
      return { valid: false, errors };
    }

    const seenIds = new Set();
    const normalizedNodes = [];

    raw.nodes.forEach((node, idx) => {
      const prefix = `nodes[${idx}]`;
      if (!node || typeof node !== 'object' || Array.isArray(node)) {
        errors.push(`${prefix} must be an object.`);
        return;
      }

      if (typeof node.id !== 'string' || !node.id.trim()) {
        errors.push(`${prefix}.id must be a non-empty string.`);
        return;
      }
      const id = node.id.trim();
      if (seenIds.has(id)) {
        errors.push(`${prefix}.id "${id}" is duplicated. Every node id must be unique.`);
        return;
      }
      seenIds.add(id);

      if (typeof node.name !== 'string' || !node.name.trim()) {
        errors.push(`${prefix} ("${id}"): "name" must be a non-empty string.`);
      }

      if (!Array.isArray(node.levels) || node.levels.length === 0) {
        errors.push(`${prefix} ("${id}"): "levels" must be a non-empty array.`);
      }

      const normalizedLevels = [];
      if (Array.isArray(node.levels)) {
        node.levels.forEach((lvl, lIdx) => {
          const lPrefix = `${prefix}.levels[${lIdx}]`;
          if (!lvl || typeof lvl !== 'object' || Array.isArray(lvl)) {
            errors.push(`${lPrefix} must be an object.`);
            return;
          }
          const cost = parseStrictNumber(lvl.cost);
          if (!Number.isFinite(cost) || cost < 0) {
            errors.push(`${lPrefix}.cost must be a non-negative number.`);
          }
          if (typeof lvl.effect !== 'string' || !lvl.effect.trim()) {
            errors.push(`${lPrefix}.effect must be a non-empty string.`);
          }
          normalizedLevels.push({
            cost: Number.isFinite(cost) && cost >= 0 ? Math.round(cost) : 0,
            effect: typeof lvl.effect === 'string' ? lvl.effect.trim() : '',
          });
        });
      }

      const currentLevelRaw =
        node.currentLevel === undefined ? 0 : parseStrictNumber(node.currentLevel);
      if (
        !Number.isInteger(currentLevelRaw) ||
        currentLevelRaw < 0 ||
        (normalizedLevels.length > 0 && currentLevelRaw > normalizedLevels.length)
      ) {
        errors.push(
          `${prefix} ("${id}"): "currentLevel" must be an integer between 0 and ${normalizedLevels.length}.`
        );
      }

      const visibility =
        node.visibility === undefined ? 'visible' : String(node.visibility).trim();
      if (!VALID_VISIBILITY.has(visibility)) {
        errors.push(
          `${prefix} ("${id}"): "visibility" must be "visible", "mystery", or "hidden".`
        );
      }

      const prerequisiteMode =
        node.prerequisiteMode === undefined ? 'all' : String(node.prerequisiteMode).trim();
      if (!VALID_PREREQ_MODE.has(prerequisiteMode)) {
        errors.push(`${prefix} ("${id}"): "prerequisiteMode" must be "all" or "any".`);
      }

      const x = node.x === undefined ? idx * 240 : parseStrictNumber(node.x);
      const y = node.y === undefined ? 100 : parseStrictNumber(node.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        errors.push(`${prefix} ("${id}"): "x" and "y" must be finite numbers.`);
      }

      // Parse & deduplicate prerequisites (keeping highest minLevel if repeated)
      const prereqById = new Map();
      if (node.prerequisites !== undefined) {
        if (!Array.isArray(node.prerequisites)) {
          errors.push(`${prefix} ("${id}"): "prerequisites" must be an array.`);
        } else {
          node.prerequisites.forEach((p, pIdx) => {
            const norm = normalizePrereq(p);
            if (!norm) {
              errors.push(
                `${prefix}.prerequisites[${pIdx}] must be a node ID string or { "nodeId": "...", "minLevel": 1 }.`
              );
              return;
            }
            const prev = prereqById.get(norm.nodeId);
            if (!prev || norm.minLevel > prev.minLevel) {
              prereqById.set(norm.nodeId, norm);
            }
          });
        }
      }

      const normalizedExclusive = [];
      if (node.exclusiveWith !== undefined) {
        if (!Array.isArray(node.exclusiveWith)) {
          errors.push(`${prefix} ("${id}"): "exclusiveWith" must be an array of node IDs.`);
        } else {
          node.exclusiveWith.forEach((ex, eIdx) => {
            if (typeof ex === 'string' && ex.trim()) {
              if (ex.trim() !== id) normalizedExclusive.push(ex.trim());
            } else {
              errors.push(`${prefix}.exclusiveWith[${eIdx}] must be a non-empty node ID string.`);
            }
          });
        }
      }

      normalizedNodes.push({
        id,
        name: typeof node.name === 'string' ? node.name.trim() : id,
        icon: typeof node.icon === 'string' && node.icon.trim() ? node.icon.trim() : 'sparkles',
        x: Number.isFinite(x) ? Math.round(x) : 0,
        y: Number.isFinite(y) ? Math.round(y) : 0,
        currentLevel: Number.isInteger(currentLevelRaw)
          ? Math.max(0, Math.min(currentLevelRaw, normalizedLevels.length))
          : 0,
        visibility: VALID_VISIBILITY.has(visibility) ? visibility : 'visible',
        revealRequirement:
          typeof node.revealRequirement === 'string' ? node.revealRequirement.trim() : '',
        prerequisites: Array.from(prereqById.values()),
        prerequisiteMode: VALID_PREREQ_MODE.has(prerequisiteMode) ? prerequisiteMode : 'all',
        exclusiveWith: Array.from(new Set(normalizedExclusive)),
        levels: normalizedLevels,
      });
    });

    // Cross-reference validation + symmetrize exclusiveWith
    const nodeMap = new Map(normalizedNodes.map((n) => [n.id, n]));
    normalizedNodes.forEach((n) => {
      n.prerequisites.forEach((p) => {
        if (p.nodeId === n.id) {
          errors.push(`Node "${n.id}" cannot list itself as a prerequisite.`);
        } else if (!nodeMap.has(p.nodeId)) {
          errors.push(`Node "${n.id}" references unknown prerequisite "${p.nodeId}".`);
        } else {
          const parent = nodeMap.get(p.nodeId);
          if (p.minLevel > parent.levels.length) {
            warnings.push(
              `Node "${n.id}" requires level ${p.minLevel} of "${p.nodeId}", which only has ${parent.levels.length} level(s).`
            );
          }
        }
      });

      n.exclusiveWith.forEach((exId) => {
        if (!nodeMap.has(exId)) {
          errors.push(`Node "${n.id}" references unknown exclusiveWith node "${exId}".`);
        } else {
          const other = nodeMap.get(exId);
          if (!other.exclusiveWith.includes(n.id)) {
            other.exclusiveWith.push(n.id);
          }
        }
      });
    });

    // Cycle detection on prerequisites
    const visitState = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = done
    function hasCycle(id) {
      const st = visitState.get(id);
      if (st === 1) return true;
      if (st === 2) return false;
      visitState.set(id, 1);
      const node = nodeMap.get(id);
      if (node) {
        for (let i = 0; i < node.prerequisites.length; i++) {
          const pId = node.prerequisites[i].nodeId;
          if (nodeMap.has(pId) && hasCycle(pId)) return true;
        }
      }
      visitState.set(id, 2);
      return false;
    }

    for (let i = 0; i < normalizedNodes.length; i++) {
      if (hasCycle(normalizedNodes[i].id)) {
        errors.push(`Prerequisite cycle detected involving node "${normalizedNodes[i].id}".`);
        break;
      }
    }

    // Sanitize history without attaching undefined keys
    const history = Array.isArray(raw.history)
      ? raw.history
          .filter((h) => h && typeof h === 'object')
          .slice(0, 250)
          .map((h, i) => {
            const entry = {
              id: typeof h.id === 'string' ? h.id : `evt-${i}`,
              timestamp:
                typeof h.timestamp === 'string' ? h.timestamp : new Date().toISOString(),
              type: typeof h.type === 'string' ? h.type : 'note',
              summary: typeof h.summary === 'string' ? h.summary : 'Campaign updated',
            };
            if (typeof h.delta === 'number' && Number.isFinite(h.delta)) entry.delta = h.delta;
            if (typeof h.cost === 'number' && Number.isFinite(h.cost)) entry.cost = h.cost;
            if (typeof h.nodeId === 'string' && h.nodeId) entry.nodeId = h.nodeId;
            if (typeof h.level === 'number' && Number.isFinite(h.level)) entry.level = h.level;
            if (typeof h.availableAfter === 'number' && Number.isFinite(h.availableAfter)) {
              entry.availableAfter = h.availableAfter;
            }
            return entry;
          })
      : [];

    if (errors.length > 0) {
      return { valid: false, errors, warnings };
    }

    return {
      valid: true,
      warnings,
      data: {
        campaignName,
        subtitle,
        currencyName,
        availableGold: Math.round(availableGold),
        spentGold: Math.round(spentGold),
        gridSize,
        nodes: normalizedNodes,
        history,
      },
    };
  }

  /**
   * Serializes campaign data cleanly for the JSON editor (uses compact string prereqs when minLevel === 1).
   */
  function serializeForEditor(state) {
    const clean = {
      campaignName: state.campaignName,
      subtitle: state.subtitle,
      currencyName: state.currencyName,
      availableGold: state.availableGold,
      spentGold: state.spentGold,
      gridSize: state.gridSize,
      nodes: state.nodes.map((n) => ({
        id: n.id,
        name: n.name,
        icon: n.icon,
        x: n.x,
        y: n.y,
        currentLevel: n.currentLevel,
        visibility: n.visibility,
        ...(n.revealRequirement ? { revealRequirement: n.revealRequirement } : {}),
        prerequisites: (n.prerequisites || [])
          .map(normalizePrereq)
          .filter(Boolean)
          .map((p) => (p.minLevel === 1 ? p.nodeId : p)),
        prerequisiteMode: n.prerequisiteMode,
        exclusiveWith: n.exclusiveWith,
        levels: n.levels,
      })),
      history: state.history,
    };
    return JSON.stringify(clean, null, 2);
  }

  ST.Schema = {
    normalizePrereq,
    parseStrictNumber,
    validateAndNormalize,
    serializeForEditor,
  };
})(window);
