//! Raster images for PDF pages: PNG decoded to RGB with an optional alpha
//! channel, JPEG passed through as is (PDF reads it natively).

/// An image ready for a PDF image XObject.
#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub pixels: Pixels,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Pixels {
    /// 8-bit RGB, row by row, and an 8-bit alpha channel when not opaque.
    Rgb {
        rgb: Vec<u8>,
        alpha: Option<Vec<u8>>,
    },
    /// A baseline or progressive JPEG file with 1, 3 or 4 components.
    Jpeg { data: Vec<u8>, components: u8 },
}

impl Image {
    /// Width over height.
    pub fn aspect(&self) -> f64 {
        f64::from(self.width) / f64::from(self.height.max(1))
    }
}

/// Decode a PNG or JPEG file given as base64, or as a `data:` URL.
pub fn decode_base64(text: &str) -> Result<Image, String> {
    use base64::Engine as _;
    let data = text.split_once("base64,").map_or(text, |(_, d)| d);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|_| "the image isn't base64".to_string())?;
    decode(&bytes)
}

/// Standard base64 of a file's bytes, as [`decode_base64`] reads it.
pub fn encode_base64(data: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(data)
}

/// Decode a PNG or JPEG file.
pub fn decode(data: &[u8]) -> Result<Image, String> {
    if data.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        png(data)
    } else if data.starts_with(&[0xFF, 0xD8]) {
        jpeg(data)
    } else {
        Err("images must be PNG or JPEG".into())
    }
}

fn be32(b: &[u8]) -> u32 {
    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
}

fn png(data: &[u8]) -> Result<Image, String> {
    let bad = || "the PNG file is damaged".to_string();
    let mut pos = 8;
    let (mut width, mut height, mut depth, mut color, mut interlace) = (0, 0, 0u8, 0u8, 0u8);
    let mut palette: Vec<u8> = Vec::new();
    let mut trns: Vec<u8> = Vec::new();
    let mut idat: Vec<u8> = Vec::new();
    while pos + 8 <= data.len() {
        let len = be32(&data[pos..]) as usize;
        let kind = &data[pos + 4..pos + 8];
        let body = data.get(pos + 8..pos + 8 + len).ok_or_else(bad)?;
        match kind {
            b"IHDR" => {
                if body.len() < 13 {
                    return Err(bad());
                }
                width = be32(body);
                height = be32(&body[4..]);
                depth = body[8];
                color = body[9];
                interlace = body[12];
            }
            b"PLTE" => palette = body.to_vec(),
            b"tRNS" => trns = body.to_vec(),
            b"IDAT" => idat.extend_from_slice(body),
            b"IEND" => break,
            _ => {}
        }
        pos += 12 + len;
    }
    if width == 0 || height == 0 {
        return Err(bad());
    }
    if interlace != 0 {
        return Err("interlaced PNG images aren't supported; save it without interlacing".into());
    }
    let channels: usize = match color {
        0 => 1,
        2 => 3,
        3 => 1,
        4 => 2,
        6 => 4,
        _ => return Err(bad()),
    };
    if !(depth == 8 || depth == 16 || (color == 3 && matches!(depth, 1 | 2 | 4))) {
        return Err(format!("{depth}-bit PNG images aren't supported"));
    }
    let raw = miniz_oxide::inflate::decompress_to_vec_zlib(&idat).map_err(|_| bad())?;
    let bits = channels * usize::from(depth);
    let stride = (width as usize * bits).div_ceil(8);
    let bpp = (bits / 8).max(1);
    let (w, h) = (width as usize, height as usize);
    if raw.len() < h * (stride + 1) {
        return Err(bad());
    }
    // Undo the row filters.
    let mut rows = vec![0u8; h * stride];
    for y in 0..h {
        let filter = raw[y * (stride + 1)];
        let src = &raw[y * (stride + 1) + 1..(y + 1) * (stride + 1)];
        for x in 0..stride {
            let a = if x >= bpp {
                rows[y * stride + x - bpp]
            } else {
                0
            };
            let b = if y > 0 { rows[(y - 1) * stride + x] } else { 0 };
            let c = if x >= bpp && y > 0 {
                rows[(y - 1) * stride + x - bpp]
            } else {
                0
            };
            let pred = match filter {
                0 => 0,
                1 => a,
                2 => b,
                3 => ((u16::from(a) + u16::from(b)) / 2) as u8,
                4 => {
                    let p = i16::from(a) + i16::from(b) - i16::from(c);
                    let (pa, pb, pc) = (
                        (p - i16::from(a)).abs(),
                        (p - i16::from(b)).abs(),
                        (p - i16::from(c)).abs(),
                    );
                    if pa <= pb && pa <= pc {
                        a
                    } else if pb <= pc {
                        b
                    } else {
                        c
                    }
                }
                _ => return Err(bad()),
            };
            rows[y * stride + x] = src[x].wrapping_add(pred);
        }
    }
    // Samples as 8 bits, channel by channel.
    let sample = |y: usize, i: usize| -> u8 {
        let row = &rows[y * stride..(y + 1) * stride];
        match depth {
            16 => row[i * 2],
            8 => row[i],
            d => {
                let d = usize::from(d);
                let bit = i * d;
                (row[bit / 8] >> (8 - d - bit % 8)) & ((1 << d) - 1) as u8
            }
        }
    };
    let mut rgb = Vec::with_capacity(w * h * 3);
    let mut alpha = Vec::with_capacity(w * h);
    for y in 0..h {
        for x in 0..w {
            let s = |c: usize| sample(y, x * channels + c);
            let (px, a) = match color {
                0 => ([s(0); 3], 255),
                2 => ([s(0), s(1), s(2)], 255),
                3 => {
                    let i = usize::from(s(0));
                    let p = palette.get(i * 3..i * 3 + 3).ok_or_else(bad)?;
                    ([p[0], p[1], p[2]], trns.get(i).copied().unwrap_or(255))
                }
                4 => ([s(0); 3], s(1)),
                _ => ([s(0), s(1), s(2)], s(3)),
            };
            rgb.extend_from_slice(&px);
            alpha.push(a);
        }
    }
    let opaque = alpha.iter().all(|a| *a == 255);
    Ok(Image {
        width,
        height,
        pixels: Pixels::Rgb {
            rgb,
            alpha: (!opaque).then_some(alpha),
        },
    })
}

fn jpeg(data: &[u8]) -> Result<Image, String> {
    let mut pos = 2;
    while pos + 4 <= data.len() {
        if data[pos] != 0xFF {
            pos += 1;
            continue;
        }
        let marker = data[pos + 1];
        if marker == 0xFF || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            pos += if marker == 0xFF { 1 } else { 2 };
            continue;
        }
        let len = usize::from(u16::from_be_bytes([data[pos + 2], data[pos + 3]]));
        // Start of frame (not DHT, JPG or DAC).
        if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
            let b = data
                .get(pos + 4..pos + 2 + len)
                .ok_or("the JPEG file is damaged")?;
            if b.len() < 6 {
                return Err("the JPEG file is damaged".into());
            }
            let height = u32::from(u16::from_be_bytes([b[1], b[2]]));
            let width = u32::from(u16::from_be_bytes([b[3], b[4]]));
            let components = b[5];
            if !matches!(components, 1 | 3 | 4) || width == 0 || height == 0 {
                return Err("the JPEG file is damaged".into());
            }
            return Ok(Image {
                width,
                height,
                pixels: Pixels::Jpeg {
                    data: data.to_vec(),
                    components,
                },
            });
        }
        pos += 2 + len;
    }
    Err("the JPEG file has no image frame".into())
}

/// Encode RGBA pixels as a PNG file (no filtering), for tests and posters.
pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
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
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut chunk = |kind: &[u8], body: &[u8]| {
        out.extend((body.len() as u32).to_be_bytes());
        let mut c = kind.to_vec();
        c.extend_from_slice(body);
        out.extend(&c);
        out.extend(crc(&c).to_be_bytes());
    };
    let mut ihdr = Vec::new();
    ihdr.extend(width.to_be_bytes());
    ihdr.extend(height.to_be_bytes());
    ihdr.extend([8, 6, 0, 0, 0]);
    chunk(b"IHDR", &ihdr);
    let stride = width as usize * 4;
    let mut raw = Vec::with_capacity((stride + 1) * height as usize);
    for row in rgba.chunks(stride) {
        raw.push(0);
        raw.extend_from_slice(row);
    }
    chunk(
        b"IDAT",
        &miniz_oxide::deflate::compress_to_vec_zlib(&raw, 6),
    );
    chunk(b"IEND", &[]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_round_trips_with_alpha_and_jpeg_reads_its_size() {
        let rgba: Vec<u8> = (0..6u8)
            .flat_map(|i| [i * 40, 255 - i * 40, 7, if i == 2 { 0 } else { 255 }])
            .collect();
        let img = decode(&encode_png(3, 2, &rgba)).unwrap();
        assert_eq!((img.width, img.height), (3, 2));
        let Pixels::Rgb { rgb, alpha } = img.pixels else {
            panic!("decoded")
        };
        assert_eq!(&rgb[..6], &[0, 255, 7, 40, 215, 7]);
        assert_eq!(alpha.unwrap()[2], 0);
        // An opaque image has no alpha channel.
        let opaque: Vec<u8> = rgba
            .chunks(4)
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect();
        assert!(matches!(
            decode(&encode_png(3, 2, &opaque)).unwrap().pixels,
            Pixels::Rgb { alpha: None, .. }
        ));
        // A minimal JPEG header: SOI, SOF0 for 640 × 480 RGB.
        let jpeg = [
            0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x01, 0xE0, 0x02, 0x80, 0x03, 1, 0x22, 0, 2,
            0x11, 1, 3, 0x11, 1,
        ];
        let img = decode(&jpeg).unwrap();
        assert_eq!((img.width, img.height), (640, 480));
        assert!(decode(b"GIF89a").is_err());
    }
}
