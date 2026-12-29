# Paper League on GitHub Pages

Build in a clean checkout with Node 22+ from the paper-league directory.

    npm ci
    node tools/pages/build.mjs /tmp/paper-site
    node tools/pages/check.mjs https://ahadhashmani.github.io/AhadHashmani/

The output directory must be empty. Publish its contents, including .nojekyll, to the root of the gh-pages branch. The build assumes the /AhadHashmani/ project path. Set PAPER_CHROMIUM to an installed Chromium executable if Playwright has no matching browser. The test enables loopback and fake media for two isolated browser contexts on one host. It never submits feedback.

The display hosts a guest room. Keep it open and pair through the QR. PeerJS Cloud handles discovery. Game inputs go over WebRTC, with BroadcastChannel for tabs sharing a browser. On restricted networks try the same private Wi-Fi or use screen controls. A refresh creates a new room. The Pages version has no central sign-in, persistent scores or automatic uploads. Consent-based playtest counts stay in the display tab. Feedback opens a public GitHub issue draft for the player to review.

## Adding games

Keep rules in shared modules and use the existing room events for inputs, HUD and feedback. The Pages adapter reuses the same relay as Node. Use the Grand Prix selection in check.mjs as a pairing test for a new game, then test physical motion separately. Keep any new asset roots in the build path list.

The screen/controller split follows the same pattern as [HappyFunTimes](https://github.com/greggman/HappyFunTimes). [PeerJS](https://github.com/peers/peerjs) supplies the connection layer. For another physics sport, compare [cannon-es examples](https://github.com/pmndrs/cannon-es/tree/master/examples) with the existing Jolt implementation before adding another engine.
