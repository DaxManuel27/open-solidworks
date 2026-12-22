//! The `.ofp` part file: the document as JSON, with a format header.

use serde::{Deserialize, Serialize};

use crate::Document;

pub const FORMAT: &str = "openforge-part";
pub const VERSION: u32 = 8;

#[derive(Serialize, Deserialize)]
struct PartFile {
    format: String,
    version: u32,
    document: Document,
}

pub fn to_string(doc: &Document) -> String {
    let mut document = doc.clone();
    // Images nothing uses don't belong in the file.
    document.appearances.prune(&document.display);
    let f = PartFile {
        format: FORMAT.into(),
        version: VERSION,
        document,
    };
    serde_json::to_string_pretty(&f).expect("documents always serialize")
}

pub fn from_str(text: &str) -> Result<Document, String> {
    // Decode the envelope first: a future feature must not hide the version error.
    #[derive(Deserialize)]
    struct Envelope {
        format: String,
        version: u32,
        document: serde_json::Value,
    }
    let f: Envelope =
        serde_json::from_str(text).map_err(|e| format!("not a valid part file: {e}"))?;
    if f.format != FORMAT {
        return Err("not an OpenForge part file".into());
    }
    if f.version > VERSION {
        return Err(format!(
            "this part was saved by a newer OpenForge (file version {})",
            f.version
        ));
    }
    if f.version == 0 {
        return Err("unsupported part file version 0".into());
    }
    // V1 has no Phase 2 fields, V3 no custom properties and V4 no drawing
    // display of dimensions (every dimension is shown); V5 has no sheet metal
    // feature kinds, so V6 reads it unchanged, and V6 has no surface, face
    // editing, mold or mesh feature kinds, so V7 reads it unchanged; V7 has no PMI, appearances, display
    // settings, sensors, mass overrides or body materials, so V8 reads it
    // unchanged. Their serde defaults
    // are the migration contract; retain every existing feature ID, authored
    // parameter and topology name.
    let doc: Document = match f.version {
        1..=8 => serde_json::from_value(f.document)
            .map_err(|e| format!("not a valid version {} document: {e}", f.version))?,
        _ => unreachable!("newer versions were rejected above"),
    };
    doc.validate()
        .map_err(|e| format!("invalid document: {e}"))?;
    for feature in &doc.features {
        if let crate::FeatureKind::Sketch3d(s) = &feature.kind {
            s.validate()
                .map_err(|e| format!("invalid 3D sketch {}: {e}", feature.id))?;
        }
        if let crate::FeatureKind::Sketch(s) = &feature.kind {
            s.sketch
                .validate()
                .map_err(|e| format!("invalid sketch {}: {e}", feature.id))?;
        }
    }
    Ok(doc)
}

pub fn save(doc: &Document, path: &std::path::Path) -> Result<(), String> {
    std::fs::write(path, to_string(doc))
        .map_err(|e| format!("could not save {}: {e}", path.display()))
}

pub fn load(path: &std::path::Path) -> Result<Document, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("could not open {}: {e}", path.display()))?;
    from_str(&text)
}

/// A path in the temporary folder that nothing else uses, for passing a file
/// to the kernel. The file goes when this does.
pub struct Scratch(std::path::PathBuf);

impl std::ops::Deref for Scratch {
    type Target = std::path::Path;
    fn deref(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A new [`Scratch`] path. Two parts building at once must not share one.
pub fn scratch(extension: &str) -> Scratch {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let name = format!("openforge-{}-{n}.{extension}", std::process::id());
    Scratch(std::env::temp_dir().join(name))
}
