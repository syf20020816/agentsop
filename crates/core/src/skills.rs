//! 本机 skill 发现：扫描各 Agent 自己读的 skills 目录，供 Prompt 里的 `/` 补全使用。
//!
//! 目录约定（与对应 Agent 一致）：
//! - 共享: `~/.agents/skills/<name>/SKILL.md`（Codex 与 Claude Code 都会读）
//! - codex: `~/.codex/skills/<name>/SKILL.md`
//! - codex 内置: `~/.codex/skills/.system/<name>/SKILL.md`
//! - codex 插件: `~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/skills/<name>/SKILL.md`
//! - claude-code: `~/.claude/skills/<name>/SKILL.md`

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// 共享目录里的 skill 对任何 Agent 都可用，筛 Agent 时一并保留。
const SHARED: &str = "shared";

#[derive(Debug, Clone, Serialize)]
pub struct SkillMeta {
    /// 目录名，也是 `/` 后面要输入的名字。
    pub name: String,
    pub description: String,
    pub agent: String,
}

/// SKILL.md 参数约定表里的一行（参数 + 说明）。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SkillParam {
    pub flag: String,
    pub desc: String,
}

/// 节点 Prompt 引用的 skill 及其参数说明（面板 ⌘D 展示用）。
#[derive(Debug, Clone, Serialize)]
pub struct SkillHelp {
    pub name: String,
    pub description: String,
    pub agent: String,
    /// 参数表所在小节的标题（如「参数约定」）。
    pub section: Option<String>,
    /// SKILL.md 里提到的调用形态（如 `/api-getter <prompt>`）。
    pub usage: Option<String>,
    pub params: Vec<SkillParam>,
}

/// 从节点 Prompt 里找第一个能匹配到本机 SKILL.md 的 `/skill-name`，解析它的参数约定。
pub fn help_for_prompt(prompt: &str, agent: Option<&str>) -> Option<SkillHelp> {
    for token in prompt.split_whitespace() {
        let Some(rest) = token.strip_prefix('/') else {
            continue;
        };
        let name = rest.trim_end_matches(['，', '。', ',', ';']);
        if name.is_empty() || name.contains('/') || name.contains('\\') {
            continue;
        }
        if let Some(help) = help(name, agent) {
            return Some(help);
        }
    }
    None
}

/// 按 `name` 找到对应 SKILL.md，读取并解析参数约定表。
pub fn help(name: &str, agent: Option<&str>) -> Option<SkillHelp> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return None;
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    let home = PathBuf::from(home);
    let (dir, agent_name) = find_skill_dir(&home, name, agent)?;
    let raw = fs::read_to_string(dir.join("SKILL.md")).ok()?;
    let (_, description) = front_matter(&raw);
    let (section, params) = parse_params(&raw);
    let usage = extract_usage(&raw, description.as_deref(), name);
    Some(SkillHelp {
        name: name.to_string(),
        description: description.unwrap_or_default(),
        agent: agent_name,
        section,
        usage,
        params,
    })
}

/// 按与 `list` 相同的优先级找 skill 目录：Agent 自己的目录优先，共享目录兜底。
fn find_skill_dir(home: &Path, name: &str, agent: Option<&str>) -> Option<(PathBuf, String)> {
    let wanted = agent.map(|a| match a {
        "claude" => "claude-code",
        other => other,
    });
    let allow_codex = wanted.is_none_or(|w| w.is_empty() || w == "codex");
    let allow_claude = wanted.is_none_or(|w| w.is_empty() || w == "claude-code");
    if allow_codex {
        let base = home.join(".codex/skills");
        for dir in [base.join(name), base.join(".system").join(name)] {
            if dir.join("SKILL.md").is_file() {
                return Some((dir, "codex".to_string()));
            }
        }
        if let Some(dir) = plugin_skill_dirs(&home.join(".codex/plugins/cache"))
            .into_iter()
            .find(|d| d.file_name().is_some_and(|n| n == name))
        {
            return Some((dir, "codex".to_string()));
        }
    }
    if allow_claude {
        let dir = home.join(".claude/skills").join(name);
        if dir.join("SKILL.md").is_file() {
            return Some((dir, "claude-code".to_string()));
        }
    }
    let dir = home.join(".agents/skills").join(name);
    if dir.join("SKILL.md").is_file() {
        return Some((dir, SHARED.to_string()));
    }
    None
}

/// 按 Agent 列出本机 skill；`agent` 为空时列出所有已支持 Agent 的 skill。
pub fn list(agent: Option<&str>) -> Vec<SkillMeta> {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    let home = PathBuf::from(home);
    let wanted = agent.map(|a| match a {
        "claude" => "claude-code",
        other => other,
    });

    let mut out = Vec::new();
    for name in ["codex", "claude-code"] {
        if wanted.is_some_and(|w| !w.is_empty() && w != name) {
            continue;
        }
        out.extend(scan_agent(&home, name));
    }
    // 共享目录放最后：同名时优先保留 Agent 自己的那份。
    out.extend(scan_dir(&home.join(".agents/skills"), SHARED));

    out.sort_by(|a, b| a.name.cmp(&b.name).then(a.agent.cmp(&b.agent)));
    out.dedup_by(|a, b| a.name == b.name);
    out
}

fn scan_agent(home: &Path, agent: &str) -> Vec<SkillMeta> {
    let mut out = Vec::new();
    if agent == "codex" {
        let base = home.join(".codex/skills");
        out.extend(scan_dir(&base, agent));
        // `.system` 是隐藏目录，里面是 Codex 自带的 skill。
        out.extend(scan_dir(&base.join(".system"), agent));
        for dir in plugin_skill_dirs(&home.join(".codex/plugins/cache")) {
            out.extend(read_skill(&dir, agent));
        }
    } else {
        out.extend(scan_dir(&home.join(".claude/skills"), agent));
    }
    out
}

fn scan_dir(dir: &Path, agent: &str) -> Vec<SkillMeta> {
    subdirs(dir)
        .iter()
        .filter_map(|d| read_skill(d, agent))
        .collect()
}

/// 插件缓存是 `<marketplace>/<plugin>/<version>/skills/<skill>/SKILL.md` 四层。
fn plugin_skill_dirs(cache: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for marketplace in subdirs(cache) {
        for plugin in subdirs(&marketplace) {
            for version in subdirs(&plugin) {
                for skill in subdirs(&version.join("skills")) {
                    if skill.join("SKILL.md").is_file() {
                        out.push(skill);
                    }
                }
            }
        }
    }
    out
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_dir())
        .map(|e| e.path())
        .collect()
}

fn read_skill(dir: &Path, agent: &str) -> Option<SkillMeta> {
    let raw = fs::read_to_string(dir.join("SKILL.md")).ok()?;
    let (_, description) = front_matter(&raw);
    Some(SkillMeta {
        // `/` 命令名以目录名为准：front matter 里的 name 可能是展示名（如 `Presentations`）。
        name: dir.file_name()?.to_string_lossy().to_string(),
        description: description.unwrap_or_default(),
        agent: agent.to_string(),
    })
}

/// 极简 YAML front matter：只取 `name` 与 `description`。
/// 同时兼容单行值、`>-` / `|` 块标量（把后续缩进行折成一行）。
fn front_matter(raw: &str) -> (Option<String>, Option<String>) {
    let all: Vec<&str> = raw.lines().collect();
    if all.first().map(|l| l.trim()) != Some("---") {
        return (None, None);
    }
    let mut name = None;
    let mut description = None;
    let mut i = 1;
    while i < all.len() {
        let line = all[i];
        if line.trim() == "---" {
            break;
        }
        // 只认顶格写的 key，缩进行属于上一项的块标量。
        let is_top = !line.starts_with(' ') && !line.starts_with('\t');
        let Some((key, value)) = line.split_once(':').filter(|_| is_top) else {
            i += 1;
            continue;
        };
        let key = key.trim();
        let mut parts: Vec<String> = Vec::new();
        let head = clean(value);
        if !head.is_empty() {
            parts.push(head);
        }
        let mut j = i + 1;
        while j < all.len() {
            let next = all[j];
            if next.trim() == "---" || (!next.trim().is_empty() && !next.starts_with([' ', '\t'])) {
                break;
            }
            let text = next.trim();
            if !text.is_empty() {
                parts.push(text.to_string());
            }
            j += 1;
        }
        match key {
            "name" => name = Some(parts.join(" ")),
            "description" => description = Some(parts.join(" ")),
            _ => {}
        }
        i = j.max(i + 1);
    }
    (name, description)
}

fn clean(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('>')
        .trim_start_matches('|')
        .trim_start_matches('-')
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .to_string()
}

/// 参数表格解析：优先找标题含「参数 / 用法 / Options / Arguments」的小节，
/// 解析其中的 Markdown 表格（及 `-` 列表）；找不到小节时兜底扫全篇表头带参数的表格。
fn parse_params(raw: &str) -> (Option<String>, Vec<SkillParam>) {
    let lines: Vec<&str> = raw.lines().collect();
    let hs = headings(&lines);
    for (k, (line_no, level, text)) in hs.iter().enumerate() {
        if !is_param_heading(text) {
            continue;
        }
        let end = hs
            .iter()
            .skip(k + 1)
            .find(|(_, l, _)| *l <= *level)
            .map(|(i, _, _)| *i)
            .unwrap_or(lines.len());
        let params = parse_params_block(&lines[line_no + 1..end], true);
        if !params.is_empty() {
            return (Some((*text).to_string()), params);
        }
    }
    let params = parse_params_block(&lines, false);
    (None, params)
}

fn parse_params_block(lines: &[&str], in_param_section: bool) -> Vec<SkillParam> {
    let lines = non_fenced(lines);
    let mut out = Vec::new();
    for block in table_blocks(&lines) {
        out.extend(parse_table(&block, in_param_section));
    }
    if in_param_section {
        for line in &lines {
            if let Some(param) = parse_bullet(line) {
                out.push(param);
            }
        }
    }
    out
}

/// 去掉代码围栏内的行，避免把示例代码里的 `# 注释` 当成标题、`- xxx` 当成参数。
fn non_fenced<'a>(lines: &[&'a str]) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in lines {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if !in_fence {
            out.push(*line);
        }
    }
    out
}

fn heading_of(line: &str) -> Option<(usize, &str)> {
    let trimmed = line.trim_start();
    if !trimmed.starts_with('#') {
        return None;
    }
    let level = trimmed.chars().take_while(|c| *c == '#').count();
    let rest = trimmed[level..].trim();
    (!rest.is_empty()).then_some((level, rest))
}

/// 只认代码围栏外的标题。
fn headings<'a>(lines: &'a [&'a str]) -> Vec<(usize, usize, &'a str)> {
    let mut out = Vec::new();
    let mut in_fence = false;
    for (i, line) in lines.iter().enumerate() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        if let Some((level, text)) = heading_of(line) {
            out.push((i, level, text));
        }
    }
    out
}

fn is_param_heading(text: &str) -> bool {
    let lower = text.to_lowercase();
    ["参数", "用法", "argument", "option", "usage"]
        .iter()
        .any(|k| lower.contains(k))
}

fn table_blocks<'a>(lines: &'a [&'a str]) -> Vec<Vec<&'a str>> {
    let mut blocks = Vec::new();
    let mut cur: Vec<&'a str> = Vec::new();
    for line in lines {
        let t = line.trim();
        if t.starts_with('|') && t.len() > 1 {
            cur.push(t);
        } else if !cur.is_empty() {
            blocks.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        blocks.push(cur);
    }
    blocks
}

fn parse_table(block: &[&str], in_param_section: bool) -> Vec<SkillParam> {
    let rows: Vec<Vec<String>> = block.iter().map(|l| split_table_row(l)).collect();
    let has_sep = rows.get(1).is_some_and(|r| is_separator_row(r));
    let is_param_table = has_sep && rows.first().is_some_and(|h| is_param_header(h));
    if !in_param_section && !is_param_table {
        return Vec::new();
    }
    let start = if has_sep { 2 } else { 0 };
    rows[start..]
        .iter()
        .filter_map(|row| row_to_param(row))
        .collect()
}

fn row_to_param(row: &[String]) -> Option<SkillParam> {
    if row.len() < 2 {
        return None;
    }
    let flag = clean_inline(&row[0]);
    if flag.is_empty() || is_header_cell(&flag) {
        return None;
    }
    let desc = row[1..]
        .iter()
        .map(|s| clean_inline(s))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if desc.is_empty() {
        return None;
    }
    Some(SkillParam { flag, desc })
}

/// 解析 `| a | b |`，保留 `\|` 转义为字面量 `|`。
fn split_table_row(line: &str) -> Vec<String> {
    let s = line.trim();
    let s = s.strip_prefix('|').unwrap_or(s);
    let mut cells = Vec::new();
    let mut cur = String::new();
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' && chars.peek() == Some(&'|') {
            chars.next();
            cur.push('|');
        } else if c == '|' {
            cells.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    if !cur.trim().is_empty() {
        cells.push(cur.trim().to_string());
    }
    cells
}

fn is_separator_row(cells: &[String]) -> bool {
    !cells.is_empty()
        && cells
            .iter()
            .all(|c| !c.is_empty() && c.chars().all(|ch| ch == '-' || ch == ':'))
}

fn is_header_cell(cell: &str) -> bool {
    let lower = cell.to_lowercase();
    [
        "参数",
        "说明",
        "param",
        "argument",
        "option",
        "flag",
        "description",
    ]
    .iter()
    .any(|k| lower.contains(k))
}

fn is_param_header(cells: &[String]) -> bool {
    cells
        .first()
        .is_some_and(|c| is_header_cell(c) && !c.starts_with('-'))
}

fn parse_bullet(line: &str) -> Option<SkillParam> {
    let t = line.trim();
    let rest = t
        .strip_prefix("- ")
        .or_else(|| t.strip_prefix("* "))?
        .trim();
    let (flag, tail) = if let Some(after) = rest.strip_prefix('`') {
        let end = after.find('`')?;
        (
            after[..end].trim().to_string(),
            after[end + 1..].trim().to_string(),
        )
    } else if rest.starts_with('-') || rest.starts_with('<') {
        let split = rest
            .find(|c: char| c.is_whitespace() || c == ':' || c == '：')
            .unwrap_or(rest.len());
        (
            rest[..split].trim().to_string(),
            rest[split..].trim().to_string(),
        )
    } else {
        return None;
    };
    if !(flag.starts_with('-') || flag.starts_with('<')) {
        return None;
    }
    let desc = tail
        .trim_start_matches([':', '：', '-', '—'])
        .trim()
        .to_string();
    (!desc.is_empty()).then(|| SkillParam {
        flag,
        desc: clean_inline(&desc),
    })
}

fn clean_inline(raw: &str) -> String {
    raw.replace('`', "").replace("**", "").trim().to_string()
}

/// 从正文（反引号包起来的 `/name ...`）或 description 里找调用形态。
fn extract_usage(raw: &str, description: Option<&str>, name: &str) -> Option<String> {
    let needle = format!("/{name}");
    let mut rest = raw;
    while let Some(start) = rest.find('`') {
        let after = &rest[start + 1..];
        let Some(end) = after.find('`') else {
            break;
        };
        let span = after[..end].trim();
        if let Some(tail) = span.strip_prefix(&needle)
            && (tail.is_empty() || tail.starts_with(char::is_whitespace) || tail.starts_with('<'))
            && span.len() > needle.len()
        {
            return Some(span.to_string());
        }
        rest = &after[end + 1..];
    }
    let desc = description?;
    let pos = desc.find(&needle)?;
    let tail = desc[pos + needle.len()..].trim_start();
    let first = tail.split_whitespace().next()?;
    if first.starts_with('<') || first.starts_with('[') {
        Some(format!("{needle} {first}"))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_param_table_with_escaped_pipe() {
        let raw = r#"---
name: demo
description: 示例
---

# demo

## 参数约定

| 参数 | 说明 |
|---|---|
| `-p <path\|key>` | 指定项目路径 |
| `-a` | 处理全部 |
| 组合 | `-r` 与 `-w` 可组合 |

## 执行步骤

| 步骤 | 说明 |
|---|---|
| 1 | 不要被当成参数 |
"#;
        let (section, params) = parse_params(raw);
        assert_eq!(section.as_deref(), Some("参数约定"));
        assert_eq!(params.len(), 3);
        assert_eq!(params[0].flag, "-p <path|key>");
        assert_eq!(params[0].desc, "指定项目路径");
        assert_eq!(params[1].flag, "-a");
        assert_eq!(params[2].flag, "组合");
    }

    #[test]
    fn parses_bullet_params() {
        let raw = "# x\n\n## 参数\n\n- `-p <path>` 指定路径\n- `-v`：输出更多\n- 普通说明\n";
        let (section, params) = parse_params(raw);
        assert_eq!(section.as_deref(), Some("参数"));
        assert_eq!(params.len(), 2);
        assert_eq!(params[0].flag, "-p <path>");
        assert_eq!(params[0].desc, "指定路径");
        assert_eq!(params[1].flag, "-v");
        assert_eq!(params[1].desc, "输出更多");
    }

    #[test]
    fn ignores_fenced_headings_and_bullets() {
        let raw = "# x\n\n```bash\n# 参数不是标题\n- `-z` 不是参数\n```\n\n## 参数约定\n\n| 参数 | 说明 |\n|---|---|\n| `-a` | 全部 |\n";
        let (section, params) = parse_params(raw);
        assert_eq!(section.as_deref(), Some("参数约定"));
        assert_eq!(params.len(), 1);
        assert_eq!(params[0].flag, "-a");
    }

    #[test]
    fn falls_back_to_param_header_table() {
        let raw = "# demo\n\n| 参数 | 说明 |\n|---|---|\n| `-x` | 示例 |\n";
        let (section, params) = parse_params(raw);
        assert!(section.is_none());
        assert_eq!(params.len(), 1);
        assert_eq!(params[0].flag, "-x");
    }

    #[test]
    fn extracts_usage_from_inline_code() {
        let raw = "用户以 `/r2t-junior <prompt>` 调用本技能。";
        assert_eq!(
            extract_usage(raw, None, "r2t-junior").as_deref(),
            Some("/r2t-junior <prompt>")
        );
        assert_eq!(
            extract_usage("无", Some("用 /demo <p> 触发"), "demo").as_deref(),
            Some("/demo <p>")
        );
    }
}
