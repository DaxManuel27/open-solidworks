//! A small PNG writer, for textures drawn in code and pictures of models.

fn crc(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for b in data {
        c ^= u32::from(*b);
        for _ in 0..8 {
            c = if c & 1 != 0 {
                0xEDB8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
        }
    }
    !c
}

/// Encode 8-bit pixels, top row first, as a PNG file. `channels` is 1 (grey),
/// 3 (RGB) or 4 (RGBA).
pub fn encode(width: u32, height: u32, channels: u8, pixels: &[u8]) -> Vec<u8> {
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut chunk = |kind: &[u8], body: &[u8]| {
        out.extend((body.len() as u32).to_be_bytes());
        let mut c = kind.to_vec();
        c.extend_from_slice(body);
        out.extend(&c);
        out.extend(crc(&c).to_be_bytes());
    };
    let color = match channels {
        1 => 0,
        3 => 2,
        _ => 6,
    };
    let mut ihdr = Vec::new();
    ihdr.extend(width.to_be_bytes());
    ihdr.extend(height.to_be_bytes());
    ihdr.extend([8, color, 0, 0, 0]);
    chunk(b"IHDR", &ihdr);
    let bpp = usize::from(channels);
    let stride = width as usize * bpp;
    let mut raw = Vec::with_capacity((stride + 1) * height as usize);
    for row in pixels.chunks_exact(stride) {
        // Each sample less the one to its left: smooth images pack better.
        raw.push(1);
        for (i, v) in row.iter().enumerate() {
            raw.push(v.wrapping_sub(if i >= bpp { row[i - bpp] } else { 0 }));
        }
    }
    chunk(
        b"IDAT",
        &miniz_oxide::deflate::compress_to_vec_zlib(&raw, 6),
    );
    chunk(b"IEND", &[]);
    out
}
