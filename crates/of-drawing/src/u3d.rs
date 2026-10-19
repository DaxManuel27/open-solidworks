//! U3D (ECMA-363, 4th edition) writer for 3D PDF: tessellated bodies as
//! CLOD base meshes with a material each, grouped in a node tree. Views and
//! lighting live in the PDF's 3D view dictionaries, not here.
//!
//! Every block's data goes through the specification's bit encoder
//! (clause 10). Plain values pass through as bytes; compressed values use
//! the arithmetic coder with static or dynamic contexts.

/// A body: triangles over shared positions with a normal per position.
#[derive(Debug, Clone, Default)]
pub struct Mesh {
    /// Node name, unique in the scene; PDF views refer to it.
    pub name: String,
    /// Group node it hangs from; empty for the scene root.
    pub parent: String,
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub triangles: Vec<[u32; 3]>,
    pub color: [f32; 3],
    pub opacity: f32,
    /// Drawn in its colour without lighting (markup).
    pub unlit: bool,
    /// Both sides visible (markup seen from behind).
    pub two_sided: bool,
}

/// A group node: for showing and hiding sets of meshes per view.
#[derive(Debug, Clone, Default)]
pub struct Group {
    pub name: String,
    pub parent: String,
}

#[derive(Debug, Clone, Default)]
pub struct Scene {
    pub groups: Vec<Group>,
    pub meshes: Vec<Mesh>,
}

const FILE_HEADER: u32 = 0x0044_3355;
const MODIFIER_CHAIN: u32 = 0xFFFF_FF14;
const GROUP_NODE: u32 = 0xFFFF_FF21;
const MODEL_NODE: u32 = 0xFFFF_FF22;
const CLOD_DECLARATION: u32 = 0xFFFF_FF31;
const CLOD_BASE_MESH: u32 = 0xFFFF_FF3B;
const SHADING_MODIFIER: u32 = 0xFFFF_FF45;
const LIT_TEXTURE_SHADER: u32 = 0xFFFF_FF53;
const MATERIAL: u32 = 0xFFFF_FF54;

/// Defined units: lengths in millimetres.
const PROFILE_DEFINED_UNITS: u32 = 0x0000_0008;
const UTF8: u32 = 106;

// Bit encoder contexts (annex A).
const CONTEXT8: u32 = 0;
const STATIC_FULL: u32 = 0x0000_0400;
const MAX_RANGE: u32 = STATIC_FULL + 0x0000_3FFF;
const HALF: u32 = 0x0000_8000;
const QUARTER: u32 = 0x0000_4000;
/// Histograms are halved when their total reaches this.
const ELEPHANT: u16 = 0x1FFF;
const MAX_SYMBOL: u32 = 0x0000_FFFF;
/// The dynamic context for shading IDs.
const C_SHADING: u32 = 1;

/// A static context for values `0..range`.
fn static_context(range: u32) -> u32 {
    STATIC_FULL + range
}

/// Histograms for the dynamic contexts of one block.
#[derive(Default)]
struct Contexts {
    /// (symbol counts, cumulative counts: occurrences of each symbol and
    /// every larger one).
    dynamic: std::collections::HashMap<u32, (Vec<u16>, Vec<u16>)>,
}

impl Contexts {
    fn is_static(context: u32) -> bool {
        context == CONTEXT8 || context >= STATIC_FULL
    }

    fn frequency(&self, context: u32, symbol: u32) -> u32 {
        if Self::is_static(context) {
            return 1;
        }
        match self.dynamic.get(&context) {
            Some((count, _)) if (symbol as usize) < count.len() => count[symbol as usize] as u32,
            Some(_) => 0,
            None => u32::from(symbol == 0),
        }
    }

    fn cumulative(&self, context: u32, symbol: u32) -> u32 {
        if Self::is_static(context) {
            return symbol.wrapping_sub(1);
        }
        match self.dynamic.get(&context) {
            Some((_, cum)) if (symbol as usize) < cum.len() => {
                (cum[0] - cum[symbol as usize]) as u32
            }
            Some((_, cum)) => cum[0] as u32,
            None => 0,
        }
    }

    fn total(&self, context: u32) -> u32 {
        if context == CONTEXT8 {
            256
        } else if context >= STATIC_FULL {
            context - STATIC_FULL
        } else {
            self.dynamic
                .get(&context)
                .map_or(1, |(_, cum)| cum[0] as u32)
        }
    }

    fn add(&mut self, context: u32, symbol: u32) {
        if Self::is_static(context) || symbol >= MAX_SYMBOL {
            return;
        }
        let s = symbol as usize;
        let (count, cum) = self.dynamic.entry(context).or_insert_with(|| {
            let mut count = vec![0u16; s + 32];
            let mut cum = vec![0u16; s + 32];
            count[0] = 1;
            cum[0] = 1;
            (count, cum)
        });
        if count.len() <= s {
            count.resize(s + 32, 0);
            cum.resize(s + 32, 0);
        }
        if cum[0] >= ELEPHANT {
            let mut acc: u16 = 0;
            for i in (0..count.len()).rev() {
                count[i] >>= 1;
                acc += count[i];
                cum[i] = acc;
            }
            count[0] += 1;
            cum[0] += 1;
        }
        count[s] += 1;
        for c in cum.iter_mut().take(s + 1) {
            *c += 1;
        }
    }
}

/// The bit encoder for one block's data.
struct BitWriter {
    bytes: Vec<u8>,
    bits: usize,
    high: u32,
    low: u32,
    underflow: u32,
    compressed: bool,
    contexts: Contexts,
}

impl BitWriter {
    fn new() -> BitWriter {
        BitWriter {
            bytes: Vec::new(),
            bits: 0,
            high: 0x0000_FFFF,
            low: 0,
            underflow: 0,
            compressed: false,
            contexts: Contexts::default(),
        }
    }

    fn bit(&mut self, b: u32) {
        let byte = self.bits / 8;
        if byte >= self.bytes.len() {
            self.bytes.push(0);
        }
        if b & 1 == 1 {
            self.bytes[byte] |= 1 << (self.bits % 8);
        }
        self.bits += 1;
    }

    /// Write a symbol; true when the escape symbol went instead.
    fn symbol(&mut self, context: u32, value: u32) -> bool {
        let mut symbol = value.wrapping_add(1);
        let total = self.contexts.total(context) as u64;
        let mut cum = self.contexts.cumulative(context, symbol) as u64;
        let mut freq = self.contexts.frequency(context, symbol) as u64;
        if freq == 0 {
            symbol = 0;
            cum = self.contexts.cumulative(context, 0) as u64;
            freq = self.contexts.frequency(context, 0) as u64;
        }
        let escape = symbol == 0;
        let range = (self.high as u64) + 1 - self.low as u64;
        self.high = (self.low as u64 + range * (cum + freq) / total - 1) as u32;
        self.low = (self.low as u64 + range * cum / total) as u32;
        self.contexts.add(context, symbol);
        let mut bit = self.low >> 15;
        while (self.high & HALF) == (self.low & HALF) {
            self.high &= !HALF;
            self.high = self.high * 2 + 1;
            self.bit(bit);
            while self.underflow > 0 {
                self.underflow -= 1;
                self.bit(!bit & 1);
            }
            self.low &= !HALF;
            self.low *= 2;
            bit = self.low >> 15;
        }
        while (self.high & QUARTER) == 0 && (self.low & QUARTER) == QUARTER {
            self.high &= !HALF;
            self.high <<= 1;
            self.low <<= 1;
            self.high |= HALF;
            self.high |= 1;
            self.low &= !HALF;
            self.underflow += 1;
        }
        escape
    }

    fn u8(&mut self, v: u8) {
        self.symbol(CONTEXT8, v.reverse_bits() as u32);
    }

    fn u16(&mut self, v: u16) {
        self.u8(v as u8);
        self.u8((v >> 8) as u8);
    }

    fn u32(&mut self, v: u32) {
        self.u16(v as u16);
        self.u16((v >> 16) as u16);
    }

    fn u64(&mut self, v: u64) {
        self.u32(v as u32);
        self.u32((v >> 32) as u32);
    }

    fn i16(&mut self, v: i16) {
        self.u16(v as u16);
    }

    fn f32(&mut self, v: f32) {
        self.u32(v.to_bits());
    }

    fn f64(&mut self, v: f64) {
        self.u64(v.to_bits());
    }

    fn string(&mut self, s: &str) {
        let b = s.as_bytes();
        self.u16(b.len().min(u16::MAX as usize) as u16);
        for c in b.iter().take(u16::MAX as usize) {
            self.u8(*c);
        }
    }

    fn compressed_u32(&mut self, context: u32, v: u32) {
        self.compressed = true;
        if context != CONTEXT8 && context < MAX_RANGE {
            if self.symbol(context, v) {
                self.u32(v);
                self.contexts.add(context, v + 1);
            }
        } else {
            self.u32(v);
        }
    }

    /// The data section: flushed, byte aligned.
    fn finish(mut self) -> Vec<u8> {
        if self.compressed {
            self.u32(0);
        }
        self.bytes.truncate(self.bits.div_ceil(8));
        self.bytes
    }
}

/// A whole block: type, sizes, data and padding.
fn block(kind: u32, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len() + 3);
    out.extend(kind.to_le_bytes());
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(0u32.to_le_bytes());
    out.extend(data);
    while out.len() % 4 != 0 {
        out.push(0);
    }
    out
}

/// A modifier chain holding blocks. Its own fields are plain values, so
/// they are written as bytes, and the contained blocks follow aligned.
fn chain(name: &str, kind: u32, blocks: &[Vec<u8>]) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(name);
    w.u32(kind);
    // No bounding information.
    w.u32(0);
    let mut data = w.finish();
    while data.len() % 4 != 0 {
        data.push(0);
    }
    data.extend((blocks.len() as u32).to_le_bytes());
    for b in blocks {
        data.extend(b);
    }
    block(MODIFIER_CHAIN, &data)
}

const IDENTITY: [f32; 16] = [
    1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];

fn parent(w: &mut BitWriter, parent: &str) {
    w.u32(1);
    w.string(parent);
    for v in IDENTITY {
        w.f32(v);
    }
}

fn group_node(g: &Group) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(&g.name);
    parent(&mut w, &g.parent);
    chain(&g.name, 0, &[block(GROUP_NODE, &w.finish())])
}

fn model_node(m: &Mesh, resource: &str, shader: &str) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(&m.name);
    parent(&mut w, &m.parent);
    w.string(resource);
    w.u32(if m.two_sided { 3 } else { 1 });
    let node = block(MODEL_NODE, &w.finish());
    let mut w = BitWriter::new();
    w.string(&m.name);
    // Chain index, shading attributes (mesh), one shader list of one.
    w.u32(1);
    w.u32(1);
    w.u32(1);
    w.u32(1);
    w.string(shader);
    let shading = block(SHADING_MODIFIER, &w.finish());
    chain(&m.name, 0, &[node, shading])
}

fn mesh_declaration(m: &Mesh, resource: &str) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(resource);
    w.u32(0);
    // Max mesh description: normals at each corner.
    w.u32(0);
    w.u32(m.triangles.len() as u32);
    w.u32(m.positions.len() as u32);
    w.u32(m.normals.len() as u32);
    w.u32(0);
    w.u32(0);
    w.u32(0);
    // One shading description without colours or textures.
    w.u32(1);
    w.u32(0);
    w.u32(0);
    w.u32(0);
    // CLOD: the base mesh is the whole mesh.
    w.u32(m.positions.len() as u32);
    w.u32(m.positions.len() as u32);
    // Quality factors (informative) and inverse quantization (unused by a
    // base mesh).
    for _ in 0..3 {
        w.u32(1000);
    }
    for _ in 0..5 {
        w.f32(1.0);
    }
    // Normal crease, update and tolerance: never merge normals.
    w.f32(1.0);
    w.f32(0.0);
    w.f32(0.0);
    // No skeleton.
    w.u32(0);
    chain(resource, 1, &[block(CLOD_DECLARATION, &w.finish())])
}

fn base_mesh(m: &Mesh, resource: &str) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(resource);
    w.u32(0);
    w.u32(m.triangles.len() as u32);
    w.u32(m.positions.len() as u32);
    w.u32(m.normals.len() as u32);
    w.u32(0);
    w.u32(0);
    w.u32(0);
    for p in &m.positions {
        for c in p {
            w.f32(*c);
        }
    }
    for n in &m.normals {
        for c in n {
            w.f32(*c);
        }
    }
    let positions = static_context(m.positions.len() as u32);
    let normals = static_context(m.normals.len() as u32);
    for t in &m.triangles {
        w.compressed_u32(C_SHADING, 0);
        for i in t {
            w.compressed_u32(positions, *i);
            w.compressed_u32(normals, *i);
        }
    }
    block(CLOD_BASE_MESH, &w.finish())
}

fn material(name: &str, m: &Mesh) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(name);
    // Ambient, diffuse, specular, emissive, reflectivity and opacity.
    w.u32(0x3F);
    let [r, g, b] = m.color;
    let (ambient, diffuse, emissive) = if m.unlit {
        ([0.0; 3], [0.0; 3], [r, g, b])
    } else {
        ([r * 0.25, g * 0.25, b * 0.25], [r, g, b], [0.0; 3])
    };
    for c in ambient.into_iter().chain(diffuse) {
        w.f32(c);
    }
    let spec = if m.unlit { 0.0 } else { 0.3 };
    for _ in 0..3 {
        w.f32(spec);
    }
    for c in emissive {
        w.f32(c);
    }
    w.f32(0.1);
    w.f32(m.opacity);
    block(MATERIAL, &w.finish())
}

fn shader(name: &str, material: &str, m: &Mesh) -> Vec<u8> {
    let mut w = BitWriter::new();
    w.string(name);
    // Lighting enabled, for lit meshes.
    w.u32(u32::from(!m.unlit));
    w.f32(0.0);
    // Alpha test ALWAYS, alpha blending, the first render pass.
    w.u32(0x617);
    w.u32(0x606);
    w.u32(1);
    // No texture channels.
    w.u32(0);
    w.u32(0);
    w.string(material);
    block(LIT_TEXTURE_SHADER, &w.finish())
}

/// The scene as a U3D file.
pub fn write(scene: &Scene) -> Vec<u8> {
    let mut declarations: Vec<u8> = Vec::new();
    let mut continuations: Vec<u8> = Vec::new();
    for g in &scene.groups {
        declarations.extend(group_node(g));
    }
    for m in &scene.meshes {
        let resource = format!("{}-mesh", m.name);
        let shader_name = format!("{}-shader", m.name);
        let material_name = format!("{}-material", m.name);
        declarations.extend(model_node(m, &resource, &shader_name));
        declarations.extend(mesh_declaration(m, &resource));
        declarations.extend(shader(&shader_name, &material_name, m));
        declarations.extend(material(&material_name, m));
        if !m.triangles.is_empty() {
            continuations.extend(base_mesh(m, &resource));
        }
    }
    // The header's size fields count itself; its data is fixed size.
    let header_len = 12 + 32;
    let declaration_size = header_len + declarations.len();
    let file_size = declaration_size + continuations.len();
    let mut w = BitWriter::new();
    // Major version below zero until the encoder is validated (9.4.1.1.1).
    w.i16(-1);
    w.i16(0);
    w.u32(PROFILE_DEFINED_UNITS);
    w.u32(declaration_size as u32);
    w.u64(file_size as u64);
    w.u32(UTF8);
    w.f64(0.001);
    let header = block(FILE_HEADER, &w.finish());
    debug_assert_eq!(header.len(), header_len);
    let mut out = header;
    out.extend(declarations);
    out.extend(continuations);
    out
}

#[cfg(test)]
pub(crate) mod read {
    //! The annex A decoder, for checking files the writer makes.

    use super::*;

    pub struct BitReader<'a> {
        data: &'a [u8],
        pos: usize,
        high: u32,
        low: u32,
        underflow: u32,
        contexts: Contexts,
    }

    const FAST_NOT_MASK: [u32; 5] = [0xFFFF, 0x7FFF, 0x3FFF, 0x1FFF, 0x0FFF];
    const READ_COUNT: [u32; 16] = [4, 3, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];

    impl<'a> BitReader<'a> {
        pub fn new(data: &'a [u8]) -> BitReader<'a> {
            BitReader {
                data,
                pos: 0,
                high: 0xFFFF,
                low: 0,
                underflow: 0,
                contexts: Contexts::default(),
            }
        }

        fn bit_at(&self, i: usize) -> u32 {
            self.data
                .get(i / 8)
                .map_or(0, |b| ((*b >> (i % 8)) & 1) as u32)
        }

        fn symbol_from_frequency(&self, context: u32, f: u32) -> u32 {
            if Contexts::is_static(context) {
                return f + 1;
            }
            let Some((_, cum)) = self.contexts.dynamic.get(&context) else {
                return 0;
            };
            if f == 0 || (cum[0] as u32) < f {
                return 0;
            }
            let mut out = 0;
            for i in 0..cum.len() as u32 {
                if self.contexts.cumulative(context, i) <= f {
                    out = i;
                } else {
                    break;
                }
            }
            out
        }

        fn symbol(&mut self, context: u32) -> u32 {
            // The code word: one bit, then 15 after the underflow bits.
            let start = self.pos;
            let mut code = self.bit_at(self.pos);
            let first = self.pos + 1 + self.underflow as usize;
            for p in first..first + 15 {
                code = (code << 1) | self.bit_at(p);
            }
            let total = self.contexts.total(context) as u64;
            let range = (self.high as u64) + 1 - self.low as u64;
            let f = ((total * (1 + code as u64 - self.low as u64) - 1) / range) as u32;
            let v = self.symbol_from_frequency(context, f);
            let cum = self.contexts.cumulative(context, v) as u64;
            let freq = self.contexts.frequency(context, v) as u64;
            let mut high = (self.low as u64 + range * (cum + freq) / total - 1) as u32;
            let mut low = (self.low as u64 + range * cum / total) as u32;
            self.contexts.add(context, v);
            let mut count = READ_COUNT[(((low >> 12) ^ (high >> 12)) & 0xF) as usize];
            low &= FAST_NOT_MASK[count as usize];
            high &= FAST_NOT_MASK[count as usize];
            high <<= count;
            low <<= count;
            high |= (1 << count) - 1;
            let (mut ml, mut mh) = (HALF & low, HALF & high);
            while (ml | mh) == 0 || (ml == HALF && mh == HALF) {
                low = (0x7FFF & low) << 1;
                high = ((0x7FFF & high) << 1) | 1;
                ml = HALF & low;
                mh = HALF & high;
                count += 1;
            }
            let (saved_low, saved_high) = (ml, mh);
            if count > 0 {
                count += self.underflow;
                self.underflow = 0;
            }
            let (mut ql, mut qh) = (QUARTER & low, QUARTER & high);
            let mut underflow = 0;
            while ql == QUARTER && qh == 0 {
                low &= 0x3FFF;
                high &= 0x3FFF;
                low += low;
                high += high;
                high |= 1;
                ql = QUARTER & low;
                qh = QUARTER & high;
                underflow += 1;
            }
            self.underflow += underflow;
            self.low = low | saved_low;
            self.high = high | saved_high;
            self.pos = start + count as usize;
            v
        }

        pub fn u8(&mut self) -> u8 {
            ((self.symbol(CONTEXT8) - 1) as u8).reverse_bits()
        }
        pub fn u16(&mut self) -> u16 {
            let lo = self.u8() as u16;
            lo | ((self.u8() as u16) << 8)
        }
        pub fn u32(&mut self) -> u32 {
            let lo = self.u16() as u32;
            lo | ((self.u16() as u32) << 16)
        }
        pub fn u64(&mut self) -> u64 {
            let lo = self.u32() as u64;
            lo | ((self.u32() as u64) << 32)
        }
        pub fn f32(&mut self) -> f32 {
            f32::from_bits(self.u32())
        }
        pub fn f64(&mut self) -> f64 {
            f64::from_bits(self.u64())
        }
        pub fn string(&mut self) -> String {
            let n = self.u16();
            let b: Vec<u8> = (0..n).map(|_| self.u8()).collect();
            String::from_utf8(b).unwrap()
        }
        pub fn compressed_u32(&mut self, context: u32) -> u32 {
            if context != CONTEXT8 && context < MAX_RANGE {
                let s = self.symbol(context);
                if s != 0 {
                    s - 1
                } else {
                    let v = self.u32();
                    self.contexts.add(context, v + 1);
                    v
                }
            } else {
                self.u32()
            }
        }
    }

    /// Blocks as (type, data) from a file or a modifier chain's tail.
    pub fn blocks(mut b: &[u8]) -> Vec<(u32, Vec<u8>)> {
        let mut out = Vec::new();
        while b.len() >= 12 {
            let word = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap());
            let (kind, size, meta) = (word(0), word(4) as usize, word(8) as usize);
            let data = b[12..12 + size].to_vec();
            let pad = |n: usize| n.div_ceil(4) * 4;
            let end = 12 + pad(size) + pad(meta);
            out.push((kind, data));
            b = &b[end..];
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::read::*;
    use super::*;

    #[test]
    fn plain_values_pass_through_as_bytes() {
        let mut w = BitWriter::new();
        w.u32(0x1234_5678);
        w.f32(1.5);
        w.string("ab");
        let mut expect = 0x1234_5678u32.to_le_bytes().to_vec();
        expect.extend(1.5f32.to_le_bytes());
        expect.extend([2, 0, b'a', b'b']);
        assert_eq!(w.finish(), expect);
    }

    #[test]
    fn compressed_values_round_trip_through_the_reference_decoder() {
        // Mixed static, dynamic and plain values, with escapes and enough
        // repeats to halve a dynamic histogram.
        let mut w = BitWriter::new();
        let mut want = Vec::new();
        for i in 0..20_000u32 {
            let v = (i * 7919) % 97;
            let kind = i % 5;
            match kind {
                0 => w.compressed_u32(C_SHADING, v % 3),
                1 => w.compressed_u32(static_context(97), v),
                2 => w.compressed_u32(2, v),
                3 => w.u32(i),
                _ => w.compressed_u32(static_context(70_000), i),
            }
            want.push((kind, v, i));
        }
        let data = w.finish();
        let mut r = BitReader::new(&data);
        for (kind, v, i) in want {
            let got = match kind {
                0 => r.compressed_u32(C_SHADING),
                1 => r.compressed_u32(static_context(97)),
                2 => r.compressed_u32(2),
                3 => r.u32(),
                _ => r.compressed_u32(static_context(70_000)),
            };
            let expect = match kind {
                0 => v % 3,
                1 | 2 => v,
                _ => i,
            };
            assert_eq!(got, expect, "value {i}");
        }
        assert_eq!(r.u32(), 0, "the flush");
    }

    fn cube() -> Mesh {
        let p = [
            [0.0, 0.0, 0.0],
            [10.0, 0.0, 0.0],
            [10.0, 10.0, 0.0],
            [0.0, 10.0, 0.0],
        ];
        Mesh {
            name: "Part 1".into(),
            parent: "Parts".into(),
            positions: p.to_vec(),
            normals: vec![[0.0, 0.0, 1.0]; 4],
            triangles: vec![[0, 1, 2], [0, 2, 3]],
            color: [0.6, 0.6, 0.65],
            opacity: 1.0,
            unlit: false,
            two_sided: false,
        }
    }

    #[test]
    fn a_scene_has_the_blocks_and_sizes_the_specification_asks_for() {
        let scene = Scene {
            groups: vec![Group {
                name: "Parts".into(),
                parent: String::new(),
            }],
            meshes: vec![cube()],
        };
        let file = write(&scene);
        assert_eq!(file.len() % 4, 0);
        let blocks = blocks(&file);
        let kinds: Vec<u32> = blocks.iter().map(|b| b.0).collect();
        assert_eq!(
            kinds,
            [
                FILE_HEADER,
                MODIFIER_CHAIN,
                MODIFIER_CHAIN,
                MODIFIER_CHAIN,
                LIT_TEXTURE_SHADER,
                MATERIAL,
                CLOD_BASE_MESH
            ]
        );
        // Header: version, profile, sizes, encoding and millimetres.
        let mut r = BitReader::new(&blocks[0].1);
        assert_eq!(r.u16() as i16, -1);
        r.u16();
        assert_eq!(r.u32(), PROFILE_DEFINED_UNITS);
        let declaration = r.u32() as usize;
        assert_eq!(r.u64() as usize, file.len());
        assert_eq!(r.u32(), UTF8);
        assert_eq!(r.f64(), 0.001);
        // The declarations end where the base mesh starts.
        let base_start = file.len() - 12 - blocks[6].1.len().div_ceil(4) * 4;
        assert_eq!(declaration, base_start);
        // The node chain holds the model node and its shading modifier.
        let chain = &blocks[2].1;
        let mut r = BitReader::new(chain);
        assert_eq!(r.string(), "Part 1");
        assert_eq!(r.u32(), 0);
        assert_eq!(r.u32(), 0);
        let head = (2 + "Part 1".len() + 8).div_ceil(4) * 4;
        let count = u32::from_le_bytes(chain[head..head + 4].try_into().unwrap());
        assert_eq!(count, 2);
        let inner: Vec<u32> = super::read::blocks(&chain[head + 4..])
            .iter()
            .map(|b| b.0)
            .collect();
        assert_eq!(inner, [MODEL_NODE, SHADING_MODIFIER]);
        // The base mesh decodes to the same triangles.
        let mesh = cube();
        let mut r = BitReader::new(&blocks[6].1);
        assert_eq!(r.string(), "Part 1-mesh");
        assert_eq!(r.u32(), 0);
        assert_eq!(r.u32(), 2);
        assert_eq!(r.u32(), 4);
        assert_eq!(r.u32(), 4);
        for _ in 0..3 {
            assert_eq!(r.u32(), 0);
        }
        for p in &mesh.positions {
            for c in p {
                assert_eq!(r.f32(), *c);
            }
        }
        for _ in 0..12 {
            r.f32();
        }
        for t in &mesh.triangles {
            assert_eq!(r.compressed_u32(C_SHADING), 0);
            for i in t {
                assert_eq!(r.compressed_u32(static_context(4)), *i);
                assert_eq!(r.compressed_u32(static_context(4)), *i);
            }
        }
    }
}
