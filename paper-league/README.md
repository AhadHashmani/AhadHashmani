# Paper League

Origami sports arcade — your phone is the racket.

A laptop or TV shows the game. Each player joins by scanning a QR code on their phone and uses the phone’s motion sensors as the controller.

![Paper Tennis scene with origami athletes](docs/tennis-scene.jpg)

## How it works

1. On the laptop or TV, open `http://localhost:3000/`. The lobby creates a room and shows a QR code.
2. On a phone, scan that code. The controller is served over HTTPS on port `8443`, because browsers only expose motion sensors in a secure context.
3. The phone streams orientation and motion. Gravity tilt and gyroscope fusion drive the controller; if sensors are missing or blocked, touch fallback still works.
4. The big screen is the authoritative display: it runs the match, physics, and scoring. The phone reports input.

The phone and the screen need to be on the same network. Phones typically warn once about the development certificate; continue past that prompt to use motion.

## Games

| Game | Players | Notes |
| --- | --- | --- |
| Paper Tennis | 1–2 | Rally on the origami court and swing the phone as the racket. |
| Arcade Tennis | from the lobby | Kaleydo World tennis, opened from the Paper Tennis card. |
| Paper League Golf | 2–8 golfers | Nine-hole office course, stroke play. Phones join the Meeting Room with motion or touch. |
| Paper Hoops | 1–2 | Three-point contest: five racks, two Splash Shots, twenty-seven attempts in sixty seconds. |
| Bowling | 1–4 | Swing and let go; twist on release or pick a hook on the phone. |
| Sword Duel | 1–2 | Slash, block, and parry with the phone as the blade. |
| Archery | 1–2 | Pull back, steady the aim, and release. |
| Home Run Derby | 1–2 | Time the pitch and swing the phone as the bat. |
| Desk Air Hockey | 1–2 | Tilt to slide the mallet; first to seven. |

Coming soon on the lobby: **Flight**, **Paper grand prix**, and **Paper Isles**.

## Architecture

- **Express + Socket.IO server** (`server.js`) listens on HTTP `:3000` for the laptop/TV and HTTPS `:8443` for phones. Both feed the same in-memory relay.
- **Authoritative display.** For Paper League modes the screen holds game state; the server routes packets between the display and the phones.
- **Gravity / gyro motion fusion.** Shared motion code reads gravity for tilt (`shared/motion.js`) and fuses gyroscope integration with the OS orientation stream (`shared/gyro-fusion.js`).
- **Shared golf physics.** Paper League Golf uses one ball simulation in `shared/golf-physics.js` on the display, the aim preview, and the Node tests.
- **Jolt Physics for Paper Hoops.** Shot flight in `shared/hoops.js` runs through Jolt (`jolt-physics`).
- **Installable phone controller.** `public/controller.html` ships a web manifest and service worker so the remote can be added to the home screen.
- **Handle + PIN accounts.** Login is a handle and PIN only. PINs are scrypt-hashed with a per-account salt (`lib/accounts.js`).

Kaleydo World’s five sports (Arcade Tennis, Bowling, Sword Duel, Archery, Home Run Derby) are served from `/kaleydo/`.

## Screenshots

Paper Tennis:

![Paper Tennis](docs/tennis-scene.jpg)

Paper Hoops desktop sequence:

![Paper Hoops desktop capture](docs/captures/hoops-after-desktop.jpg)

Paper League Golf nine-hole scorecard:

![Golf nine-hole scorecard](docs/captures/golf/display-scorecard-9-holes.png)

Golf phone controller:

![Golf phone controller](docs/captures/golf/phone-active.png)

## Run locally

Requires Node.js 22 or newer. HTTPS for the phone needs `openssl` so the server can mint a development certificate.

```bash
cd paper-league
npm ci
npm start
```

Then open `http://localhost:3000/` on the laptop or TV and scan the lobby QR code from a phone.

`npm run dev` restarts the server on file changes.

## Tests

```bash
cd paper-league
npm test
```

This runs the Node test suite in `tests/*.test.mjs`.

## Project layout

```
paper-league/
  server.js              HTTP :3000 display + HTTPS :8443 phone relay
  lib/                   accounts, TLS cert, relay, golf rooms, Kaleydo hub
  shared/                motion, tennis, golf, hoops, and other game rules
  public/                lobby, phone controller, golf phone, static assets
  public/js/             display and controller clients
  kaleydo/               vendored Kaleydo World (Paper Edition)
  tests/                 Node tests
  docs/                  screenshots and captures
  NOTICE.md              third-party notices
```

## Credits

Motion-layer pieces in `shared/motion.js`, `public/js/controller.js`, and `lib/cert.js` are adapted from [OpenWii](https://github.com/pattssun/OpenWii) (MIT).

A complete copy of [Kaleydo World](https://github.com/veersaraf/kaleydo-world) lives in `kaleydo/` and is served at `/kaleydo/` (MIT).

See [`NOTICE.md`](NOTICE.md) for the full third-party list, including Three.js, Jolt Physics, and the other adapted projects.
