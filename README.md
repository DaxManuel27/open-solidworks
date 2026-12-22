# OpenForge

Free, open-source parametric CAD for designing real parts.

> **Status: source alpha.** On `main`: part modeling (Phases 1 and 2), assemblies (Phase 3) and
> drawings (Phase 4). On the `phase-7` branch: sheet metal and weldments (Phase 5), surfaces, mold
> tools and direct editing (Phase 6), and quality, MBD and visuals (Phase 7) are implemented.
> Status pages with coverage, limits and validation: [1](docs/phase-1-status.md),
> [2](docs/phase-2-status.md), [3](docs/phase-3-status.md), [4](docs/phase-4-status.md),
> [5](docs/phase-5-status.md), [6](docs/phase-6-status.md), [7](docs/phase-7-status.md).
> OpenForge is a working name.

OpenForge is a desktop app with a Rust CAD core on top of [OpenCASCADE](https://dev.opencascade.org/),
and an Electron + React user interface. See [docs/plan.md](docs/plan.md) for the vision, roadmap and
architecture.

## Features

On the `phase-7` branch:

- **Parts:** constraint-based 2D and 3D sketching, solid and surface features, sheet metal,
  weldments, mold tools, direct editing, mesh and scan data, equations and configurations.
- **Assemblies and drawings:** mates, interference, exploded views, BOMs; drawing views,
  dimensions, GD&T and tables, with PDF and DXF output.
- **Model-based definition:** feature recognition, tolerances on the model, automatic schemes,
  stack-ups, 3D views, STEP AP242 with PMI and 3D PDF.
- **Analysis:** zebra, curvature, draft, thickness and symmetry, section and mass properties,
  sensors and geometry checks.
- **Visuals:** appearances and decals, scenes and lights, display styles, section views,
  multiple viewports, path-traced rendering, recording, and glTF/GLB, OBJ and 3MF export.

Every modeling operation and query is also available from the CLI and the MCP server.

## Roadmap

The first public release covers core part modeling: a constraint-based 2D sketcher, extrude and
revolve, cuts, fillets, chamfers, shell, holes, patterns, a feature tree with rollback, and STEP,
IGES and STL export. Later phases add advanced modeling, assemblies, drawings, sheet metal and more.
See the [phases](docs/plan.md#scope-and-phases).

## Repository layout

| Path                   | What it is                                                      |
| ---------------------- | --------------------------------------------------------------- |
| `apps/desktop`         | Electron + React desktop app                                    |
| `crates/openforge`     | Core binary: backend for the desktop app, CLI and MCP server    |
| `crates/of-protocol`   | JSON-RPC protocol shared by the app, CLI and MCP server         |
| `crates/of-model`      | Document model, feature tree, rebuild, stable face/edge IDs     |
| `crates/of-sketch`     | 2D sketch entities, constraints and solving                     |
| `crates/of-geom`       | Safe geometry wrappers: shapes, booleans, fillets, tessellation |
| `crates/of-io`         | STEP, IGES and STL import and export                            |
| `crates/of-kernel-sys` | The only C++ bridge: OpenCASCADE                                |
| `crates/of-assembly`   | Assembly documents: components, mates, patterns, explode, BOM   |
| `crates/of-mate`       | Assembly mate solver                                            |
| `crates/of-mesh`       | Triangle meshes: import, spatial queries, fitting, flattening   |
| `crates/of-drawing`    | Drawing documents: views, annotations, tables, PDF and DXF      |

## Building from source

Requirements: Rust stable, Node.js 24+, pnpm (the version in `package.json`), a C++17
compiler, and OpenCASCADE 7.9. On macOS install the Xcode command-line tools; on
Windows install Visual Studio Build Tools with Desktop development with C++; on
Linux install your distribution's C++ build tools.

On macOS, install the geometry kernel with Homebrew:

```sh
brew install opencascade
```

Alternatively, on any supported platform, use the Conda environment in `environment.yml`:

```sh
conda env create -f environment.yml
conda activate openforge
```

Keep that environment active when building and running. On Linux, also expose its
shared libraries to the runtime loader:

```sh
export LD_LIBRARY_PATH="$CONDA_PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
```

The build discovers OpenCASCADE from the active Conda environment, Homebrew, or
system paths. Custom installs can set `OCCT_INCLUDE_DIR` (containing `Standard.hxx`)
and `OCCT_LIB_DIR`. Their shared libraries must also be on the OS loader path.

Run these commands from the repository root (the directory containing `Cargo.toml`):

```sh
corepack enable
pnpm install --frozen-lockfile
cargo build
pnpm dev
```

If Corepack is unavailable, install it with `npm install -g corepack` first. If its
shims are unavailable, `corepack pnpm --filter @openforge/desktop dev` launches the
app directly. `OPENFORGE_CORE` can select a particular core executable; otherwise
the app finds the packaged binary or a local Cargo build.

To make a first part, double-click **Front Plane**, draw a **Corner Rectangle**, then
choose **Features → Extruded Boss/Base**. Enter a depth and press the green check.
Use **File → Save** for an editable `.ofp` document and **File → Export** for STEP,
IGES, STL, glTF/GLB, OBJ or 3MF.

To build an assembly, choose **File → New Assembly**, then **Assembly → Insert Components**
for each saved part (the first one is fixed at the origin). **Mate** positions components
against each other; **Alt-drag** a component, or use its triad, to move it within its mates.
Assemblies save as `.ofa` and export to STEP with their product structure; **File → Import
STEP as Assembly** turns a multi-part STEP file into an assembly. The CLI is also available with `cargo run -- --help`.

Validation: there is no CI, so checks run locally, and a phase lands after they pass. Windows and
macOS are not checked automatically. The quick set is:

```sh
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test
cargo build
pnpm lint
pnpm format:check
pnpm typecheck
pnpm build
pnpm --filter @openforge/desktop smoke
```

The [full list](AGENTS.md#checks) adds kernel regressions, the generated-file check, catalog
conformance, performance budgets and the benchmark replay.

The desktop smoke test launches the actual app with an isolated temporary profile,
draws and extrudes a sketch, checks undo/redo and save/reopen, exports all three
formats, and builds a revolve with independent directions. Set
`OPENFORGE_SMOKE_SCREENSHOT` to save a screenshot. On headless Linux, run it as
`xvfb-run -a pnpm --filter @openforge/desktop smoke --no-sandbox`.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[code of conduct](CODE_OF_CONDUCT.md).

## License

OpenForge's own code is dual-licensed under [Apache-2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at
your option. Third-party libraries keep their own licenses; the sketch solver is native Rust.

OpenForge is not affiliated with, endorsed by or derived from Dassault Systèmes or SOLIDWORKS.
