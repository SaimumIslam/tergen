//! Runs the real `git` against temporary repositories. Skipped (passes) when
//! git is not installed.

use super::*;
use std::fs;

struct Fixture {
    _tmp: tempfile::TempDir,
    root: PathBuf,
    git: Git,
}

impl Fixture {
    fn new() -> Option<Fixture> {
        let git = Git::find(None)?;
        let tmp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(tmp.path()).unwrap().join("repo");
        fs::create_dir_all(&root).unwrap();
        let f = Fixture { _tmp: tmp, root, git };
        f.git(&["init", "-q"]);
        f.git(&["config", "user.name", "Test"]);
        f.git(&["config", "user.email", "test@example.com"]);
        f.git(&["config", "commit.gpgsign", "false"]);
        f.git(&["config", "core.autocrlf", "false"]);
        Some(f)
    }

    fn git(&self, args: &[&str]) -> String {
        let out =
            self.git.run(&self.root, args, None).unwrap_or_else(|e| panic!("git {args:?}: {e}"));
        String::from_utf8_lossy(&out).into_owned()
    }

    fn write(&self, path: &str, text: &str) {
        let p = self.root.join(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.root.join(path)).unwrap()
    }

    fn commit_all(&self) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", "c"]);
    }

    fn repo(&self) -> Repo {
        Repo::discover(&self.git, &self.root).unwrap().unwrap()
    }
}

fn lines(n: usize) -> String {
    (1..=n).map(|i| format!("line {i}\n")).collect()
}

/// Lines 1..=n with lines 3 and n-2 changed: two separate hunks.
fn two_hunks(n: usize) -> String {
    (1..=n)
        .map(
            |i| if i == 3 || i == n - 2 { format!("CHANGED {i}\n") } else { format!("line {i}\n") },
        )
        .collect()
}

#[test]
fn not_a_repo() {
    let Some(git) = Git::find(None) else { return };
    let tmp = tempfile::tempdir().unwrap();
    assert!(Repo::discover(&git, tmp.path()).unwrap().is_none());
}

#[test]
fn status_groups_and_counts() {
    let Some(f) = Fixture::new() else { return };
    f.write("a.txt", &lines(5));
    f.write("b.txt", "b\n");
    f.commit_all();
    f.write("a.txt", "line 1\nline 2\nnew\n");
    f.write("b.txt", "b2\n");
    f.git(&["add", "b.txt"]);
    f.write("new/c.txt", "1\n2\n3");
    let st = f.repo().status().unwrap();
    assert!(st.branch.head.is_some());
    assert_eq!(st.staged.len(), 1);
    assert_eq!(st.staged[0].path, "b.txt");
    assert_eq!((st.staged[0].added, st.staged[0].removed), (Some(1), Some(1)));
    assert_eq!(st.unstaged[0].path, "a.txt");
    assert_eq!((st.unstaged[0].added, st.unstaged[0].removed), (Some(1), Some(3)));
    assert_eq!(st.untracked[0].path, "new/c.txt");
    assert_eq!(st.untracked[0].added, Some(3));
}

#[test]
fn staged_rename_is_detected_and_unstaged_together() {
    let Some(f) = Fixture::new() else { return };
    f.write("old name.txt", &lines(20));
    f.commit_all();
    f.git(&["mv", "old name.txt", "new name.txt"]);
    let repo = f.repo();
    let st = repo.status().unwrap();
    assert_eq!(st.staged.len(), 1);
    assert_eq!(st.staged[0].status, 'R');
    assert_eq!(st.staged[0].orig_path.as_deref(), Some("old name.txt"));
    let d = repo.diff("new name.txt", true).unwrap();
    assert_eq!(d.old_path.as_deref(), Some("old name.txt"));
    repo.unstage_file("new name.txt").unwrap();
    let st = repo.status().unwrap();
    assert!(st.staged.is_empty(), "{st:?}");
}

#[test]
fn stage_and_unstage_one_hunk() {
    let Some(f) = Fixture::new() else { return };
    f.write("a.txt", &lines(30));
    f.commit_all();
    f.write("a.txt", &two_hunks(30));
    let repo = f.repo();
    let d = repo.diff("a.txt", false).unwrap();
    assert_eq!(d.hunks.len(), 2);
    repo.stage_hunk("a.txt", &d.hunks[1].id).unwrap();
    let staged = repo.diff("a.txt", true).unwrap();
    assert_eq!(staged.hunks.len(), 1);
    assert!(staged.hunks[0].lines.iter().any(|l| l == "+CHANGED 28"));
    let unstaged = repo.diff("a.txt", false).unwrap();
    assert_eq!(unstaged.hunks.len(), 1);
    assert!(unstaged.hunks[0].lines.iter().any(|l| l == "+CHANGED 3"));
    repo.unstage_hunk("a.txt", &staged.hunks[0].id).unwrap();
    assert!(repo.diff("a.txt", true).unwrap().hunks.is_empty());
    assert_eq!(f.read("a.txt"), two_hunks(30), "work tree untouched");
}

#[test]
fn stale_hunk_is_refused() {
    let Some(f) = Fixture::new() else { return };
    f.write("a.txt", &lines(10));
    f.commit_all();
    f.write("a.txt", &two_hunks(10));
    let repo = f.repo();
    let d = repo.diff("a.txt", false).unwrap();
    f.write("a.txt", &lines(10).replace("line 3", "other"));
    assert!(matches!(repo.stage_hunk("a.txt", &d.hunks[0].id), Err(GitError::Stale)));
}

#[test]
fn discard_hunk_and_undo_keep_crlf_and_missing_newline() {
    let Some(f) = Fixture::new() else { return };
    let base: String = (1..=30).map(|i| format!("line {i}\r\n")).collect::<String>() + "last";
    f.write("w.txt", &base);
    f.commit_all();
    let edited = base.replace("line 3\r\n", "CHANGED\r\n").replace("last", "LAST");
    f.write("w.txt", &edited);
    let repo = f.repo();
    let d = repo.diff("w.txt", false).unwrap();
    assert_eq!(d.hunks.len(), 2);
    assert!(d.hunks[1].lines.iter().any(|l| l.starts_with('\\')), "no-newline marker kept");
    // Discard the hunk at the end of the file (no final newline).
    let gone = repo.discard_hunk("w.txt", false, &d.hunks[1].id).unwrap();
    assert_eq!(f.read("w.txt"), base.replace("line 3\r\n", "CHANGED\r\n"));
    repo.restore(&gone.patch, gone.index).unwrap();
    assert_eq!(f.read("w.txt"), edited);
    // And the CRLF hunk.
    let d = repo.diff("w.txt", false).unwrap();
    let gone = repo.discard_hunk("w.txt", false, &d.hunks[0].id).unwrap();
    assert_eq!(f.read("w.txt"), base.replace("last", "LAST"));
    repo.restore(&gone.patch, false).unwrap();
    assert_eq!(f.read("w.txt"), edited);
}

#[test]
fn discard_whole_file_including_deletion_and_binary() {
    let Some(f) = Fixture::new() else { return };
    f.write("a.txt", &lines(5));
    fs::write(f.root.join("img.bin"), [0u8, 1, 2, 3, 0, 9]).unwrap();
    f.commit_all();
    fs::remove_file(f.root.join("a.txt")).unwrap();
    fs::write(f.root.join("img.bin"), [0u8, 7, 7, 7]).unwrap();
    let repo = f.repo();
    let d = repo.diff("img.bin", false).unwrap();
    assert!(d.binary);
    assert_eq!((d.old_size, d.new_size), (Some(6), Some(4)));
    let a = repo.discard_file("a.txt", false).unwrap();
    assert_eq!(f.read("a.txt"), lines(5));
    let b = repo.discard_file("img.bin", false).unwrap();
    assert_eq!(fs::read(f.root.join("img.bin")).unwrap(), [0u8, 1, 2, 3, 0, 9]);
    repo.restore(&a.patch, false).unwrap();
    assert!(!f.root.join("a.txt").exists());
    repo.restore(&b.patch, false).unwrap();
    assert_eq!(fs::read(f.root.join("img.bin")).unwrap(), [0u8, 7, 7, 7]);
}

#[test]
fn discard_from_staged_view_touches_index_and_work_tree() {
    let Some(f) = Fixture::new() else { return };
    f.write("a.txt", &lines(5));
    f.commit_all();
    f.write("a.txt", &lines(6));
    f.git(&["add", "a.txt"]);
    let repo = f.repo();
    let gone = repo.discard_file("a.txt", true).unwrap();
    assert_eq!(f.read("a.txt"), lines(5));
    assert!(repo.status().unwrap().staged.is_empty());
    repo.restore(&gone.patch, true).unwrap();
    assert_eq!(f.read("a.txt"), lines(6));
    assert_eq!(repo.status().unwrap().staged.len(), 1);
    // With unstaged edits on top, the staged discard is refused with a clear message.
    f.write("a.txt", &lines(7));
    let d = repo.diff("a.txt", true).unwrap();
    assert!(matches!(repo.discard_hunk("a.txt", true, &d.hunks[0].id), Err(GitError::Invalid(_))));
}

#[test]
fn untracked_file_diff_and_stage() {
    let Some(f) = Fixture::new() else { return };
    f.write("x.txt", "x\n");
    f.commit_all();
    f.write("n.txt", "one\ntwo");
    let repo = f.repo();
    let d = repo.diff("n.txt", false).unwrap();
    assert!(d.untracked);
    assert_eq!(d.hunks.len(), 1);
    assert_eq!(d.hunks[0].lines, vec!["+one", "+two", "\\ No newline at end of file"]);
    repo.stage_hunk("n.txt", &d.hunks[0].id).unwrap();
    let st = repo.status().unwrap();
    assert_eq!(st.staged[0].status, 'A');
    // Unstage on an unborn-free repo uses reset; the file stays.
    repo.unstage_file("n.txt").unwrap();
    assert_eq!(repo.status().unwrap().untracked[0].path, "n.txt");
}

#[test]
fn unstage_before_first_commit() {
    let Some(f) = Fixture::new() else { return };
    f.write("a.txt", "a\n");
    f.git(&["add", "a.txt"]);
    let repo = f.repo();
    assert_eq!(repo.status().unwrap().staged.len(), 1);
    repo.unstage_file("a.txt").unwrap();
    let st = repo.status().unwrap();
    assert!(st.staged.is_empty());
    assert_eq!(st.untracked.len(), 1);
    assert!(st.branch.oid.is_none());
}

#[test]
fn project_in_a_subfolder_uses_project_paths() {
    let Some(f) = Fixture::new() else { return };
    f.write("server/src/a.txt", &lines(10));
    f.write("web/b.txt", "b\n");
    f.commit_all();
    f.write("server/src/a.txt", &two_hunks(10));
    f.write("web/b.txt", "changed\n");
    let repo = Repo::discover(&f.git, &f.root.join("server")).unwrap().unwrap();
    assert_eq!(repo.prefix, "server/");
    let st = repo.status().unwrap();
    assert_eq!(st.unstaged.len(), 1, "changes outside the project are left out");
    assert_eq!(st.unstaged[0].path, "src/a.txt");
    let d = repo.diff("src/a.txt", false).unwrap();
    repo.stage_hunk("src/a.txt", &d.hunks[0].id).unwrap();
    assert_eq!(repo.status().unwrap().staged[0].path, "src/a.txt");
}

#[test]
fn init_creates_repo_with_branch_and_commit() {
    let Some(git) = Git::find(None) else { return };
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::write(root.join("a.txt"), "a\n").unwrap();
    fs::create_dir(root.join("node_modules")).unwrap();
    fs::write(root.join("node_modules/x.js"), "x\n").unwrap();
    // A commit needs an identity; give this repo one through the environment.
    std::env::set_var("GIT_AUTHOR_NAME", "T");
    std::env::set_var("GIT_AUTHOR_EMAIL", "t@example.com");
    std::env::set_var("GIT_COMMITTER_NAME", "T");
    std::env::set_var("GIT_COMMITTER_EMAIL", "t@example.com");
    init(&git, root, "trunk", &["node_modules/".into()], true).unwrap();
    let repo = Repo::discover(&git, root).unwrap().unwrap();
    let st = repo.status().unwrap();
    assert_eq!(st.branch.head.as_deref(), Some("trunk"));
    assert!(st.branch.oid.is_some());
    assert!(st.untracked.is_empty() && st.staged.is_empty(), "{st:?}");
    assert!(matches!(init(&git, root, "bad..name", &[], false), Err(GitError::Invalid(_))));
}

#[test]
fn parses_numstat_renames_and_binary() {
    let out = b"3\t1\ta.txt\x00-\t-\timg.png\x002\t0\t\x00old.txt\x00new.txt\x00";
    let m = parse_numstat(out);
    assert_eq!(m["a.txt"], (Some(3), Some(1), false));
    assert_eq!(m["img.png"], (None, None, true));
    assert_eq!(m["new.txt"], (Some(2), Some(0), false));
}

#[test]
fn parses_branch_header() {
    let out = b"# branch.oid 1234567890abcdef\x00# branch.head main\x00# branch.upstream origin/main\x00# branch.ab +2 -1\x00";
    let st = parse_status(out);
    assert_eq!(st.branch.head.as_deref(), Some("main"));
    assert_eq!(st.branch.oid.as_deref(), Some("1234567"));
    assert_eq!((st.branch.ahead, st.branch.behind), (2, 1));
}
