# Platform Jumper

A party game for 2-8 players: climb, don't get caught by the lava, be the last one alive.

Everybody plays on their own device. Open the page to host a room, friends join by scanning the QR code, typing the room
code or opening the shared link. The host's tab has to stay open.

Rooms are private. If the host ticks **Public room** under **Play with friends**, everybody who can reach the server finds
the room there too, with the host's name, as long as it has space and no round is running.

Between rounds the host can remove players with the **×** next to their name. Their browser remembers it and doesn't join
that room again, but that is easy to get around: there are no accounts, and the game trusts what players report.

After a round anybody can ask for a rematch. It starts when everybody has answered, or by itself after 15 seconds.
Whoever chooses **Not now** watches.

- **Move:** arrow keys or A/D, on phones the buttons or **Tilt to steer** (only over HTTPS)
- **Fall faster:** down arrow or S
- **Perfect landing:** hit the yellow pad in the centre of a platform. Every one in a row makes you jump higher.
- **Use item:** space, up arrow or W

Mystery boxes hold one of these items. You can only carry one, and players further down get better odds for the strong
ones.

| Item | Effect |
|---|---|
| 💣 Bomb | Breaks the platforms around you after 1.5 seconds. They come back 5 seconds later. |
| 🛡️ Shield | Blocks the next freeze, swap or lightning aimed at you. |
| ❄️ Freeze | The player ahead can't move sideways for 2 seconds. If you lead, it hits the next one. |
| 🌀 Swap | Trade places with the player ahead. |
| ⚡ Lightning | Shrinks everybody else for 5 seconds: lower jumps, smaller feet. |
| 🚀 Rocket | Shoots you about 30 metres up. |
| 🪶 Feather | Halves your gravity for 5 seconds. |
| 🧱 Builder | Puts a platform right under your feet. |
| 🧲 Magnet | Pulls in nearby boxes for 5 seconds. |

## Bots

The host can add three bots in the lobby or between rounds, alone or together with friends: easy, medium or hard. They
follow the same rules, collect boxes and use items against everybody. The **×** next to a bot removes it. A round
ends when only bots are left.

## Offline pairing

Open the game on both devices before losing access to the server. Keep both tabs open on the same Wi-Fi.

1. The host taps **Play with friends**, then **Offline invite**.
2. The guest taps **Play with friends**, then **Scan invite**, then **Scan with camera**, and scans the host's code.
3. The host taps **Scan reply** and scans the guest's code. Both players should appear in the lobby.

Repeat with a fresh invite for each guest. Invites expire after two minutes. Use the in-game scanner
for both steps. If the browser blocks the camera (common on plain HTTP), choose **Use photo** or
exchange the text codes. The QR tools load with the page and process images on the device.

The codes carry WebRTC connection details, so share them only with your intended player. When the browser
reports connectivity, it also tries Google's public STUN service for up to two seconds while gathering
addresses. Select **Use local addresses only** on both devices before pairing to skip that lookup.

Offline pairing has no relay if devices can't reach each other. Some guest Wi-Fi networks isolate devices or block local address discovery. Try another
network or use a regular room code when the server is available again.

## Development

```bash
bun install # fonts, QR encoder and decoder
bun start   # http://localhost:3000
bun start:https # https://localhost:3443, for tilting on phones (Mac with mkcert)
npm test    # checks the rules and how long rounds last
```

Run one Bun process with `bun start` (default port 3000, configurable with `PORT`). It serves the files and
matches guests to the host by room code. There is no build step. Online rooms require the Bun server.

For room codes and links, each guest tries a direct WebRTC data channel to the host using Google's public STUN service. If that fails,
takes over five seconds or disconnects, that guest uses the Bun WebSocket connection for gameplay instead.
The host's browser runs the game in both cases. Established direct connections can survive a server outage,
but new room-code joins and fallback need a reachable server. If the socket is lost during relay play, rejoin the room.

For internet play, expose the server over HTTPS. A reverse proxy must preserve the Host header and forward
WebSocket upgrades on `/signal/`. Room codes are for playing with friends, not access control.

To join from a phone during development, open the page on your computer through its network address (on a Mac:
`ipconfig getifaddr en0`). With `localhost`, the QR code would point to the phone itself.

Browsers only share the motion sensors over HTTPS. `bun start:https` makes a certificate for the Mac's current network
address. Each phone has to trust it once: send `rootCA.pem` from the folder that `mkcert -CAROOT` prints to the phone and
open it there. On an iPhone, install the profile in Settings and then switch it on under General > About > Certificate
Trust Settings. On Android, install it as a CA certificate in the security settings. Never share `rootCA-key.pem`.
