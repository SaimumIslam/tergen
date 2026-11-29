//! Branches, remote sync, stash and log for the status-bar git popover.

use super::{GitError, Repo, Result};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BranchEntry {
    /// "main", or "origin/feature" for a remote-only branch.
    pub name: String,
    pub current: bool,
    pub remote: bool,
    /// Subject of the last commit.
    pub last: String,
    /// Unix seconds of the last commit.
    pub at: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommitEntry {
    pub hash: String,
    pub subject: String,
    pub at: u64,
    /// Refs pointing here (`%D`): "HEAD -> main", "origin/main", "tag: v1".
    pub refs: Vec<String>,
}

const SEP: char = '\u{1f}';
/// Starts each commit record in `file_log` output.
const REC: char = '\u{1e}';

/// Remote URL (https, ssh or scp-like) → web base "https://host/owner/repo".
/// Credentials and ports are dropped. None for local paths.
pub fn web_base(remote: &str) -> Option<String> {
    let r = remote.trim();
    let (host, path) = if let Some(rest) = r
        .strip_prefix("https://")
        .or_else(|| r.strip_prefix("http://"))
        .or_else(|| r.strip_prefix("ssh://"))
        .or_else(|| r.strip_prefix("git://"))
    {
        let (auth_host, path) = rest.split_once('/')?;
        let host = auth_host.rsplit('@').next()?;
        let host = host.split(':').next()?;
        (host.to_string(), path.to_string())
    } else if !r.contains("://") && !r.starts_with('/') && !r.starts_with('.') {
        // scp-like: [user@]host:owner/repo
        let (auth_host, path) = r.split_once(':')?;
        (auth_host.rsplit('@').next()?.to_string(), path.to_string())
    } else {
        return None;
    };
    let path = path.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    if host.is_empty() || path.is_empty() {
        return None;
    }
    Some(format!("https://{host}/{path}"))
}

/// Link to lines `start..=end` of `path` (repo-relative) at `sha`, in the
/// host's own format (GitHub's unless GitLab / Bitbucket).
pub fn permalink_url(remote: &str, sha: &str, path: &str, start: u32, end: u32) -> Option<String> {
    let base = web_base(remote)?;
    let path: String = path.split('/').map(encode_segment).collect::<Vec<_>>().join("/");
    let one = start >= end;
    Some(if base.contains("gitlab") {
        let l = if one { format!("L{start}") } else { format!("L{start}-{end}") };
        format!("{base}/-/blob/{sha}/{path}#{l}")
    } else if base.contains("bitbucket") {
        let l = if one { format!("lines-{start}") } else { format!("lines-{start}:{end}") };
        format!("{base}/src/{sha}/{path}#{l}")
    } else {
        let l = if one { format!("L{start}") } else { format!("L{start}-L{end}") };
        format!("{base}/blob/{sha}/{path}#{l}")
    })
}

fn encode_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// One commit that touched a file (View History).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileCommit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    pub at: u64,
    /// The file's path in that commit (project-relative); differs before a rename.
    pub path: String,
}

/// `git log --follow --name-only` output with `REC` records → commits.
/// `to_project` maps repo paths back to project paths.
pub fn parse_file_log(out: &str, to_project: impl Fn(&str) -> String) -> Vec<FileCommit> {
    out.split(REC)
        .filter_map(|rec| {
            let mut lines = rec.lines();
            let head = lines.next()?;
            let f: Vec<&str> = head.split(SEP).collect();
            let [hash, subject, author, at] = f[..] else { return None };
            let path = lines.map(str::trim).rfind(|l| !l.is_empty())?;
            Some(FileCommit {
                hash: hash.into(),
                subject: subject.into(),
                author: author.into(),
                at: at.trim().parse().unwrap_or(0),
                path: to_project(path),
            })
        })
        .collect()
}

/// `for-each-ref` output → branches; local first, remotes without a local twin.
pub fn parse_branches(out: &str) -> Vec<BranchEntry> {
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for line in out.lines() {
        let f: Vec<&str> = line.split(SEP).collect();
        let [refname, head, subject, at] = f[..] else { continue };
        let at = at.trim().parse().unwrap_or(0);
        if let Some(n) = refname.strip_prefix("refs/heads/") {
            local.push(BranchEntry {
                name: n.into(),
                current: head == "*",
                remote: false,
                last: subject.into(),
                at,
            });
        } else if let Some(n) = refname.strip_prefix("refs/remotes/") {
            if n.ends_with("/HEAD") {
                continue;
            }
            remote.push(BranchEntry {
                name: n.into(),
                current: false,
                remote: true,
                last: subject.into(),
                at,
            });
        }
    }
    local.sort_by(|a, b| b.current.cmp(&a.current).then(b.at.cmp(&a.at)));
    remote.retain(|r| {
        let short = r.name.split_once('/').map_or(r.name.as_str(), |(_, b)| b);
        !local.iter().any(|l| l.name == short)
    });
    remote.sort_by_key(|r| std::cmp::Reverse(r.at));
    local.extend(remote);
    local
}

pub fn parse_log(out: &str) -> Vec<CommitEntry> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split(SEP).collect();
            let (hash, subject, at, refs) = match f[..] {
                [h, s, a] => (h, s, a, ""),
                [h, s, a, r] => (h, s, a, r),
                _ => return None,
            };
            Some(CommitEntry {
                hash: hash.into(),
                subject: subject.into(),
                at: at.trim().parse().unwrap_or(0),
                refs: refs
                    .split(", ")
                    .map(str::trim)
                    .filter(|r| !r.is_empty())
                    .map(String::from)
                    .collect(),
            })
        })
        .collect()
}

fn text(b: Vec<u8>) -> String {
    String::from_utf8_lossy(&b).into_owned()
}

fn valid_branch_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && !name.contains("..")
        && !name.chars().any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
}

impl Repo {
    pub fn branches(&self) -> Result<Vec<BranchEntry>> {
        let fmt = format!(
            "--format=%(refname){SEP}%(HEAD){SEP}%(contents:subject){SEP}%(committerdate:unix)"
        );
        let out = self.run(&["for-each-ref", &fmt, "refs/heads", "refs/remotes"])?;
        Ok(parse_branches(&text(out)))
    }

    /// Switch to `name`; "origin/x" checks out a local tracking branch `x`.
    pub fn checkout(&self, name: &str) -> Result<()> {
        if !valid_branch_name(name) {
            return Err(GitError::Invalid(format!("“{name}” is not a valid branch name.")));
        }
        let local = self.run(&["rev-parse", "--verify", "--quiet", &format!("refs/heads/{name}")]);
        if local.is_ok() {
            self.run(&["switch", name])?;
        } else if self
            .run(&["rev-parse", "--verify", "--quiet", &format!("refs/remotes/{name}")])
            .is_ok()
        {
            self.run(&["switch", "--track", name])?;
        } else {
            self.run(&["switch", name])?;
        }
        Ok(())
    }

    pub fn create_branch(&self, name: &str) -> Result<()> {
        if !valid_branch_name(name) {
            return Err(GitError::Invalid(format!("“{name}” is not a valid branch name.")));
        }
        self.run(&["switch", "-c", name])?;
        Ok(())
    }

    pub fn fetch(&self) -> Result<()> {
        self.run(&["fetch", "--prune"])?;
        Ok(())
    }

    /// Pull (fast-forward or rebase per user config is too surprising: ff only),
    /// then push when ahead. Publishes a branch without upstream.
    pub fn sync(&self, ahead: bool, behind: bool, upstream: bool) -> Result<()> {
        if !upstream {
            self.run(&["push", "-u", "origin", "HEAD"])?;
            return Ok(());
        }
        if behind {
            self.run(&["pull", "--ff-only"])?;
        }
        if ahead {
            self.run(&["push"])?;
        }
        Ok(())
    }

    pub fn stash(&self) -> Result<()> {
        self.run(&["stash", "push", "--include-untracked"])?;
        Ok(())
    }

    /// Commits on HEAD not on its upstream (none without one).
    pub fn outgoing(&self, limit: usize) -> Result<Vec<CommitEntry>> {
        let fmt = format!("--format=%h{SEP}%s{SEP}%ct");
        let n = format!("-{limit}");
        match self.run(&["log", &n, &fmt, "@{upstream}..HEAD"]) {
            Ok(out) => Ok(parse_log(&text(out))),
            Err(_) => Ok(Vec::new()),
        }
    }

    pub fn log(&self, limit: usize) -> Result<Vec<CommitEntry>> {
        let fmt = format!("--format=%h{SEP}%s{SEP}%ct{SEP}%D");
        let n = format!("-{limit}");
        match self.run(&["log", &n, &fmt]) {
            Ok(out) => Ok(parse_log(&text(out))),
            // No commits yet.
            Err(_) => Ok(Vec::new()),
        }
    }

    /// Commits that touched `path` (project-relative), newest first,
    /// following renames.
    pub fn file_log(&self, path: &str, limit: usize) -> Result<Vec<FileCommit>> {
        let fmt = format!("--format={REC}%h{SEP}%s{SEP}%an{SEP}%ct");
        let n = format!("-{limit}");
        let rp = self.to_repo(path);
        match self.run(&["log", &n, "--follow", &fmt, "--name-only", "--", &rp]) {
            Ok(out) => Ok(parse_file_log(&text(out), |p| {
                p.strip_prefix(self.prefix.as_str()).unwrap_or(p).to_string()
            })),
            // No commits yet.
            Err(_) => Ok(Vec::new()),
        }
    }

    /// Web link to lines of `path` (project-relative) at HEAD, via the
    /// branch's remote (else "origin"). None without a usable remote.
    pub fn permalink(&self, path: &str, start: u32, end: u32) -> Result<Option<String>> {
        let Ok(sha) = self.run(&["rev-parse", "HEAD"]) else { return Ok(None) };
        let sha = text(sha).trim().to_string();
        let remote = self
            .run(&["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])
            .ok()
            .and_then(|u| text(u).trim().split('/').next().map(str::to_string))
            .filter(|r| !r.is_empty())
            .unwrap_or_else(|| "origin".into());
        let Ok(url) = self.run(&["remote", "get-url", "--", &remote]) else { return Ok(None) };
        Ok(permalink_url(&text(url), &sha, &self.to_repo(path), start, end))
    }

    /// What `hash` changed in `path` (its path in that commit): the diff
    /// against the first parent, or against nothing for a root commit.
    pub fn commit_file_diff(&self, hash: &str, path: &str) -> Result<super::FileDiff> {
        if hash.starts_with('-') {
            return Err(super::GitError::Failed(format!("bad commit: {hash}")));
        }
        let parent = format!("{hash}^");
        let base = match self.run(&["rev-parse", "--verify", "-q", &parent]) {
            Ok(out) => text(out).trim().to_string(),
            Err(_) => text(self.run_in(&["mktree"], b"")?).trim().to_string(),
        };
        let mut d = self.diff_between(&base, hash, path)?;
        d.staged = false;
        Ok(d)
    }

    /// When `.git/FETCH_HEAD` was last written (Unix seconds).
    pub fn last_fetch(&self) -> Option<u64> {
        let dir = self.run(&["rev-parse", "--git-common-dir"]).ok()?;
        let dir = text(dir).trim().to_string();
        let path = self.top.join(dir).join("FETCH_HEAD");
        let m = std::fs::metadata(path).ok()?.modified().ok()?;
        m.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permalinks_for_common_hosts() {
        for r in [
            "git@github.com:acme/api.git",
            "https://github.com/acme/api.git",
            "https://user:tok@github.com/acme/api",
            "ssh://git@github.com:22/acme/api.git",
        ] {
            assert_eq!(web_base(r).as_deref(), Some("https://github.com/acme/api"), "{r}");
        }
        assert_eq!(web_base("/srv/repos/api.git"), None);
        assert_eq!(
            permalink_url("git@github.com:a/b.git", "abc", "src/my file.ts", 3, 7).unwrap(),
            "https://github.com/a/b/blob/abc/src/my%20file.ts#L3-L7"
        );
        assert_eq!(
            permalink_url("git@gitlab.com:a/b.git", "abc", "x.rs", 4, 4).unwrap(),
            "https://gitlab.com/a/b/-/blob/abc/x.rs#L4"
        );
        assert_eq!(
            permalink_url("https://bitbucket.org/a/b.git", "abc", "x.rs", 1, 2).unwrap(),
            "https://bitbucket.org/a/b/src/abc/x.rs#lines-1:2"
        );
    }

    #[test]
    fn file_log_keeps_each_commits_path() {
        let (s, r) = (SEP, REC);
        let out = format!(
            "{r}b2{s}rename it{s}Ann{s}300\n\napp/src/new.ts\n{r}a1{s}add{s}Bo{s}100\n\napp/src/old.ts\n"
        );
        let log = parse_file_log(&out, |p| p.strip_prefix("app/").unwrap_or(p).to_string());
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].hash, "b2");
        assert_eq!(log[0].author, "Ann");
        assert_eq!(log[0].path, "src/new.ts");
        assert_eq!(log[1].path, "src/old.ts");
        assert_eq!(log[1].at, 100);
    }

    #[test]
    fn branches_local_first_and_remote_twins_dropped() {
        let s = SEP;
        let out = format!(
            "refs/heads/main{s}*{s}init{s}100\nrefs/heads/feat{s} {s}wip{s}200\nrefs/remotes/origin/HEAD{s} {s}init{s}100\nrefs/remotes/origin/main{s} {s}init{s}100\nrefs/remotes/origin/fix{s} {s}fix it{s}300\n"
        );
        let b = parse_branches(&out);
        let names: Vec<&str> = b.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["main", "feat", "origin/fix"]);
        assert!(b[0].current && b[2].remote);
    }

    #[test]
    fn log_with_refs() {
        let s = SEP;
        let out = format!("abc{s}feat: x{s}100{s}HEAD -> main, origin/main\ndef{s}init{s}50{s}\n");
        let l = parse_log(&out);
        assert_eq!(l[0].refs, ["HEAD -> main", "origin/main"]);
        assert!(l[1].refs.is_empty());
    }

    #[test]
    fn branch_names() {
        assert!(valid_branch_name("feat/x-1"));
        assert!(!valid_branch_name("-x"));
        assert!(!valid_branch_name("a b"));
        assert!(!valid_branch_name("a..b"));
    }
}
