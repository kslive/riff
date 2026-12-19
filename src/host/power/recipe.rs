//! Fixed operations only. A peer can never supply an executable, flags, a
//! working directory, filenames, post-processing hooks or environment.
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read, Write};

pub(super) const RAW_LIMIT: usize = 12 << 20;
pub(super) const PACKED_LIMIT: usize = 2 << 20;
const PIXEL_LIMIT: u64 = 16 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Kind {
    C,
    Cpp,
    Png,
    Project,
}

pub(super) fn digest(raw: &[u8]) -> String {
    B64.encode(Sha256::digest(raw))
}

pub(super) fn pack(raw: &[u8]) -> Result<Vec<u8>> {
    ensure!(!raw.is_empty() && raw.len() <= RAW_LIMIT, "size");
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(raw)?;
    Ok(encoder.finish()?)
}
pub(super) fn unpack(text: &str, hash: &str) -> Result<Vec<u8>> {
    ensure!(text.len() <= PACKED_LIMIT.div_ceil(3) * 4, "size");
    let packed = B64.decode(text)?;
    ensure!(packed.len() <= PACKED_LIMIT, "size");
    let mut out = Vec::new();
    let mut z = ZlibDecoder::new(&packed[..]);
    (&mut z).take(RAW_LIMIT as u64 + 1).read_to_end(&mut out)?;
    ensure!(
        z.total_in() == packed.len() as u64
            && !out.is_empty()
            && out.len() <= RAW_LIMIT
            && digest(&out) == hash,
        "integrity"
    );
    Ok(out)
}

impl Kind {
    pub fn extension(self) -> &'static str {
        match self {
            Self::C => "i",
            Self::Cpp => "ii",
            Self::Png => "png",
            Self::Project => "",
        }
    }
    pub fn output(self) -> &'static str {
        match self {
            Self::Png => "png",
            _ => "o",
        }
    }
    pub fn runtime(self) -> Result<String> {
        if self == Self::Project {
            return Ok(super::project::PROBE.into());
        }
        if self == Self::Png {
            return Ok("png-lanczos3-512-v1".to_string());
        }
        #[cfg(target_os = "macos")]
        {
            Ok(compiler()?.version.clone())
        }
        #[cfg(not(target_os = "macos"))]
        bail!("compiler")
    }
    pub fn prepare(self, raw: Vec<u8>) -> Result<Vec<u8>> {
        ensure!(self != Self::Project, "kind");
        ensure!(!raw.is_empty() && raw.len() <= RAW_LIMIT, "size");
        if self == Self::Png {
            return image_bytes(&raw);
        }
        let text = std::str::from_utf8(&raw).context("source")?;
        ensure!(
            !text.contains(['\0', '\u{1b}'])
                && !["/Users/", "/home/", "PRIVATE KEY-----", "cove1/"]
                    .iter()
                    .any(|s| text.contains(s)),
            "private"
        );
        for line in text.lines() {
            if let Some(after) = line.trim_start().strip_prefix('#') {
                ensure!(after.trim_start().starts_with("pragma "), "preprocess");
            }
        }
        Ok(raw)
    }
    pub fn run(self, raw: &[u8], mut alive: impl FnMut() -> bool) -> Result<Vec<u8>> {
        ensure!(alive(), "cancelled");
        let output = match self {
            Self::Project => bail!("kind"),
            Self::Png => thumbnail(raw, &mut alive)?,
            #[cfg(target_os = "macos")]
            _ => compile(self, raw, &mut alive)?,
            #[cfg(not(target_os = "macos"))]
            _ => bail!("compiler"),
        };
        ensure!(alive(), "cancelled");
        self.verify(&output)?;
        Ok(output)
    }
    pub fn verify(self, out: &[u8]) -> Result<()> {
        ensure!(self != Self::Project, "kind");
        ensure!(out.len() <= RAW_LIMIT, "size");
        if self == Self::Png {
            let (w, h) = dimensions(out)?;
            ensure!(w <= 512 && h <= 512 && image_bytes(out)? == out, "image");
            decode_png(out)?;
        } else {
            // Mach-O 64, CPU_TYPE_ARM64, MH_OBJECT. Do not load returned code.
            ensure!(
                out.len() >= 32
                    && out[..8] == [0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1]
                    && out[12..16] == [1, 0, 0, 0],
                "object"
            );
            let value =
                |at: usize| u32::from_le_bytes(out[at..at + 4].try_into().unwrap()) as usize;
            let (count, bytes) = (value(16), value(20));
            ensure!(
                count > 0 && count <= 4096 && bytes <= out.len() - 32,
                "object"
            );
            let mut offset = 32;
            for _ in 0..count {
                ensure!(offset + 8 <= 32 + bytes, "object");
                let size = value(offset + 4);
                ensure!(size >= 8 && size <= 32 + bytes - offset, "object");
                offset += size;
            }
            ensure!(offset == 32 + bytes, "object");
        }
        Ok(())
    }
}

fn dimensions(raw: &[u8]) -> Result<(u32, u32)> {
    ensure!(
        raw.len() >= 33 && raw.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"),
        "image"
    );
    let width = u32::from_be_bytes(raw[16..20].try_into()?);
    let height = u32::from_be_bytes(raw[20..24].try_into()?);
    ensure!(
        (1..=8192).contains(&width)
            && (1..=8192).contains(&height)
            && u64::from(width) * u64::from(height) <= PIXEL_LIMIT,
        "image"
    );
    Ok((width, height))
}

// Strip text, EXIF, profiles and other ancillary chunks before transport.
// An animated PNG is not a still asset and must not silently lose frames.
fn image_bytes(raw: &[u8]) -> Result<Vec<u8>> {
    dimensions(raw)?;
    let mut out = raw[..8].to_vec();
    let mut pos = 8;
    let mut seen_data = false;
    for _ in 0..4096 {
        ensure!(pos + 12 <= raw.len(), "image");
        let n = u32::from_be_bytes(raw[pos..pos + 4].try_into()?) as usize;
        ensure!(n <= raw.len() - pos - 12, "image");
        let name = &raw[pos + 4..pos + 8];
        match name {
            b"IHDR" if pos == 8 => (),
            b"PLTE" | b"tRNS" => (),
            b"IDAT" => seen_data = true,
            b"IEND" if n == 0 && seen_data && pos + 12 == raw.len() => {
                out.extend_from_slice(&raw[pos..]);
                return Ok(out);
            }
            b"acTL" | b"fcTL" | b"fdAT" => bail!("animation"),
            _ if name[0].is_ascii_lowercase() => {
                pos += n + 12;
                continue;
            }
            _ => bail!("image"),
        }
        out.extend_from_slice(&raw[pos..pos + n + 12]);
        pos += n + 12;
    }
    bail!("image")
}

fn decode_png(raw: &[u8]) -> Result<image::DynamicImage> {
    dimensions(raw)?;
    let mut reader = image::ImageReader::with_format(Cursor::new(raw), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(160 << 20);
    reader.limits(limits);
    reader.decode().context("image")
}
fn thumbnail(raw: &[u8], alive: &mut impl FnMut() -> bool) -> Result<Vec<u8>> {
    let image = decode_png(raw)?;
    ensure!(alive(), "cancelled");
    let small = if image.width() > 512 || image.height() > 512 {
        image.resize(512, 512, image::imageops::FilterType::Lanczos3)
    } else {
        image
    };
    ensure!(alive(), "cancelled");
    let mut bytes = Cursor::new(Vec::new());
    small
        .write_to(&mut bytes, image::ImageFormat::Png)
        .context("image")?;
    image_bytes(bytes.get_ref())
}

#[cfg(target_os = "macos")]
struct Compiler {
    path: std::path::PathBuf,
    version: String,
}
#[cfg(target_os = "macos")]
fn compiler() -> Result<&'static Compiler> {
    use std::{path::PathBuf, process::Command, sync::OnceLock};
    static TOOL: OnceLock<Compiler> = OnceLock::new();
    if let Some(c) = TOOL.get() {
        return Ok(c);
    }
    ensure!(
        cfg!(target_arch = "aarch64") && std::path::Path::new("/usr/bin/sandbox-exec").is_file(),
        "compiler"
    );
    // Query the selected tools without prompting the owner to install them.
    let selected = Command::new("/usr/bin/xcode-select")
        .env_clear()
        .arg("--print-path")
        .output()
        .context("compiler")?;
    ensure!(
        selected.status.success()
            && PathBuf::from(std::str::from_utf8(&selected.stdout)?.trim()).is_dir(),
        "compiler"
    );
    let output = Command::new("/usr/bin/xcrun")
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .args(["--find", "clang"])
        .output()
        .context("compiler")?;
    ensure!(output.status.success(), "compiler");
    let path = PathBuf::from(std::str::from_utf8(&output.stdout)?.trim()).canonicalize()?;
    ensure!(
        path.ends_with("usr/bin/clang")
            && (path.starts_with("/Applications") || path.starts_with("/Library/Developer")),
        "compiler"
    );
    let check = Command::new("/usr/bin/codesign")
        .env_clear()
        .args([
            "--verify",
            "-R",
            r#"=anchor apple and identifier "com.apple.clang""#,
        ])
        .arg(&path)
        .output()?;
    ensure!(check.status.success(), "compiler");
    let version = Command::new(&path).env_clear().arg("--version").output()?;
    let info = std::str::from_utf8(&version.stdout)?
        .lines()
        .next()
        .context("compiler")?;
    ensure!(
        version.status.success() && info.starts_with("Apple clang version "),
        "compiler"
    );
    let version = digest(format!("{info}|arm64-macos14-O2-v1").as_bytes());
    let _ = TOOL.set(Compiler { path, version });
    TOOL.get().context("compiler")
}

#[cfg(target_os = "macos")]
fn compile(kind: Kind, raw: &[u8], alive: &mut impl FnMut() -> bool) -> Result<Vec<u8>> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let cc = compiler()?;
    let private = tempfile::Builder::new().prefix("riff-unit-").tempdir()?;
    let root = private.path().canonicalize()?;
    let lib = cc
        .path
        .parent()
        .and_then(|p| p.parent())
        .context("compiler")?
        .join("lib");
    let (source, lang, standard) = match kind {
        Kind::C => ("unit.i", "cpp-output", "-std=c17"),
        Kind::Cpp => ("unit.ii", "c++-cpp-output", "-std=c++20"),
        _ => bail!("compiler"),
    };
    std::fs::write(root.join(source), raw)?;
    let mut cmd = Command::new("/usr/bin/sandbox-exec");
    cmd.env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("TMPDIR", &root)
        .current_dir(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .arg("-D")
        .arg(format!("SCRATCH={}", root.display()))
        .arg("-D")
        .arg(format!("COMPILER={}", cc.path.display()))
        .arg("-D")
        .arg(format!("LIBS={}", lib.display()))
        .args(["-p", include_str!("clang.sb")])
        .arg(&cc.path)
        .args([
            "-fintegrated-cc1",
            "-no-canonical-prefixes",
            "-fno-crash-diagnostics",
            "-target",
            "arm64-apple-macos14.0",
            "-O2",
            "-nostdinc",
            "-fno-modules",
            "-fno-autolink",
            "-x",
            lang,
            standard,
            "-c",
            source,
            "-o",
            "unit.o",
        ]);
    // SAFETY: only async-signal-safe libc calls between fork and exec.
    unsafe {
        cmd.pre_exec(|| {
            for (resource, n) in [
                (libc::RLIMIT_CPU, 60),
                (libc::RLIMIT_FSIZE, RAW_LIMIT as u64),
                (libc::RLIMIT_CORE, 0),
            ] {
                let limit = libc::rlimit {
                    rlim_cur: n,
                    rlim_max: n,
                };
                if libc::setrlimit(resource, &limit) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
    let mut proc = cmd.spawn().context("compiler")?;
    let start = Instant::now();
    loop {
        if let Ok(Some(status)) = proc.try_wait() {
            ensure!(status.success(), "compile");
            break;
        }
        if !alive() || start.elapsed() > Duration::from_secs(60) {
            let _ = proc.kill();
            let _ = proc.wait();
            bail!("cancelled")
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    let path = root.join("unit.o");
    let meta = path.symlink_metadata()?;
    ensure!(meta.is_file() && meta.len() <= RAW_LIMIT as u64, "object");
    Ok(std::fs::read(path)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_preprocessed_inputs_and_integrity_checked_packets() {
        for raw in [
            "#include <file.h>",
            "# 42 \"source\"",
            "const char* x=\"/Users/example\";",
            "key\0",
        ] {
            assert!(Kind::C.prepare(raw.as_bytes().to_vec()).is_err())
        }
        let raw = b"int f(void) {return 1;}";
        let packet = B64.encode(pack(raw).unwrap());
        assert_eq!(unpack(&packet, &digest(raw)).unwrap(), raw);
        assert!(unpack(&packet, "other").is_err());
        assert!(unpack("!", "").is_err());
        assert!(Kind::C.verify(raw).is_err());
    }
    #[test]
    fn static_images_only_and_no_metadata() {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(520, 260)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let original = bytes.into_inner();
        let mut annot = original.clone();
        annot.splice(33..33, b"\0\0\0\x06tEXtsecret\0\0\0\0".iter().copied());
        assert_eq!(Kind::Png.prepare(annot).unwrap(), original);
        let small = Kind::Png.run(&original, || true).unwrap();
        assert_eq!(dimensions(&small).unwrap(), (512, 256));
        let mut anim = original;
        anim.splice(33..33, b"\0\0\0\0acTL\0\0\0\0".iter().copied());
        assert!(Kind::Png.prepare(anim).is_err());
    }
    #[test]
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    fn compiles_in_isolation_and_fails_closed() {
        for kind in [Kind::C, Kind::Cpp] {
            kind.runtime().unwrap();
            let obj = kind
                .run(b"int twice(int x) {return 2*x;}", || true)
                .unwrap();
            kind.verify(&obj).unwrap();
            assert!(kind.run(b"int foo = ;", || true).is_err());
            assert!(kind.run(b"int i;", || false).is_err());
        }
    }
}
