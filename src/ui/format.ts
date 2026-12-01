import type { NodeView, Status } from "../types";

export const STATUS_TEXT: Record<Status, string> = {
  pending: "待开始",
  ready: "就绪",
  active: "运行中",
  waiting_human: "等你确认",
  done: "已完成",
  blocked: "被拦截",
  skipped: "已跳过",
  stale: "超时",
};

export function statusChipClass(status: Status): string {
  if (status === "waiting_human") return "chip waiting";
  if (status === "active") return "chip active";
  if (status === "done") return "chip done";
  if (status === "blocked") return "chip blocked";
  return "chip";
}

export function railMeta(node: NodeView): string {
  switch (node.status) {
    case "active":
      return node.agent ?? "运行中";
    case "waiting_human":
      return node.pending_decision?.question ? "等你确认" : "等你确认";
    case "blocked":
      return "写操作被拦截";
    case "done":
      return node.type === "human" ? "人工节点" : "已完成";
    case "stale":
      return "超时";
    default:
      return "待开始";
  }
}

export function shortTime(ts?: string): string {
  if (!ts) return "";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function railSide(node: NodeView): string {
  if (node.status === "done" && node.completed_at) {
    return new Date(node.completed_at).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  if (node.retries > 0) return `第${node.retries + 1}次`;
  if (node.status === "waiting_human") return "等你";
  return "";
}
