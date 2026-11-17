import { useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ICON } from "../ui/icons";

export function Titlebar(props: {
  runLabel: string;
  pending: number;
  pinned: boolean;
  onPin: () => void;
  onReload: () => void;
  onPop: () => void;
  onRuns: (() => void) | null;
}) {
  // 长按 300ms 后拖动窗口：避免点按钮或切节点时误拖。
  const holdTimer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  const cancelHold = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    origin.current = null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    origin.current = { x: e.clientX, y: e.clientY };
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      origin.current = null;
      void getCurrentWindow().startDragging().catch(() => {});
    }, 300);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!origin.current) return;
    const moved =
      Math.abs(e.clientX - origin.current.x) > 6 ||
      Math.abs(e.clientY - origin.current.y) > 6;
    if (moved) cancelHold();
  };

  return (
    <div
      className="titlebar"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
    >
      <div className="tb-row">
        <span className="logo" />
        <span className="product">AgentSOP</span>
        <span className="tb-spacer" />
        <button className={`icon-btn ${props.pinned ? "is-on" : ""}`} title="固定面板 (P)" onClick={props.onPin}>
          {ICON.pin}
        </button>
        <button className="icon-btn" title="重新加载（扫描 sops 目录、刷新运行）" onClick={props.onReload}>
          {ICON.reload}
        </button>
        <button className="icon-btn" title="更多" onClick={props.onPop}>
          {ICON.more}
        </button>
      </div>
      <div className="tb-sub">
        {props.onRuns ? (
          <button className="run-btn" onClick={props.onRuns}>
            <span className="run-name">{props.runLabel}</span>
            <span style={{ width: 10, height: 10, display: "inline-flex" }}>{ICON.chev}</span>
          </button>
        ) : (
          <span className="run-btn">
            <span className="run-name">{props.runLabel}</span>
          </span>
        )}
        {props.pending > 0 && (
          <span className="pending">
            <span className="pulse-dot" />
            {props.pending} 待确认
          </span>
        )}
      </div>
    </div>
  );
}
