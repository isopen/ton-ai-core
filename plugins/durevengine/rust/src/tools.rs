use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub const MAX_READ_BYTES: u64 = 262144;
pub const MAX_BASH_BYTES: usize = 1048576;

#[derive(Debug, PartialEq, Eq)]
pub enum ToolError {
    OutsideRoot,
    NotFound(String),
    Io(String),
    Timeout,
    Mismatch(String),
    Denied,
    SecretGuard,
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ToolError::OutsideRoot => write!(f, "path escapes workspace root"),
            ToolError::NotFound(p) => write!(f, "not found: {}", p),
            ToolError::Io(e) => write!(f, "io: {}", e),
            ToolError::Timeout => write!(f, "command timed out"),
            ToolError::Mismatch(m) => write!(f, "patch mismatch: {}", m),
            ToolError::Denied => write!(f, "permission denied or consumed"),
            ToolError::SecretGuard => write!(f, "denied by policy: .env files are protected by the secret guard"),
        }
    }
}

fn is_secret_path(path: &Path) -> bool {
    let name = match path.file_name().and_then(|value| value.to_str()) {
        Some(value) => value.to_ascii_lowercase(),
        None => return false,
    };
    if name == ".env" {
        return true;
    }
    match name.strip_prefix(".env.") {
        Some(rest) => !matches!(rest, "example" | "sample" | "template"),
        None => false,
    }
}

fn is_wordish(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-'
}

fn parse_number(text: &str) -> Option<u32> {
    let trimmed = text.trim();
    if let Some(hex) = trimmed.strip_prefix("0x").or_else(|| trimmed.strip_prefix("0X")) {
        u32::from_str_radix(hex, 16).ok()
    } else {
        trimmed.parse::<u32>().ok()
    }
}

fn decode_shell_escapes(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' && i + 1 < chars.len() {
            let next = chars[i + 1];
            if next == 'x' && i + 3 < chars.len() {
                let hex: String = chars[i + 2..i + 4].iter().collect();
                if let Some(value) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                    out.push(value);
                    i += 4;
                    continue;
                }
            }
            if next.is_digit(8) {
                let mut j = i + 1;
                let mut oct = String::new();
                while j < chars.len() && oct.len() < 3 && chars[j].is_digit(8) {
                    oct.push(chars[j]);
                    j += 1;
                }
                if let Some(value) = u32::from_str_radix(&oct, 8).ok().and_then(char::from_u32) {
                    out.push(value);
                    i = j;
                    continue;
                }
            }
            out.push(next);
            i += 2;
            continue;
        }
        if c == '"' || c == '\'' || c == '`' {
            i += 1;
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

fn decode_chr_sequences(input: &str) -> String {
    let mut out = String::new();
    let mut rest = input;
    while let Some(pos) = rest.find("chr(") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 4..];
        let close = match after.find(')') {
            Some(value) => value,
            None => {
                out.push_str(&rest[pos..]);
                return out;
            }
        };
        let value = parse_number(&after[..close]).and_then(char::from_u32);
        let mut consumed = pos + 4 + close + 1;
        match value {
            Some(ch) => {
                out.push(ch);
                loop {
                    let tail = &rest[consumed..];
                    let trimmed = tail.trim_start();
                    let plus = match trimmed.strip_prefix('+') {
                        Some(value) => value,
                        None => break,
                    };
                    let next = plus.trim_start();
                    let inner = match next.strip_prefix("chr(") {
                        Some(value) => value,
                        None => break,
                    };
                    let end = match inner.find(')') {
                        Some(value) => value,
                        None => break,
                    };
                    let decoded = match parse_number(&inner[..end]).and_then(char::from_u32) {
                        Some(value) => value,
                        None => break,
                    };
                    out.push(decoded);
                    consumed += tail.len() - inner.len() + end + 1;
                }
                rest = &rest[consumed..];
            }
            None => {
                out.push_str(&rest[pos..consumed]);
                rest = &rest[consumed..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn contains_secret_env(text: &str) -> bool {
    const NEEDLE: &str = ".env";
    let mut start = 0;
    while let Some(pos) = text[start..].find(NEEDLE) {
        let at = start + pos;
        let before_ok = match text[..at].chars().next_back() {
            Some(c) => !is_wordish(c),
            None => true,
        };
        if before_ok {
            let mut end = at + NEEDLE.len();
            let bytes = text.as_bytes();
            if bytes.get(end) == Some(&b'.') {
                let mut j = end + 1;
                while j < bytes.len() {
                    let b = bytes[j];
                    if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                        j += 1;
                    } else {
                        break;
                    }
                }
                end = j;
            }
            let after_ok = match text[end..].chars().next() {
                Some(c) => !is_wordish(c),
                None => true,
            };
            if after_ok {
                let name = &text[at..end];
                if name == ".env" {
                    return true;
                }
                if let Some(rest) = name.strip_prefix(".env.") {
                    let lowered = rest.to_ascii_lowercase();
                    if !matches!(lowered.as_str(), "example" | "sample" | "template") {
                        return true;
                    }
                }
            }
        }
        start = at + NEEDLE.len();
    }
    false
}

fn bash_secret_violation(command: &str) -> Option<ToolError> {
    let decoded = decode_chr_sequences(&decode_shell_escapes(command));
    if contains_secret_env(&decoded) {
        return Some(ToolError::SecretGuard);
    }
    let lowered = decoded.to_ascii_lowercase();
    for token in lowered.split(|c: char| c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')')) {
        let name = token.rsplit('/').next().unwrap_or(token);
        if name == "rg" || name == "ag" || name == "ack" {
            return Some(ToolError::Denied);
        }
    }
    let grep = lowered.split(|c: char| c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')'));
    let mut after_grep = false;
    for token in grep {
        let name = token.rsplit('/').next().unwrap_or(token);
        if name == "grep" || name == "egrep" || name == "fgrep" {
            after_grep = true;
            continue;
        }
        if after_grep {
            let flag = token.trim();
            if flag == "--recursive"
                || flag == "--dereference-recursive"
                || flag == "--directories=recurse"
                || flag == "-d"
                || flag == "recurse"
            {
                return Some(ToolError::Denied);
            }
            if flag.starts_with('-') && !flag.starts_with("--") {
                // Combined short options such as -ir and -R.
                if flag[1..].chars().any(|c| c == 'r' || c == 'R') {
                    return Some(ToolError::Denied);
                }
            }
        }
    }
    None
}

fn canonical_target(full: &Path) -> Result<PathBuf, ToolError> {
    if let Ok(path) = full.canonicalize() {
        return Ok(path);
    }
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    let mut cursor = full;
    loop {
        if let Ok(path) = cursor.canonicalize() {
            let mut resolved = path;
            for part in missing.iter().rev() {
                resolved.push(part);
            }
            return Ok(resolved);
        }
        let name = cursor.file_name().ok_or(ToolError::OutsideRoot)?.to_os_string();
        missing.push(name);
        cursor = cursor.parent().ok_or(ToolError::OutsideRoot)?;
    }
}

pub fn resolve_within(root: &str, rel: &str) -> Result<PathBuf, ToolError> {
    use std::path::Component;
    let rel_path = Path::new(rel);
    let root_path = Path::new(root);
    let base = if root_path.is_absolute() {
        root_path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| ToolError::Io(e.to_string()))?
            .join(root_path)
    };
    let base = base.canonicalize().map_err(|_| ToolError::NotFound(root.to_string()))?;
    if rel_path.is_absolute() {
        // Absolute paths are valid as long as their physical target stays
        // inside the workspace root. canonical_target() also resolves symlinks.
        let resolved = canonical_target(rel_path)?;
        return if resolved.starts_with(&base) {
            Ok(resolved)
        } else {
            Err(ToolError::OutsideRoot)
        };
    }
    let mut stack: Vec<std::ffi::OsString> = base
        .components()
        .map(|c| c.as_os_str().to_os_string())
        .collect();
    let depth = stack.len();
    for comp in rel_path.components() {
        match comp {
            Component::Prefix(_) | Component::RootDir => return Err(ToolError::OutsideRoot),
            Component::CurDir => {}
            Component::ParentDir => {
                if stack.len() <= depth {
                    return Err(ToolError::OutsideRoot);
                }
                stack.pop();
            }
            Component::Normal(name) => stack.push(name.to_os_string()),
        }
    }
    let mut full = PathBuf::new();
    for part in stack {
        full.push(part);
    }
    let resolved = canonical_target(&full)?;
    if resolved.starts_with(&base) {
        Ok(resolved)
    } else {
        Err(ToolError::OutsideRoot)
    }
}

pub fn tool_read(root: &str, rel: &str, limit_lines: usize) -> Result<String, ToolError> {
    let path = resolve_within(root, rel)?;
    if is_secret_path(&path) {
        return Err(ToolError::Denied);
    }
    let meta = std::fs::metadata(&path).map_err(|_| ToolError::NotFound(rel.to_string()))?;
    if !meta.is_file() {
        return Err(ToolError::NotFound(rel.to_string()));
    }
    let file_size = meta.len();
    let mut file = std::fs::File::open(&path).map_err(|e| ToolError::Io(e.to_string()))?;
    let mut buf = Vec::new();
    file.by_ref()
        .take(MAX_READ_BYTES)
        .read_to_end(&mut buf)
        .map_err(|e| ToolError::Io(e.to_string()))?;
    let truncated = file_size > buf.len() as u64;
    let text = String::from_utf8_lossy(&buf).to_string();
    if limit_lines == 0 {
        return Ok(with_truncation_marker(text, truncated));
    }
    let lines: Vec<&str> = text.lines().take(limit_lines).collect();
    Ok(with_truncation_marker(lines.join("\n"), truncated))
}

fn with_truncation_marker(text: String, truncated: bool) -> String {
    if truncated {
        format!("{}\n[output truncated]", text)
    } else {
        text
    }
}

pub fn tool_write(root: &str, rel: &str, content: &str) -> Result<u64, ToolError> {
    let path = resolve_within(root, rel)?;
    if is_secret_path(&path) {
        return Err(ToolError::Denied);
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| ToolError::Io(e.to_string()))?;
    }
    std::fs::write(&path, content).map_err(|e| ToolError::Io(e.to_string()))?;
    Ok(content.len() as u64)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BashResult {
    pub status: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

fn child_env() -> Vec<(String, String)> {
    std::env::vars()
        .filter(|(key, _)| {
            let upper = key.to_ascii_uppercase();
            let safe = matches!(
                upper.as_str(),
                "SSH_AUTH_SOCK"
                    | "SSH_AGENT_PID"
                    | "GPG_AGENT_INFO"
                    | "GPG_TTY"
                    | "XDG_RUNTIME_DIR"
                    | "DBUS_SESSION_BUS_ADDRESS"
            );
            safe || !(upper.contains("KEY")
                || upper.contains("TOKEN")
                || upper.contains("SECRET")
                || upper.contains("PASS")
                || upper.contains("AUTH")
                || upper.contains("CREDENTIAL")
                || upper.contains("COOKIE"))
        })
        .collect()
}

fn signal_group(pid: u32, signal: &str) {
    let _ = std::process::Command::new("kill")
        .arg(signal)
        .arg(format!("-{}", pid))
        .env_clear()
        .envs(child_env())
        .status();
}

pub fn tool_bash(root: &str, cmd: &str, args: &[String], timeout_ms: u64) -> Result<BashResult, ToolError> {
    let base = Path::new(root);
    if !base.exists() {
        return Err(ToolError::NotFound(root.to_string()));
    }
    let joined = if (cmd == "sh" || cmd == "bash") && args.first().map(String::as_str) == Some("-c") {
        args.get(1).cloned().unwrap_or_default()
    } else {
        let mut command = String::from(cmd);
        for arg in args {
            command.push(' ');
            command.push_str(arg);
        }
        command
    };
    if let Some(err) = bash_secret_violation(&joined) {
        return Err(err);
    }
    let mut command = if cfg!(windows) {
        let mut c = std::process::Command::new("cmd");
        c.arg("/C").arg(&joined);
        c
    } else {
        let mut c = std::process::Command::new("sh");
        c.arg("-c").arg(&joined);
        c
    };
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .current_dir(base)
        .env_clear()
        .envs(child_env())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| ToolError::Io(e.to_string()))?;
    let out_handle = child.stdout.take();
    let err_handle = child.stderr.take();
    let (tx, rx) = mpsc::channel();
    let out_tx = tx.clone();
    std::thread::spawn(move || {
        let (out, truncated) = match out_handle {
            Some(handle) => read_bash_stream(handle),
            None => (Vec::new(), false),
        };
        let _ = out_tx.send((true, out, truncated));
    });
    std::thread::spawn(move || {
        let (err, truncated) = match err_handle {
            Some(handle) => read_bash_stream(handle),
            None => (Vec::new(), false),
        };
        let _ = tx.send((false, err, truncated));
    });
    let deadline = Duration::from_millis(if timeout_ms == 0 { 120000 } else { timeout_ms });
    let start = Instant::now();
    loop {
        match child.try_wait().map_err(|e| ToolError::Io(e.to_string()))? {
            Some(status) => {
                let code = status.code().unwrap_or(-1);
                let (out, err) = collect_bash_output(&rx);
                return Ok(BashResult {
                    status: code,
                    stdout: truncate_lossy(out),
                    stderr: truncate_lossy(err),
                    timed_out: false,
                });
            }
            None => {
                if start.elapsed() >= deadline {
                    let pid = child.id();
                    signal_group(pid, "-TERM");
                    let _ = child.kill();
                    let _ = child.wait();
                    let (out, err) = collect_bash_output(&rx);
                    signal_group(pid, "-KILL");
                    return Ok(BashResult {
                        status: -1,
                        stdout: truncate_lossy(out),
                        stderr: truncate_lossy(err),
                        timed_out: true,
                    });
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

fn read_bash_stream<R: Read>(mut stream: R) -> (Vec<u8>, bool) {
    let mut data = Vec::new();
    let _ = stream
        .by_ref()
        .take(MAX_BASH_BYTES as u64)
        .read_to_end(&mut data);
    let mut probe = [0u8; 1];
    let truncated = matches!(stream.read(&mut probe), Ok(n) if n > 0);
    if truncated {
        // Keep draining so the child does not block on a full pipe.
        let _ = std::io::copy(&mut stream, &mut std::io::sink());
    }
    (data, truncated)
}

fn collect_bash_output(
    receiver: &mpsc::Receiver<(bool, Vec<u8>, bool)>,
) -> (Vec<u8>, Vec<u8>) {
    let mut out = Vec::new();
    let mut err = Vec::new();
    for _ in 0..2 {
        match receiver.recv_timeout(Duration::from_secs(2)) {
            Ok((is_out, data, truncated)) => {
                let target = if is_out { &mut out } else { &mut err };
                target.extend_from_slice(&data);
                if truncated {
                    target.extend_from_slice(b"\n[output truncated]");
                }
            }
            Err(_) => break,
        }
    }
    (out, err)
}

fn truncate_lossy(bytes: Vec<u8>) -> String {
    // read_bash_stream already caps each pipe at MAX_BASH_BYTES and appends
    // the truncation marker itself.
    String::from_utf8_lossy(&bytes).to_string()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PatchOp {
    Add { path: String, content: String },
    Update { path: String, old: String, new: String, all: bool },
    Delete { path: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyReport {
    pub added: u32,
    pub updated: u32,
    pub deleted: u32,
}

pub fn apply_patch(root: &str, ops: &[PatchOp]) -> Result<ApplyReport, ToolError> {
    let mut report = ApplyReport { added: 0, updated: 0, deleted: 0 };
    for op in ops {
        match op {
            PatchOp::Add { path, content } => {
                let full = resolve_within(root, path)?;
                if is_secret_path(&full) {
                    return Err(ToolError::Denied);
                }
                if full.exists() {
                    return Err(ToolError::Mismatch(format!("exists: {}", path)));
                }
                if let Some(parent) = full.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| ToolError::Io(e.to_string()))?;
                }
                std::fs::write(&full, content).map_err(|e| ToolError::Io(e.to_string()))?;
                report.added += 1;
            }
            PatchOp::Update { path, old, new, all } => {
                let full = resolve_within(root, path)?;
                if is_secret_path(&full) {
                    return Err(ToolError::Denied);
                }
                let current =
                    std::fs::read_to_string(&full).map_err(|_| ToolError::NotFound(path.clone()))?;
                if !current.contains(old.as_str()) {
                    return Err(ToolError::Mismatch(format!("not found in {}", path)));
                }
                let next = if *all {
                    current.replace(old, new)
                } else {
                    current.replacen(old, new, 1)
                };
                std::fs::write(&full, next).map_err(|e| ToolError::Io(e.to_string()))?;
                report.updated += 1;
            }
            PatchOp::Delete { path } => {
                let full = resolve_within(root, path)?;
                if is_secret_path(&full) {
                    return Err(ToolError::Denied);
                }
                if !full.exists() {
                    return Err(ToolError::NotFound(path.clone()));
                }
                if full.is_dir() {
                    // A patch entry names a file. Recursively deleting a
                    // directory from a text patch is far too destructive.
                    return Err(ToolError::Mismatch(format!(
                        "refusing to delete directory: {}",
                        path
                    )));
                }
                std::fs::remove_file(&full).map_err(|e| ToolError::Io(e.to_string()))?;
                report.deleted += 1;
            }
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_root(name: &str) -> String {
        let mut p = std::env::temp_dir();
        p.push(format!("durev-{}_{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p.to_string_lossy().to_string()
    }

    #[test]
    fn confinement_blocks_escape() {
        let root = tmp_root("confine");
        assert!(resolve_within(&root, "../evil.txt").is_err());
        assert!(resolve_within(&root, "a/../../evil.txt").is_err());
        assert!(resolve_within(&root, "/abs/path.txt").is_err());
        assert!(resolve_within(&root, "ok/sub.txt").is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_cannot_escape_root_or_read_secrets() {
        let root = tmp_root("symlink");
        let outside = tmp_root("symlink-outside");
        std::fs::write(format!("{}/outside.txt", outside), "OUTSIDE").unwrap();
        std::os::unix::fs::symlink(
            format!("{}/outside.txt", outside),
            format!("{}/alias.txt", root),
        )
        .unwrap();
        assert!(tool_read(&root, "alias.txt", 0).is_err());
        std::fs::write(format!("{}/.env", root), "SECRET").unwrap();
        std::os::unix::fs::symlink(format!("{}/.env", root), format!("{}/link.txt", root)).unwrap();
        assert_eq!(tool_read(&root, "link.txt", 0), Err(ToolError::Denied));
        assert_eq!(tool_read(&root, ".env", 0), Err(ToolError::Denied));
        assert_eq!(tool_write(&root, ".env.local", "x"), Err(ToolError::Denied));
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn write_read_roundtrip() {
        let root = tmp_root("rw");
        tool_write(&root, "sub/file.txt", "hello\nworld\n").unwrap();
        assert_eq!(tool_read(&root, "sub/file.txt", 0).unwrap(), "hello\nworld\n");
        assert_eq!(tool_read(&root, "sub/file.txt", 1).unwrap(), "hello");
        assert!(tool_read(&root, "missing.txt", 0).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn absolute_paths_inside_root_are_allowed() {
        let root = tmp_root("absolute");
        tool_write(&root, "sub/file.txt", "inside\n").unwrap();
        let absolute = format!("{}/sub/file.txt", root);
        assert_eq!(tool_read(&root, &absolute, 0).unwrap(), "inside\n");
        assert!(resolve_within(&root, "/etc/passwd").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn read_marks_byte_truncation() {
        let root = tmp_root("truncate");
        let content = "a".repeat(MAX_READ_BYTES as usize + 16);
        tool_write(&root, "big.txt", &content).unwrap();
        let text = tool_read(&root, "big.txt", 0).unwrap();
        assert!(text.ends_with("[output truncated]"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn bash_echo_and_timeout() {
        let root = tmp_root("bash");
        let r = tool_bash(&root, "echo", &["hi".to_string()], 5000).unwrap();
        assert!(!r.timed_out);
        assert_eq!(r.status, 0);
        assert!(r.stdout.contains("hi"));
        let slow = tool_bash(&root, "sleep", &["30".to_string()], 300);
        match slow {
            Ok(v) => assert!(v.timed_out),
            Err(ToolError::Timeout) => {}
            Err(e) => panic!("unexpected: {}", e),
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn chr_with_variable_stays_literal() {
        assert_eq!(decode_chr_sequences("print(chr(c))"), "print(chr(c))");
        assert_eq!(decode_chr_sequences("chr(46)+chr(101)"), ".e");
    }

    #[test]
    fn bash_guard_blocks_secret_reads() {
        let root = tmp_root("bashguard");
        std::fs::write(format!("{}/.env", root), "SECRET=1").unwrap();
        let direct = vec!["-c".to_string(), "cat .env".to_string()];
        assert_eq!(tool_bash(&root, "sh", &direct, 5000).unwrap_err(), ToolError::SecretGuard);
        let printf = vec!["-c".to_string(), "cat $(printf \"\\056env\")".to_string()];
        assert_eq!(tool_bash(&root, "sh", &printf, 5000).unwrap_err(), ToolError::SecretGuard);
        let chr = vec![
            "-c".to_string(),
            "python3 -c \"print(open(chr(46)+chr(101)+chr(110)+chr(118)).read())\"".to_string(),
        ];
        assert_eq!(tool_bash(&root, "sh", &chr, 5000).unwrap_err(), ToolError::SecretGuard);
        for recursive in ["grep --recursive SECRET .", "grep -ir secret .", "grep -R SECRET ."] {
            let args = vec!["-c".to_string(), recursive.to_string()];
            assert_eq!(tool_bash(&root, "sh", &args, 5000).unwrap_err(), ToolError::Denied);
        }
        let normal = vec!["-c".to_string(), "printf ok".to_string()];
        assert_eq!(tool_bash(&root, "sh", &normal, 5000).unwrap().stdout, "ok");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn patch_add_update_delete() {
        let root = tmp_root("patch");
        let report = apply_patch(
            &root,
            &[
                PatchOp::Add { path: "a.txt".to_string(), content: "one\ntwo\n".to_string() },
                PatchOp::Update {
                    path: "a.txt".to_string(),
                    old: "two".to_string(),
                    new: "2".to_string(),
                    all: false,
                },
            ],
        )
        .unwrap();
        assert_eq!((report.added, report.updated), (1, 1));
        assert_eq!(tool_read(&root, "a.txt", 0).unwrap(), "one\n2\n");
        assert!(apply_patch(&root, &[PatchOp::Update {
            path: "a.txt".to_string(),
            old: "absent".to_string(),
            new: "x".to_string(),
            all: false,
        }])
        .is_err());
        let del = apply_patch(&root, &[PatchOp::Delete { path: "a.txt".to_string() }]).unwrap();
        assert_eq!(del.deleted, 1);
        std::fs::create_dir_all(format!("{}/sub", root)).unwrap();
        assert!(apply_patch(&root, &[PatchOp::Delete { path: "sub".to_string() }]).is_err());
        assert!(std::path::Path::new(&format!("{}/sub", root)).is_dir());
        let _ = std::fs::remove_dir_all(&root);
    }
}
