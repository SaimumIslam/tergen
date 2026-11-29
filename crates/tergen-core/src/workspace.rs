//! Project file access (features.md §5, §7). All paths from the UI are
//! relative to the project root, use `/`, and are checked so nothing outside
//! the project can be touched.

use serde::Serialize;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum FsError {
    #[error("path is outside the project: {0}")]
    OutsideRoot(String),
    #[error("{0} already exists")]
    Exists(String),
    #[error("{0} does not exist")]
    NotFound(String),
    #[error("could not move {0} to the trash: {1}")]
    Trash(String, String),
    #[error("{0} is too large to show ({1} bytes)")]
    TooLarge(String, u64),
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

/// Join a UI path onto the root, rejecting absolute paths and `..`.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, FsError> {
    let rel_path = Path::new(rel);
    let mut out = root.to_path_buf();
    for c in rel_path.components() {
        match c {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return Err(FsError::OutsideRoot(rel.to_string())),
        }
    }
    Ok(out)
}

/// Path relative to root with `/` separators.
pub fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect();
    Some(parts.join("/"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    File,
    Dir,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    pub symlink: bool,
    /// Matched by .gitignore / .ignore (shown dimmed or hidden).
    pub ignored: bool,
}

/// One directory level, folders first, natural case-insensitive order.
/// `.git` is never listed.
pub fn list_dir(root: &Path, rel: &str) -> Result<Vec<Entry>, FsError> {
    let dir = resolve(root, rel)?;
    if !dir.is_dir() {
        return Err(FsError::NotFound(rel.to_string()));
    }

    // Entries the ignore rules keep (depth 1, parents' .gitignore applied).
    let mut kept = std::collections::HashSet::new();
    let walker = ignore::WalkBuilder::new(&dir)
        .max_depth(Some(1))
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .build();
    for e in walker.flatten() {
        if e.depth() == 1 {
            kept.insert(e.file_name().to_os_string());
        }
    }

    let mut entries = Vec::new();
    for e in std::fs::read_dir(&dir)?.flatten() {
        let name = e.file_name();
        if name == ".git" {
            continue;
        }
        let ft = e.file_type()?;
        let symlink = ft.is_symlink();
        let is_dir = if symlink { e.path().is_dir() } else { ft.is_dir() };
        let name_str = name.to_string_lossy().into_owned();
        let path = if rel.is_empty() { name_str.clone() } else { format!("{rel}/{name_str}") };
        entries.push(Entry {
            ignored: !kept.contains(&name),
            name: name_str,
            path,
            kind: if is_dir { EntryKind::Dir } else { EntryKind::File },
            symlink,
        });
    }
    entries.sort_by(|a, b| {
        (a.kind != EntryKind::Dir)
            .cmp(&(b.kind != EntryKind::Dir))
            .then_with(|| natural_cmp(&a.name, &b.name))
    });
    Ok(entries)
}

/// Case-insensitive compare where digit runs compare numerically ("a2" < "a10").
pub fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (mut ai, mut bi) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return a.cmp(b),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(c) = ai.peek().filter(|c| c.is_ascii_digit()) {
                    na.push(*c);
                    ai.next();
                }
                let mut nb = String::new();
                while let Some(c) = bi.peek().filter(|c| c.is_ascii_digit()) {
                    nb.push(*c);
                    bi.next();
                }
                let ord = na
                    .trim_start_matches('0')
                    .len()
                    .cmp(&nb.trim_start_matches('0').len())
                    .then_with(|| na.trim_start_matches('0').cmp(nb.trim_start_matches('0')));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
            (Some(x), Some(y)) => {
                let ord = x.to_lowercase().cmp(y.to_lowercase());
                if ord != Ordering::Equal {
                    return ord;
                }
                ai.next();
                bi.next();
            }
        }
    }
}

pub fn create_file(root: &Path, rel: &str) -> Result<(), FsError> {
    let path = resolve(root, rel)?;
    if path.exists() {
        return Err(FsError::Exists(rel.into()));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
    Ok(())
}

pub fn create_dir(root: &Path, rel: &str) -> Result<(), FsError> {
    let path = resolve(root, rel)?;
    if path.exists() {
        return Err(FsError::Exists(rel.into()));
    }
    std::fs::create_dir_all(&path)?;
    Ok(())
}

pub fn rename(root: &Path, from: &str, to: &str) -> Result<(), FsError> {
    let src = resolve(root, from)?;
    let dst = resolve(root, to)?;
    if !src.exists() && src.symlink_metadata().is_err() {
        return Err(FsError::NotFound(from.into()));
    }
    // Allow case-only renames on case-insensitive file systems.
    let case_only = from.to_lowercase() == to.to_lowercase() && from != to;
    if dst.exists() && !case_only {
        return Err(FsError::Exists(to.into()));
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::rename(&src, &dst)?;
    Ok(())
}

/// A free path for a copy of `rel`: `rel` itself if unused, else
/// "name copy.ext", "name copy 2.ext", … (like Finder / Zed).
pub fn free_copy_name(root: &Path, rel: &str) -> Result<String, FsError> {
    if resolve(root, rel)?.symlink_metadata().is_err() {
        return Ok(rel.to_string());
    }
    let (dir, name) = match rel.rsplit_once('/') {
        Some((d, n)) => (format!("{d}/"), n),
        None => (String::new(), rel),
    };
    // Dot-files (".env") and folders keep the whole name as the stem.
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 && !resolve(root, rel)?.is_dir() => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 1..10_000 {
        let suffix = if n == 1 { " copy".to_string() } else { format!(" copy {n}") };
        let candidate = format!("{dir}{stem}{suffix}{ext}");
        if resolve(root, &candidate)?.symlink_metadata().is_err() {
            return Ok(candidate);
        }
    }
    Err(FsError::Exists(rel.into()))
}

/// Copy a file or folder (recursively) to `to`; with `auto_name` a taken
/// `to` becomes "… copy". Never overwrites. Returns the path written.
pub fn copy(root: &Path, from: &str, to: &str, auto_name: bool) -> Result<String, FsError> {
    let src = resolve(root, from)?;
    if src.symlink_metadata().is_err() {
        return Err(FsError::NotFound(from.into()));
    }
    let to = if auto_name { free_copy_name(root, to)? } else { to.to_string() };
    let dst = resolve(root, &to)?;
    if dst.symlink_metadata().is_ok() {
        return Err(FsError::Exists(to));
    }
    if dst.starts_with(&src) {
        return Err(FsError::Io(std::io::Error::other(format!("can't copy {from} into itself"))));
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    copy_tree(&src, &dst)?;
    Ok(to)
}

fn copy_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    let meta = src.symlink_metadata()?;
    if meta.file_type().is_symlink() {
        #[cfg(unix)]
        return std::os::unix::fs::symlink(std::fs::read_link(src)?, dst);
        #[cfg(not(unix))]
        return std::fs::copy(src, dst).map(|_| ());
    }
    if meta.is_dir() {
        std::fs::create_dir(dst)?;
        for entry in std::fs::read_dir(src)? {
            let entry = entry?;
            copy_tree(&entry.path(), &dst.join(entry.file_name()))?;
        }
        return Ok(());
    }
    std::fs::copy(src, dst).map(|_| ())
}

/// Move to the OS trash (never a permanent delete).
pub fn trash(root: &Path, rel: &str) -> Result<(), FsError> {
    if rel.is_empty() {
        return Err(FsError::OutsideRoot(rel.into()));
    }
    let path = resolve(root, rel)?;
    if path.symlink_metadata().is_err() {
        return Err(FsError::NotFound(rel.into()));
    }
    trash::delete(&path).map_err(|e| FsError::Trash(rel.into(), e.to_string()))
}

// ---------- text files ----------

/// Highlighting off above this size.
pub const NO_HIGHLIGHT_BYTES: u64 = 2 * 1024 * 1024;
/// Read-only plain view above this size.
pub const READ_ONLY_BYTES: u64 = 20 * 1024 * 1024;
/// Not opened at all above this size.
pub const MAX_OPEN_BYTES: u64 = 100 * 1024 * 1024;
const SNIFF_BYTES: usize = 8000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LineEnding {
    Lf,
    Crlf,
    /// Both kinds present: editing would normalize them, so the file opens read-only.
    Mixed,
    /// No line breaks at all.
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileContent {
    #[serde(rename_all = "camelCase")]
    Text {
        /// Content with the BOM removed; line endings untouched.
        content: String,
        line_ending: LineEnding,
        bom: bool,
        /// Shown in the status bar, e.g. "UTF-8", "UTF-16 LE".
        encoding: String,
        final_newline: bool,
        size: u64,
        highlight: bool,
        /// Why the file is read-only, if it is.
        read_only: Option<String>,
    },
    Binary {
        size: u64,
    },
    TooLarge {
        size: u64,
    },
}

pub fn detect_line_ending(s: &str) -> LineEnding {
    let crlf = s.matches("\r\n").count();
    let lf = s.matches('\n').count() - crlf;
    match (lf, crlf) {
        (0, 0) => LineEnding::None,
        (_, 0) => LineEnding::Lf,
        (0, _) => LineEnding::Crlf,
        _ => LineEnding::Mixed,
    }
}

pub fn read_text(root: &Path, rel: &str) -> Result<FileContent, FsError> {
    let path = resolve(root, rel)?;
    let meta = std::fs::metadata(&path).map_err(|_| FsError::NotFound(rel.into()))?;
    let size = meta.len();
    if size > MAX_OPEN_BYTES {
        return Ok(FileContent::TooLarge { size });
    }
    let bytes = std::fs::read(&path)?;
    let sniff = &bytes[..bytes.len().min(SNIFF_BYTES)];
    let utf16_bom = sniff.starts_with(&[0xFF, 0xFE]) || sniff.starts_with(&[0xFE, 0xFF]);
    if sniff.contains(&0) && !utf16_bom {
        return Ok(FileContent::Binary { size });
    }

    let bom = bytes.starts_with(&[0xEF, 0xBB, 0xBF]);
    let body = if bom { &bytes[3..] } else { &bytes[..] };
    let mut encoding = if bom { "UTF-8 BOM" } else { "UTF-8" };
    let (content, mut read_only) = match std::str::from_utf8(body) {
        Ok(s) => (s.to_string(), None),
        Err(_) if utf16_bom => {
            encoding = if sniff[0] == 0xFF { "UTF-16 LE" } else { "UTF-16 BE" };
            (
                String::from_utf16_lossy(
                    &body[2..]
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|&c| {
                            if sniff[0] == 0xFF {
                                u16::from_le_bytes(c)
                            } else {
                                u16::from_be_bytes(c)
                            }
                        })
                        .collect::<Vec<_>>(),
                ),
                Some("This file is UTF-16. Saving would re-encode it.".to_string()),
            )
        }
        Err(_) => {
            encoding = "Unknown encoding";
            (
                String::from_utf8_lossy(body).into_owned(),
                Some("This file is not UTF-8. Saving would re-encode it.".to_string()),
            )
        }
    };
    let line_ending = detect_line_ending(&content);
    if read_only.is_none() && size > READ_ONLY_BYTES {
        read_only = Some("Large file: opened read-only without highlighting.".into());
    }
    if read_only.is_none() && line_ending == LineEnding::Mixed {
        read_only =
            Some("Mixed line endings (LF and CRLF). Editing would change them.".to_string());
    }
    Ok(FileContent::Text {
        final_newline: content.ends_with('\n'),
        content,
        line_ending,
        bom,
        encoding: encoding.to_string(),
        size,
        highlight: size <= NO_HIGHLIGHT_BYTES,
        read_only,
    })
}

/// Editor text (lines joined with `\n`) as bytes in the file's original format.
/// Largest file `read_bytes` hands to a viewer (images).
pub const MAX_VIEW_BYTES: u64 = 64 * 1024 * 1024;

/// A project file's raw bytes, for viewers that don't show text (images).
pub fn read_bytes(root: &Path, rel: &str) -> Result<Vec<u8>, FsError> {
    let path = resolve(root, rel)?;
    let meta = std::fs::metadata(&path).map_err(|_| FsError::NotFound(rel.into()))?;
    if !meta.is_file() {
        return Err(FsError::NotFound(rel.into()));
    }
    if meta.len() > MAX_VIEW_BYTES {
        return Err(FsError::TooLarge(rel.into(), meta.len()));
    }
    Ok(std::fs::read(&path)?)
}

pub fn encode_text(content: &str, line_ending: LineEnding, bom: bool) -> Vec<u8> {
    let normalized = content.replace("\r\n", "\n");
    let text = match line_ending {
        LineEnding::Crlf => normalized.replace('\n', "\r\n"),
        _ => normalized,
    };
    let mut bytes = Vec::with_capacity(text.len() + 3);
    if bom {
        bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    bytes.extend_from_slice(text.as_bytes());
    bytes
}

/// The file a save to `rel` really writes: symlinks are written through.
pub fn write_target(root: &Path, rel: &str) -> Result<PathBuf, FsError> {
    let path = resolve(root, rel)?;
    Ok(std::fs::canonicalize(&path).unwrap_or(path))
}

/// Crash-safe save of already encoded bytes (see [`encode_text`]).
pub fn write_bytes(root: &Path, rel: &str, bytes: &[u8]) -> Result<(), FsError> {
    crate::settings::write_atomic(&write_target(root, rel)?, bytes)?;
    Ok(())
}

/// Save editor text (lines joined with `\n`) in the file's original format.
pub fn write_text(
    root: &Path,
    rel: &str,
    content: &str,
    line_ending: LineEnding,
    bom: bool,
) -> Result<(), FsError> {
    write_bytes(root, rel, &encode_text(content, line_ending, bom))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        std::fs::create_dir_all(r.join("src/nested")).unwrap();
        std::fs::create_dir_all(r.join("node_modules/pkg")).unwrap();
        std::fs::create_dir_all(r.join(".git")).unwrap();
        std::fs::write(r.join(".gitignore"), "node_modules\n*.log\n").unwrap();
        std::fs::write(r.join("a10.txt"), "").unwrap();
        std::fs::write(r.join("a2.txt"), "").unwrap();
        std::fs::write(r.join("B.txt"), "").unwrap();
        std::fs::write(r.join("debug.log"), "").unwrap();
        std::fs::write(r.join("src/main.rs"), "fn main() {}\n").unwrap();
        dir
    }

    #[test]
    fn resolve_rejects_escapes() {
        let root = Path::new("/p");
        assert!(resolve(root, "../x").is_err());
        assert!(resolve(root, "/etc/passwd").is_err());
        assert!(resolve(root, "a/../../x").is_err());
        assert_eq!(resolve(root, "a/b").unwrap(), Path::new("/p/a/b"));
        assert_eq!(resolve(root, "").unwrap(), Path::new("/p"));
    }

    #[test]
    fn lists_dirs_first_natural_order_with_ignored_flags() {
        let dir = project();
        let entries = list_dir(dir.path(), "").unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            ["node_modules", "src", ".gitignore", "a2.txt", "a10.txt", "B.txt", "debug.log"]
        );
        let ignored: Vec<_> = entries.iter().filter(|e| e.ignored).map(|e| &e.name).collect();
        assert_eq!(ignored, ["node_modules", "debug.log"]);
        let nested = list_dir(dir.path(), "src").unwrap();
        assert_eq!(nested[0].path, "src/nested");
        assert_eq!(nested[1].path, "src/main.rs");
    }

    #[test]
    fn create_rename_trash() {
        let dir = project();
        let r = dir.path();
        create_file(r, "src/new.ts").unwrap();
        assert!(matches!(create_file(r, "src/new.ts"), Err(FsError::Exists(_))));
        create_dir(r, "docs/deep").unwrap();
        rename(r, "src/new.ts", "src/renamed.ts").unwrap();
        assert!(r.join("src/renamed.ts").exists());
        assert!(matches!(rename(r, "src/renamed.ts", "src/main.rs"), Err(FsError::Exists(_))));
        assert!(trash(r, "").is_err());
        assert!(trash(r, "../outside").is_err());
    }

    #[test]
    fn copies_files_and_folders_without_overwriting() {
        let dir = project();
        let r = dir.path();
        // Duplicate in place: "main copy.rs", then "main copy 2.rs".
        assert_eq!(copy(r, "src/main.rs", "src/main.rs", true).unwrap(), "src/main copy.rs");
        assert_eq!(copy(r, "src/main.rs", "src/main.rs", true).unwrap(), "src/main copy 2.rs");
        assert_eq!(std::fs::read_to_string(r.join("src/main copy.rs")).unwrap(), "fn main() {}\n");
        // Without auto_name a taken target is an error, never an overwrite.
        assert!(matches!(copy(r, "a2.txt", "B.txt", false), Err(FsError::Exists(_))));
        // Folders copy recursively; dot-files keep their whole name.
        assert_eq!(copy(r, "src", "lib", true).unwrap(), "lib");
        assert!(r.join("lib/main.rs").exists() && r.join("lib/nested").is_dir());
        assert_eq!(copy(r, ".gitignore", ".gitignore", true).unwrap(), ".gitignore copy");
        // Not into itself, not outside the project.
        assert!(copy(r, "src", "src/inner", false).is_err());
        assert!(matches!(copy(r, "a2.txt", "../x", false), Err(FsError::OutsideRoot(_))));
        assert!(matches!(copy(r, "nope", "x", false), Err(FsError::NotFound(_))));
    }

    #[test]
    fn detects_line_endings() {
        assert_eq!(detect_line_ending("a\nb\n"), LineEnding::Lf);
        assert_eq!(detect_line_ending("a\r\nb\r\n"), LineEnding::Crlf);
        assert_eq!(detect_line_ending("a\r\nb\n"), LineEnding::Mixed);
        assert_eq!(detect_line_ending("abc"), LineEnding::None);
    }

    #[test]
    fn round_trips_crlf_bom_and_final_newline() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        let original = b"\xEF\xBB\xBFline1\r\nline2\r\n";
        std::fs::write(r.join("w.txt"), original).unwrap();
        let FileContent::Text { content, line_ending, bom, final_newline, .. } =
            read_text(r, "w.txt").unwrap()
        else {
            panic!("expected text")
        };
        assert!(bom && final_newline);
        assert_eq!(line_ending, LineEnding::Crlf);
        // The editor hands back \n-joined text.
        let edited = content.replace("\r\n", "\n");
        write_text(r, "w.txt", &edited, line_ending, bom).unwrap();
        assert_eq!(std::fs::read(r.join("w.txt")).unwrap(), original);
    }

    #[test]
    fn classifies_binary_large_and_non_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        std::fs::write(r.join("bin"), [0u8, 1, 2, 3]).unwrap();
        assert!(matches!(read_text(r, "bin").unwrap(), FileContent::Binary { .. }));
        std::fs::write(r.join("latin1.txt"), [b'c', b'a', b'f', 0xE9]).unwrap();
        let FileContent::Text { read_only, .. } = read_text(r, "latin1.txt").unwrap() else {
            panic!()
        };
        assert!(read_only.unwrap().contains("not UTF-8"));
        std::fs::write(r.join("mixed.txt"), "a\r\nb\n").unwrap();
        let FileContent::Text { read_only, .. } = read_text(r, "mixed.txt").unwrap() else {
            panic!()
        };
        assert!(read_only.unwrap().contains("Mixed"));
    }

    #[cfg(unix)]
    #[test]
    fn save_keeps_permissions_and_symlinks() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        std::fs::write(r.join("run.sh"), "echo hi\n").unwrap();
        std::fs::set_permissions(r.join("run.sh"), std::fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink(r.join("run.sh"), r.join("link.sh")).unwrap();
        write_text(r, "link.sh", "echo bye\n", LineEnding::Lf, false).unwrap();
        assert!(r.join("link.sh").symlink_metadata().unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(r.join("run.sh")).unwrap(), "echo bye\n");
        let mode = std::fs::metadata(r.join("run.sh")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o755);
    }

    #[test]
    fn reads_bytes_inside_the_project_only() {
        let d = project();
        let r = d.path();
        std::fs::write(r.join("a.png"), [0x89, b'P', b'N', b'G', 0]).unwrap();
        assert_eq!(read_bytes(r, "a.png").unwrap(), vec![0x89, b'P', b'N', b'G', 0]);
        assert!(matches!(read_bytes(r, "../x"), Err(FsError::OutsideRoot(_))));
        assert!(matches!(read_bytes(r, "missing.png"), Err(FsError::NotFound(_))));
        assert!(matches!(read_bytes(r, "src"), Err(FsError::NotFound(_))));
        assert!(matches!(read_bytes(r, "/etc/hosts"), Err(FsError::OutsideRoot(_))));
        // Empty files are fine; files over the limit are refused (sparse, so cheap).
        std::fs::write(r.join("empty.png"), b"").unwrap();
        assert!(read_bytes(r, "empty.png").unwrap().is_empty());
        let big = std::fs::File::create(r.join("big.png")).unwrap();
        big.set_len(MAX_VIEW_BYTES + 1).unwrap();
        assert!(
            matches!(read_bytes(r, "big.png"), Err(FsError::TooLarge(_, n)) if n == MAX_VIEW_BYTES + 1)
        );
    }

    #[test]
    fn natural_order() {
        let mut v = vec!["file10", "File2", "file1", "a"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(v, ["a", "file1", "File2", "file10"]);
    }
}
