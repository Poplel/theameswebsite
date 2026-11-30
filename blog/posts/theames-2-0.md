Theames 2.0 changes how it connects to Teams and how it updates. Teams no longer runs with a debugging port open: Theames loads a small extension of its own instead, over an encrypted channel. And Theames no longer installs updates on its own. When something new is available you get a prompt in Teams, and nothing changes until you pick **Update**.

## No more debugging port

Theames 1.x started Teams with WebView2's debugging port open, so any program on your computer could connect to it and control Teams. Theames 2.0 never opens it. It starts Teams with a small browser extension that Theames writes itself, and if Teams is running with a debugging port anyway (left over from 1.x), Theames restarts it without one.

The extension and Theames talk over an encrypted channel. They pair once with a one-time code. After that, each session gets its own AES-256 key from an elliptic-curve key exchange, and every message is encrypted and numbered, so it can't be read, changed or replayed by anything else on your computer. Mods are files the browser injects; Theames never turns text into code.

## Updates you approve

- A small **Theames updates available** box appears in the corner of Teams. **Review** opens the Theames panel, **Later** hides it until something newer comes out.
- In the panel, **Settings** lists each update with its own **Update** button, or **Update all**.
- **Check for updates automatically** turns the background checks off completely. **Check now** still works.
- Each theme's **Check for updates** switch stops that theme from being offered updates at all.

## Hashes on their own server

Every file Theames installs is checked against a SHA-256 hash first. Those hashes now live on their own server, `hashes.pophosting.xyz`, separate from both download servers. The app comes from theames.poplel.xyz and themes from the marketplace, so someone who took over a download server couldn't get a file installed: it wouldn't match the published hash. Theme updates are now checked this way too, not just Theames itself.

## Your theme files are checked too

Theames now remembers the exact SHA-256 of every theme file you've trusted, in an encrypted store kept apart from the themes folder. The key is in the macOS Keychain, or protected by your Windows login. Every time a theme loads, Theames checks the file against that store. A file that changed since you trusted it isn't loaded, and the panel tells you.

Themes installed through an update you approved are trusted automatically. A file you add to the themes folder yourself waits until you click **Trust…** and confirm in Theames' own dialog. Your current themes are trusted once when you upgrade to 2.0.

## Getting it

Download 2.0 from the [home page](/#download). Theames 1.1 with automatic updates on installs 2.0 by itself. After that, every update waits for you to approve it.
