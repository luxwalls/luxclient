# Lux Client

A Minecraft Java Edition launcher and client, in the spirit of [Snowball Client](https://github.com/met4a/snowball-client):

- an **instance-based launcher** (Electron + TypeScript) in the spirit of Prism Launcher
- a **Fabric client mod** with a radial control menu, HUD and quality-of-life modules, in the spirit of Lunar Client

> ⚠️ **Status: Phase 1 — launcher shell in active development.** The client mod is Phase 3.

## What runs today

Phase 1 scope:

- Instances with isolated game directories (version, loader, Java, memory, arguments, window size)
- Minecraft versions fetched from Mojang's version manifest
- Libraries + assets download with SHA-1 verification
- Java detection (`JAVA_HOME`, `PATH`, vendor folders) + Mojang runtime download
- Microsoft (OAuth 2.0 + PKCE → XBL → XSTS) **and** offline accounts
- Live game log capture, crash detection

## Requirements

| Part | Needs |
| --- | --- |
| Launcher | Node.js 22+, npm |
| Playing | Java 21+ runtime (auto-downloaded if missing) |

## Quick start

```bash
cd launcher
npm install
npm run typecheck
npm test
npm start
```

## Roadmap

| Phase | Scope |
| --- | --- |
| 1 | Launcher shell (this phase): instances, Mojang download pipeline, Java, auth, log capture, launch |
| 2 | Mod manager: Modrinth browser, dependency resolution, performance profiles (Sodium-based stacks) |
| 3 | Client mod: Fabric mod with radial menu, HUD, QoL modules (CLIENT, FPS BOOST, RENDER, MISC, QOL, STORAGE categories) |

## Values

- **No cheats.** No ESP, X-ray, reach, aim assistance, combat automation or anti-cheat bypasses. Client-side, visual or informational modules only.
- **Safe by default.** Only HTTPS downloads, checksummed files, sandboxed renderer, encrypted tokens.
- **MIT licensed.**

## Credits

Architecture inspired by Snowball Client (MIT), Prism Launcher (GPLv3) and MultiMC (Apache-2.0).

## License

MIT — see [LICENSE](./LICENSE).
