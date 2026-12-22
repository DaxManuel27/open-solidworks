//! Reading the colours of an imported STEP or IGES file.

use std::path::Path;

use of_model::appearance::Assignment;
use of_model::colors::{self, Report};
use of_model::geom::Shape;
use of_model::{FeatureId, ImportFormat, State};

/// The assignments the file's colours become on the faces `feature` imported
/// from it, or `None` when it has no colours.
pub(crate) fn read(
    state: &State,
    feature: FeatureId,
    format: ImportFormat,
    path: &Path,
) -> Result<Option<(Vec<Assignment>, Report)>, String> {
    // Reading colours costs another pass over the file: not for STEP files
    // that name none.
    if format == ImportFormat::Step {
        let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
        if !bytes.windows(6).any(|w| w == b"COLOUR") {
            return Ok(None);
        }
    }
    let path = path.to_str().ok_or("the file path isn't valid UTF-8")?;
    let (source, colors) =
        Shape::read_colored(path, format == ImportFormat::Iges).map_err(|e| e.0)?;
    if colors.is_empty() {
        return Ok(None);
    }
    colors::assignments(state, feature, &source, &colors).map(Some)
}
