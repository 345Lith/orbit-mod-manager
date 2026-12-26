# Orbit — Modern KSP Mod Manager

A fast, standalone, modern dark-mode mod manager for **Kerbal Space Program** — built as an independent fork using the open-source `CKAN-meta` catalog directly from GitHub (no `ckan.exe` or Node.js required).

## Features
- **100% Standalone Desktop App:** Single Windows installer (`Orbit-Setup-2.0.0.exe`) with instant launch, auto-detected Steam/GOG KSP installs, and zero external dependencies.
- **Native Mod Engine:** Direct GitHub `CKAN-meta` catalog sync (auto-syncs silently on every launch), native dependency & conflict resolver, SHA-256 hash verification, local archive cache, and clean file-tracked uninstallation.
- **Modpack Profiles:** Save your current setup, start from a Clean Slate, rename/customize profiles, export/import `.ckan` modpacks, install directly to any profile, and enable optional **⚡ Instant Swap** (< 0.1s NTFS folder swap).
- **3-Layer Conflict Protection:** Conflict badges while browsing, Compatible-Only filtering (hides both version-incompatible and conflicting mods), and pre-flight Conflict Resolution modals.
- **Enclosed GameData Explorer:** Browse your `GameData` folder and preview `.cfg`/`.json`/`.txt` files right inside Orbit, with 1-click pop-out to Windows File Explorer.
- **Live Game Control:** Launch KSP with mod count badge + automatic **Kill KSP** button whenever `KSP_x64.exe` is running.

## Development
```bash
npm install
npm start
npm run build
```
