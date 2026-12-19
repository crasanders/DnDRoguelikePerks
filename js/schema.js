(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const VALID_VISIBILITY = new Set(['visible', 'mystery', 'hidden']);
  const VALID_PREREQ_MODE = new Set(['all', 'any']);

  /**
   * Validates and normalizes a raw campaign JSON object.
   * Returns { valid: true, data, warnings } or { valid: false, errors }.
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

    const subtitle =
      typeof raw.subtitle === 'string' ? raw.subtitle.trim() : '';

    const currencyName =
      typeof raw.currencyName === 'string' && raw.currencyName.trim()
        ? raw.currencyName.trim()
        : 'gp';

    const availableGold = Number(raw.availableGold ?? 0);
    if (!Number.isFinite(availableGold) || availableGold < 0) {
      errors.push('"availableGold" must be a non-negative number.');
    }

    const spentGold = Number(raw.spentGold ?? 0);
    if (!Number.isFinite(spentGold) || spentGold < 0) {
      errors.push('"spentGold" must be a non-negative number.');
    }

    const gridSizeRaw = raw.gridSize === undefined ? 40 : Number(raw.gridSize);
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
          const cost = Number(lvl.cost);
          if (!Number.isFinite(cost) || cost < 0) {
            errors.push(`${lPrefix}.cost must be a non-negative number.`);
          }
          if (typeof lvl.effect !== 'string' || !lvl.effect.trim()) {
            errors.push(`${lPrefix}.effect must be a non-empty string.`);
          }
          const entry = {
            cost: Number.isFinite(cost) && cost >= 0 ? Math.round(cost) : 0,
            effect: typeof lvl.effect === 'string' ? lvl.effect.trim() : '',
          };
          if (typeof lvl.title === 'string' && lvl.title.trim()) {
            entry.title = lvl.title.trim();
          }
          if (typeof lvl.notes === 'string' && lvl.notes.trim()) {
            entry.notes = lvl.notes.trim();
          }
          normalizedLevels.push(entry);
        });
      }

      const currentLevelRaw = node.currentLevel === undefined ? 0 : Number(node.currentLevel);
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
        errors.push(
          `${prefix} ("${id}"): "prerequisiteMode" must be "all" or "any".`
        );
      }

      const x = node.x === undefined ? idx * 240 : Number(node.x);
      const y = node.y === undefined ? 100 : Number(node.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        errors.push(`${prefix} ("${id}"): "x" and "y" must be finite numbers.`);
      }

      const normalizedPrereqs = [];
      if (node.prerequisites !== undefined) {
        if (!Array.isArray(node.prerequisites)) {
          errors.push(`${prefix} ("${id}"): "prerequisites" must be an array.`);
        } else {
          node.prerequisites.forEach((p, pIdx) => {
            if (typeof p === 'string' && p.trim()) {
              normalizedPrereqs.push({ nodeId: p.trim(), minLevel: 1 });
            } else if (p && typeof p === 'object' && typeof p.nodeId === 'string' && p.nodeId.trim()) {
              const minLevel = p.minLevel === undefined ? 1 : Number(p.minLevel);
              if (!Number.isInteger(minLevel) || minLevel < 1) {
                errors.push(`${prefix}.prerequisites[${pIdx}].minLevel must be an integer >= 1.`);
              } else {
                normalizedPrereqs.push({ nodeId: p.nodeId.trim(), minLevel });
              }
            } else {
              errors.push(
                `${prefix}.prerequisites[${pIdx}] must be a node ID string or { "nodeId": "...", "minLevel": 1 }.`
              );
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
              if (ex.trim() !== id) {
                normalizedExclusive.push(ex.trim());
              }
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
        category: typeof node.category === 'string' ? node.category.trim() : '',
        description: typeof node.description === 'string' ? node.description.trim() : '',
        x: Number.isFinite(x) ? Math.round(x) : 0,
        y: Number.isFinite(y) ? Math.round(y) : 0,
        currentLevel: Number.isInteger(currentLevelRaw)
          ? Math.max(0, Math.min(currentLevelRaw, normalizedLevels.length))
          : 0,
        visibility: VALID_VISIBILITY.has(visibility) ? visibility : 'visible',
        prerequisites: normalizedPrereqs,
        prerequisiteMode: VALID_PREREQ_MODE.has(prerequisiteMode) ? prerequisiteMode : 'all',
        exclusiveWith: Array.from(new Set(normalizedExclusive)),
        levels: normalizedLevels,
      });
    });

    // Cross-reference validation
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
        }
      });
    });

    const history = Array.isArray(raw.history)
      ? raw.history
          .filter((h) => h && typeof h === 'object')
          .slice(0, 250)
          .map((h, i) => ({
            id: typeof h.id === 'string' ? h.id : `evt-${i}`,
            timestamp: typeof h.timestamp === 'string' ? h.timestamp : new Date().toISOString(),
            type: typeof h.type === 'string' ? h.type : 'note',
            summary: typeof h.summary === 'string' ? h.summary : 'Campaign updated',
            delta: typeof h.delta === 'number' ? h.delta : undefined,
            cost: typeof h.cost === 'number' ? h.cost : undefined,
            nodeId: typeof h.nodeId === 'string' ? h.nodeId : undefined,
            nodeName: typeof h.nodeName === 'string' ? h.nodeName : undefined,
            level: typeof h.level === 'number' ? h.level : undefined,
            availableAfter:
              typeof h.availableAfter === 'number' ? h.availableAfter : undefined,
          }))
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
   * Serializes campaign data cleanly for the DM JSON editor (uses compact string prereqs when minLevel === 1).
   */
  function serializeForEditor(state) {
    const clean = {
      campaignName: state.campaignName,
      subtitle: state.subtitle,
      currencyName: state.currencyName,
      availableGold: state.availableGold,
      spentGold: state.spentGold,
      gridSize: state.gridSize,
      nodes: state.nodes.map((n) => {
        const obj = {
          id: n.id,
          name: n.name,
          icon: n.icon,
          category: n.category,
          description: n.description,
          x: n.x,
          y: n.y,
          currentLevel: n.currentLevel,
          visibility: n.visibility,
          prerequisites: (n.prerequisites || [])
            .map((p) => {
              if (typeof p === 'string' && p.trim()) return p.trim();
              if (p && typeof p === 'object' && typeof p.nodeId === 'string' && p.nodeId.trim()) {
                const min = p.minLevel === undefined ? 1 : Number(p.minLevel);
                if (!Number.isFinite(min) || min < 1) return null;
                return min === 1 ? p.nodeId.trim() : { nodeId: p.nodeId.trim(), minLevel: Math.floor(min) };
              }
              return null;
            })
            .filter(Boolean),
          prerequisiteMode: n.prerequisiteMode,
          exclusiveWith: n.exclusiveWith,
          levels: n.levels,
        };
        return obj;
      }),
      history: state.history,
    };
    return JSON.stringify(clean, null, 2);
  }

  ST.Schema = {
    validateAndNormalize,
    serializeForEditor,
  };
})(window);
