//! Containers view: the docker CLI (`docker ps`, `images`, `network ls`,
//! `volume ls` with `--format json`) and a few allowlisted actions.

use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::process::Command;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    /// "running", "exited", "paused", "created", …
    pub state: String,
    /// "Up 2 hours", "Exited (0) 3 days ago".
    pub status: String,
    pub ports: String,
    /// Compose project (`com.docker.compose.project` label), if any.
    pub project: Option<String>,
    /// "2026-11-20 10:01:02 +0000 UTC".
    pub created: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    /// "2 weeks ago".
    pub created: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Network {
    pub id: String,
    pub name: String,
    pub driver: String,
    pub created: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    pub name: String,
    pub driver: String,
    /// Compose project that created it, if any.
    pub project: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Snapshot {
    /// No docker CLI on PATH.
    Missing,
    /// The CLI failed, usually because the daemon isn't running.
    Error { message: String },
    Ok {
        containers: Vec<Container>,
        images: Vec<Image>,
        networks: Vec<Network>,
        volumes: Vec<Volume>,
    },
}

fn docker() -> Option<PathBuf> {
    let path = crate::shell_env::login_env().get("PATH").cloned();
    crate::shell_env::which("docker", path.as_deref().map(std::ffi::OsStr::new))
}

fn run(bin: &PathBuf, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args);
    if let Some(p) = crate::shell_env::login_env().get("PATH") {
        cmd.env("PATH", p);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        let line = err.lines().find(|l| !l.trim().is_empty()).unwrap_or("docker failed");
        Err(line.trim().trim_start_matches("error: ").to_string())
    }
}

fn rows(out: &str) -> Vec<Value> {
    out.lines().filter_map(|l| serde_json::from_str(l.trim()).ok()).collect()
}

/// `Labels` is "a=b,c=d" in the CLI's JSON.
fn label(v: &Value, key: &str) -> Option<String> {
    let labels = v.get("Labels").and_then(Value::as_str)?;
    labels.split(',').find_map(|kv| {
        let (k, val) = kv.split_once('=')?;
        (k == key && !val.is_empty()).then(|| val.to_string())
    })
}

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

pub fn parse_containers(out: &str) -> Vec<Container> {
    let mut list: Vec<Container> = rows(out)
        .iter()
        .map(|v| Container {
            id: s(v, "ID"),
            name: s(v, "Names"),
            image: s(v, "Image"),
            state: s(v, "State").to_lowercase(),
            status: s(v, "Status"),
            ports: s(v, "Ports"),
            project: label(v, "com.docker.compose.project"),
            created: s(v, "CreatedAt"),
        })
        .collect();
    // Running first, then by name.
    list.sort_by(|a, b| {
        (b.state == "running").cmp(&(a.state == "running")).then(a.name.cmp(&b.name))
    });
    list
}

pub fn parse_images(out: &str) -> Vec<Image> {
    rows(out)
        .iter()
        .map(|v| Image {
            id: s(v, "ID"),
            repository: s(v, "Repository"),
            tag: s(v, "Tag"),
            size: s(v, "Size"),
            created: s(v, "CreatedSince"),
        })
        .collect()
}

pub fn parse_networks(out: &str) -> Vec<Network> {
    rows(out)
        .iter()
        .map(|v| Network {
            id: s(v, "ID"),
            name: s(v, "Name"),
            driver: s(v, "Driver"),
            created: s(v, "CreatedAt"),
        })
        .collect()
}

pub fn parse_volumes(out: &str) -> Vec<Volume> {
    rows(out)
        .iter()
        .map(|v| Volume {
            name: s(v, "Name"),
            driver: s(v, "Driver"),
            project: label(v, "com.docker.compose.project"),
        })
        .collect()
}

/// Everything the view shows. Blocking; run it off the UI thread.
pub fn snapshot() -> Snapshot {
    let Some(bin) = docker() else { return Snapshot::Missing };
    let json = "--format={{json .}}";
    let containers = match run(&bin, &["ps", "-a", json]) {
        Ok(o) => parse_containers(&o),
        Err(message) => return Snapshot::Error { message },
    };
    Snapshot::Ok {
        containers,
        images: run(&bin, &["images", json]).map(|o| parse_images(&o)).unwrap_or_default(),
        networks: run(&bin, &["network", "ls", json])
            .map(|o| parse_networks(&o))
            .unwrap_or_default(),
        volumes: run(&bin, &["volume", "ls", json]).map(|o| parse_volumes(&o)).unwrap_or_default(),
    }
}

/// Argument list for an allowlisted action; None for anything else.
pub fn action_args<'a>(kind: &str, verb: &str, id: &'a str) -> Option<Vec<&'a str>> {
    if id.is_empty() || id.starts_with('-') {
        return None;
    }
    let base: &[&'static str] = match (kind, verb) {
        ("container", "start") => &["start"],
        ("container", "stop") => &["stop"],
        ("container", "restart") => &["restart"],
        ("container", "remove") => &["rm"],
        ("image", "remove") => &["image", "rm"],
        ("network", "remove") => &["network", "rm"],
        ("volume", "remove") => &["volume", "rm"],
        ("network", "create") => &["network", "create"],
        _ => return None,
    };
    let mut args: Vec<&str> = base.to_vec();
    args.push(id);
    Some(args)
}

/// `docker <kind> prune -f` (Containers view toolbars); returns the summary line.
pub fn prune(kind: &str) -> Result<String, String> {
    let what = match kind {
        "container" | "image" | "network" | "volume" => kind,
        _ => return Err(format!("Unknown prune: {kind}")),
    };
    let bin = docker().ok_or("Docker isn't installed (no `docker` on PATH).")?;
    let out = run(&bin, &[what, "prune", "-f"])?;
    Ok(out.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("Nothing to prune").to_string())
}

pub fn action(kind: &str, verb: &str, id: &str) -> Result<(), String> {
    let args =
        action_args(kind, verb, id).ok_or_else(|| format!("Unknown action: {kind} {verb}"))?;
    let bin = docker().ok_or("Docker isn't installed (no `docker` on PATH).")?;
    run(&bin, &args).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cli_json() {
        let ps = r#"{"ID":"a1","Names":"web","Image":"nginx","State":"exited","Status":"Exited (0) 1 day ago","Ports":"","Labels":"com.docker.compose.project=api,x=y"}
{"ID":"b2","Names":"db","Image":"postgres:16","State":"running","Status":"Up 2 hours","Ports":"5432/tcp"}"#;
        let c = parse_containers(ps);
        assert_eq!(c[0].name, "db");
        assert_eq!(c[1].state, "exited");
        assert_eq!(c[1].project.as_deref(), Some("api"));
        assert_eq!(c[0].project, None);
        let img = parse_images(
            r#"{"ID":"i1","Repository":"nginx","Tag":"latest","Size":"190MB","CreatedSince":"2 weeks ago"}"#,
        );
        assert_eq!(img[0].tag, "latest");
        assert_eq!(parse_volumes(r#"{"Name":"data","Driver":"local"}"#)[0].name, "data");
    }

    #[test]
    fn only_allowlisted_actions() {
        assert_eq!(action_args("container", "stop", "a1"), Some(vec!["stop", "a1"]));
        assert_eq!(action_args("image", "remove", "i1"), Some(vec!["image", "rm", "i1"]));
        assert_eq!(action_args("container", "exec", "a1"), None);
        assert_eq!(action_args("container", "stop", "--all"), None);
    }
}
