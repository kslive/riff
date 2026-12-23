//! Sent pictures have two bounded, metadata-free renditions. Only the
//! reference goes into history. Pending drafts live solely in their queue.
use super::{Chats, Task, Turn};
use crate::host::workspace::{Attachments, INLINE_IMAGES};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Cursor, Read};
use std::path::Path;
use std::sync::Arc;

#[derive(Clone, Hash, Serialize, Deserialize)]
pub(super) struct Attached {
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    photo: Option<Link>,
}

#[derive(Clone, Hash, Serialize, Deserialize)]
struct Link {
    key: String,
    width: u32,
    height: u32,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Preview {
    thumb: String,
    full: String,
}

pub(super) struct Pending {
    index: usize,
    link: Link,
    preview: Arc<Preview>,
}

fn jpeg(image: &DynamicImage, quality: u8) -> Result<Vec<u8>> {
    let mut rgb = image.to_rgb8();
    if image.color().has_alpha() {
        for (pixel, alpha) in rgb.pixels_mut().zip(image.to_rgba8().pixels()) {
            let a = u16::from(alpha[3]);
            for c in &mut pixel.0 {
                *c = (255 - (255 - u16::from(*c)) * a / 255) as u8;
            }
        }
    }
    let mut bytes = vec![];
    jpeg_encoder::Encoder::new(&mut bytes, quality).encode(
        rgb.as_raw(),
        rgb.width().try_into()?,
        rgb.height().try_into()?,
        jpeg_encoder::ColorType::Rgb,
    )?;
    Ok(bytes)
}

fn fit(image: DynamicImage, side: u32) -> DynamicImage {
    if image.width().max(image.height()) <= side {
        image
    } else {
        image.thumbnail(side, side)
    }
}

fn preview(index: usize, path: &Path) -> Result<Pending> {
    let mut input = Vec::new();
    std::fs::File::open(path)?
        .take(INLINE_IMAGES as u64 + 1)
        .read_to_end(&mut input)?;
    ensure!(input.len() <= INLINE_IMAGES, "image too large");
    let mut reader = ImageReader::new(Cursor::new(input)).with_guessed_format()?;
    ensure!(
        matches!(
            reader.format(),
            Some(ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP)
        ),
        "unsupported picture"
    );
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(100 << 20);
    reader.limits(limits);
    let mut decoder = reader.into_decoder()?;
    ensure!(decoder.total_bytes() <= 100 << 20, "image too large");
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut decoded = DynamicImage::from_decoder(decoder)?;
    decoded.apply_orientation(orientation);
    let mut image = fit(decoded, 1600);
    let mut full = jpeg(&image, 87)?;
    for (side, quality) in [(1100, 79), (720, 72)] {
        if full.len() <= 512 * 1024 {
            break;
        }
        image = fit(image, side);
        full = jpeg(&image, quality)?;
    }
    ensure!(full.len() <= 512 * 1024, "preview too large");
    let link = Link {
        key: format!(
            "{:032x}",
            u128::from_be_bytes(crate::wire::random()?[..16].try_into()?)
        ),
        width: image.width(),
        height: image.height(),
    };
    Ok(Pending {
        index,
        link,
        preview: Arc::new(Preview {
            thumb: STANDARD.encode(jpeg(&fit(image, 400), 82)?),
            full: STANDARD.encode(full),
        }),
    })
}

// Decode before locking the chat map. A broken or very large image should
// still reach the agent and be listed as a regular file.
pub(super) fn prepare(files: &Attachments) -> Vec<Pending> {
    files
        .uploaded_images()
        .filter_map(|(i, file)| preview(i, file).ok())
        .collect()
}

impl Turn {
    pub(super) fn attachments(&self) -> Vec<Attached> {
        self.files
            .labels()
            .into_iter()
            .enumerate()
            .map(|(i, name)| Attached {
                name,
                size: self.file_sizes.get(i).copied().flatten(),
                photo: self
                    .photos
                    .iter()
                    .find(|p| p.index == i)
                    .map(|p| p.link.clone()),
            })
            .collect()
    }
}

fn key(id: &str, token: &str) -> String {
    format!("photo-{}-{id}-{token}", id.len())
}

impl Chats {
    pub(super) fn push_user(&self, task: &mut Task, turn: &Turn) {
        task.session.push_user(turn);
        for picture in &turn.photos {
            let token = &picture.link.key;
            if self.2.get().is_some_and(|vault| {
                vault
                    .write(&key(&task.session.id, token), picture.preview.as_ref())
                    .is_ok()
            }) {
                continue;
            }
            // A workspace without a vault keeps only a short in-memory tail.
            if task.photos.len() >= 12 {
                task.photos.pop_front();
            }
            task.photos
                .push_back((token.clone(), picture.preview.clone()));
        }
    }

    pub(super) fn photo(&self, id: &str, token: &Value, full: bool) -> Result<Value> {
        let token = token
            .as_str()
            .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .context("invalid picture reference")?;
        let cached = {
            let all = self.0.lock().unwrap();
            let task = all.get(id).context("unknown session")?;
            task.queue
                .iter()
                .flat_map(|t| &t.photos)
                .find(|p| p.link.key == token)
                .map(|p| p.preview.clone())
                .or_else(|| {
                    task.photos
                        .iter()
                        .find(|(k, _)| k == token)
                        .map(|(_, p)| p.clone())
                })
        };
        let picture = match cached {
            Some(p) => p,
            None => Arc::new(
                self.2
                    .get()
                    .context("preview unavailable")?
                    .read::<Preview>(&key(id, token))?
                    .context("preview unavailable")?,
            ),
        };
        Ok(json!({"jpeg":if full { &picture.full } else { &picture.thumb }}))
    }
}
