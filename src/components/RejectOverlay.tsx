import { ICON } from "../ui/icons";
import { PromptField } from "./PromptField";

/** 打回浮层：填写打回原因，会写进 run 事件并传给 Agent。 */
export function RejectOverlay(props: {
  title: string;
  note: string;
  agent: string;
  onChange: (note: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="overlay">
      <div className="overlay-head">
        <span className="overlay-title">打回「{props.title}」</span>
        <button className="icon-btn" onClick={props.onCancel}>
          {ICON.close}
        </button>
      </div>
      <div className="overlay-body">
        <div className="field">
          <label>要改什么</label>
          <PromptField
            value={props.note}
            agent={props.agent}
            autoFocus
            placeholder="至少 8 个字，写清楚哪里不对、要补什么；输入 / 可调用本机 skill"
            onChange={props.onChange}
          />
          <div className="hint">打回原因会写进 run 事件，并通过 MCP / context.md 传给 Agent。</div>
        </div>
      </div>
      <div className="overlay-foot">
        <button className="btn" onClick={props.onCancel}>
          取消
        </button>
        <button className="btn danger" disabled={props.note.trim().length < 8} onClick={props.onSubmit}>
          打回
        </button>
      </div>
    </div>
  );
}
