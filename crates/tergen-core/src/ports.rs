//! TCP ports a session's process tree listens on (status bar: background
//! servers). Read from the OS (`ps` + `lsof`), never from terminal output.
//! Unix only; on Windows nothing is reported.

use std::collections::{HashMap, HashSet};

/// `ps -axo pid=,ppid=` → children by parent.
pub fn parse_ps(out: &str) -> HashMap<u32, Vec<u32>> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for line in out.lines() {
        let mut it = line.split_whitespace();
        if let (Some(Ok(pid)), Some(Ok(ppid))) =
            (it.next().map(str::parse::<u32>), it.next().map(str::parse::<u32>))
        {
            children.entry(ppid).or_default().push(pid);
        }
    }
    children
}

/// `lsof -nP -iTCP -sTCP:LISTEN -Fpn` → listening ports by pid.
pub fn parse_lsof(out: &str) -> HashMap<u32, Vec<u16>> {
    let mut ports: HashMap<u32, Vec<u16>> = HashMap::new();
    let mut pid = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse::<u32>().ok();
        } else if let (Some(n), Some(pid)) = (line.strip_prefix('n'), pid) {
            // "*:5173", "127.0.0.1:3000", "[::1]:8080"
            if let Some(port) = n.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()) {
                let list = ports.entry(pid).or_default();
                if !list.contains(&port) {
                    list.push(port);
                }
            }
        }
    }
    ports
}

/// Every pid under `root`, including it.
pub fn descendants(root: u32, children: &HashMap<u32, Vec<u32>>) -> HashSet<u32> {
    let mut seen = HashSet::from([root]);
    let mut stack = vec![root];
    while let Some(p) = stack.pop() {
        for &c in children.get(&p).map(Vec::as_slice).unwrap_or(&[]) {
            if seen.insert(c) {
                stack.push(c);
            }
        }
    }
    seen
}

/// Listening ports of each root's process tree, sorted.
pub fn listening_ports(roots: &[u32]) -> HashMap<u32, Vec<u16>> {
    #[cfg(unix)]
    {
        let run = |cmd: &str, args: &[&str]| {
            std::process::Command::new(cmd)
                .args(args)
                .env("LC_ALL", "C")
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        };
        let mut out = HashMap::new();
        let Some(ps) = run("ps", &["-axo", "pid=,ppid="]) else { return out };
        // lsof exits 1 when nothing listens; stdout is still valid.
        let lsof = run("lsof", &["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]).unwrap_or_default();
        let children = parse_ps(&ps);
        let by_pid = parse_lsof(&lsof);
        for &root in roots {
            let mut ports: Vec<u16> = descendants(root, &children)
                .iter()
                .filter_map(|p| by_pid.get(p))
                .flatten()
                .copied()
                .collect();
            ports.sort_unstable();
            ports.dedup();
            out.insert(root, ports);
        }
        out
    }
    #[cfg(not(unix))]
    {
        roots.iter().map(|&r| (r, Vec::new())).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_ports_in_the_tree() {
        let ps = "  1     0\n 100     1\n 101   100\n 102   101\n 200     1\n";
        let lsof = "p102\nf20\nn*:5173\nf21\nn[::1]:5173\np200\nn127.0.0.1:3000\n";
        let children = parse_ps(ps);
        let by_pid = parse_lsof(lsof);
        assert_eq!(by_pid[&102], vec![5173]);
        let tree = descendants(100, &children);
        assert!(tree.contains(&102) && !tree.contains(&200));
    }
}
