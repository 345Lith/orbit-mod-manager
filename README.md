# Orbit — KSP Mod Manager

A standalone, modern desktop mod manager for **Kerbal Space Program** (Windows). Orbit pulls mod metadata directly from the open-source `CKAN-meta` repository on GitHub and handles downloading, SHA-256 verification, dependency resolution, and installation natively — no `ckan.exe` or Node.js required.

## Download & Install

1. Download the latest `Orbit-Setup-x.x.x.exe` from the [Releases](https://github.com/345Lith/orbit-mod-manager/releases/latest) page.
2. Run the installer and pick where you want Orbit installed (it creates Desktop and Start Menu shortcuts automatically).
3. On launch, Orbit auto-detects your Steam or GOG Kerbal Space Program folder and syncs the mod catalog in the background. Future updates install silently right inside Orbit.

### Windows SmartScreen Warning ("Windows protected your PC")

Because Orbit is a free, open-source project and is **not signed with a paid Windows code-signing certificate**, Windows Defender SmartScreen will likely pop up a blue or red warning box saying the file is unrecognized or potentially unsafe when you first run the installer.

- To continue: click **More info**, then **Run anyway**.
- All mod downloads come strictly from verified `CKAN-meta` catalog entries with SHA-256 hash checks.
- If you prefer not to run prebuilt binaries, the full source code is in this repository and you can build the installer yourself with `npm install && npm run build`.

## What Orbit Includes

- **Native Mod Engine:** Syncs the `CKAN-meta` catalog directly from GitHub, resolves dependencies and conflicts automatically, downloads up to 4 mods in parallel with retries and cancel support, and extracts archives on a background worker thread so the UI stays responsive.
- **Modpack Profiles & Instant Swap:** Snapshot your current mod setup, start from a Clean Slate (Vanilla), rename/update profiles, export/import `.ckan` files, or turn on **Instant Swap** to switch between full modpacks in under a second.
- **Modpacks Hub & Visual Combine:** One-click install for curated and community modpacks. If you install a gameplay or parts pack while you already have visual mods installed, Orbit asks if you want to keep your visuals and combine them into one profile.
- **Discord Share Codes (`ORBIT1:...` / `.orbitpack`):** Export a compact share code for any profile (optionally including custom Parallax `.cfg` tweaks) so friends can paste it in and get your exact verified mod list.
- **Crash & Freeze Doctor:** Scans `KSP.log`, `Player.log`, `settings.cfg`, Parallax configs, and your installed dependencies to catch common freezes (like Hardware MSAA conflicting with Deferred Rendering, graphics memory spikes, or missing dependencies) with 1-click fixes.
- **Graphics Card Check:** Detects your graphics card and memory automatically, warns before installing heavy 4K/8K texture packs on 6 GB or lower cards, and offers a 1-click 1080p safe Parallax preset.
- **Save-Game Protection:** Automatically backs up your KSP `saves/` folder before switching profiles (keeping the latest 12 backups), with an optional setting to keep separate saves per profile.
- **Pause, Pin & Bulk Select:** Temporarily disable mods without deleting them, pin versions so Upgrade All skips them, and multi-select mods for batch installs, pauses, or removals.
- **Guides & Tools:** Built-in KSP flight guides (Orbit, Mun/Minmus, Docking, Duna, Delta-V cheat sheet) with YouTube walkthroughs, Reddit infographics, an embedded Launch Window Planner, an enclosed GameData File Explorer, custom KSP launch flags (`-popupwindow`, `-force-d3d11`), `Ctrl+K` Command Palette, and 6 color themes.

## Building From Source

Requires Node.js 20+ on Windows.

```bash
npm install
npm start        # Run locally in Electron
npm run build    # Build Windows NSIS installer in dist/
```

See [CHANGELOG.md](CHANGELOG.md) for full release history.
