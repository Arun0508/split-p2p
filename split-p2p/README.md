# Tandem

Tandem is an installable expense-sharing web app. Each device keeps its own encrypted ledger in the browser. **Hosting publishes the app, not your expenses.** Friends can install it from the same HTTPS link without a GitHub or Vercel account.

**Simplest free setup for personal use:** use [Vercel Hobby](#option-a-vercel-hobby), install the app on each phone, then pair directly or exchange encrypted files. No paid domain, database, API key or always-on computer is required.

| I want to... | Start here |
| --- | --- |
| Try Tandem on my computer | [Run locally](#run-locally) |
| Host from a private personal GitHub repository | [Vercel Hobby](#option-a-vercel-hobby) |
| Publish a static demo from a public repository | [GitHub Pages](#option-b-github-pages) |
| Use an existing deployment | [Install on your phone](#install-on-your-phone) |

This app has not had an independent security review. Use sample expenses to test your setup before relying on it. Only install from a deployment you trust: the host supplies the code that opens your local vault.

## Run locally

Install [Node.js LTS](https://nodejs.org/) (24.x or 26.x, including npm). Open a terminal in the folder containing [package.json](./package.json). In VS Code, choose **Terminal > New Terminal**.

```powershell
npm ci
npm run dev
```

Open the address printed by Vite, normally `http://localhost:5173/`. Press `Ctrl+C` to stop. For **offline use**, build and preview the installable version instead:

```powershell
npm run build
npm run preview
```

Open the printed URL, normally `http://localhost:4173/`. Preview serves the latest successful build from `dist`; rebuild after changes. The development server does not install the offline service worker.

**Use the hosted URL on phones.** `localhost` on a phone refers to the phone, not your computer. A plain HTTP address on your Wi-Fi network is not a substitute for HTTPS. The development, preview and hosted URLs have separate browser storage.

## Put the project on GitHub

Both hosting options below use a GitHub repository. Skip this section if you already pushed the project.

1. Install [Git](https://git-scm.com/downloads). On GitHub, [create an empty repository](https://github.com/new) named `split-p2p`. Do not initialize it with another README, license or `.gitignore`.
2. Choose **Private** for Vercel with a personal repository, or **Public** for GitHub Pages on GitHub Free. A private source repository does not automatically make the deployed site private.
3. In the project folder, run:

```powershell
git init -b main
git add .gitignore README.md package.json package-lock.json index.html tsconfig.json vite.config.ts sw.template.js playwright.config.ts
git add public server src e2e ':(exclude)src/access/preview*.png' ':(exclude)src/access/pwcheck'
git --no-pager diff --cached --name-only
```

Review the file list before committing. **Never publish** backups, exported CSVs, receipts, invitation links or passphrases, device keys, credentials or `.env` files. Keep personal files outside the project. Remove any local test screenshots or reports from the staged list.

4. Replace `YOUR-USERNAME` below with your GitHub username, then run:

```powershell
git commit -m "Add Tandem expense app"
git remote add origin https://github.com/YOUR-USERNAME/split-p2p.git
git push -u origin main
```

Sign in to GitHub if prompted. Pick **one** host below and keep using its stable production URL.

## Option A: Vercel Hobby

The [Hobby plan](https://vercel.com/docs/plans/hobby) is free within its limits for personal, non-commercial use.

1. Sign in at [Vercel](https://vercel.com/new) with GitHub. Choose **Add New > Project** if you're on the dashboard.
2. Import `split-p2p`. If it is missing, grant the Vercel GitHub app access to that repository.
3. Confirm these settings. Vercel usually detects [Vite](https://vercel.com/docs/frameworks/frontend/vite) automatically.

   | Setting | Value |
   | --- | --- |
   | Framework preset | Vite |
   | Root directory | Repository root (`./`) |
   | Install command | `npm ci` |
   | Build command | `npm run build` |
   | Output directory | `dist` |
   | Environment variables | None required |

4. Click **Deploy**. When the build succeeds, open the **production domain** shown on the project, for example `https://your-project.vercel.app/`. Check that it opens in a signed-out browser before inviting friends.
5. [Install on your phone](#install-on-your-phone). Push future changes to `main` to redeploy. Do not install from a temporary preview URL: each hostname gets a separate vault.

## Option B: GitHub Pages

Use a public repository for GitHub Free. Review [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits): Pages is not intended for commercial SaaS or sensitive transactions. Use this option for a personal demo with test data. Project sites under the same `USERNAME.github.io` hostname share a browser origin, so avoid hosting untrusted projects there.

1. In the repository, open **Settings > Pages > Build and deployment**. Set **Source** to **GitHub Actions**. Do not publish the raw `main` branch: this app must be built first.
2. Open **Code > Add file > Create new file**. Name the file `.github/workflows/pages.yml`. Paste this workflow and commit it to `main`:

```yaml
name: Publish Tandem to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npm run build
      - uses: actions/upload-pages-artifact@v4
        with:
          path: dist

  deploy:
    needs: build
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pages: write
      id-token: write
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Publish
        id: deployment
        uses: actions/deploy-pages@v4
```

3. Open **Actions** and wait for both `build` and `deploy` to turn green. Open **Settings > Pages > Visit site**, normally `https://YOUR-USERNAME.github.io/split-p2p/`. Keep the trailing slash.
4. If you created the workflow on GitHub, run `git pull --ff-only origin main` locally before making further changes. Future pushes to `main` publish automatically.

No repository name needs to be hard-coded: [Vite](./vite.config.ts) uses relative asset paths, and the [app manifest](./public/manifest.webmanifest) uses `./` for its start URL and scope.

## Install on your phone

Open the final HTTPS URL while online, in the browser itself rather than a messaging app's built-in viewer.

- **iPhone / iPad:** In Safari, tap **Share > Add to Home Screen**. Turn on **Open as Web App** if offered, then tap **Add**.
- **Android:** In Chrome, tap **Menu > Add to Home screen > Install** or **Install app**, then confirm.

Launch Tandem **from its home-screen icon before creating a vault**. On iOS the installed app and a Safari tab may use separate storage. Choose **Get started**, create your profile and set a local vault password. There is no server-side password reset.

**Test offline mode:** With the installed app open online, create a test group. Once the app has loaded, close it, enable airplane mode, reopen it and unlock. Add a sample expense. Reconnect before trying live sync. If offline loading fails, reopen the production URL online and check that `sw.js` and `manifest.webmanifest` load from the same folder as the app.

## Invite friends and sync for free

1. On the first phone choose **New group > Create group**, then **Invite > Generate invitation**. Share the invitation link privately and send its passphrase separately.
2. On the guest phone open the installed app, choose **Join group**, paste the link and enter the passphrase. Select **Pair with admin**.
3. Choose either method below. Approval grants access to **all group history and receipts**.

**Direct pairing:** On the issuing phone select **Connect to guest**. With both devices open, preferably on the same Wi-Fi, select **Create offer** on one. Paste or scan the offer on the other, choose **Create answer**, return the answer and select **Apply answer**. Compare the device code before approving. For later exchanges, any two current members can open **Sync** and pair again without the admin. Check **Last verified exchange** for that device.

**No live connection:** The guest selects **Join by encrypted file > Download request**. The issuer opens the invitation, chooses **Approve an offline request**, checks the device code and returns the downloaded admission file. The guest imports it under **Admission file**. Existing members can use **Sync > Exchange an encrypted file** to exchange updates in both directions.

Neither static host runs the optional WebSocket signaling helper. Manual pairing and encrypted files work without it. Direct WebRTC can fail across networks; optional signaling helps peers find one another, STUN helps discover routes, and TURN can relay encrypted traffic but may cost money. See the [separate signaling setup](./server/README.md) if needed. Mobile browsers can suspend background connections, so open the app to sync.

## Keep your data safe

- Choose **Backups > Full backup > Download backup**. Save it outside the browser and keep its password separately. A hosting provider cannot restore your vault.
- Before clearing site data, changing domains, switching hosts or replacing a phone, make a full backup. On a fresh installation, choose **Restore backup**. An identity-only backup does not contain expenses.
- Removing a member cannot erase their downloaded history. A disconnected device can still share updates with them until it learns of removal. Reconnect the remaining devices promptly.
