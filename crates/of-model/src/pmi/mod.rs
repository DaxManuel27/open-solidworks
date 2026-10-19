//! Product and manufacturing information on the model: dimensions,
//! tolerances, datums and geometric tolerances attached to faces by stable
//! name, the features they apply to, and the views they are shown in.
//! Drawings, STEP AP242 and 3D PDF all read this one definition.

pub mod compare;
pub mod evaluate;
pub mod fits;
pub mod general;
mod model;
pub mod recognize;
pub mod scheme;
pub mod step;
pub mod symbols;
mod tolerance;

pub use model::*;

pub use symbols::*;
pub use tolerance::{FitDisplay, Tolerance};
