import type { ReactNode } from "react";

export function Statusbar(props: { hints: ReactNode; connected: boolean }) {
  return (
    <div className="statusbar">
      <span className="hints">{props.hints}</span>
      <span className="conn" data-off={!props.connected}>
        <i />
        {props.connected ? "已连接" : "未连接"}
      </span>
    </div>
  );
}
