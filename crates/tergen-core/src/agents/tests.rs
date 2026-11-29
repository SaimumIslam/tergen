use super::claude::{encode_cwd, ClaudeParser};
use super::codex::CodexParser;
use super::history::{HistoryEntry, HistoryStore};
use super::*;
use std::io::Write;
use std::time::{Duration, SystemTime};

fn feed(p: &mut dyn Parser, lines: &[String]) -> Transcript {
    let mut t = Transcript::default();
    for l in lines {
        p.feed(&mut t, l);
    }
    t
}

fn assistant(id: &str, model: &str, input: u64, output: u64, read: u64, tools: &str) -> String {
    format!(
        r#"{{"type":"assistant","sessionId":"S","isSidechain":false,"timestamp":"2026-11-23T10:00:00Z","message":{{"id":"{id}","model":"{model}","role":"assistant","content":[{tools}],"usage":{{"input_tokens":{input},"output_tokens":{output},"cache_creation_input_tokens":0,"cache_read_input_tokens":{read}}}}}}}"#
    )
}

fn user(uuid: &str, content: &str) -> String {
    format!(
        r#"{{"type":"user","sessionId":"S","uuid":"{uuid}","isSidechain":false,"timestamp":"2026-11-23T10:00:01.5Z","message":{{"role":"user","content":{content}}}}}"#
    )
}

#[test]
fn parses_rfc3339() {
    assert_eq!(parse_time("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(parse_time("2026-05-16T17:24:23.663Z"), Some(1_778_952_263_663));
    assert_eq!(parse_time("2026-05-16T19:24:23.663+02:00"), Some(1_778_952_263_663));
    assert_eq!(parse_time("2026-05-16T17:24:23.6Z"), Some(1_778_952_263_600));
    assert_eq!(parse_time("garbage"), None);
}

#[test]
fn recognises_agent_commands() {
    assert_eq!(AgentKind::from_command(&["claude"]), Some(AgentKind::Claude));
    assert_eq!(
        AgentKind::from_command(&["/usr/local/bin/claude", "--resume"]),
        Some(AgentKind::Claude)
    );
    assert_eq!(
        AgentKind::from_command(&["node", "/x/node_modules/@anthropic-ai/claude-code/cli.js"]),
        Some(AgentKind::Claude)
    );
    assert_eq!(AgentKind::from_command(&["node", "/x/bin/codex.js"]), Some(AgentKind::Codex));
    assert_eq!(AgentKind::from_command(&["cmd", "/d", "/s", "/c", "codex.cmd"]), None);
    assert_eq!(AgentKind::from_command(&["C:\\npm\\codex.cmd"]), Some(AgentKind::Codex));
    assert_eq!(AgentKind::from_command(&["vim", "claude.md"]), None);
}

#[test]
fn prices_by_model_prefix() {
    let opus55 = pricing::price("claude-opus-5-5").unwrap();
    assert_eq!(opus55.input, 4.0);
    assert_eq!(pricing::price("claude-opus-5").unwrap().input, 5.0);
    assert_eq!(pricing::price("claude-opus-4-1-20250805").unwrap().input, 15.0);
    assert_eq!(pricing::price("anthropic.claude-sonnet-4-5-20250929-v1:0").unwrap().input, 3.0);
    assert_eq!(pricing::price("gpt-5-codex"), None);
    assert_eq!(pricing::context_window("claude-haiku-4-5"), Some(200_000));
    assert_eq!(pricing::context_window("claude-sonnet-4-5[1m]"), Some(1_000_000));
    let u = Usage { input: 1_000_000, output: 1_000_000, cache_write: 0, cache_read: 1_000_000 };
    assert!((opus55.cost(&u) - 24.2).abs() < 1e-9);
}

#[test]
fn claude_usage_counts_each_message_once() {
    let mut p = ClaudeParser::default();
    // One API message split over two entries repeating its usage.
    let t = feed(
        &mut p,
        &[
            assistant("m1", "claude-opus-5-5", 10, 5, 100, ""),
            assistant("m1", "claude-opus-5-5", 10, 7, 100, ""),
            assistant("m2", "claude-opus-5-5", 20, 3, 200, ""),
        ],
    );
    let u = t.usage["claude-opus-5-5"];
    assert_eq!(u, Usage { input: 30, output: 10, cache_write: 0, cache_read: 300 });
    assert_eq!(t.context, Some(20 + 3 + 200));
    assert_eq!(t.model.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(t.conversation.as_deref(), Some("S"));
}

#[test]
fn claude_prompts_files_and_plan() {
    let mut p = ClaudeParser::default();
    let edit = r#"{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"/p/src/a.ts"}}"#;
    let write =
        r#"{"type":"tool_use","id":"t2","name":"Write","input":{"file_path":"/p/src/a.ts"}}"#;
    let plan = r##"{"type":"tool_use","id":"t3","name":"ExitPlanMode","input":{"plan":"# Plan\n- step"}}"##;
    let mut t = feed(
        &mut p,
        &[
            user("u1", r#""fix the login bug""#),
            user("meta", r#""<command-name>/clear</command-name>""#),
            assistant("m1", "claude-opus-5-5", 1, 1, 0, &format!("{edit},{write}")),
            user("r1", r#"[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]"#),
            user("u2", r#"[{"type":"text","text":"now plan the refactor"}]"#),
            assistant("m2", "claude-opus-5-5", 1, 1, 0, plan),
        ],
    );
    let texts: Vec<_> = t.prompts.iter().map(|p| p.text.as_str()).collect();
    assert_eq!(texts, ["fix the login bug", "now plan the refactor"]);
    assert_eq!(t.prompts[0].files, ["/p/src/a.ts"]);
    assert_eq!(t.prompts[0].at, parse_time("2026-11-23T10:00:01.5Z").unwrap());
    assert_eq!(t.plan.as_ref().map(|p| p.id.as_str()), Some("t3"));
    assert_eq!(t.plan.as_ref().unwrap().markdown, "# Plan\n- step");
    // The approval (or rejection) arrives as the tool result.
    p.feed(
        &mut t,
        &user("r2", r#"[{"type":"tool_result","tool_use_id":"t3","content":"approved"}]"#),
    );
    assert_eq!(t.plan, None);
}

#[test]
fn claude_unknown_lines() {
    let mut p = ClaudeParser::default();
    let mut t = Transcript::default();
    assert_eq!(p.feed(&mut t, "not json"), Line::Unknown);
    assert_eq!(p.feed(&mut t, r#"{"foo":1}"#), Line::Unknown);
    assert_eq!(p.feed(&mut t, r#"{"type":"new-thing","sessionId":"S"}"#), Line::Known);
}

#[test]
fn codex_tokens_prompts_and_patches() {
    let mut p = CodexParser::default();
    let tc = |inp: u64, cached: u64, out: u64, last: u64| {
        format!(
            r#"{{"timestamp":"2026-11-23T10:00:05Z","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{inp},"cached_input_tokens":{cached},"output_tokens":{out}}},"last_token_usage":{{"input_tokens":{last},"output_tokens":10}},"model_context_window":258400}}}}}}"#
        )
    };
    let t = feed(
        &mut p,
        &[
            r#"{"timestamp":"2026-11-23T10:00:00Z","type":"session_meta","payload":{"id":"C1","cwd":"/p"}}"#.into(),
            r#"{"timestamp":"2026-11-23T10:00:00Z","type":"turn_context","payload":{"model":"gpt-5-codex"}}"#.into(),
            r#"{"timestamp":"2026-11-23T10:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"add tests"}}"#.into(),
            r#"{"timestamp":"2026-11-23T10:00:02Z","type":"event_msg","payload":{"type":"patch_apply_end","success":true,"changes":{"/p/a.rs":{}}}}"#.into(),
            tc(100, 40, 10, 90),
            tc(300, 200, 30, 250),
            r#"{"timestamp":"2026-11-23T10:00:06Z","type":"event_msg","payload":{"type":"token_count","info":null}}"#.into(),
        ],
    );
    assert_eq!(t.conversation.as_deref(), Some("C1"));
    assert_eq!(t.prompts.len(), 1);
    assert_eq!(t.prompts[0].files, ["/p/a.rs"]);
    assert_eq!(t.window, Some(258_400));
    assert_eq!(t.context, Some(260));
    assert_eq!(
        t.usage["gpt-5-codex"],
        Usage { input: 100, output: 30, cache_write: 0, cache_read: 200 }
    );
}

#[test]
fn codex_rate_limit() {
    let mut p = CodexParser::default();
    let t = feed(
        &mut p,
        &[
            r#"{"timestamp":"2026-11-23T10:00:00Z","type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":{"primary":{"used_percent":5.0,"window_minutes":10080,"resets_at":1778904925},"secondary":null,"plan_type":"free"}}}"#.into(),
            r#"{"timestamp":"2026-11-23T10:00:01Z","type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":{"primary":null}}}"#.into(),
        ],
    );
    assert_eq!(
        t.limit,
        Some(RateLimit {
            plan: Some("free".into()),
            used_percent: 5.0,
            window_minutes: Some(10080),
            resets_at: Some(1_778_904_925),
        })
    );
}

fn append(path: &Path, text: &str) {
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path).unwrap();
    f.write_all(text.as_bytes()).unwrap();
}

#[test]
fn tracker_finds_and_follows_claude_transcript() {
    let tmp = tempfile::tempdir().unwrap();
    let cwd = tmp.path().join("my.project");
    std::fs::create_dir_all(&cwd).unwrap();
    let dirs = AgentDirs { claude: tmp.path().join("claude"), codex: tmp.path().join("codex") };
    let pdir = dirs.claude.join("projects").join(encode_cwd(&cwd));
    std::fs::create_dir_all(&pdir).unwrap();
    assert!(!encode_cwd(&cwd).contains('.'));

    let mut tr = Tracker::new(AgentKind::Claude, SystemTime::now(), cwd.clone());
    let claimed = HashSet::new();
    tr.poll(&dirs, &claimed);
    assert!(!tr.status().bound);

    let file = pdir.join("a.jsonl");
    // A partial line is held until its newline arrives.
    let line = user("u1", r#""hello""#);
    let (head, tail) = line.split_at(20);
    append(&file, head);
    tr.poll(&dirs, &claimed);
    assert_eq!(tr.file(), Some(file.as_path()));
    assert_eq!(tr.status().prompt_count, 0);
    append(&file, &format!("{tail}\n{}\n", assistant("m1", "claude-opus-5-5", 1000, 10, 0, "")));
    tr.poll(&dirs, &claimed);
    let s = tr.status();
    assert_eq!(s.prompt_count, 1);
    assert!(s.prompts_version > 0);
    assert_eq!(s.context_tokens, Some(1010));
    assert_eq!(s.context_window, Some(1_000_000));
    assert!(s.cost_estimated);
    assert!((s.cost_usd.unwrap() - (1000.0 * 4.0 + 10.0 * 20.0) / 1e6).abs() < 1e-12);

    // Another session's file is never taken.
    let other = pdir.join("b.jsonl");
    append(&other, &format!("{}\n", user("x", r#""other""#)));
    let mut tr2 = Tracker::new(AgentKind::Claude, SystemTime::now(), cwd.clone());
    let mut taken = HashSet::new();
    taken.insert(other.clone());
    taken.insert(file.clone());
    tr2.poll(&dirs, &taken);
    assert!(!tr2.status().bound);
}

#[test]
fn tracker_gives_up_on_unknown_format() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = AgentDirs { claude: tmp.path().join("c"), codex: tmp.path().join("x") };
    let cwd = tmp.path().to_path_buf();
    let pdir = dirs.claude.join("projects").join(encode_cwd(&cwd));
    std::fs::create_dir_all(&pdir).unwrap();
    append(&pdir.join("z.jsonl"), &"{\"what\":1}\n".repeat(300));
    let mut tr = Tracker::new(AgentKind::Claude, SystemTime::now() - Duration::from_secs(1), cwd);
    tr.poll(&dirs, &HashSet::new());
    assert!(tr.disabled());
}

#[test]
fn codex_find_matches_cwd() {
    let tmp = tempfile::tempdir().unwrap();
    let cwd = tmp.path().join("proj");
    std::fs::create_dir_all(&cwd).unwrap();
    let day = tmp.path().join("codex/sessions/2026/11/23");
    std::fs::create_dir_all(&day).unwrap();
    let meta = |c: &Path| {
        format!(
            "{{\"timestamp\":\"2026-11-23T10:00:00Z\",\"type\":\"session_meta\",\"payload\":{{\"id\":\"A\",\"cwd\":{}}}}}\n",
            serde_json::to_string(&c.to_string_lossy()).unwrap()
        )
    };
    let since = SystemTime::now() - Duration::from_secs(2);
    append(&day.join("rollout-1.jsonl"), &meta(&tmp.path().join("elsewhere")));
    append(&day.join("rollout-2.jsonl"), &meta(&cwd));
    let found = codex::find(&tmp.path().join("codex"), &cwd, since, &HashSet::new());
    assert_eq!(found, Some(day.join("rollout-2.jsonl")));
}

#[test]
fn history_upserts_and_expires() {
    let tmp = tempfile::tempdir().unwrap();
    let store = HistoryStore::new(tmp.path().join("history"));
    let root = Path::new("/p");
    let now = 10 * 24 * 3600 * 1000;
    let entry = |id: &str, at: u64, files: &[&str]| HistoryEntry {
        id: id.into(),
        agent: AgentKind::Claude,
        session: "Claude".into(),
        session_key: "s1".into(),
        session_started: 1,
        at,
        text: "t".into(),
        files: files.iter().map(|s| s.to_string()).collect(),
    };
    assert!(store
        .upsert(root, vec![entry("a", now - 1000, &[]), entry("old", 1, &[])], now)
        .unwrap());
    assert!(!store.upsert(root, vec![entry("a", now - 1000, &[])], now).unwrap());
    let mut renamed = entry("a", now - 1000, &["x.ts"]);
    renamed.session = "Renamed".into();
    assert!(store.upsert(root, vec![renamed], now).unwrap());
    // Reload from disk.
    let fresh = HistoryStore::new(tmp.path().join("history"));
    let list = fresh.list(root, now);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].files, ["x.ts"]);
    assert_eq!(list[0].session, "Claude");
}

/// `TERGEN_TRANSCRIPT=<file> TERGEN_KIND=claude|codex cargo test -p tergen-core real_transcript -- --ignored --nocapture`
#[test]
#[ignore]
fn real_transcript() {
    let path = std::env::var("TERGEN_TRANSCRIPT").unwrap();
    let mut p: Box<dyn Parser> = match std::env::var("TERGEN_KIND").as_deref() {
        Ok("codex") => Box::<CodexParser>::default(),
        _ => Box::<ClaudeParser>::default(),
    };
    let mut t = Transcript::default();
    let (mut known, mut lines) = (0, 0);
    for l in std::fs::read_to_string(path).unwrap().lines() {
        lines += 1;
        if p.feed(&mut t, l) == Line::Known {
            known += 1;
        }
    }
    println!(
        "lines {lines} known {known} model {:?} context {:?} window {:?}",
        t.model, t.context, t.window
    );
    println!("usage {:?}", t.usage);
    println!(
        "prompts {} files {}",
        t.prompts.len(),
        t.prompts.iter().map(|p| p.files.len()).sum::<usize>()
    );
    for p in t.prompts.iter().take(5) {
        println!(
            "  {} {:?} files={}",
            p.at,
            p.text.chars().take(50).collect::<String>(),
            p.files.len()
        );
    }
    println!("plan {:?}", t.plan.map(|p| p.id));
}

#[test]
fn codex_latest_limits_reads_newest_rollout() {
    let home = tempfile::tempdir().unwrap();
    let day = home.path().join("sessions/2026/11/23");
    std::fs::create_dir_all(&day).unwrap();
    let line = r#"{"type":"event_msg","payload":{"type":"token_count","rate_limits":{"plan_type":"plus","primary":{"used_percent":28.0,"window_minutes":300,"resets_at":100},"secondary":{"used_percent":52.0,"window_minutes":10080,"resets_at":200}}}}"#;
    std::fs::write(day.join("rollout-a.jsonl"), format!("{{}}\n{line}\n")).unwrap();
    let (limits, _) = super::codex::latest_limits(home.path()).unwrap();
    assert_eq!(limits.len(), 2);
    assert_eq!(limits[1].window_minutes, Some(10080));
    assert_eq!(limits[0].plan.as_deref(), Some("plus"));
}
