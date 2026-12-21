(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  function createStarterData() {
    const now = new Date().toISOString();
    return {
      campaignName: 'The Shattered Vault',
      subtitle: 'Permanent Roguelite Party Upgrades',
      currencyName: 'gp',
      availableGold: 450,
      spentGold: 350,
      gridSize: 40,
      nodes: [
        {
          id: 'char-level',
          name: 'Character Level',
          icon: 'crown',
          x: 440,
          y: 40,
          currentLevel: 1,
          visibility: 'visible',
          prerequisites: [],
          prerequisiteMode: 'all',
          exclusiveWith: [],
          levels: [
            {
              cost: 200,
              effect: 'All characters are at Level 2.',
            },
            {
              cost: 400,
              effect: 'All characters are at Level 3 and unlock their subclass.',
            },
            {
              cost: 800,
              effect: 'All characters are at Level 4 (ASI or Feat).',
            },
            {
              cost: 1500,
              effect:
                'All characters are at Level 5 (Extra Attack, 3rd-level spells, +3 proficiency).',
            },
          ],
        },
        {
          id: 'healing-potions',
          name: 'Potion of Healing',
          icon: 'flask-conical',
          x: 120,
          y: 240,
          currentLevel: 1,
          visibility: 'visible',
          prerequisites: [{ nodeId: 'char-level', minLevel: 1 }],
          prerequisiteMode: 'all',
          exclusiveWith: [],
          levels: [
            {
              cost: 150,
              effect: 'Each character begins every run with 1 Potion of Healing (2d4+2).',
            },
            {
              cost: 300,
              effect: 'Each character begins every run with 2 Potions of Healing (2d4+2).',
            },
            {
              cost: 600,
              effect:
                'Each character begins every run with 2 Greater Potions of Healing (4d4+4).',
            },
          ],
        },
        {
          id: 'arms-cache',
          name: 'Armory Requisition',
          icon: 'swords',
          x: 440,
          y: 240,
          currentLevel: 0,
          visibility: 'visible',
          prerequisites: [{ nodeId: 'char-level', minLevel: 1 }],
          prerequisiteMode: 'all',
          exclusiveWith: [],
          levels: [
            {
              cost: 250,
              effect:
                'Each character starts with any non-magical weapon or armor worth up to 200 gp.',
            },
            {
              cost: 550,
              effect:
                'Each character chooses one +1 weapon, +1 shield, or +1 spellcasting focus.',
            },
            {
              cost: 1200,
              effect:
                'Each character begins runs with one approved Uncommon magic item.',
            },
          ],
        },
        {
          id: 'scout-network',
          name: 'Cartographer Guild',
          icon: 'compass',
          x: 760,
          y: 240,
          currentLevel: 0,
          visibility: 'visible',
          prerequisites: [{ nodeId: 'char-level', minLevel: 1 }],
          prerequisiteMode: 'all',
          exclusiveWith: [],
          levels: [
            {
              cost: 200,
              effect: 'All characters gain +2 to Initiative rolls.',
            },
            {
              cost: 450,
              effect:
                'Reveal room types one chamber ahead and gain advantage on checks to spot traps.',
            },
          ],
        },
        {
          id: 'short-rest-camp',
          name: 'Field Sanctuary',
          icon: 'tent',
          x: 0,
          y: 440,
          currentLevel: 0,
          visibility: 'visible',
          prerequisites: [{ nodeId: 'healing-potions', minLevel: 1 }],
          prerequisiteMode: 'all',
          exclusiveWith: [],
          levels: [
            {
              cost: 300,
              effect: 'Once per run, the party can complete a Short Rest in 10 minutes.',
            },
            {
              cost: 650,
              effect:
                'Spending Hit Dice during a Short Rest adds +2 extra HP per die spent.',
            },
          ],
        },
        {
          id: 'oath-vanguard',
          name: 'Doctrine: Vanguard',
          icon: 'shield',
          x: 280,
          y: 440,
          currentLevel: 0,
          visibility: 'visible',
          prerequisites: [
            { nodeId: 'healing-potions', minLevel: 1 },
            { nodeId: 'arms-cache', minLevel: 2 },
          ],
          prerequisiteMode: 'all',
          exclusiveWith: ['oath-reaper'],
          levels: [
            {
              cost: 500,
              effect: 'All characters gain +1 AC and +5 maximum Hit Points.',
            },
            {
              cost: 950,
              effect:
                'Once per run, when a character drops to 0 HP, they drop to 1 HP instead.',
            },
          ],
        },
        {
          id: 'oath-reaper',
          name: 'Doctrine: Reaper',
          icon: 'flame',
          x: 600,
          y: 440,
          currentLevel: 0,
          visibility: 'visible',
          prerequisites: [
            { nodeId: 'arms-cache', minLevel: 2 },
            { nodeId: 'scout-network', minLevel: 1 },
          ],
          prerequisiteMode: 'all',
          exclusiveWith: ['oath-vanguard'],
          levels: [
            {
              cost: 500,
              effect: 'Weapon and spell attacks score a critical hit on a 19 or 20.',
            },
            {
              cost: 950,
              effect:
                'Reducing a hostile creature to 0 HP grants +10 temporary HP (once per round).',
            },
          ],
        },
        {
          id: 'gold-magnet',
          name: 'Smuggler Contacts',
          icon: 'coins',
          x: 880,
          y: 440,
          currentLevel: 0,
          visibility: 'visible',
          prerequisites: [{ nodeId: 'scout-network', minLevel: 1 }],
          prerequisiteMode: 'all',
          exclusiveWith: [],
          levels: [
            {
              cost: 350,
              effect: 'Party earns +15% bonus gold from treasure hoards and boss bounties.',
            },
            {
              cost: 700,
              effect: 'Party earns +30% bonus gold and starts runs with 1 Spell Scroll (1st level).',
            },
          ],
        },
        {
          id: 'vault-keystone',
          name: 'Keystone of the Vault',
          icon: 'gem',
          x: 440,
          y: 640,
          currentLevel: 0,
          visibility: 'mystery',
          revealRequirement: 'Unlock either Doctrine and clear Floor 3 of the Vault.',
          prerequisites: [
            { nodeId: 'oath-vanguard', minLevel: 1 },
            { nodeId: 'oath-reaper', minLevel: 1 },
          ],
          prerequisiteMode: 'any',
          exclusiveWith: [],
          levels: [
            {
              cost: 1200,
              effect:
                'Each character starts every run with 1 Heroic Inspiration and 1 extra attunement slot.',
            },
            {
              cost: 2500,
              effect:
                'Unlock the true final chamber of the Shattered Vault and gain +1 to all saving throws.',
            },
          ],
        },
      ],
      history: [
        {
          id: 'evt-seed-1',
          timestamp: now,
          type: 'gold',
          delta: 800,
          summary: 'Expedition treasury funded (+800 gp)',
          availableAfter: 800,
        },
        {
          id: 'evt-seed-2',
          timestamp: now,
          type: 'purchase',
          nodeId: 'char-level',
          nodeName: 'Character Level',
          level: 1,
          cost: 200,
          summary: 'Unlocked Character Level — Lv 1 for 200 gp',
          availableAfter: 600,
        },
        {
          id: 'evt-seed-3',
          timestamp: now,
          type: 'purchase',
          nodeId: 'healing-potions',
          nodeName: 'Potion of Healing',
          level: 1,
          cost: 150,
          summary: 'Unlocked Potion of Healing — Lv 1 for 150 gp',
          availableAfter: 450,
        },
      ],
    };
  }

  ST.createStarterData = createStarterData;
})(window);
