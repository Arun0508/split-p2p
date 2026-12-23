# Tandem

Tandem is an installable expense-sharing web app. Each device keeps its own encrypted ledger in the browser. **Hosting publishes the app, not your expenses.** Friends can install it from the same HTTPS link without a GitHub or Vercel account.

**Simplest free setup for personal use:** use [Vercel Hobby](#option-a-vercel-hobby) or [GitHub Pages](#option-b-github-pages), install the app on each phone, then invite friends with one link or QR code. No paid domain, database, API key, account or always-on computer is required.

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
git add .github/workflows/pages.yml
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
   | Environment variables | None required (optional: `VITE_SIGNAL_URL`, see [meeting points](./server/README.md)) |

4. Click **Deploy**. When the build succeeds, open the **production domain** shown on the project, for example `https://your-project.vercel.app/`. Check that it opens in a signed-out browser before inviting friends.
5. [Install on your phone](#install-on-your-phone). Push future changes to `main` to redeploy. Do not install from a temporary preview URL: each hostname gets a separate vault.

## Option B: GitHub Pages

Use a public repository for GitHub Free. Review [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits): Pages is not intended for commercial SaaS or sensitive transactions. Use this option for a personal demo with test data. Project sites under the same `USERNAME.github.io` hostname share a browser origin, so avoid hosting untrusted projects there.

1. In the repository, open **Settings > Pages > Build and deployment**. Set **Source** to **GitHub Actions**. Do not publish the raw `main` branch: this app must be built first.
2. Commit and push the included [Pages workflow](./.github/workflows/pages.yml) to `main`. If you already pushed it before enabling Pages, open **Actions > Publish Tandem to GitHub Pages > Run workflow**, select `main`, and run it again.
3. Open **Actions** and wait for both `build` and `deploy` to turn green. Open **Settings > Pages > Visit site**, normally `https://YOUR-USERNAME.github.io/split-p2p/`. Keep the trailing slash.

Future pushes to `main` publish automatically. The workflow builds the app and publishes only `dist`. No repository secrets are required. Sync works out of the box through free public relays. To use your own free Cloudflare Worker instead, set the optional repository variable `VITE_SIGNAL_URL` ([setup](./server/README.md#option-1-cloudflare-worker-free)).

No repository name needs to be hard-coded: [Vite](./vite.config.ts) uses relative asset paths, and the [app manifest](./public/manifest.webmanifest) uses `./` for its start URL and scope.

## Install on your phone

Open the final HTTPS URL while online, in the browser itself rather than a messaging app's built-in viewer.

- **iPhone / iPad:** In Safari, tap **Share > Add to Home Screen**. Turn on **Open as Web App** if offered, then tap **Add**.
- **Android:** In Chrome, tap **Menu > Add to Home screen > Install** or **Install app**, then confirm.

Launch Tandem **from its home-screen icon before creating a vault**. On iOS the installed app and a Safari tab may use separate storage. Choose **Get started**, create your profile and set a local vault password. There is no server-side password reset.

**Test offline mode:** With the installed app open online, create a test group. Once the app has loaded, close it, enable airplane mode, reopen it and unlock. Add a sample expense. Reconnect before trying live sync. If offline loading fails, reopen the production URL online and check that `sw.js` and `manifest.webmanifest` load from the same folder as the app.

## Invite friends and sync for free

Sync needs no account and no server setup. The same steps work in the same room or in different countries.

1. On your phone choose **New group > Create group**, then **Invite > Generate invitation**. A QR code and an invitation link appear. Keep this screen open.
2. Your friend scans the QR code or opens the link (use **Copy link** or **Share** to send it). Tandem opens on **Join group** with the link filled in; they tap **Join**. If their browser supports it, **Scan QR code** inside the app also works. **On iPhone**, paste the link into the installed app's **Join group** screen, because links and the Camera app open Safari, which has separate storage.
3. When their request appears, compare the device code on both phones and choose **Approve member**. Approval shares **all group history and receipts**. They then choose **View group**.
4. To sync later, open the group on any two members' phones and tap **Sync** on both. The admin doesn't need to be there, and changes pass along through whichever devices meet. Check **Last verified exchange** for each device.

The link contains the invitation passphrase, so anyone who has it can ask to join. Share it privately. Keep **Ask me to approve each person** on, and choose **Revoke invite** when you're done. **Show invitation** reopens an unused invitation's QR code.

**How the phones find each other:** both open the same encrypted "meeting room" on free public relays, swap connection details, then connect directly. The relays see only encrypted messages, IP addresses and timing, never expenses. Both phones must have Tandem open at the same time. Mobile browsers can suspend background connections, so keep the app in front while syncing.

If the status stays on **Reconnecting automatically…** across networks, one side probably blocks direct connections (common on mobile data and corporate Wi-Fi). Add a TURN server under **Sync > Network options**. For your own meeting point, TURN details and privacy notes, see [meeting points](./server/README.md).

## Keep your data safe

- Choose **Backups > Full backup > Download backup**. Save it outside the browser and keep its password separately. A hosting provider cannot restore your vault.
- Before clearing site data, changing domains, switching hosts or replacing a phone, make a full backup. On a fresh installation, choose **Restore backup**. An identity-only backup does not contain expenses.
- Removing a member cannot erase their downloaded history. A disconnected device can still share updates with them until it learns of removal. Reconnect the remaining devices promptly.
