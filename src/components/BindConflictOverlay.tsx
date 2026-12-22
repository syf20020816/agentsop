import { ICON } from "../ui/icons";

/** 初始绑定界面选到已绑定过的会话时的确认浮层：进入已有运行 / 解除并销毁 / 取消。 */
export function BindConflictOverlay(props: {
  sessionTitle: string;
  sopTitle: string;
  runId: string;
  onRun: () => void;
  onUnbind: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="overlay">
      <div className="overlay-head">
        <span className="overlay-title">会话已绑定 SOP</span>
        <button className="icon-btn" onClick={props.onCancel}>
          {ICON.close}
        </button>
      </div>
      <div className="overlay-body">
        <div className="field">
          <label style={{ fontSize: 14, marginTop: 6, marginBottom: 6 }}>
            会话
          </label>
          <div className="hint" style={{ fontSize: 14, lineHeight: "18px", color: "var(--as-text)" }}>
            {props.sessionTitle}
          </div>
        </div>
        <div className="field">
          <hr />
          <label style={{ fontSize: 14, marginTop: 6, marginBottom: 6 }}>
            已绑定的 SOP
          </label>
          <div
            className="hint"
            style={{
              fontSize: 14,
              lineHeight: "18px",
              color: "var(--as-text)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            「{props.sopTitle}」
          </div>
        </div>
        <div className="hint" style={{ fontSize: 12, lineHeight: "18px" }}>
          这个会话已经在运行 {props.runId}{" "}
          上。直接进入该运行，或解除绑定并删除这次运行后重新选择 SOP。
        </div>
      </div>
      <div
        className="overlay-foot"
        style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}
      >
        <button
          className="btn primary"
          style={{ flex: "none" }}
          onClick={props.onRun}
        >
          运行
        </button>
        <button
          className="btn"
          style={{ flex: "none" }}
          onClick={props.onCancel}
        >
          取消
        </button>
        <button
          className="btn danger"
          style={{ flex: "none" }}
          onClick={props.onUnbind}
        >
          解除
        </button>
      </div>
    </div>
  );
}
