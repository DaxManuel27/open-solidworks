//! What a model looks like, as the formats with appearances hold it:
//! triangles with materials and textures, placed in a tree. Lengths are mm in
//! the model's frame (Y up) and colours sRGB; each writer converts.

use std::sync::Arc;

use glam::{DAffine3, DQuat, DVec3};

#[derive(Debug, Clone, Default)]
pub struct Scene {
    pub name: String,
    pub images: Vec<Image>,
    pub materials: Vec<Material>,
    pub meshes: Vec<Mesh>,
    pub nodes: Vec<Node>,
    /// Nodes without a parent.
    pub roots: Vec<usize>,
    pub cameras: Vec<Camera>,
}

/// A PNG or JPEG file.
#[derive(Debug, Clone)]
pub struct Image {
    pub name: String,
    /// `image/png` or `image/jpeg`.
    pub mime: &'static str,
    pub data: Arc<[u8]>,
}

/// The glTF metallic-roughness model.
#[derive(Debug, Clone, PartialEq)]
pub struct Material {
    pub name: String,
    pub color: [f64; 3],
    pub opacity: f64,
    pub metalness: f64,
    pub roughness: f64,
    pub transmission: f64,
    pub ior: f64,
    pub clearcoat: f64,
    pub clearcoat_roughness: f64,
    pub emissive: [f64; 3],
    pub emissive_strength: f64,
    /// Colour image; multiplies `color`.
    pub texture: Option<usize>,
    /// The colour image's alpha as greys, for formats that want it apart.
    pub alpha: Option<usize>,
    /// Tangent-space normals, +Y up the image, and their strength.
    pub normal: Option<(usize, f64)>,
    /// Seen from both sides: sheets without thickness.
    pub double_sided: bool,
    /// A picture lying over other faces, whose own alpha counts.
    pub decal: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Mesh {
    pub name: String,
    pub primitives: Vec<Primitive>,
    /// Without thickness, so it encloses nothing.
    pub sheet: bool,
}

/// Triangles with one material.
#[derive(Debug, Clone, Default)]
pub struct Primitive {
    pub material: usize,
    pub positions: Vec<[f32; 3]>,
    /// Unit normals, one per position; empty for flat facets.
    pub normals: Vec<[f32; 3]>,
    /// Texture coordinates in tiles, `v` up the image, one per position or
    /// none.
    pub uvs: Vec<[f32; 2]>,
    /// Colours per position, or none.
    pub colors: Vec<[u8; 3]>,
    pub triangles: Vec<[u32; 3]>,
}

#[derive(Debug, Clone, Default)]
pub struct Node {
    pub name: String,
    /// Place in the parent.
    pub translation: DVec3,
    pub rotation: DQuat,
    pub mesh: Option<usize>,
    pub children: Vec<usize>,
}

#[derive(Debug, Clone)]
pub struct Camera {
    pub name: String,
    pub position: DVec3,
    /// From looking along -Z with +Y up.
    pub rotation: DQuat,
    /// To what it looks at.
    pub distance: f64,
    pub lens: Lens,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Lens {
    /// Vertical field of view, radians.
    Perspective(f64),
    /// Visible height, mm.
    Orthographic(f64),
}

/// A file to write: its name and contents.
pub type File = (String, Vec<u8>);

impl Scene {
    /// Every node with a mesh, with its place in the scene, in tree order.
    pub(crate) fn placed(&self) -> Vec<(usize, DAffine3)> {
        let mut out = Vec::new();
        let mut stack: Vec<(usize, DAffine3)> = self
            .roots
            .iter()
            .rev()
            .map(|n| (*n, DAffine3::IDENTITY))
            .collect();
        while let Some((n, parent)) = stack.pop() {
            let node = &self.nodes[n];
            let at = parent * node.place();
            if node.mesh.is_some() {
                out.push((n, at));
            }
            stack.extend(node.children.iter().rev().map(|c| (*c, at)));
        }
        out
    }
}

impl Node {
    pub(crate) fn place(&self) -> DAffine3 {
        DAffine3::from_rotation_translation(self.rotation, self.translation)
    }
}

/// Linear light as an sRGB value.
pub(crate) fn encoded(c: f64) -> f64 {
    if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

/// An sRGB value as linear light.
pub(crate) fn linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}
