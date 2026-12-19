# D&D Roguelite Party Skill Tree

A clean, minimal dark-mode skill tree web app for D&D roguelite campaigns. Players get a public, view-only interactive canvas that updates in real time whenever the DM adjusts gold, unlocks upgrades, drags nodes, or edits the tree JSON.

No Node.js, build step, or server is required—it works immediately by opening `index.html` locally and deploys directly to **GitHub Pages** with **Firebase Firestore** for instant live sync.

---

## Quick Start (Local Mode)

1. Open [index.html](./index.html) directly in your browser.
2. Explore the starter D&D Roguelite skill tree (pan by dragging, zoom with the scroll wheel, press `F` to fit).
3. Click **DM** in the top-right corner and enter the default local passphrase: `dm` (configurable in [config.js](./config.js)).
4. In DM mode you can:
   - Click any node and press **Purchase Level** (automatically deducts Available Gold and adds to Spent Gold), **Grant Free**, **Undo**, or toggle **Player Visibility** (`Visible` / `Mystery` / `Hidden`).
   - Drag nodes directly on the canvas to reposition them on the snap grid (hold `Alt` for free placement).
   - Click **± Gold** to quickly award loot or set the party treasury.
   - Click **Edit JSON** to modify upgrades, costs, levels, prerequisites, or import/export `.json` backups.
   - Click **Player View** to preview exactly what your party sees.

---

## Live Hosting Setup (~5 Minutes): Firebase + GitHub Pages

### Step 1: Create a Free Firebase Project (Spark Tier — No Credit Card)
1. Go to the [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
2. In the left sidebar, go to **Build → Firestore Database → Create database** (choose any region near you, start in **Production mode**).
3. Under **Firestore Database → Rules**, replace the rules with the contents of [firestore.rules](./firestore.rules) and click **Publish**.
4. Under **Firestore Database → Data**, click **Start collection**:
   - Collection ID: `secrets`
   - Document ID: `dm`
   - Field name: `passphrase` | Type: `string` | Value: *choose your secret DM passphrase*
   - Click **Save**.

### Step 2: Connect Your Web App Config
1. In Firebase Console, open **Project Settings** (gear icon) → **Your apps** → click the web icon (`</>`), register a nickname, and copy the `firebaseConfig` object.
2. Paste those values into [config.js](./config.js):
   ```js
   window.SKILL_TREE_CONFIG = {
     firebase: {
       apiKey: '...',
       authDomain: '...',
       projectId: '...',
       storageBucket: '...',
       messagingSenderId: '...',
       appId: '...',
     },
     campaignId: 'main',
     localDmPassphrase: 'dm',
   };
   ```
   *(Firebase web config keys are safe to commit publicly—write access is protected server-side by `firestore.rules` and your private `secrets/dm` passphrase.)*

### Step 3: Publish to GitHub Pages
1. Push this repository to GitHub.
2. In your GitHub repository, go to **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, choose `main` and `/ (root)`, then click **Save**.
4. Open your live GitHub Pages URL (`https://<your-username>.github.io/<repo-name>/`).
5. Click **DM**, enter your Firestore passphrase, and click **Publish Starter Tree** (or paste your own JSON in **Edit JSON**).
6. Share that same URL in your Roll20 chat or handout—your players get a read-only view that updates live without refreshing!

---

## JSON Schema Reference

Click **Edit JSON** in DM mode to edit the entire campaign live with instant validation.

```json
{
  "campaignName": "The Shattered Vault",
  "subtitle": "Permanent Roguelite Party Upgrades",
  "currencyName": "gp",
  "availableGold": 450,
  "spentGold": 350,
  "gridSize": 40,
  "nodes": [
    {
      "id": "oath-vanguard",
      "name": "Doctrine: Vanguard",
      "icon": "shield",
      "category": "Doctrine",
      "description": "A permanent martial commitment to resilience.",
      "x": 320,
      "y": 440,
      "currentLevel": 0,
      "visibility": "visible",
      "prerequisites": [
        "arms-cache",
        { "nodeId": "char-level", "minLevel": 2 }
      ],
      "prerequisiteMode": "all",
      "exclusiveWith": ["oath-reaper"],
      "levels": [
        {
          "cost": 500,
          "title": "Iron Phalanx",
          "effect": "All characters gain +1 AC and +5 maximum Hit Points.",
          "notes": "Optional extra rule clarification."
        }
      ]
    }
  ]
}
```

### Node Fields
| Field | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `id` | Yes | — | Unique string identifier used by prerequisites & exclusions. |
| `name` | Yes | — | Display title of the upgrade. |
| `levels` | Yes | — | Non-empty array of `{ cost, effect, title?, notes? }`. |
| `icon` | No | `"sparkles"` | Built-in SVG icon key (see **Icons** button in JSON editor), any emoji (`"🧪"`), or an image URL. |
| `category` | No | `""` | Short category label shown in the detail drawer. |
| `description` | No | `""` | Overview text displayed above the level list. |
| `x`, `y` | No | auto | Canvas coordinates in pixels (auto-updated when dragging in DM mode). |
| `currentLevel` | No | `0` | Currently purchased rank (`0` to `levels.length`). |
| `visibility` | No | `"visible"` | `"visible"`, `"mystery"` (shown as `???` to players until prerequisites are met), or `"hidden"` (invisible to players until revealed). |
| `prerequisites` | No | `[]` | Array of parent IDs (`"char-level"`) or `{ "nodeId": "char-level", "minLevel": 2 }`. |
| `prerequisiteMode` | No | `"all"` | `"all"` (AND) or `"any"` (OR) when a node has multiple prerequisites. |
| `exclusiveWith` | No | `[]` | Array of node IDs mutually exclusive with this node (applied symmetrically). |

### Keyboard Shortcuts
- `F` — Fit skill tree to screen
- `+` / `-` — Zoom in / out
- `Esc` — Close open drawer or modal
- Hold `Alt` while dragging a node in DM mode — Temporarily disable grid snapping
