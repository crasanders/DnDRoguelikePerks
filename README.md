# D&D Roguelite Party Skill Tree

A clean, minimal dark-mode skill tree web app for D&D roguelite campaigns. Players get a public, view-only interactive canvas that updates in real time whenever the DM adjusts gold, unlocks upgrades, or toggles visibility—while campaign setup (JSON editing and grid positioning) is isolated behind a signed-in **Admin Mode**.

No Node.js, build step, or server is required—it works immediately by opening `index.html` locally and deploys directly to **GitHub Pages** with **Firebase Firestore + Firebase Auth** for instant live sync.

---

## Roles & Modes

| Role | How to Access | Capabilities |
| :--- | :--- | :--- |
| **Player** | Default public URL | View-only tree, inspect all upgrade levels & costs, view Active Perks and History. |
| **DM Mode** *(Session use)* | Click **DM** in the top bar & enter passphrase | Purchase upgrades (auto gold accounting), Undo Lv, adjust party gold (`± Gold`), toggle node Player Visibility (`Visible` / `Mystery` / `Hidden`), and preview `Player View`. Cannot edit JSON or drag nodes. |
| **Admin Mode** *(Campaign setup)* | Append `#admin` to the URL (e.g. `index.html#admin`) & sign in with Email + Password | All DM controls **plus** visual node editing (click any node to edit text, icons, costs, levels, prerequisites, exclusions, duplicate/delete), **Add Node** (or double-click empty canvas), **Arrange** (auto-layout), **Costs** (total & per-upgrade cost breakdown), **Settings** (campaign name, subtitle, currency, grid snap), **drag-to-move nodes** (hold `Alt` to disable grid snap), and **Edit JSON** (`.json` import/export & backups). Stays signed in across refreshes until you click **Sign Out**. |

---

## Quick Start (Local Mode)

1. Open [index.html](./index.html) directly in your browser.
2. **DM Mode (session testing):** Click **DM** in the top-right corner and enter the default local passphrase: `dm` (configurable in [config.js](./config.js)).
3. **Admin Mode (setup testing):** Add `#admin` to the end of the browser URL (`.../index.html#admin`) and sign in with the default local credentials from [config.js](./config.js):
   - Email: `admin@local`
   - Password: `admin`

---

## Live Hosting Setup (~5 Minutes): Firebase + GitHub Pages

### Step 1: Create a Free Firebase Project (Spark Tier — No Credit Card)
1. Go to the [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
2. **Enable Admin Authentication:**
   - Go to **Build → Authentication → Get started → Sign-in method → Email/Password** → toggle **Enable** (leave "Email link" off) and **Save**.
   - Under **Authentication → Users**, click **Add user** and create your single Admin email & password.
3. **Create Firestore Database:**
   - Go to **Build → Firestore Database → Create database** (choose a region near you, start in **Production mode**).
   - Under **Firestore Database → Rules**, paste the contents of [firestore.rules](./firestore.rules) and click **Publish**.
4. **Create the `secrets/dm` Document:**
   - Under **Firestore Database → Data**, click **Start collection**:
     - Collection ID: `secrets`
     - Document ID: `dm`
     - Field 1: `passphrase` (`string`) = *your DM session passphrase*
     - Field 2: `adminEmail` (`string`) = *the exact Admin email you created in step 2*
   - Click **Save**.

> **How security works:** [firestore.rules](./firestore.rules) enforces a 2-document split server-side:
> - `campaigns/main` stores tree definitions, costs, and coordinates (**Admin sign-in required** to write).
> - `campaigns/main/state/session` stores live gold, unlocked ranks, node visibility, and history (**Admin sign-in OR valid DM passphrase** allowed to write).
> Both documents are merged seamlessly in the app and in **Edit JSON**.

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
     localAdmin: {
       email: 'admin@local',
       password: 'admin',
     },
   };
   ```
   *(Firebase web config keys are public by design—writes are protected server-side by `firestore.rules`, Firebase Auth, and your private `secrets/dm` document.)*

### Step 3: Publish to GitHub Pages
1. Push this repository to GitHub.
2. In your GitHub repository, go to **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, choose `main` and `/ (root)`, then click **Save**.
4. Open your live GitHub Pages URL with `#admin` appended (`https://<your-username>.github.io/<repo-name>/#admin`), sign in with your Admin account, and click **Publish Starter Tree** (or paste your custom JSON in **Edit JSON**).
5. Share the plain URL (without `#admin`) in your Roll20 chat or handout—players get a view-only tree that updates live without refreshing!

---

## JSON Schema Reference

Sign in as Admin (`#admin`) and click **Edit JSON** to edit the entire campaign live with instant validation.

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
      "x": 280,
      "y": 440,
      "currentLevel": 0,
      "visibility": "visible",
      "prerequisites": [
        "healing-potions",
        { "nodeId": "arms-cache", "minLevel": 2 }
      ],
      "prerequisiteMode": "all",
      "exclusiveWith": ["oath-reaper"],
      "levels": [
        {
          "cost": 500,
          "effect": "All characters gain +1 AC and +5 maximum Hit Points."
        }
      ]
    }
  ]
}
```

### Top-Level Fields
| Field | Default | Description |
| :--- | :---: | :--- |
| `campaignName` | `"Party Skill Tree"` | Title displayed in the top bar. |
| `subtitle` | `""` | Optional subtitle shown under the campaign name. |
| `currencyName` | `"gp"` | Currency suffix used for costs and gold totals. |
| `availableGold` | `0` | Current party gold available to spend. |
| `spentGold` | `0` | Cumulative gold spent on upgrades (shown in Active Perks). |
| `gridSize` | `40` | Grid snap spacing in pixels (`10`–`200`) when dragging nodes in Admin mode. |
| `nodes` | `[]` | Array of upgrade node objects (see below). |
| `history` | `[]` | Optional ledger of recent purchases, undos, and gold changes (newest first). |

### Node Fields
| Field | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `id` | Yes | — | Unique string identifier used by prerequisites & exclusions. |
| `name` | Yes | — | Display title of the upgrade. |
| `levels` | Yes | — | Non-empty array of `{ cost, effect }`. |
| `icon` | No | `"sparkles"` | Any [Lucide](https://lucide.dev/icons) icon name or `lucide.dev/icons/...` URL, any emoji (`"🧪"`), or any direct image URL. |
| `x`, `y` | No | auto | Canvas coordinates in pixels (auto-updated when dragging in Admin mode). |
| `currentLevel` | No | `0` | Currently purchased rank (`0` to `levels.length`). |
| `visibility` | No | `"visible"` | `"visible"`, `"mystery"` (shown as `???` until the DM reveals it), or `"hidden"` (invisible to players until the DM explicitly reveals it). |
| `revealRequirement` | No | `""` | Optional custom text shown to players on a `"mystery"` upgrade explaining how to uncover it. |
| `prerequisites` | No | `[]` | Array of parent IDs (`"char-level"`) or `{ "nodeId": "char-level", "minLevel": 2 }`. |
| `prerequisiteMode` | No | `"all"` | `"all"` (AND) or `"any"` (OR) when a node has multiple prerequisites. |
| `exclusiveWith` | No | `[]` | Array of node IDs mutually exclusive with this node (applied symmetrically). |
