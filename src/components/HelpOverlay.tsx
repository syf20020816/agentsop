import { ICON } from "../ui/icons";

export function HelpOverlay(props: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["⌥⌘S", "呼出 / 收起面板"],
    ["J / K", "上下切换节点"],
    ["空格", "把节点 Prompt 填进 Codex"],
    ["Enter", "在 Codex 里发送执行"],
    ["S", "通过当前节点"],
    ["X", "开侧会话修改当前节点"],
    ["Z", "打回并写原因"],
    ["⌘K", "编辑 SOP"],
    ["P", "固定面板"],
    ["长按顶栏", "拖动面板到任意位置"],
    ["Esc", "关闭浮层"],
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
          {rows.map(([key, desc]) => (
            <div className="sc-row" key={key}>
              <span className="kbd">{key}</span>
              <span>{desc}</span>
            </div>
          ))}
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          讨论请直接在 Agent Tool 里进行；AgentSOP 只负责触发与卡点。
        </div>
      </div>
    </div>
  );
}
