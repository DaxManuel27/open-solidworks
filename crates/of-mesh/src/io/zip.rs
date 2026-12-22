//! Zip archives (stored or deflated entries), for 3MF and zipped AMF.

use super::io;
use crate::Result;

fn u16_at(b: &[u8], at: usize) -> Result<usize> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]) as usize)
        .ok_or_else(|| io("the archive is cut short"))
}

fn u32_at(b: &[u8], at: usize) -> Result<usize> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize)
        .ok_or_else(|| io("the archive is cut short"))
}

/// Every file in the archive whose name `want` accepts: (name, contents).
pub fn files(bytes: &[u8], want: impl Fn(&str) -> bool) -> Result<Vec<(String, Vec<u8>)>> {
    // The end of central directory record is in the last 64 KiB.
    let start = bytes.len().saturating_sub(65_557);
    let eocd = (start..bytes.len().saturating_sub(21))
        .rev()
        .find(|&i| bytes[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])
        .ok_or_else(|| io("not a zip archive"))?;
    let entries = u16_at(bytes, eocd + 10)?;
    let mut at = u32_at(bytes, eocd + 16)?;
    let mut out = Vec::new();
    for _ in 0..entries {
        if u32_at(bytes, at)? != 0x0201_4b50 {
            return Err(io("the archive's directory is damaged"));
        }
        let method = u16_at(bytes, at + 10)?;
        let compressed = u32_at(bytes, at + 20)?;
        let name_len = u16_at(bytes, at + 28)?;
        let extra_len = u16_at(bytes, at + 30)?;
        let comment_len = u16_at(bytes, at + 32)?;
        let local = u32_at(bytes, at + 42)?;
        let name = String::from_utf8_lossy(
            bytes
                .get(at + 46..at + 46 + name_len)
                .ok_or_else(|| io("the archive is cut short"))?,
        )
        .to_string();
        at += 46 + name_len + extra_len + comment_len;
        if !want(&name) {
            continue;
        }
        let lname = u16_at(bytes, local + 26)?;
        let lextra = u16_at(bytes, local + 28)?;
        let data_at = local + 30 + lname + lextra;
        let data = bytes
            .get(data_at..data_at + compressed)
            .ok_or_else(|| io("the archive is cut short"))?;
        let contents = match method {
            0 => data.to_vec(),
            8 => miniz_oxide::inflate::decompress_to_vec(data)
                .map_err(|_| io(format!("{name} in the archive is damaged")))?,
            _ => return Err(io(format!("{name} uses an unsupported compression"))),
        };
        out.push((name, contents));
    }
    Ok(out)
}

fn crc(data: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        std::array::from_fn(|i| {
            (0..8).fold(i as u32, |c, _| {
                if c & 1 != 0 {
                    0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                }
            })
        })
    });
    !data.iter().fold(u32::MAX, |c, b| {
        table[((c ^ u32::from(*b)) & 0xFF) as usize] ^ (c >> 8)
    })
}

/// A zip archive of the given files. Fails past the format's 4 GB.
pub fn pack(files: &[(&str, &[u8])], deflate: bool) -> Result<Vec<u8>> {
    let size = |n: usize| u32::try_from(n).map_err(|_| io("the archive would be over 4 GB"));
    // 1 January 1980, midnight: archives don't depend on when they're made.
    const TIME: [u8; 4] = [0, 0, 0x21, 0];
    let mut out = Vec::new();
    let mut dir = Vec::new();
    for (name, data) in files {
        let body = if deflate {
            miniz_oxide::deflate::compress_to_vec(data, 6)
        } else {
            data.to_vec()
        };
        let offset = size(out.len())?;
        let method: u16 = if deflate { 8 } else { 0 };
        let mut entry = vec![20u8, 0, 0, 0];
        entry.extend(method.to_le_bytes());
        entry.extend(TIME);
        entry.extend(crc(data).to_le_bytes());
        entry.extend(size(body.len())?.to_le_bytes());
        entry.extend(size(data.len())?.to_le_bytes());
        entry.extend((name.len() as u16).to_le_bytes());
        entry.extend(0u16.to_le_bytes());
        out.extend(0x0403_4b50u32.to_le_bytes());
        out.extend(&entry);
        out.extend(name.as_bytes());
        out.extend(&body);
        dir.extend(0x0201_4b50u32.to_le_bytes());
        dir.extend([20u8, 0]);
        dir.extend(&entry);
        dir.extend([0u8; 10]);
        dir.extend(offset.to_le_bytes());
        dir.extend(name.as_bytes());
    }
    let dir_at = size(out.len())?;
    out.extend(&dir);
    out.extend(0x0605_4b50u32.to_le_bytes());
    out.extend([0u8; 4]);
    out.extend((files.len() as u16).to_le_bytes());
    out.extend((files.len() as u16).to_le_bytes());
    out.extend(size(dir.len())?.to_le_bytes());
    out.extend(dir_at.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn checksums() {
        assert_eq!(super::crc(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn stored_and_deflated() {
        for deflate in [false, true] {
            let z = super::pack(&[("a.txt", b"hello hello hello"), ("b", b"x")], deflate).unwrap();
            let got = super::files(&z, |n| n == "a.txt").unwrap();
            assert_eq!(
                got,
                vec![("a.txt".to_string(), b"hello hello hello".to_vec())]
            );
        }
    }
}
