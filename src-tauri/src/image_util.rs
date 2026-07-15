//! Image helpers: PNG encode/decode and small list thumbnails.

use base64::Engine;
use std::borrow::Cow;

pub const THUMB_MAX_EDGE: u32 = 96;

pub fn encode_rgba_to_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, png::EncodingError> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buf, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header()?;
        writer.write_image_data(rgba)?;
    }
    Ok(buf)
}

pub fn decode_png_rgba(png_data: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    let decoder = png::Decoder::new(std::io::Cursor::new(png_data));
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
    buf.truncate(info.buffer_size());

    // Expand to RGBA if needed
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity((buf.len() / 3) * 4);
            for chunk in buf.chunks_exact(3) {
                out.extend_from_slice(&[chunk[0], chunk[1], chunk[2], 255]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity(buf.len() * 4);
            for &g in &buf {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity((buf.len() / 2) * 4);
            for chunk in buf.chunks_exact(2) {
                out.extend_from_slice(&[chunk[0], chunk[0], chunk[0], chunk[1]]);
            }
            out
        }
        other => return Err(format!("unsupported PNG color type: {:?}", other)),
    };

    Ok((info.width, info.height, rgba))
}

/// Nearest-neighbor downscale so the longest edge is ≤ `max_edge`.
pub fn downscale_rgba(width: u32, height: u32, rgba: &[u8], max_edge: u32) -> (u32, u32, Vec<u8>) {
    if width == 0 || height == 0 || rgba.len() < (width as usize * height as usize * 4) {
        return (width.max(1), height.max(1), vec![0, 0, 0, 0]);
    }
    let longest = width.max(height);
    if longest <= max_edge {
        return (width, height, rgba.to_vec());
    }
    let scale = max_edge as f32 / longest as f32;
    let tw = ((width as f32) * scale).round().max(1.0) as u32;
    let th = ((height as f32) * scale).round().max(1.0) as u32;
    let mut out = vec![0u8; (tw as usize) * (th as usize) * 4];
    for y in 0..th {
        let sy = ((y as f32 / th as f32) * height as f32) as u32;
        for x in 0..tw {
            let sx = ((x as f32 / tw as f32) * width as f32) as u32;
            let si = ((sy * width + sx) as usize) * 4;
            let di = ((y * tw + x) as usize) * 4;
            out[di..di + 4].copy_from_slice(&rgba[si..si + 4]);
        }
    }
    (tw, th, out)
}

pub fn rgba_to_data_uri(width: u32, height: u32, rgba: &[u8]) -> Result<String, String> {
    let png = encode_rgba_to_png(width, height, rgba).map_err(|e| e.to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&png);
    Ok(format!("data:image/png;base64,{}", b64))
}

pub fn make_thumbnail_data_uri(width: u32, height: u32, rgba: &[u8]) -> Result<String, String> {
    let (tw, th, thumb) = downscale_rgba(width, height, rgba, THUMB_MAX_EDGE);
    rgba_to_data_uri(tw, th, &thumb)
}

pub fn data_uri_to_rgba(data_uri: &str) -> Result<(u32, u32, Vec<u8>), String> {
    let b64 = data_uri
        .split_once(',')
        .map(|(_, b)| b)
        .ok_or_else(|| "invalid data URI".to_string())?;
    let png = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| e.to_string())?;
    decode_png_rgba(&png)
}

pub fn to_arboard_image(width: u32, height: u32, rgba: Vec<u8>) -> arboard::ImageData<'static> {
    arboard::ImageData {
        width: width as usize,
        height: height as usize,
        bytes: Cow::Owned(rgba),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumbnail_shrinks_large_image() {
        let w = 400u32;
        let h = 200u32;
        let rgba = vec![128u8; (w * h * 4) as usize];
        let (tw, th, out) = downscale_rgba(w, h, &rgba, 96);
        assert!(tw <= 96 && th <= 96);
        assert_eq!(out.len(), (tw * th * 4) as usize);
        assert!(tw >= th); // landscape stays wider
    }

    #[test]
    fn roundtrip_png_small() {
        let rgba = vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255];
        let png = encode_rgba_to_png(2, 2, &rgba).unwrap();
        let (w, h, out) = decode_png_rgba(&png).unwrap();
        assert_eq!((w, h), (2, 2));
        assert_eq!(out.len(), 16);
    }

    #[test]
    fn make_thumbnail_data_uri_ok() {
        let rgba = vec![10u8; 50 * 50 * 4];
        let uri = make_thumbnail_data_uri(50, 50, &rgba).unwrap();
        assert!(uri.starts_with("data:image/png;base64,"));
    }
}
