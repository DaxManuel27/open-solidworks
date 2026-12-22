# AGENTS.md

Guidance for AI coding agents and human contributors working in this repository.
Read [docs/plan.md](docs/plan.md) first for the vision, phases and architecture.

## Architecture

- `apps/desktop`: Electron + React + TypeScript UI. The renderer is sandboxed and reaches the
  outside world only through the preload API (`window.openforge`).
- `crates/*`: the Rust core, fully separate from the UI. The desktop app runs the `openforge`
  binary as `openforge serve` and talks to it over JSON-RPC 2.0 (`of-protocol`). The same binary
  exposes a CLI and an MCP server.
- Crate dependencies point one way: `openforge` → `of-assembly` → `of-model`, `of-mate`;
  `openforge` → `of-io`, `of-protocol`; `of-model` → `of-sketch`, `of-geom` → `of-kernel-sys`.
  `of-mate` (the assembly mate solver) depends only on `glam` and `nalgebra`. Lower crates
  never depend on higher ones.
- `of-kernel-sys` is the only crate that touches C++ (OpenCASCADE). All `unsafe` lives
  there. Everything above it is safe Rust. The sketch solver lives in `of-sketch`; the mate solver in `of-mate`.
- Topological naming: faces and edges get stable IDs in `of-model`. Features reference geometry
  through those IDs, never through raw kernel indices.

## Conventions

- Rust edition 2024. `cargo fmt`, and `cargo clippy --all-targets -- -D warnings` must be clean.
- TypeScript: strict mode, Prettier (no semicolons, single quotes, width 100), ESLint clean.
- Units inside the core are millimetres and radians. Convert only at the UI boundary.
- Prefer small, focused crates and modules. Add a test with every behaviour change.
- Don't commit build output (`target/`, `out/`, `dist/`) or downloaded OpenCASCADE binaries.

## Branches

`main` is the release branch and only moves when a phase is complete. Work happens on the current
phase branch (`phase-1`, `phase-2`, …) or on short-lived branches off it. Merge the phase branch into
`main` and push only when the phase is done and the [local checks](#checks) pass.

## Checks

There is no CI: these local checks are the only gate, and a phase lands once they pass. Windows and
macOS are not checked automatically, so say which platform you ran them on.

Use stable Rust (with `rustfmt` and `clippy`), Node.js 24 and OpenCASCADE from
[environment.yml](environment.yml) or another install the [README](README.md#building-from-source)
describes. With the Conda environment active, point the runtime loader at its libraries:

```sh
export LD_LIBRARY_PATH="$CONDA_PREFIX/lib"             # Linux
export DYLD_FALLBACK_LIBRARY_PATH="$CONDA_PREFIX/lib"  # macOS
```

Then run, from the repository root:

```sh
pnpm install --frozen-lockfile
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test
cargo test -p of-kernel-sys --features kernel-probes --test phase2_probes  # kernel regressions
cargo build
cargo run -q -p openforge -- generate --check  # generated tool types and protocol tables are current
pnpm conformance        # catalog conformance
pnpm check:gltf         # Khronos validator on exported glTF files
pnpm perf:check         # performance budgets
pnpm perf:asm:check     # assemblies
pnpm perf:draw:check    # drawings
pnpm perf:phase5:check  # sheet metal and weldments
pnpm perf:phase6:check  # surfacing, mould and mesh
pnpm perf:phase7:check  # MBD, analysis and 3D PDF
pnpm bench              # benchmark replay: recorded transcripts, no model calls
pnpm test:viewport       # display rules: styles, silhouettes, axes
pnpm test:render         # image files, baked textures and decals, recordings
pnpm lint
pnpm format:check
pnpm typecheck
pnpm build
pnpm --filter @openforge/desktop smoke  # headless Linux: see below
```

The performance checks run against a debug build. Set `OPENFORGE_BUDGET_SCALE=4` to loosen the
budgets on a machine much slower than the one they were recorded on.

On headless Linux, run the desktop smoke as
`xvfb-run -a pnpm --filter @openforge/desktop smoke --no-sandbox`.

## Clean-room rule

Never use SOLIDWORKS (or any proprietary CAD) code, binaries, file internals, names, icons or
screenshots. Build features from observed behaviour and public documentation only.
