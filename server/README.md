# Meeting points for sync

Two devices sync over a direct, encrypted WebRTC connection. To find each other, they first swap a few short messages through a **meeting point**. Tandem encrypts these messages with a key derived from the invitation or group. A meeting point only sees scrambled text, a random room ID, IP addresses and timing. It never receives expenses, and it cannot read or change sync data.

The app tries every configured meeting point at the same time and uses whichever answers:

| Meeting point | Setup | Good for |
| --- | --- | --- |
| Public Nostr relays (default) | None, no account | Any static host, including GitHub Pages |
| Your Cloudflare Worker (optional) | Free Cloudflare account, one deploy | Not depending on public relays |
| Node relay ([signal.mjs](./signal.mjs)) | A computer running Node.js | Local testing or your own server |

## Option 1: Cloudflare Worker (free)

The [Worker](./worker/index.js) uses WebSockets and SQLite-backed Durable Objects, which are available on the Workers Free plan. Personal use normally stays well within the [free limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).

1. Optional: in [wrangler.jsonc](./worker/wrangler.jsonc), restrict which sites may use your Worker, for example `"ALLOWED_ORIGINS": "https://YOUR-USERNAME.github.io"`. Use only the scheme and host: no `/split-p2p/` path and no trailing slash. Separate several origins with commas. This isn't authentication (messages are encrypted anyway), but it stops other websites from using your quota.
2. Deploy from the project folder:

   ```powershell
   cd server\worker
   npm install
   npx wrangler login
   npx wrangler deploy
   ```

   `wrangler login` opens a browser so you can sign in to, or create, a free Cloudflare account. The first deploy may ask you to choose a `workers.dev` subdomain. It prints an address like `https://tandem-signal.YOUR-SUBDOMAIN.workers.dev`.
3. In your GitHub repository, open **Settings > Secrets and variables > Actions > Variables > New repository variable**. Set the name to `VITE_SIGNAL_URL` and the value to the printed address. `https://` and `wss://` both work. The address isn't secret; it's built into the public app.
4. Open **Actions > Publish Tandem to GitHub Pages > Run workflow** to rebuild the app. On Vercel, add the same environment variable and redeploy.

If Wrangler reports `self-signed certificate in certificate chain` (common on company networks), first run `$env:NODE_OPTIONS = '--use-system-ca'` in the same terminal.

To try the Worker locally, run `npx wrangler dev` in `server\worker`, then start the app with `$env:VITE_SIGNAL_URL = 'ws://127.0.0.1:8787'; npm run dev` from the project folder.

## Option 2: Node relay

With the project's dependencies installed, run `npm run signal` from the project folder. By default it listens on `ws://127.0.0.1:8787` (this computer only). Use `HOST`, `PORT` and `SIGNAL_ORIGIN` to change this, for example in PowerShell:

```powershell
$env:HOST = '0.0.0.0'
$env:PORT = '8787'
$env:SIGNAL_ORIGIN = 'https://YOUR-USERNAME.github.io'
npm run signal
```

If `SIGNAL_ORIGIN` is unset, all origins are accepted. For internet use, put the relay behind a TLS reverse proxy that forwards WebSocket upgrades and the `Origin` header. Pages served over HTTPS can only use `wss://`. Build the app with `VITE_SIGNAL_URL` set to the public address.

## Build settings

Set these as environment variables when running `npm run build` or `npm run dev`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `VITE_SIGNAL_URL` | None | Your Worker or Node relay. Separate several with commas. |
| `VITE_NOSTR_RELAYS` | Five public relays (see [config.ts](../src/peer/config.ts)) | `wss://` relay addresses, or `none` to turn them off |
| `VITE_STUN_URLS` | Cloudflare and Google STUN | `stun:` addresses, or `none` |

## Protocol and limits

Both relays speak the same protocol. A client opens a WebSocket to `/r/<room>`, where the room is 16–128 characters of `A-Z a-z 0-9 _ -`. Each text frame is forwarded unchanged to the other sockets in that room, never back to the sender. Nothing is stored and there is no offline delivery.

- At most 8 sockets per room (HTTP 429 when full), 16 KiB per frame and 40 frames per minute per socket. Binary frames and floods close the socket.
- Sockets are closed after 10 minutes; the app reconnects automatically while sync is open.
- Origins not in the allow-list get HTTP 403, and unknown paths get 404. The Node relay also caps itself at 512 clients and 256 rooms (HTTP 503).

## Privacy and connection notes

- Public Nostr relays are run by third parties. Tandem sends ephemeral events (kind 25050) signed with a throwaway key, but relay operators can still log IP addresses and timing.
- Anyone holding an invitation link can ask to join. With **Ask me to approve each person** turned on (the default), compare the device code before approving. Share links privately and revoke them when you're done.
- Both devices must have Tandem open at the same time.
- **STUN** (Cloudflare and Google by default, no account needed) helps devices on different networks find a direct route. Some mobile carriers and strict firewalls block direct connections. In that case, add a **TURN** server under **Sync > Network options**, then choose **Reconnect with these settings**. TURN providers such as Cloudflare Realtime need an account and may charge above their free allowance. A TURN server relays only encrypted traffic, but it can see connection metadata. TURN credentials are kept in memory only.
