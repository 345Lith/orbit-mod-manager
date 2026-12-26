# Changelog

All notable changes to Orbit are documented here.

## v2.4.0

### Added
- **Frameless Window Controls:** Removed the native Windows titlebar and integrated minimize, maximize/restore, and close controls directly into Orbit's top bar with window dragging and double-click maximize.
- **Custom Orbit App Icon:** Added a custom KSP-inspired rocket-and-orbit logo across the Windows executable, installer, taskbar, splash screen, favicon, and sidebar.
- **Adaptive Loading Splash Screen:** Added a small floating startup splash screen (nebula, pulsar, and ship flying toward a ringed planet) that clears in ~1 second on fast PCs and stays open longer only if startup is still finishing.
- **Guides Section (Under Tools):** Added a dedicated Guides view with KSP flight tutorials (Orbit, Mun/Minmus, Docking, Duna), a Delta-V cheat sheet, curated YouTube walkthrough cards, Reddit visual infographics, and an embedded Launch Window Planner.
- **Crash Doctor 1-Click Dependency Fix:** Missing dependencies detected by Crash Doctor now include a 1-click install button.

### Changed & Improved
- **Visual & Layout Cleanup:**
  - Moved mod versions next to the author line so card footers stay on a single line without wrapping or clipping.
  - Added a deeper scrim over mod card banners and higher-contrast badge backgrounds so bright GitHub repo previews blend cleanly into dark cards.
  - Arranged Settings color presets in an even 3x2 grid and widened Settings into a 2-column layout to reduce vertical scrolling.
  - Reorganized Profile cards into a two-tier action layout (full-width switch button on top, uniform utility buttons below) and fixed clipped `+N more` mod tags on Profiles and Modpacks cards.
  - Replaced the duplicate-looking top search bar with a compact `Commands (Ctrl K)` trigger, renamed `Mission Telemetry` to `System Overview`, unified launch button gradients with the active color theme, and refined the active sidebar indicator.

### Fixed
- Fixed Crash Doctor's log parser missing `[ModName][Error]` entries (e.g. Scatterer duplicate instance logs) and enabled line wrapping in the recent errors box.
- Fixed upgrading a paused (disabled) mod so it stays paused after updating instead of silently re-enabling.
- Disabled the "Browse Folder" button in the Mod Detail drawer when a mod is paused so it no longer triggers a folder-not-found error.
- Improved Category Ribbon and search placeholder behavior on narrower windows (`1000x700`).

---

## v2.3.0

### Added
- Parallel mod downloads (1x-4x concurrent threads) with automatic retries, cancel support, off-thread zip extraction, and an auto-clearing Download Queue drawer.
- Crash & Freeze Doctor for scanning `KSP.log`, `Player.log`, `settings.cfg`, and Parallax configs.
- Automatic Graphics Card Check with 4K/8K texture warnings and 1-click 1080p Parallax tuning.
- Smart Visual Modpack Combine when installing gameplay or parts packs on top of installed visual mods.
- Save-Game auto-backups before profile switching, optional per-profile save isolation, and backup restore manager.
- Discord Share Codes (`ORBIT1:...` and `.orbitpack`) with optional Parallax `.cfg` bundling.
- Quick mod pause/resume without uninstalling, version pinning, bulk select mode, KSP launch options, playtime tracking, and `Ctrl+K` Command Palette.

### Changed
- Renamed Mission Control to Dashboard, rewrote Settings descriptions in plain English, disabled image dragging across the app, and fixed smooth open/close animations on right-side drawers even when Windows minimize animations are turned off.

---

## v2.2.0
- Redesigned Dashboard launchpad, SpaceDock and GitHub mod banner images, 3D cursor-tilt cards, 6 color themes, first-boot setup modal, and fixed silent background auto-updater.

## v2.1.0 - v2.1.1
- Added Modpacks Hub (official + community presets), live download speed/ETA formatting, and improved auto-updater.

## v2.0.3 - v2.0.4
- Standalone native mod engine (zero `ckan.exe` dependency), silent in-app GitHub Releases updater, and slim fast-boot catalog.
