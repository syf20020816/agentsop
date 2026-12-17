import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./App.css";
import type {
  Bootstrap,
  BrokenSop,
  KnownSession,
  SkillHelp,
  Snapshot,
  SopDoc,
  SopMeta,
} from "./types";
import { STATUS_TEXT } from "./ui/format";
import { Titlebar } from "./components/Titlebar";
import { Statusbar } from "./components/Statusbar";
import { EditorOverlay } from "./components/EditorOverlay";
import { EmptyState } from "./components/EmptyState";
import { SessionBar } from "./components/SessionBar";
import { NodeRail } from "./components/NodeRail";
import { NodeParams } from "./components/NodeParams";
import { NodeDetail } from "./components/NodeDetail";
import { DecisionBar } from "./components/DecisionBar";
import { MoreMenu, RunsPop } from "./components/RunPops";
import { HelpOverlay, type ShortcutMap } from "./components/HelpOverlay";
import { RejectOverlay } from "./components/RejectOverlay";
import { BindConflictOverlay } from "./components/BindConflictOverlay";

export default function App() {
  const [booted, setBooted] = useState(false);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [runs, setRuns] = useState<Snapshot[]>([]);
  const [sops, setSops] = useState<SopMeta[]>([]);
  const [brokenSops, setBrokenSops] = useState<BrokenSop[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<"none" | "editor" | "help" | "reject">("none");
  const [shortcuts, setShortcuts] = useState<ShortcutMap>({
    toggle_panel: "Alt+Super+KeyS",
    focus_panel: "Super+KeyF",
    select_next: "KeyJ",
    select_prev: "KeyK",
    fill_prompt: "Space",
    submit_prompt: "Enter",
    approve: "KeyS",
    modify: "KeyX",
    reject: "KeyZ",
    edit_sop: "Super+KeyK",
    pin: "KeyP",
    node_help: "Super+KeyD",
    help: "Shift+Slash",
  });
  const [pop, setPop] = useState<"none" | "runs" | "more">("none");
  // ⌘D：把中间节点列表换成当前节点 Skill 的参数面板。
  const [helpView, setHelpView] = useState(false);
  const [skillHelp, setSkillHelp] = useState<SkillHelp | null>(null);
  const [skillLoading, setSkillLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  // 「+」进入的绑定视图：有运行时也显示初始绑定界面，绑定完成后回到运行态。
  const [bindingMode, setBindingMode] = useState(false);

  const [bindAgent, setBindAgent] = useState("codex");
  const [bindSessionId, setBindSessionId] = useState("");
  const [agentSessions, setAgentSessions] = useState<KnownSession[]>([]);
  const [bindSop, setBindSop] = useState("");
  // 初始绑定界面选到已绑定过的会话时，弹出的冲突确认。
  const [bindConflict, setBindConflict] = useState<{
    sessionId: string;
    sessionTitle: string;
    run: Snapshot;
  } | null>(null);

  const [sopDoc, setSopDoc] = useState<SopDoc | null>(null);
  const [sopName, setSopName] = useState<string>("");
  const [creatingSop, setCreatingSop] = useState(false);
  const [editIdx, setEditIdx] = useState(0);
  const [rejectNote, setRejectNote] = useState("");

  const toastTimer = useRef<number | null>(null);
  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    const data = await invoke<Bootstrap>("bootstrap");
    setRuns(data.runs ?? []);
    setSops(data.sops ?? []);
    setBrokenSops(data.broken_sops ?? []);
    if (data.run) {
      setSnap(data.run);
      setSelected((prev) => prev ?? data.run?.current_node ?? null);
    }
    setBooted(true);
  }, []);

  // 标题栏 reload：重新扫 sops 目录、刷新运行列表（外部改动 SOP 文件后用）。
  // 有读不到的文件时把原因报出来，不让它静默消失。
  const reloadAll = useCallback(async () => {
    try {
      const data = await invoke<Bootstrap>("bootstrap");
      setRuns(data.runs ?? []);
      setSops(data.sops ?? []);
      setBrokenSops(data.broken_sops ?? []);
      if (data.run) {
        setSnap(data.run);
        setSelected((prev) => prev ?? data.run?.current_node ?? null);
      }
      const broken = data.broken_sops ?? [];
      if (broken.length > 0) {
        say(`已加载 ${data.sops?.length ?? 0} 条 SOP；读失败：${broken.map((b) => b.name).join("、")}`);
      } else {
        say("已重新加载 SOP 与运行");
      }
    } catch (err) {
      say(String(err));
    }
  }, [say]);

  useEffect(() => {
    refreshBootstrap().catch((err) => say(String(err)));
    const un = listen<Snapshot>("agentsop://snapshot", (event) => {
      const next = event.payload;
      setRuns((prev) => {
        const rest = prev.filter((r) => r.run_id !== next.run_id);
        return [next, ...rest];
      });
      // 多运行并存：只刷新面板正在看的运行，其他运行的事件只进列表。
      setSnap((prev) => (prev && prev.run_id !== next.run_id ? prev : next));
      setSelected((prev) => prev ?? next.current_node ?? null);
    });
    return () => {
      un.then((f) => f());
    };
  }, [refreshBootstrap, say]);

  // 绑定视图（空态或「+」进入）时轮询该 Agent 的会话：新建的任务没有运行可挂，只能靠轮询发现。
  useEffect(() => {
    if (snap && !bindingMode) return;
    let alive = true;
    const pull = async () => {
      try {
        const list = await invoke<KnownSession[]>("list_agent_sessions", { agent: bindAgent });
        if (alive) setAgentSessions(list);
      } catch {
        /* 面板/内核还没就绪时忽略 */
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [snap, bindingMode, bindAgent]);

  const current = useMemo(() => {
    if (!snap) return null;
    return snap.nodes.find((n) => n.id === snap.current_node) ?? null;
  }, [snap]);

  const shown = useMemo(() => {
    if (!snap) return null;
    return snap.nodes.find((n) => n.id === selected) ?? current ?? snap.nodes[0] ?? null;
  }, [snap, selected, current]);

  const pendingCount = useMemo(
    () =>
      snap?.nodes.filter((n) => n.status === "waiting_human" || n.status === "blocked").length ??
      0,
    [snap],
  );

  const helpNodeId = shown?.id ?? null;
  const helpPrompt = shown ? (shown.default_prompt ?? shown.prompt ?? "").trim() : "";
  const helpAgent = shown?.agent ?? null;

  // ⌘D 参数面板：选中节点变化或重新打开时，解析该节点 Prompt 引用的 /skill 参数表。
  useEffect(() => {
    if (!snap || bindingMode) {
      setHelpView(false);
      setSkillHelp(null);
      setSkillLoading(false);
      return;
    }
    if (!helpView || !helpNodeId) return;
    if (!helpPrompt) {
      setSkillHelp(null);
      setSkillLoading(false);
      return;
    }
    let alive = true;
    setSkillHelp(null);
    setSkillLoading(true);
    invoke<SkillHelp | null>("skill_help", { prompt: helpPrompt, agent: helpAgent })
      .then((res) => {
        if (alive) setSkillHelp(res);
      })
      .catch(() => {
        if (alive) setSkillHelp(null);
      })
      .finally(() => {
        if (alive) setSkillLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [snap, bindingMode, helpView, helpNodeId, helpPrompt, helpAgent]);

  const canDecide =
    !!snap &&
    !!shown &&
    shown.id === snap.current_node &&
    (shown.status === "waiting_human" ||
      shown.status === "blocked" ||
      shown.status === "stale");

  const decide = useCallback(
    async (action: "approve" | "reject" | "retry" | "allow_once", note = "") => {
      if (!snap || !shown) return;
      try {
        const next = await invoke<Snapshot>("decide", {
          runId: snap.run_id,
          nodeId: shown.id,
          action,
          note,
        });
        setSnap(next);
        setRuns((prev) => [next, ...prev.filter((r) => r.run_id !== next.run_id)]);
        if (action === "approve") {
          const nextNode = next.nodes.find((n) => n.id === next.current_node);
          setSelected(next.current_node ?? null);
          if (nextNode && nextNode.id === shown.id && nextNode.status === "active") {
            say("已确认，Agent 可继续");
          } else {
            say(nextNode ? `已通过 · 进入「${nextNode.title}」` : "流程已完成");
          }
        } else if (action === "reject") {
          setOverlay("none");
          setRejectNote("");
          say("已打回，等待 Agent 重新执行");
        } else {
          say("已放行本次调用");
        }
      } catch (err) {
        say(String(err));
      }
    },
    [snap, shown, say],
  );

  const completeManually = useCallback(async () => {
    if (!snap || !shown) return;
    try {
      const next = await invoke<Snapshot>("complete_node", {
        runId: snap.run_id,
        nodeId: shown.id,
        evidence: [],
      });
      setSnap(next);
      setSelected(next.current_node ?? null);
      say("已标记完成");
    } catch (err) {
      say(String(err));
    }
  }, [snap, shown, say]);

  // 乱序推进：把运行切到未开始的节点直接做，原当前节点回到 pending（证据保留）。
  const jumpNode = useCallback(async () => {
    if (!snap || !shown) return;
    try {
      const next = await invoke<Snapshot>("jump_node", {
        runId: snap.run_id,
        nodeId: shown.id,
      });
      setSnap(next);
      setSelected(shown.id);
      say(`已切到「${shown.title}」，完成后继续后续节点`);
    } catch (err) {
      say(String(err));
    }
  }, [snap, shown, say]);

  // 重启已完成的节点：重新打开后 current 跳到它，改完通过再继续后续流程。
  const restartNode = useCallback(async () => {
    if (!snap || !shown) return;
    try {
      const next = await invoke<Snapshot>("restart_node", {
        runId: snap.run_id,
        nodeId: shown.id,
      });
      setSnap(next);
      setSelected(shown.id);
      say("已重启此节点，完成后停在下一个未完成的节点");
    } catch (err) {
      say(String(err));
    }
  }, [snap, shown, say]);

  const startRun = useCallback(
    async (sop: string) => {
      try {
        const next = await invoke<Snapshot>("start_run", {
          sop,
          repo: "~",
          vars: {},
          agent: null,
          sessionId: null,
        });
        setSnap(next);
        setSelected(next.current_node ?? null);
        setOverlay("none");
        say(`已启动「${next.sop.title}」`);
      } catch (err) {
        say(String(err));
      }
    },
    [say],
  );

  // 面板被按下鼠标时立即抢 key window：非激活面板点击时不一定拿到键盘焦点，
  // 全屏 App 还会自动把焦点抢回去；不抢的话空格/Enter 会被打到 Codex 里。
  const claimPanelFocus = useCallback(() => {
    void invoke("focus_panel").catch(() => {});
  }, []);

  const loadRun = useCallback(
    async (runId: string) => {
      try {
        const next = await invoke<Snapshot | null>("snapshot", { runId });
        if (next) {
          setSnap(next);
          setSelected(next.current_node ?? null);
        }
        setPop("none");
      } catch (err) {
        say(String(err));
      }
    },
    [say],
  );

  // 目标会话已经绑定在另一个运行上：直接切到那个运行看进度，而不是把会话重绑到当前运行。
  // 只认 bound_session（权威归属）：历史改绑/hook attach 会在多个 run 的 sessions 里
  // 留下同一会话的残留映射，拿它当归属会把没绑定过的会话也认成旧 run 的。
  const findRunBySession = useCallback(
    (sessionId: string) => runs.find((r) => r.bound_session === sessionId) ?? null,
    [runs],
  );

  const bindSession = useCallback(
    async (sessionId: string, force = false) => {
      if (!snap) return;
      // 空选择 = 解除绑定。
      if (!sessionId) {
        try {
          const next = await invoke<Snapshot>("bind_session", {
            runId: snap.run_id,
            sessionId: "",
            force: false,
          });
          setSnap(next);
          setRuns((prev) => [next, ...prev.filter((r) => r.run_id !== next.run_id)]);
          say("已解除绑定");
        } catch (err) {
          say(String(err));
        }
        return;
      }
      // 会话已属于某个运行：直接切过去显示那份进度，绝不重绑当前运行。
      const owner = findRunBySession(sessionId);
      if (owner && owner.run_id !== snap.run_id) {
        await loadRun(owner.run_id);
        say(`已切回「${owner.sop.title}」的运行，进度都在`);
        return;
      }
      if (owner) return;
      // 「改绑到正在活动的会话」：明确的动作，直接把当前运行绑过去。
      if (force) {
        try {
          const next = await invoke<Snapshot>("bind_session", {
            runId: snap.run_id,
            sessionId,
            force: true,
          });
          setSnap(next);
          setRuns((prev) => [next, ...prev.filter((r) => r.run_id !== next.run_id)]);
          say("已改绑到正在活动的会话");
        } catch (err) {
          say(String(err));
        }
        return;
      }
      // 选了一个还没绑定运行的会话：回到初始绑定界面，由用户重新选 SOP 再绑定，
      // 不自动用当前 SOP 开新运行。
      const agent =
        (snap.known_sessions ?? []).find((s) => s.id === sessionId)?.agent ??
        snap.sessions.find((s) => s.id === sessionId)?.agent ??
        "";
      if (agent) setBindAgent(agent);
      setBindSop(snap.sop.name);
      setBindSessionId(sessionId);
      setBindingMode(true);
    },
    [snap, findRunBySession, loadRun, say],
  );

  // 空态：「绑定并开始」= 用选中的 Agent + 任务直接创建一次已绑定的运行。
  // 会话已经属于某个运行时（比如刚从「+」回来），切换到那个运行而不是重复建一个。
  const bindAndStart = useCallback(async () => {
    const session = agentSessions.find((s) => s.id === bindSessionId);
    const sop = bindSop || sops[0]?.name;
    if (!session) return;
    if (!sop) {
      say("先创建一个 SOP");
      return;
    }
    const owner = findRunBySession(session.id);
    if (owner) {
      setBindConflict({
        sessionId: session.id,
        sessionTitle: session.title || session.id.slice(0, 8),
        run: owner,
      });
      return;
    }
    try {
      const next = await invoke<Snapshot>("start_run", {
        sop,
        repo: session.repo || "~",
        vars: {},
        agent: bindAgent,
        sessionId: session.id,
      });
      setSnap(next);
      setRuns((prev) => [next, ...prev.filter((r) => r.run_id !== next.run_id)]);
      setSelected(next.current_node ?? null);
      setBindingMode(false);
      // 绑定只准备运行，不自动执行：由用户上下选节点、空格填入、Enter 执行。
      say(`已绑定「${session.title || session.id.slice(0, 8)}」，空格填入第一个节点`);
    } catch (err) {
      say(String(err));
    }
  }, [agentSessions, bindSessionId, bindSop, sops, bindAgent, findRunBySession, say]);

  // 初始绑定界面点选会话：已绑定过运行的先弹确认，不让用户重复绑定造成冲突。
  const pickBindSession = useCallback(
    (sessionId: string) => {
      const owner = findRunBySession(sessionId);
      if (owner) {
        const sess = agentSessions.find((s) => s.id === sessionId);
        setBindConflict({
          sessionId,
          sessionTitle: sess?.title || sessionId.slice(0, 8),
          run: owner,
        });
        return;
      }
      setBindSessionId(sessionId);
    },
    [findRunBySession, agentSessions],
  );

  // 冲突浮层「运行」：直接进入已绑定的那个运行。
  const runConflictRun = useCallback(async () => {
    if (!bindConflict) return;
    const run = bindConflict.run;
    setBindConflict(null);
    setBindingMode(false);
    await loadRun(run.run_id);
    say(`已切到已绑定的「${run.sop.title}」`);
  }, [bindConflict, loadRun, say]);

  // 冲突浮层「解除」：解绑并直接销毁 runs/<run_id> 目录，留在绑定界面重新选择。
  const unbindConflictRun = useCallback(async () => {
    if (!bindConflict) return;
    const { sessionId, run } = bindConflict;
    try {
      await invoke("delete_run", { runId: run.run_id });
      setRuns((prev) => prev.filter((r) => r.run_id !== run.run_id));
      if (snap?.run_id === run.run_id) {
        setSnap(null);
        setSelected(null);
      }
      setBindConflict(null);
      setBindSessionId(sessionId);
      say("已解除绑定并删除该运行");
    } catch (err) {
      say(String(err));
    }
  }, [bindConflict, snap, say]);

  const createTask = useCallback(async () => {
    try {
      await invoke("open_agent_task", { agent: bindAgent });
      say("已唤起 Agent，在里面新建任务即可");
    } catch (err) {
      say(String(err));
    }
  }, [bindAgent, say]);

  // 会话候选 = 全局登记过的会话（跨运行），保证还没开始时也能挑一个绑定。
  // 按最近更新时间排序，最新的在上面。
  const sessionOptions = useMemo(() => {
    const map = new Map<string, { id: string; title: string; agent: string; updated_at: string }>();
    for (const s of snap?.known_sessions ?? []) {
      map.set(s.id, { id: s.id, title: s.title, agent: s.agent, updated_at: s.updated_at });
    }
    for (const s of snap?.sessions ?? []) {
      if (!map.has(s.id))
        map.set(s.id, { id: s.id, title: s.title ?? "", agent: s.agent ?? "", updated_at: "" });
    }
    const bound = snap?.bound_session;
    if (bound && !map.has(bound))
      map.set(bound, { id: bound, title: "", agent: "", updated_at: "" });
    return [...map.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }, [snap]);

  // 新建 SOP：先在编辑器里填，保存时才落盘。
  const openNewSop = useCallback(() => {
    let n = sops.length + 1;
    while (sops.some((s) => s.name === `sop-${n}`)) n += 1;
    setSopDoc({
      sop: `sop-${n}`,
      version: 1,
      entry: "step_1",
      nodes: [
        { id: "step_1", type: "agent", title: "新节点", done: { events: ["Stop"], artifacts: [] } },
      ],
      edges: [],
    });
    setSopName("");
    setCreatingSop(true);
    setEditIdx(0);
    setOverlay("editor");
    setPop("none");
  }, [sops]);

  const openEditor = useCallback(async () => {
    const name = sops.find((s) => s.name === snap?.sop.name)?.name ?? sops[0]?.name;
    if (!name) {
      openNewSop();
      return;
    }
    try {
      const doc = await invoke<{ name: string; sop: SopDoc }>("get_sop", { name });
      setSopDoc(structuredClone(doc.sop));
      setSopName(name);
      setCreatingSop(false);
      setEditIdx(0);
      setOverlay("editor");
      setPop("none");
    } catch (err) {
      say(String(err));
    }
  }, [snap, sops, openNewSop, say]);

  const saveEditor = useCallback(async () => {
    if (!sopDoc) return;
    const name = sopDoc.sop.trim().replace(/\s+/g, "-");
    if (!name) {
      say("先给 SOP 起个名字");
      return;
    }
    if (name !== sopName && sops.some((s) => s.name === name)) {
      say(`已有同名 SOP「${name}」`);
      return;
    }
    try {
      await invoke("save_sop_json", {
        name,
        sop: { ...sopDoc, sop: name },
        prev: sopName || null,
      });
      // 改名后删掉旧文件，避免列表里出现两份。
      if (sopName && sopName !== name) {
        await invoke("delete_sop", { name: sopName }).catch(() => undefined);
      }
      await refreshBootstrap();
      setSopName(name);
      setCreatingSop(false);
      setBindSop(name);
      setOverlay("none");
      say("已保存，立即生效");
    } catch (err) {
      say(String(err));
    }
  }, [sopDoc, sopName, sops, refreshBootstrap, say]);

  const copyPrompt = useCallback(
    (text: string) => {
      navigator.clipboard?.writeText(text).then(
        () => say("已复制默认 Prompt"),
        () => say("复制失败"),
      );
    },
    [say],
  );

  // 最近一次「填入」过的节点：只有它才允许 Enter 直接发送，避免把空输入框发出去。
  const filledFor = useRef<string | null>(null);

  const fillPrompt = useCallback(async () => {
    if (!snap || !shown) return;
    const text = shown.default_prompt || shown.prompt || "";
    if (!text.trim()) {
      say("这个节点还没有 Prompt");
      return;
    }
    try {
      const pasted = await invoke<boolean>("fill_prompt", {
        text,
        agent: shown.agent ?? null,
      });
      if (pasted) {
        filledFor.current = shown.id;
        say(`已填入「${shown.title}」，改完后按 Enter 执行`);
      } else {
        filledFor.current = null;
        say("已复制，请到 Codex 里 ⌘V 粘贴（需开启辅助功能权限）");
      }
    } catch (err) {
      say(String(err));
    }
  }, [snap, shown, say]);

  const submitPrompt = useCallback(async () => {
    if (!shown || filledFor.current !== shown.id) {
      say("先按空格把 Prompt 填进 Codex");
      return;
    }
    const ok = await invoke<boolean>("submit_prompt", { agent: shown.agent ?? null }).catch(
      () => false,
    );
    say(ok ? "已在 Codex 里执行" : "没发出去，检查 AgentSOP 的辅助功能权限");
  }, [shown, say]);

  // 「修改」：把等确认节点的上下文交给 Agent 的侧会话，人在侧会话里处理完再决定。
  const openSideContext = useCallback(async () => {
    if (!snap || !shown) return;
    const lines = [
      `# AgentSOP · ${snap.sop.title || snap.sop.name} · ${shown.title}`,
      `节点状态：${STATUS_TEXT[shown.status]}`,
    ];
    const question = shown.pending_decision?.question;
    if (question) lines.push(`待决问题：${question}`);
    const task = shown.default_prompt || shown.prompt || "";
    if (task.trim()) lines.push(`节点 Prompt：\n${task}`);
    if (shown.evidence.length) {
      lines.push(`已产出：${shown.evidence.map((ev) => ev.label).join("、")}`);
    }
    lines.push("在这个侧会话里帮我处理这个节点，改完告诉我结论，我再决定通过还是打回。");
    try {
      const pasted = await invoke<boolean>("open_side_context", {
        text: lines.join("\n\n"),
        agent: shown.agent ?? bindAgent,
      });
      say(
        pasted
          ? "已开侧会话并填入上下文"
          : "上下文已复制，请到 Codex 里 ⌘⌥S 开侧会话再粘贴",
      );
    } catch (err) {
      say(String(err));
    }
  }, [snap, shown, bindAgent, say]);

  useEffect(() => {
    // 事件组合键串（与快捷键设置的格式一致）：Super/Ctrl/Alt/Shift + e.code。
    const comboOf = (e: KeyboardEvent) => {
      const parts: string[] = [];
      if (e.metaKey) parts.push("Super");
      if (e.ctrlKey) parts.push("Ctrl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      parts.push(e.code);
      return parts.join("+");
    };
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName);
      if (e.key === "Escape") {
        if (bindConflict) setBindConflict(null);
        else if (overlay !== "none") setOverlay("none");
        else if (pop !== "none") setPop("none");
        else if (helpView) setHelpView(false);
        else if (bindingMode && snap) setBindingMode(false);
        return;
      }
      if (typing) return;
      // 浮层打开时只处理 Esc，避免编辑 SOP 时误触发填入/发送。
      if (overlay !== "none") return;
      // 把按键翻译成动作：先查用户绑定，↑↓ 固定作为切换节点的别名。
      const combo = comboOf(e);
      const action =
        Object.entries(shortcuts).find(([, c]) => c === combo)?.[0] ??
        (e.key === "ArrowDown" ? "select_next" : e.key === "ArrowUp" ? "select_prev" : undefined);
      if (!action) return;
      if (!snap) return;
      const idx = snap.nodes.findIndex((n) => n.id === shown?.id);
      switch (action) {
        case "edit_sop":
          e.preventDefault();
          void openEditor();
          break;
        case "help":
          e.preventDefault();
          setOverlay("help");
          break;
        case "node_help":
          e.preventDefault();
          if (!bindingMode) setHelpView((v) => !v);
          break;
        case "select_next":
          e.preventDefault();
          setSelected(snap.nodes[Math.min(idx + 1, snap.nodes.length - 1)].id);
          break;
        case "select_prev":
          e.preventDefault();
          setSelected(snap.nodes[Math.max(idx - 1, 0)].id);
          break;
        case "fill_prompt":
          // 空格：把选中节点的 Prompt 填进 Codex，人在 Codex 里改完再回车。
          e.preventDefault();
          if (shown && shown.type !== "human") void fillPrompt();
          break;
        case "submit_prompt":
          e.preventDefault();
          void submitPrompt();
          break;
        case "approve":
          if (canDecide && shown?.status === "waiting_human") void decide("approve");
          break;
        case "reject":
          if (canDecide && shown?.status === "waiting_human") setOverlay("reject");
          break;
        case "modify":
          if (canDecide && shown?.status === "waiting_human") void openSideContext();
          break;
        case "pin":
          setPinned((v) => !v);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    snap,
    shown,
    canDecide,
    decide,
    overlay,
    pop,
    bindingMode,
    helpView,
    bindConflict,
    shortcuts,
    openEditor,
    fillPrompt,
    submitPrompt,
    openSideContext,
  ]);

  // 空态（无运行）也要能新建/编辑 SOP，所以浮层在这里统一渲染。
  const editorOverlay =
    overlay === "editor" && sopDoc ? (
      <EditorOverlay
        doc={sopDoc}
        creating={creatingSop}
        agent={bindAgent}
        onChange={setSopDoc}
        index={editIdx}
        onIndex={setEditIdx}
        onSave={saveEditor}
        onClose={() => setOverlay("none")}
      />
    ) : null;

  if (!booted) {
    return <div className="app" />;
  }

  if (!snap || bindingMode) {
    const hasRun = !!snap;
    return (
      <div className="app" onMouseDownCapture={claimPanelFocus}>
        <Titlebar
          runLabel={hasRun ? snap.sop.title : "未选择 SOP"}
          pending={hasRun ? pendingCount : 0}
          pinned={pinned}
          onPin={() => setPinned((v) => !v)}
          onReload={() => void reloadAll()}
          onPop={() => setPop(pop === "more" ? "none" : "more")}
          onRuns={hasRun ? () => setPop(pop === "runs" ? "none" : "runs") : null}
        />
        <EmptyState
          agent={bindAgent}
          onAgent={(value) => {
            setBindAgent(value);
            setBindSessionId("");
          }}
          sessions={agentSessions}
          sessionId={bindSessionId}
          onSession={pickBindSession}
          sops={sops}
          bindSop={bindSop}
          onBindSop={setBindSop}
          onCreateTask={() => void createTask()}
          onCreateSop={openNewSop}
          onBindStart={() => void bindAndStart()}
          onCancel={hasRun ? () => setBindingMode(false) : null}
        />
        <Statusbar hints={<span>⌥⌘S 呼出 / 收起</span>} connected={false} />
        {pop === "more" && (
          <MoreMenu
            onCreateSop={openNewSop}
            onEditSop={sops.length > 0 ? openEditor : null}
            onHelp={() => void invoke<ShortcutMap>("get_shortcuts").then(setShortcuts).catch(() => {}).finally(() => setOverlay("help"))}
            onStateDir={null}
          />
        )}
        {overlay === "help" && (
          <HelpOverlay
            shortcuts={shortcuts}
            onChange={setShortcuts}
            onClose={() => setOverlay("none")}
          />
        )}
        {bindConflict && (
          <BindConflictOverlay
            sessionTitle={bindConflict.sessionTitle}
            sopTitle={bindConflict.run.sop.title}
            runId={bindConflict.run.run_id}
            onRun={() => void runConflictRun()}
            onUnbind={() => void unbindConflictRun()}
            onCancel={() => setBindConflict(null)}
          />
        )}
        {editorOverlay}
        {toast && <div className="toast">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="app" onMouseDownCapture={claimPanelFocus}>
      <Titlebar
        runLabel={snap.sop.title}
        pending={pendingCount}
        pinned={pinned}
        onPin={() => setPinned((v) => !v)}
        onReload={() => void reloadAll()}
        onPop={() => setPop(pop === "more" ? "none" : "more")}
        onRuns={() => setPop(pop === "runs" ? "none" : "runs")}
      />

      <SessionBar
        bound={snap.bound_session}
        locked={snap.session_locked}
        options={sessionOptions}
        activeSession={snap.active_session}
        activeTitle={sessionOptions.find((s) => s.id === snap.active_session)?.title}
        onChange={(sessionId, force) => void bindSession(sessionId, force)}
        onNew={() => setBindingMode(true)}
        onUnbind={() => void bindSession("", false)}
      />

      {helpView && shown ? (
        <NodeParams
          node={shown}
          help={skillHelp}
          loading={skillLoading}
          onClose={() => setHelpView(false)}
        />
      ) : (
        <NodeRail nodes={snap.nodes} shownId={shown?.id} onSelect={setSelected} />
      )}

      {shown && (
        <NodeDetail
          node={shown}
          onFill={() => void fillPrompt()}
          onCopy={copyPrompt}
        />
      )}

      <DecisionBar
        node={shown}
        canDecide={canDecide}
        onDecide={(action) => void decide(action)}
        onModify={() => void openSideContext()}
        onReject={() => setOverlay("reject")}
        onComplete={completeManually}
        onRestart={() => void restartNode()}
        onJump={() => void jumpNode()}
      />

      <Statusbar
        hints={
          shown?.status === "waiting_human" ? (
            <>
              <span>
                <span className="kbd">S</span> 通过
              </span>
              <span>
                <span className="kbd">X</span> 修改
              </span>
              <span>
                <span className="kbd">Z</span> 打回
              </span>
            </>
          ) : shown?.status === "blocked" ? (
            <span>允许一次只放行本次调用</span>
          ) : (
            <>
              <span>
                <span className="kbd">空格</span> 填入
              </span>
              <span>
                <span className="kbd">↵</span> 执行
              </span>
            </>
          )
        }
        connected
      />

      {pop === "runs" && (
        <RunsPop
          sops={sops}
          brokenSops={brokenSops}
          runs={runs}
          onLoadRun={(runId) => void loadRun(runId)}
          onStartRun={(name) => void startRun(name)}
        />
      )}

      {pop === "more" && (
        <MoreMenu
          onCreateSop={openNewSop}
          onEditSop={openEditor}
          onHelp={() => void invoke<ShortcutMap>("get_shortcuts").then(setShortcuts).catch(() => {}).finally(() => setOverlay("help"))}
          onStateDir={() => void invoke("open_state_dir")}
        />
      )}

      {overlay === "help" && (
        <HelpOverlay
          shortcuts={shortcuts}
          onChange={setShortcuts}
          onClose={() => setOverlay("none")}
        />
      )}

      {overlay === "reject" && (
        <RejectOverlay
          title={shown?.title ?? ""}
          note={rejectNote}
          agent={shown?.agent ?? bindAgent}
          onChange={setRejectNote}
          onCancel={() => setOverlay("none")}
          onSubmit={() => void decide("reject", rejectNote)}
        />
      )}

      {editorOverlay}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
