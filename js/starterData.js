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
          category: 'Core',
          description:
            'Permanently elevates the starting character level of every party member across all runs.',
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
              title: 'Level 2',
              effect: 'All characters are at Level 2.',
            },
            {
              cost: 400,
              title: 'Level 3',
              effect: 'All characters are at Level 3 and unlock their subclass.',
            },
            {
              cost: 800,
              title: 'Level 4',
              effect: 'All characters are at Level 4 (ASI or Feat).',
            },
            {
              cost: 1500,
              title: 'Level 5',
              effect:
                'All characters are at Level 5 (Extra Attack, 3rd-level spells, +3 proficiency).',
            },
          ],
        },
        {
          id: 'healing-potions',
          name: 'Potion of Healing',
          icon: 'flask',
          category: 'Supplies',
          description:
            'Restocks each adventurer with reliable alchemical healing at the start of every expedition.',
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
              title: 'Standard Vial',
              effect: 'Each character begins every run with 1 Potion of Healing (2d4+2).',
            },
            {
              cost: 300,
              title: 'Bandolier',
              effect: 'Each character begins every run with 2 Potions of Healing (2d4+2).',
            },
            {
              cost: 600,
              title: 'Greater Brew',
              effect:
                'Each character begins every run with 2 Greater Potions of Healing (4d4+4).',
            },
          ],
        },
        {
          id: 'arms-cache',
          name: 'Armory Requisition',
          icon: 'swords',
          category: 'Combat',
          description:
            'Grants access to superior weapons, armor, and arcane foci from the expedition quartermaster.',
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
              title: 'Masterwork Gear',
              effect:
                'Each character starts with any non-magical weapon or armor worth up to 200 gp.',
            },
            {
              cost: 550,
              title: '+1 Armaments',
              effect:
                'Each character chooses one +1 weapon, +1 shield, or +1 spellcasting focus.',
            },
            {
              cost: 1200,
              title: 'Uncommon Relic',
              effect:
                'Each character begins runs with one approved Uncommon magic item.',
            },
          ],
        },
        {
          id: 'scout-network',
          name: 'Cartographer Guild',
          icon: 'compass',
          category: 'Exploration',
          description:
            'Improves dungeon intelligence, trap detection, and tactical initiative for the entire party.',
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
              title: 'Forward Scouts',
              effect: 'All characters gain +2 to Initiative rolls.',
            },
            {
              cost: 450,
              title: 'Dungeon Maps',
              effect:
                'Reveal room types one chamber ahead and gain advantage on checks to spot traps.',
            },
          ],
        },
        {
          id: 'short-rest-camp',
          name: 'Field Sanctuary',
          icon: 'tent',
          category: 'Supplies',
          description:
            'Reinforces camp wards so the party recovers more reliably between deadly encounters.',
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
              title: 'Quick Breather',
              effect: 'Once per run, the party can complete a Short Rest in 10 minutes.',
            },
            {
              cost: 650,
              title: 'Restorative Hearth',
              effect:
                'Spending Hit Dice during a Short Rest adds +2 extra HP per die spent.',
            },
          ],
        },
        {
          id: 'oath-vanguard',
          name: 'Doctrine: Vanguard',
          icon: 'shield',
          category: 'Doctrine',
          description:
            'A permanent martial commitment to resilience and frontline control. Mutually exclusive with Doctrine: Reaper.',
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
              title: 'Iron Phalanx',
              effect: 'All characters gain +1 AC and +5 maximum Hit Points.',
            },
            {
              cost: 950,
              title: 'Unbreakable Line',
              effect:
                'Once per run, when a character drops to 0 HP, they drop to 1 HP instead.',
            },
          ],
        },
        {
          id: 'oath-reaper',
          name: 'Doctrine: Reaper',
          icon: 'flame',
          category: 'Doctrine',
          description:
            'A permanent martial commitment to overwhelming lethality. Mutually exclusive with Doctrine: Vanguard.',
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
              title: 'Keen Edge',
              effect: 'Weapon and spell attacks score a critical hit on a 19 or 20.',
            },
            {
              cost: 950,
              title: 'Executioner Momentum',
              effect:
                'Reducing a hostile creature to 0 HP grants +10 temporary HP (once per round).',
            },
          ],
        },
        {
          id: 'gold-magnet',
          name: 'Smuggler Contacts',
          icon: 'coins',
          category: 'Economy',
          description:
            'Fences recovered relics at a premium and negotiates better bounties across runs.',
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
              title: 'Appraiser Eye',
              effect: 'Party earns +15% bonus gold from treasure hoards and boss bounties.',
            },
            {
              cost: 700,
              title: 'Black Market Ledger',
              effect: 'Party earns +30% bonus gold and starts runs with 1 Spell Scroll (1st level).',
            },
          ],
        },
        {
          id: 'vault-keystone',
          name: 'Keystone of the Vault',
          icon: 'gem',
          category: 'Endgame',
          description:
            'An ancient planar resonance unlocked once the party masters either martial doctrine.',
          x: 440,
          y: 640,
          currentLevel: 0,
          visibility: 'mystery',
          prerequisites: [
            { nodeId: 'oath-vanguard', minLevel: 1 },
            { nodeId: 'oath-reaper', minLevel: 1 },
          ],
          prerequisiteMode: 'any',
          exclusiveWith: [],
          levels: [
            {
              cost: 1200,
              title: 'Planar Spark',
              effect:
                'Each character starts every run with 1 Heroic Inspiration and 1 extra attunement slot.',
            },
            {
              cost: 2500,
              title: 'Ascendant Party',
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
          summary: 'Unlocked Character Level — Lv 1 (Level 2) for 200 gp',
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
          summary: 'Unlocked Potion of Healing — Lv 1 (Standard Vial) for 150 gp',
          availableAfter: 450,
        },
      ],
    };
  }

  ST.createStarterData = createStarterData;
})(window);
