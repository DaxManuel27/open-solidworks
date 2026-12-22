//! Exchange formats: STEP, IGES and STL, and glTF, OBJ and 3MF, which show
//! what a [`scene::Scene`] looks like.

mod gltf;
mod obj;
pub mod scene;
mod threemf;

use std::path::{Path, PathBuf};

use base64::Engine;
use of_geom::{FaceColor, Shape};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "format", rename_all = "lowercase")]
pub enum ExportFormat {
    Step,
    Iges,
    Stl {
        /// Write text instead of binary STL.
        #[serde(default)]
        ascii: bool,
        /// Maximum distance between the facets and the true surface, mm.
        #[serde(default = "default_deviation")]
        deviation: f64,
        /// Maximum angle between adjacent facets, radians.
        #[serde(default = "default_angle")]
        angle: f64,
    },
    /// glTF as text, with its data and images inside.
    Gltf {
        #[serde(default = "display_deviation")]
        deviation: f64,
        #[serde(default = "default_angle")]
        angle: f64,
    },
    /// Binary glTF.
    Glb {
        #[serde(default = "display_deviation")]
        deviation: f64,
        #[serde(default = "default_angle")]
        angle: f64,
    },
    /// OBJ, with an MTL file and images beside it.
    Obj {
        #[serde(default = "display_deviation")]
        deviation: f64,
        #[serde(default = "default_angle")]
        angle: f64,
    },
    #[serde(rename = "3mf")]
    ThreeMf {
        #[serde(default = "default_deviation")]
        deviation: f64,
        #[serde(default = "default_angle")]
        angle: f64,
    },
}

fn default_deviation() -> f64 {
    0.01
}

/// Coarser, for files that are looked at rather than made.
fn display_deviation() -> f64 {
    0.05
}

fn default_angle() -> f64 {
    0.2
}

impl ExportFormat {
    /// Guess from a file extension.
    pub fn from_path(path: &Path) -> Option<ExportFormat> {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        Some(match ext.as_str() {
            "step" | "stp" => ExportFormat::Step,
            "iges" | "igs" => ExportFormat::Iges,
            "stl" => ExportFormat::Stl {
                ascii: false,
                deviation: default_deviation(),
                angle: default_angle(),
            },
            "gltf" => ExportFormat::Gltf {
                deviation: display_deviation(),
                angle: default_angle(),
            },
            "glb" => ExportFormat::Glb {
                deviation: display_deviation(),
                angle: default_angle(),
            },
            "obj" => ExportFormat::Obj {
                deviation: display_deviation(),
                angle: default_angle(),
            },
            "3mf" => ExportFormat::ThreeMf {
                deviation: default_deviation(),
                angle: default_angle(),
            },
            _ => return None,
        })
    }

    /// The facet tolerances of a format written with [`export_scene`]:
    /// distance and angle. `None` for the ones [`export`] writes.
    pub fn scene_tolerance(&self) -> Option<(f64, f64)> {
        match *self {
            ExportFormat::Gltf { deviation, angle }
            | ExportFormat::Glb { deviation, angle }
            | ExportFormat::Obj { deviation, angle }
            | ExportFormat::ThreeMf { deviation, angle } => Some((deviation, angle)),
            ExportFormat::Step | ExportFormat::Iges | ExportFormat::Stl { .. } => None,
        }
    }
}

/// Write a scene as glTF, GLB, OBJ or 3MF. Returns every file written: the
/// one at `path`, then those beside it.
pub fn export_scene(
    scene: &scene::Scene,
    path: &Path,
    format: ExportFormat,
) -> Result<Vec<PathBuf>, String> {
    let (main, beside) = match format {
        ExportFormat::Gltf { .. } => (gltf::text(scene), Vec::new()),
        ExportFormat::Glb { .. } => (gltf::binary(scene)?, Vec::new()),
        ExportFormat::ThreeMf { .. } => (threemf::write(scene)?, Vec::new()),
        ExportFormat::Obj { .. } => {
            let stem = path.file_stem().and_then(|s| s.to_str());
            obj::write(scene, stem.unwrap_or("model"))
        }
        _ => return Err("this format doesn't hold appearances".into()),
    };
    let mut files = vec![(path.to_path_buf(), main)];
    files.extend(
        beside
            .into_iter()
            .map(|(name, data)| (path.with_file_name(name), data)),
    );
    for (path, data) in &files {
        std::fs::write(path, data).map_err(|e| format!("can't write {}: {e}", path.display()))?;
    }
    Ok(files.into_iter().map(|(p, _)| p).collect())
}

/// Write a B-rep shape. STEP and IGES carry `colors`, one per face (none for
/// no colours).
pub fn export(
    shape: &Shape,
    path: &Path,
    format: ExportFormat,
    colors: &[FaceColor],
) -> Result<(), String> {
    if shape.is_null() {
        return Err("there's nothing to export".into());
    }
    let p = path.to_str().ok_or("the file path isn't valid UTF-8")?;
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Part");
    let colored = colors.iter().any(Option::is_some);
    match format {
        ExportFormat::Step if colored => shape.write_step_colored(name, colors, p),
        ExportFormat::Iges if colored => shape.write_iges_colored(name, colors, p),
        ExportFormat::Step => shape.write_step(p),
        ExportFormat::Iges => shape.write_iges(p),
        ExportFormat::Stl {
            ascii,
            deviation,
            angle,
        } => shape.write_stl(p, deviation, angle, ascii),
        _ => return Err("this format needs a scene".into()),
    }
    .map_err(|e| e.0)
}

/// Export the B-rep bodies and graphics mesh bodies together. STEP and IGES
/// hold only the B-rep, with its colours; STL gets the mesh bodies' triangles
/// too.
pub fn export_all(
    shape: Option<&Shape>,
    meshes: &[&of_mesh::TriMesh],
    path: &Path,
    format: ExportFormat,
    colors: &[FaceColor],
) -> Result<(), String> {
    let ExportFormat::Stl {
        ascii,
        deviation,
        angle,
    } = format
    else {
        return export(
            shape.ok_or("there's nothing to export")?,
            path,
            format,
            colors,
        );
    };
    if meshes.is_empty() {
        return export(
            shape.ok_or("there's nothing to export")?,
            path,
            format,
            colors,
        );
    }
    let mut all = of_mesh::TriMesh::default();
    if let Some(shape) = shape.filter(|s| !s.is_null()) {
        let m = shape.mesh(deviation, angle).map_err(|e| e.0)?;
        let positions = m
            .positions
            .chunks_exact(3)
            .map(|p| of_mesh::DVec3::new(p[0] as f64, p[1] as f64, p[2] as f64))
            .collect();
        let triangles = m
            .indices
            .chunks_exact(3)
            .map(|t| [t[0], t[1], t[2]])
            .collect();
        all.append(&of_mesh::TriMesh::new(positions, triangles));
    }
    for m in meshes {
        all.append(m);
    }
    let bytes = if ascii {
        ascii_stl(&all).into_bytes()
    } else {
        of_mesh::io::write_stl(&all)
    };
    std::fs::write(path, bytes).map_err(|e| format!("can't write {}: {e}", path.display()))
}

fn ascii_stl(mesh: &of_mesh::TriMesh) -> String {
    use std::fmt::Write;
    let mut out = String::from("solid OpenForge\n");
    for t in 0..mesh.triangles.len() {
        let n = mesh.normal(t);
        let _ = writeln!(
            out,
            "  facet normal {} {} {}\n    outer loop",
            n.x, n.y, n.z
        );
        for v in mesh.corners(t) {
            let _ = writeln!(out, "      vertex {} {} {}", v.x, v.y, v.z);
        }
        let _ = writeln!(out, "    endloop\n  endfacet");
    }
    out.push_str("endsolid OpenForge\n");
    out
}

/// Formats that can be imported as a body.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportKind {
    Step,
    Iges,
    Stl,
    Obj,
    Off,
    Ply,
    #[serde(rename = "3mf")]
    ThreeMf,
    Amf,
    /// A point cloud: XYZ, TXT or ASC.
    Points,
}

/// A file read for import: its kind, base64 contents and file name.
pub struct ImportData {
    pub kind: ImportKind,
    pub data: String,
    pub source: String,
}

pub fn read_import(path: &Path) -> Result<ImportData, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let kind = match ext.as_str() {
        "step" | "stp" => ImportKind::Step,
        "iges" | "igs" => ImportKind::Iges,
        "stl" => ImportKind::Stl,
        "obj" => ImportKind::Obj,
        "off" => ImportKind::Off,
        "ply" => ImportKind::Ply,
        "3mf" => ImportKind::ThreeMf,
        "amf" => ImportKind::Amf,
        "xyz" | "txt" | "asc" => ImportKind::Points,
        _ => {
            return Err(
                "OpenForge can import STEP, IGES, STL, OBJ, OFF, PLY, 3MF and AMF files, and point clouds (.xyz, .txt, .asc)".into(),
            );
        }
    };
    let bytes =
        std::fs::read(path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    // Check it parses before storing it in the part.
    let mesh_format = |f| {
        of_mesh::io::read(f, &bytes)
            .map(|_| ())
            .map_err(|e| e.to_string())
    };
    match kind {
        ImportKind::Step => Shape::read_step(path.to_str().unwrap_or_default())
            .map(|_| ())
            .map_err(|e| e.0),
        ImportKind::Iges => Shape::read_iges(path.to_str().unwrap_or_default())
            .map(|_| ())
            .map_err(|e| e.0),
        ImportKind::Stl => mesh_format(of_mesh::io::Format::Stl),
        ImportKind::Obj => mesh_format(of_mesh::io::Format::Obj),
        ImportKind::Off => mesh_format(of_mesh::io::Format::Off),
        ImportKind::Ply => mesh_format(of_mesh::io::Format::Ply),
        ImportKind::ThreeMf => mesh_format(of_mesh::io::Format::ThreeMf),
        ImportKind::Amf => mesh_format(of_mesh::io::Format::Amf),
        ImportKind::Points => of_mesh::io::read_points(&bytes)
            .map(|_| ())
            .map_err(|e| e.to_string()),
    }?;
    Ok(ImportData {
        kind,
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
        source: path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("import")
            .to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_each_format() {
        let b = Shape::make_box(10.0, 10.0, 10.0).unwrap();
        let dir = std::env::temp_dir();
        for name in ["of-io-test.step", "of-io-test.igs", "of-io-test.stl"] {
            let p = dir.join(name);
            export(&b, &p, ExportFormat::from_path(&p).unwrap(), &[]).unwrap();
            assert!(std::fs::metadata(&p).unwrap().len() > 100, "{name}");
        }
        let imported = read_import(&dir.join("of-io-test.step")).unwrap();
        assert_eq!(imported.kind, ImportKind::Step);
        // Meshes import too; unknown kinds don't.
        let mesh = read_import(&dir.join("of-io-test.stl")).unwrap();
        assert_eq!(mesh.kind, ImportKind::Stl);
        let other = dir.join("of-io-test.xyzw");
        std::fs::write(&other, b"x").unwrap();
        assert!(read_import(&other).is_err());
    }
}
