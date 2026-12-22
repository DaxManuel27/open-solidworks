//! Face colours carried by STEP and IGES files.

use of_kernel_sys::ffi;

use crate::{Result, Shape};

/// A face's sRGB red, green and blue and its opacity, all 0–1; `None` for a
/// face without a colour of its own.
pub type FaceColor = Option<[f64; 4]>;

/// As the kernel takes them: four numbers per face, red below 0 for none,
/// and nothing at all when no face has a colour.
pub(crate) fn flat(colors: &[FaceColor]) -> Vec<f64> {
    if colors.iter().all(Option::is_none) {
        return Vec::new();
    }
    colors
        .iter()
        .flat_map(|c| c.unwrap_or([-1.0, -1.0, -1.0, 1.0]))
        .collect()
}

/// The reverse of [`flat`]. The kernel keeps colours in single precision and
/// linear light, so the last digits are noise: rounding makes a colour come
/// back as it was written.
pub(crate) fn unflat(colors: &[f64]) -> Vec<FaceColor> {
    let round = |v: f64| (v.clamp(0.0, 1.0) * 1e5).round() / 1e5;
    colors
        .chunks_exact(4)
        .map(|c| (c[0] >= 0.0).then(|| [round(c[0]), round(c[1]), round(c[2]), round(c[3])]))
        .collect()
}

impl Shape {
    /// Write STEP with a colour per face (none for no colours).
    pub fn write_step_colored(&self, name: &str, colors: &[FaceColor], path: &str) -> Result<()> {
        Ok(ffi::write_step_colored(&self.0, name, &flat(colors), path)?)
    }

    /// Write IGES with a colour per face (none for no colours).
    pub fn write_iges_colored(&self, name: &str, colors: &[FaceColor], path: &str) -> Result<()> {
        Ok(ffi::write_iges_colored(&self.0, name, &flat(colors), path)?)
    }

    /// Everything in a STEP or IGES file as one shape, with a colour per
    /// face, or none when the file has no colours. Unlike
    /// [`Shape::read_step`] it isn't healed; [`Shape::match_faces`] relates
    /// the two.
    pub fn read_colored(path: &str, iges: bool) -> Result<(Shape, Vec<FaceColor>)> {
        let mut colors = Vec::new();
        let shape = ffi::read_colored(path, iges, &mut colors)?;
        Ok((Shape(shape), unflat(&colors)))
    }

    /// The face of `source` that each of `faces` (index here, and the index
    /// in `source` to try first) was made from.
    pub fn match_faces(&self, source: &Shape, faces: &[(u32, u32)]) -> Result<Vec<Option<u32>>> {
        let (own, hints): (Vec<u32>, Vec<u32>) = faces.iter().copied().unzip();
        let found = ffi::match_faces(&source.0, &self.0, &own, &hints)?;
        Ok(found
            .into_iter()
            .map(|i| (i != u32::MAX).then_some(i))
            .collect())
    }
}
