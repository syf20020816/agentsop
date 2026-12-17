import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ICON } from "../ui/icons";

export type ShortcutMap = Record<string, string>;

/** tauri 快捷键串 → 展示符号：Super+KeyS → ⌘S */
function prettyCombo(combo: string): string {
  return combo
    .split("+")
    .map((part) => {
      if (part === "Super") return "⌘";
      if (part === "Alt") return "⌥";
      if (part === "Ctrl") return "⌃";
      if (part === "Shift") return "⇧";
      if (part.startsWith("Key")) return part.slice(3);
      if (part.startsWith("Digit")) return part.slice(5);
      return part;
    })
    .join("");
}

/** 全部可改绑的动作；global 的键在系统层注册（改绑需含修饰键）。 */
const ACTIONS: { action: string; desc: string; global?: boolean }[] = [
  { action: "toggle_panel", desc: "呼出 / 隐藏面板", global: true },
  { action: "focus_panel", desc: "聚焦面板（抢回键盘焦点）", global: true },
  { action: "select_next", desc: "下一个节点" },
  { action: "select_prev", desc: "上一个节点" },
  { action: "fill_prompt", desc: "把节点 Prompt 填进 Codex" },
  { action: "submit_prompt", desc: "在 Codex 里发送执行" },
  { action: "approve", desc: "通过当前节点" },
  { action: "modify", desc: "开侧会话修改当前节点" },
  { action: "reject", desc: "打回并写原因" },
  { action: "edit_sop", desc: "编辑 SOP" },
  { action: "node_help", desc: "查看节点 Skill 参数" },
  { action: "pin", desc: "固定面板" },
  { action: "help", desc: "快捷键说明" },
];

/**
 * 快捷键说明 + 改绑：点击任意一行的键位进入录制态，按下新组合键，
 * 回车或点「保存」生效，Esc 取消。全局键需含 ⌘/⌥/Ctrl，面板内键随意。
 */
export function HelpOverlay(props: {
  shortcuts: ShortcutMap;
  onChange: (next: ShortcutMap) => void;
  onClose: () => void;
}) {
  const [recording, setRecording] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!recording || !pending) return;
    setSaving(true);
    try {
      const next = await invoke<ShortcutMap>("set_shortcut", {
        action: recording,
        shortcut: pending,
      });
      props.onChange(next);
      setRecording(null);
      setPending(null);
      setError("");
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!recording) return;
    const needsMod = ACTIONS.find((a) => a.action === recording)?.global ?? false;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(null);
        setPending(null);
        setError("");
        return;
      }
      if (e.key === "Enter") {
        if (pending && !saving) void save();
        return;
      }
      if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
      const hasMod = e.metaKey || e.ctrlKey || e.altKey;
      if (needsMod && !hasMod) {
        setError("全局快捷键必须包含 ⌘ / ⌥ / Ctrl 其中一个修饰键");
        return;
      }
      const parts: string[] = [];
      if (e.metaKey) parts.push("Super");
      if (e.ctrlKey) parts.push("Ctrl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      parts.push(e.code);
      setError("");
      setPending(parts.join("+"));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, pending, saving]);

  const fixedRows: [string, string][] = [
    ["↑ ↓", "也能切换节点（固定别名）"],
    ["长按顶栏", "拖动面板到任意位置"],
    ["Esc", "关闭浮层 / 取消录制"],
  ];

  return (
    <div className="overlay">
      <div className="overlay-head">
        <span className="overlay-title">快捷键</span>
        <button className="icon-btn" onClick={props.onClose}>
          {ICON.close}
        </button>
      </div>
      <div className="overlay-body">
        <div className="sc-grid">
          {ACTIONS.map(({ action, desc }) => (
            <div className="sc-row sc-config" key={action}>
              <span className={`kbd${recording === action ? " is-recording" : ""}`}>
                {recording === action
                  ? pending
                    ? prettyCombo(pending)
                    : "按下新键…"
                  : prettyCombo(props.shortcuts[action] ?? "?")}
              </span>
              {recording === action ? (
                <button
                  className="sc-save"
                  disabled={!pending || saving}
                  onClick={() => void save()}
                >
                  保存 ⏎
                </button>
              ) : (
                <button
                  className="sc-edit"
                  title="点击修改这个快捷键"
                  onClick={() => {
                    setRecording(action);
                    setPending(null);
                    setError("");
                  }}
                >
                  {desc}
                </button>
              )}
            </div>
          ))}
          {fixedRows.map(([key, desc]) => (
            <div className="sc-row" key={key}>
              <span className="kbd">{key}</span>
              <span>{desc}</span>
            </div>
          ))}
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          {recording
            ? "按下新组合键，回车或点「保存」生效；Esc 取消。"
            : "点击任意键位即可修改；面板内键位不需要修饰键，修改立即生效。"}
        </div>
        {error && <div className="hint is-error">{error}</div>}
      </div>
    </div>
  );
}
