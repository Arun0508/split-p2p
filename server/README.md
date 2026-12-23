# Optional WebRTC signaling

For manual pairing, leave this helper off. On the same network, choose **Create offer** on one device, scan or paste it on the other and choose **Create answer**. Send the answer back and choose **Apply answer**. Exchange codes in private; they include temporary WebRTC credentials and network details.

## Running the helper

With the project's Node dependencies installed, run `npm run signal` from the project root. By default it listens on `ws://127.0.0.1:8787` (same computer only). Supply `HOST` and `PORT` environment variables to change the binding. On a trusted LAN, for example, in PowerShell:

```powershell
$env:HOST = '0.0.0.0'
$env:PORT = '8787'
$env:SIGNAL_ORIGIN = 'http://192.168.1.20:5173'
npm run signal
```

Replace the example origin with the exact origin of the **app**, without a trailing slash. If `SIGNAL_ORIGIN` is unset, all origins are accepted. An origin check is not authentication. For shared deployments, restrict network access and rate-limit upgrades. Put the helper behind a TLS reverse proxy forwarding WebSocket upgrades and the Origin header, with an idle timeout above 130 seconds. Disable request/body logging. Use `wss://` in production or from HTTPS; plain `ws://` exposes signaling to the network. Use HTTPS or localhost for browser features such as camera access.

Enter the same reachable **Signaling server URL** (for example `wss://signal.example.org`) on both devices and press **Connect**. Only that public URL is remembered locally; do not put secrets in it. The app supplies the room. Keep both devices in the same shared context. A lost connection retries automatically until disconnect, lock, or context change. Stop the helper with Ctrl+C; established DataChannels continue working.

## Limits and privacy

- One Node process, no disk storage or room list. At most 256 clients, 128 transient rooms, two clients per room. Clients have 10 seconds to join. Empty matches expire after two minutes; matched pairs have 45 seconds to negotiate. Dropping a client removes its room. No offline delivery.
- The server sees IPs, opaque room IDs and WebRTC network details. It accepts text signaling frames up to 32 KiB and forwards only one data-channel SDP offer and one answer, then closes both sockets. It does not log these messages, authenticate memberships, receive expense records, or proxy application data.
- The helper is not a STUN or TURN server. If direct pairing fails, check LAN isolation and firewall settings, try a trusted STUN server under **Network options**, or explicitly enable **Allow TURN relay** with your own short-lived credentials. A TURN relay carries encrypted traffic and can see connection metadata. Credentials stay in memory for the current connection and retries.
