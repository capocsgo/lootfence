# LOOTFENCE — ROB RUN Companion (Open-Source Client)

**[lootfence.com](https://lootfence.com)**

LOOTFENCE is a community companion app for [ROB RUN](https://store.steampowered.com/app/4262460) — live intel, timers, bag scanner, an in-game HUD overlay, a global crews board and calculators. This repository contains the **open-source client shell**: the Windows desktop launcher, the in-game overlay, the web UI, and the packaged game-data reference DBs.

The companion backend (`server.js`) that powers live stats, licensing and the community hub is **proprietary** and not part of this repository — the client talks to it over `http://localhost:7474`.

## Repository layout

| Path | What it is |
|---|---|
| `launcher/` | `LOOTFENCE.exe` — native WinForms + WebView2 shell. Spawns the companion server hidden, opens the UI in one chromeless window, system-tray menu, single-instance. Compiles with the .NET Framework `csc.exe` — no installs needed. |
| `overlay/` | `lootfence-overlay.exe` — transparent always-on-top in-game HUD (role/state/timers). Compiles with `csc.exe` (`build-hud.ps1`). |
| `desktop/` | Electron shell (`main.js`) — alternative desktop frontend for development (`npm run desktop:dev`). |
| `public/` | The web UI served by the companion server (city/run/crews/vault/tools/wire views + overlay page). |
| `data/` | Reference DBs extracted from public ROB RUN data sources — items, keys, locations, error codes. |
| `build-*.ps1` | Release/build scripts. |

## Building the Windows app

Requires Windows 10/11 + .NET Framework (preinstalled) + the WebView2 assemblies in `launcher/lib/` (already included):

```powershell
.\build-app.ps1   # -> lite\LOOTFENCE.exe
```

`build-app.ps1` compiles the launcher, then stages `lite/` with `server.js`, `public/`, `data/`, `runtime/node.exe` and `overlay/` from a full source checkout.

## Code signing

Release binaries are signed through [SignPath.io](https://signpath.io) — see `.github/workflows/sign.yml`. Only artifacts built by GitHub Actions from this repository are signed.

## License

MIT — see [LICENSE](LICENSE). Game data in `data/` is extracted from public sources and credited therein; it is not affiliated with or endorsed by Kefir.
