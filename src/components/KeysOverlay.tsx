import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ICON } from "../ui/icons";

export type ShortcutMap = { toggle_panel: string; focus_panel: string };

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

const ACTIONS: { action: keyof ShortcutMap; desc: string }[] = [
  { action: "toggle_panel", desc: "呼出 / 隐藏面板" },
  { action: "focus_panel", desc: "聚焦面板（抢回键盘焦点）" },
];

/**
 * 全局快捷键设置：点某一行进入录制态，按下新组合键（需含 ⌘/⌥/Ctrl），
 * 回车或点「保存」生效，Esc 取消。
 */
export function KeysOverlay(props: {
  shortcuts: ShortcutMap;
  onChange: (next: ShortcutMap) => void;
  onClose: () => void;
}) {
  const [recording, setRecording] = useState<keyof ShortcutMap | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(null);
        setPending(null);
        return;
      }
      if (e.key === "Enter") {
        if (pending && !saving) void save();
        return;
      }
      // 纯修饰键不构成组合键，等真正的按键。
      if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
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

  return (
    <div className="overlay">
      <div className="overlay-head">
        <span className="overlay-title">全局快捷键</span>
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
                    : "按下新组合键…"
                  : prettyCombo(props.shortcuts[action])}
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
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          {recording
            ? "按下新的组合键（需含 ⌘ / ⌥ / Ctrl），回车或点「保存」生效；Esc 取消。"
            : "点击某个快捷键开始修改；修改立即生效，无需重启。"}
        </div>
        {error && <div className="hint is-error">{error}</div>}
      </div>
    </div>
  );
}
