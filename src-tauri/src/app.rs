//! Tauri 外壳：无边框悬浮面板、全局快捷键、托盘与 HTTP 服务生命周期。

use crate::server::{self, AppState};
use agentsop_core::{DecisionAction, Evidence, Kernel, Paths, SessionMeta, Snapshot};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow, WindowEvent,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const PANEL_WIDTH: f64 = 180.0;
const PANEL_HEIGHT: f64 = 560.0;
const RIGHT_MARGIN: f64 = 24.0;
const SNAPSHOT_EVENT: &str = "agentsop://snapshot";

// NSPanel 类定义：非激活面板，可成为 key window（面板里有输入框）。
#[cfg(target_os = "macos")]
tauri_nspanel::tauri_panel! {
    panel!(AgentsopPanel {
        config: {
            can_become_key_window: true,
            is_floating_panel: true
        }
    })
}

#[derive(Clone)]
struct PanelState {
    kernel: Arc<Mutex<Kernel>>,
    events: tokio::sync::broadcast::Sender<Snapshot>,
}

pub fn run() {
    let paths = Paths::default_handle();
    let kernel = match Kernel::boot(paths.clone()) {
        Ok(k) => Arc::new(Mutex::new(k)),
        Err(err) => {
            eprintln!("AgentSOP 启动失败：{}", err);
            std::process::exit(1);
        }
    };

    let token = kernel
        .lock()
        .expect("kernel")
        .paths()
        .ensure_token()
        .unwrap_or_default();

    let app_state = AppState::new(kernel.clone(), token.clone());
    let events = app_state.events.clone();
    let panel_state = PanelState {
        kernel: kernel.clone(),
        events,
    };

    // HTTP 服务独立线程 + 独立 runtime：与 UI 生命周期解耦，但由本进程托管。
    {
        let state = app_state.clone();
        let kernel_ref = kernel.clone();
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("runtime");
            rt.block_on(async move {
                if let Err(err) = server::serve(state, kernel_ref).await {
                    eprintln!("AgentSOP HTTP 服务异常：{}", err);
                }
            });
        });
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_panel(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    // 规范化后比较：Display 形如 "shift+control+alt+super+KeyS"，
                    // 与用户存储串（"Alt+Super+KeyS"）的大小写/修饰键顺序可能不同。
                    let canon = |combo: &str| -> String {
                        let mut parts: Vec<String> =
                            combo.split('+').map(|p| p.trim().to_lowercase()).collect();
                        parts.sort();
                        parts.join("+")
                    };
                    let pressed = canon(&shortcut.to_string());
                    let action = SHORTCUTS
                        .read()
                        .expect("shortcuts lock")
                        .as_ref()
                        .and_then(|m| {
                            m.iter()
                                .find(|(_, combo)| canon(combo) == pressed)
                                .map(|(name, _)| name.clone())
                        });
                    match action.as_deref() {
                        Some("toggle_panel") => toggle_panel(app),
                        Some("focus_panel") => show_panel(app),
                        _ => {}
                    }
                })
                .build(),
        )
        .manage(panel_state);

    // NSPanel 只在 macOS 上有意义。
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());

    builder
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            build_tray(app.handle())?;

            // 把 Tauri 窗口转成 NSPanel：非激活面板能浮在全屏 Space 上，
            // 普通 NSWindow 做不到（orderOut 后回不去）。
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("panel") {
                style_panel(&window);
                place_panel(&window);
                convert_to_panel(&window);
            }

            // 只注册全局键（呼出、聚焦）。面板内键位（空格/J/K…）绝不能注册成
            // 全局快捷键——系统级注册会被 macOS 吞掉按键，任何应用都打不出空格。
            let shortcuts = load_shortcuts();
            for (action, combo) in &shortcuts {
                if !is_global_action(action) {
                    continue;
                }
                if let Err(e) = app.global_shortcut().register(combo.as_str()) {
                    debug_nslog(&format!("register {action} {combo} failed: {e}"));
                }
            }
            *SHORTCUTS.write().expect("shortcuts lock") = Some(shortcuts);

            spawn_snapshot_bridge(app.handle().clone());
            spawn_stale_sweeper(app.handle().clone());

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                set_panel_present(window.app_handle(), false);
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            snapshot,
            decide,
            complete_node,
            restart_node,
            jump_node,
            start_run,
            bind_session,
            delete_run,
            list_agent_sessions,
            list_skills,
            skill_help,
            open_agent_task,
            fill_prompt,
            submit_prompt,
            open_side_context,
            save_sop,
            save_sop_json,
            get_sop,
            delete_sop,
            list_sops,
            context_markdown,
            hide_panel,
            focus_panel,
            get_shortcuts,
            set_shortcut,
            open_state_dir,
            reveal_terminal,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AgentSOP");
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开面板  ⌥⌘S", true, None::<&str>)?;
    let state = MenuItem::with_id(app, "state", "打开状态目录", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 AgentSOP", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&open, &state, &PredefinedMenuItem::separator(app)?, &quit],
    )?;

    let mut builder = TrayIconBuilder::with_id("agentsop")
        .tooltip("AgentSOP")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_panel(app),
            "state" => {
                let _ = std::process::Command::new("open")
                    .arg(Paths::default_root())
                    .spawn();
            }
            "quit" => app.exit(0),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn style_panel(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{NSVisualEffectMaterial, NSVisualEffectState, apply_vibrancy};
        let _ = apply_vibrancy(
            window,
            NSVisualEffectMaterial::HudWindow,
            Some(NSVisualEffectState::Active),
            Some(12.0),
        );
    }
    let _ = window.set_always_on_top(true);
    let _ = window.set_visible_on_all_workspaces(true);
}

/// 把 Tauri 窗口转成 NSPanel（非激活面板）：浮在全屏 Space 上的唯一可靠路径。
/// 参照 tauri-nspanel 的 fullscreen 示例。
#[cfg(target_os = "macos")]
fn convert_to_panel(window: &WebviewWindow) {
    use tauri_nspanel::{CollectionBehavior, PanelLevel, StyleMask, WebviewWindowExt};
    let panel = match window.to_panel::<AgentsopPanel>() {
        Ok(panel) => panel,
        Err(err) => {
            debug_nslog(&format!("to_panel failed: {err:?}"));
            return;
        }
    };
    panel.set_level(PanelLevel::Floating.value());
    // nonactivating_panel：出现时不把别的 App 挤下全屏。
    let _ = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into());
    // 进全屏 Space + 跟随所有 Space。
    panel.set_collection_behavior(
        CollectionBehavior::new()
            .full_screen_auxiliary()
            .can_join_all_spaces()
            .into(),
    );
    PANEL_SHOWN.store(false, std::sync::atomic::Ordering::Relaxed);
    debug_nslog("converted to panel");
}

/// 面板是否处于「展示」状态（tauri 的 is_visible 在转 panel 后不再可靠）。
static PANEL_SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn panel_present() -> bool {
    PANEL_SHOWN.load(std::sync::atomic::Ordering::Relaxed)
}

fn set_panel_present(app: &AppHandle, present: bool) {
    PANEL_SHOWN.store(present, std::sync::atomic::Ordering::Relaxed);
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        match app.get_webview_panel("panel") {
            Ok(panel) => {
                if present {
                    // 不能用 show_and_make_key：它会把 first responder 强制设成
                    // contentView（容器），把 WebKit 的 WKContentView 挤出响应链，
                    // 之后面板内按键全部失灵。
                    panel.show();
                    // 自动聚焦：激活本应用 + 等激活完成后再把焦点交给 WKContentView。
                    // set_focus 是异步的（主线程排队 makeKeyAndOrderFront + activate），
                    // 同步设置 first responder 会被它随后的调用覆盖。
                    if let Some(window) = app.get_webview_window("panel") {
                        let _ = window.set_focus();
                        focus_webview_deferred(&window);
                    }
                } else {
                    panel.hide();
                }
            }
            Err(err) => {
                // 还没转成 panel（理论上不会走到），退回普通窗口显隐。
                debug_nslog(&format!("get_webview_panel failed: {err:?}"));
                if let Some(window) = app.get_webview_window("panel") {
                    if present {
                        let _ = window.show();
                    } else {
                        let _ = window.hide();
                    }
                }
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(window) = app.get_webview_window("panel") {
        if present {
            let _ = window.show();
        } else {
            let _ = window.hide();
        }
    }
    debug_nslog(&format!("set_panel_present={}", present));
}

/// 延迟把焦点交给 WKContentView：App 激活是异步的，激活过程中 AppKit 会重置
/// first responder。同步设置会被覆盖，导致「按了聚焦但面板内按键仍无反应」。
#[cfg(target_os = "macos")]
fn focus_webview_deferred(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        // 多段重试：从全屏 App 切回来的激活更慢；已在正确位置时设置是幂等的。
        for delay in [80u64, 180, 360] {
            std::thread::sleep(std::time::Duration::from_millis(delay));
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                // 期间面板可能已被隐藏，别把焦点抢回来。
                if !panel_present() {
                    return;
                }
                if let Some(window) = handle.get_webview_window("panel") {
                    focus_webview(&window);
                }
            });
        }
    });
}

/// 把键盘焦点交给真正处理按键的视图（呼出 / ⌘F 后不用再点一下）。
/// ns_view() 返回的是窗口 contentView（容器）；而 WebKit 里真正接收键盘事件的
/// 是 WKContentView（WKWebView 的子视图）。把 first responder 设成 WKWebView
/// 会把 WKContentView 挤出响应链，面板内按键全部失灵——这正是「按一次聚焦后
/// 非全局快捷键失效」的原因。
#[cfg(target_os = "macos")]
fn focus_webview(window: &WebviewWindow) {
    use std::ptr::NonNull;
    use tauri_nspanel::objc2::msg_send;
    use tauri_nspanel::objc2::runtime::AnyObject;
    use tauri_nspanel::objc2_app_kit::NSWindow;
    let Ok(win_ptr) = window.ns_window() else {
        return;
    };
    let Some(win_nn) = NonNull::new(win_ptr) else {
        return;
    };
    let ns_window: &NSWindow = unsafe { win_nn.cast().as_ref() };
    let Ok(content_ptr) = window.ns_view() else {
        return;
    };
    if content_ptr.is_null() {
        return;
    }
    unsafe {
        // 已经在 WKContentView 就不要重复设置，避免打断正在进行的输入/输入法状态。
        let current: *mut AnyObject = msg_send![ns_window, firstResponder];
        if !current.is_null() && class_name(current).contains("WKContentView") {
            return;
        }
        let content = content_ptr as *mut AnyObject;
        let target =
            find_view(content, "WKContentView").or_else(|| find_view(content, "WKWebView"));
        if let Some(view) = target {
            let _: () = msg_send![ns_window, makeFirstResponder: view];
        }
    }
}

#[cfg(target_os = "macos")]
fn class_name(view: *mut tauri_nspanel::objc2::runtime::AnyObject) -> String {
    use std::ffi::CStr;
    use tauri_nspanel::objc2::ffi::object_getClassName;
    unsafe {
        if view.is_null() {
            return String::new();
        }
        CStr::from_ptr(object_getClassName(view.cast_const()))
            .to_string_lossy()
            .into_owned()
    }
}

/// 从 view 往下递归找类名包含 needle 的子视图（深度优先）。
#[cfg(target_os = "macos")]
unsafe fn find_view(
    view: *mut tauri_nspanel::objc2::runtime::AnyObject,
    needle: &str,
) -> Option<*mut tauri_nspanel::objc2::runtime::AnyObject> {
    use tauri_nspanel::objc2::msg_send;
    use tauri_nspanel::objc2::runtime::AnyObject;
    unsafe {
        if view.is_null() {
            return None;
        }
        if class_name(view).contains(needle) {
            return Some(view);
        }
        let obj: &AnyObject = &*view;
        let subviews: *mut AnyObject = msg_send![obj, subviews];
        if subviews.is_null() {
            return None;
        }
        let arr: &AnyObject = &*subviews;
        let count: usize = msg_send![arr, count];
        for i in 0..count {
            let sub: *mut AnyObject = msg_send![arr, objectAtIndex: i];
            if let Some(found) = find_view(sub, needle) {
                return Some(found);
            }
        }
        None
    }
}

fn toggle_panel(app: &AppHandle) {
    if panel_present() {
        set_panel_present(app, false);
    } else {
        show_panel(app);
    }
}

fn show_panel(app: &AppHandle) {
    set_panel_present(app, true);
}

/// 排查用的轻量日志（毫秒时间戳），写到状态目录 nsdebug.log。
fn debug_nslog(msg: &str) {
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let path = agentsop_core::store::Paths::default_handle()
        .log_path()
        .with_file_name("nsdebug.log");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(f, "{}.{:03} {}", ms, ms % 1000, msg);
    }
}

/// right center：右边距 24PX，垂直居中。
fn place_panel(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let width = PANEL_WIDTH * scale;
    let height = PANEL_HEIGHT * scale;
    let x = pos.x as f64 + size.width as f64 - width - RIGHT_MARGIN * scale;
    let y = pos.y as f64 + (size.height as f64 - height) / 2.0;
    let _ = window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32));
}

/// 把内核变更（HTTP / IPC 任一来源）推给前端。
fn spawn_snapshot_bridge(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<PanelState>();
        let mut rx = state.events.subscribe();
        while let Ok(snap) = rx.recv().await {
            let _ = app.emit(SNAPSHOT_EVENT, snap);
        }
    });
}

/// 每 60s 把超时节点标记为 stale（默认 30 分钟未更新）。
fn spawn_stale_sweeper(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            let state = app.state::<PanelState>();
            let changed = {
                let mut kernel = state.kernel.lock().expect("kernel");
                kernel.sweep_stale(30).unwrap_or_default()
            };
            for snap in changed {
                let _ = app.emit(SNAPSHOT_EVENT, snap);
            }
        }
    });
}

// ---------------------------------------------------------------- IPC

fn err_str(err: agentsop_core::AppError) -> String {
    serde_json::to_string(&err.to_json()).unwrap_or(err.message)
}

#[tauri::command]
fn bootstrap(state: tauri::State<'_, PanelState>) -> Result<Value, String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    let runs = kernel.all_snapshots();
    // 被中止的运行不再占用面板：回到空态，方便直接绑定下一条 SOP。
    let current = runs
        .iter()
        .find(|r| r.run_status != agentsop_core::RunStatus::Aborted)
        .cloned();
    let mut sops = Vec::new();
    let mut broken_sops = Vec::new();
    for name in kernel.paths().list_sops() {
        match kernel.paths().load_sop(&name) {
            Ok(sop) => sops.push(json!({
                // 以文件名作为 SOP 的唯一标识，避免 YAML 里改名后找不到文件。
                "name": name,
                "title": sop.display_title(),
                "version": sop.version,
                "nodes": sop.nodes.len(),
            })),
            // 加载失败不再静默丢弃：面板要能看到「哪个文件、为什么读不到」。
            Err(err) => broken_sops.push(json!({
                "name": name,
                "error": err.message,
            })),
        }
    }
    Ok(json!({
        "version": env!("CARGO_PKG_VERSION"),
        "port": kernel.paths().port(),
        "run": current,
        "runs": runs,
        "sops": sops,
        "broken_sops": broken_sops,
    }))
}

#[tauri::command]
fn snapshot(
    state: tauri::State<'_, PanelState>,
    run_id: Option<String>,
) -> Result<Option<Snapshot>, String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    let id = run_id.or_else(|| kernel.active_run_id());
    match id {
        Some(id) => kernel.snapshot(&id).map(Some).map_err(err_str),
        None => Ok(None),
    }
}

#[tauri::command]
fn decide(
    app: AppHandle,
    state: tauri::State<'_, PanelState>,
    run_id: String,
    node_id: String,
    action: DecisionAction,
    note: Option<String>,
) -> Result<Snapshot, String> {
    let snap = {
        let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
        kernel
            .decide(&run_id, &node_id, action, note.as_deref().unwrap_or(""))
            .map_err(err_str)?
    };
    let _ = app.emit(SNAPSHOT_EVENT, &snap);
    Ok(snap)
}

/// 解除会话绑定并销毁运行：直接删掉 `~/.agentsop/runs/<run_id>` 目录。
#[tauri::command]
fn delete_run(state: tauri::State<'_, PanelState>, run_id: String) -> Result<(), String> {
    let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    kernel.delete_run(&run_id).map_err(err_str)
}

/// 重启已完成的节点：改完并通过后，继续后续流程（已完成的后续节点不重跑）。
#[tauri::command]
fn restart_node(
    app: AppHandle,
    state: tauri::State<'_, PanelState>,
    run_id: String,
    node_id: String,
) -> Result<Snapshot, String> {
    let snap = {
        let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
        kernel.restart_node(&run_id, &node_id).map_err(err_str)?
    };
    let _ = app.emit(SNAPSHOT_EVENT, &snap);
    Ok(snap)
}

/// 乱序推进：把运行切到未开始的节点直接做，原当前节点回到 pending（证据保留）。
#[tauri::command]
fn jump_node(
    app: AppHandle,
    state: tauri::State<'_, PanelState>,
    run_id: String,
    node_id: String,
) -> Result<Snapshot, String> {
    let snap = {
        let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
        kernel.jump_node(&run_id, &node_id).map_err(err_str)?
    };
    let _ = app.emit(SNAPSHOT_EVENT, &snap);
    Ok(snap)
}

#[tauri::command]
fn complete_node(
    app: AppHandle,
    state: tauri::State<'_, PanelState>,
    run_id: String,
    node_id: String,
    evidence: Option<Vec<Evidence>>,
) -> Result<Snapshot, String> {
    let snap = {
        let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
        kernel
            .complete_node(&run_id, &node_id, evidence.unwrap_or_default())
            .map_err(err_str)?
    };
    let _ = app.emit(SNAPSHOT_EVENT, &snap);
    Ok(snap)
}

#[tauri::command]
fn start_run(
    app: AppHandle,
    state: tauri::State<'_, PanelState>,
    sop: String,
    repo: String,
    vars: Option<std::collections::BTreeMap<String, String>>,
    agent: Option<String>,
    session_id: Option<String>,
) -> Result<Snapshot, String> {
    let snap = {
        let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
        kernel
            .start_run_bound(
                &sop,
                &repo,
                vars.unwrap_or_default(),
                agent.as_deref(),
                session_id.as_deref(),
            )
            .map_err(err_str)?
    };
    let _ = app.emit(SNAPSHOT_EVENT, &snap);
    Ok(snap)
}

/// 空态里选 Agent 后列出可绑定的会话：本地能扫到的（Codex/Claude）+ hook 见过的。
#[tauri::command]
fn list_agent_sessions(
    state: tauri::State<'_, PanelState>,
    agent: String,
) -> Result<Vec<SessionMeta>, String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    Ok(agentsop_core::sessions::list(
        &agent,
        kernel.session_registry(),
    ))
}

/// 编辑器里默认 Prompt 的 `/` 补全：列出该 Agent 本机安装的 skill。
#[tauri::command]
fn list_skills(agent: Option<String>) -> Vec<agentsop_core::skills::SkillMeta> {
    agentsop_core::skills::list(agent.as_deref())
}

/// 节点 Prompt 引用 `/skill` 的参数说明：解析对应 SKILL.md 的参数约定表（⌘D 面板用）。
#[tauri::command]
fn skill_help(prompt: String, agent: Option<String>) -> Option<agentsop_core::skills::SkillHelp> {
    agentsop_core::skills::help_for_prompt(&prompt, agent.as_deref())
}

/// 空态里「新建会话」：只唤起 Agent，让用户在里面开一个新任务。
#[tauri::command]
fn open_agent_task(agent: String) -> Result<(), String> {
    launch_agent(&agent, "~");
    Ok(())
}

#[tauri::command]
fn bind_session(
    app: AppHandle,
    state: tauri::State<'_, PanelState>,
    run_id: String,
    session_id: String,
    // 面板「改绑到当前活跃会话」时传 true：人明确的动作，覆盖已锁定的绑定。
    force: Option<bool>,
) -> Result<Snapshot, String> {
    let snap = {
        let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
        kernel
            .bind_session(&run_id, &session_id, force.unwrap_or(false))
            .map_err(err_str)?
    };
    let _ = app.emit(SNAPSHOT_EVENT, &snap);
    Ok(snap)
}

/// 「+」：面板回到初始绑定界面（由前端切换视图），后端只保留唤起 Agent 的能力。
/// 尽力打开对应 Agent 的新会话；做不到就静默失败，由“新运行等接入”兜底。
fn launch_agent(agent: &str, repo: &str) {
    match agent {
        "trae" | "trae-cn" => {
            let _ = std::process::Command::new("open")
                .args(["-a", "Trae CN"])
                .spawn();
        }
        // Codex 用桌面版（Codex 界面）：CLI 只在终端里跑，不符合“在 Codex 里执行”。
        "codex" if !activate_app(CODEX_BUNDLE) => {
            let _ = launch_terminal(repo, "codex");
        }
        "claude-code" | "claude" if !activate_app(CLAUDE_BUNDLE) => {
            let _ = launch_terminal(repo, "claude");
        }
        _ => {}
    }
}

/// 桌面向 Agent 的 Bundle ID；`open -b` 会把已在运行的 App 拉到前台。
const CODEX_BUNDLE: &str = "com.openai.codex";
const CLAUDE_BUNDLE: &str = "com.anthropic.claudefordesktop";

/// 全部可绑定动作与默认键位。全局键在 Rust 侧注册（系统级生效），
/// 面板内键位由前端 keydown 匹配；两者都持久化到 shortcuts.json。
const DEFAULT_SHORTCUTS: &[(&str, &str)] = &[
    ("toggle_panel", "Alt+Super+KeyS"), // ⌥⌘S
    ("focus_panel", "Super+KeyF"),      // ⌘F
    ("select_next", "KeyJ"),            // J：下一个节点
    ("select_prev", "KeyK"),            // K：上一个节点
    ("fill_prompt", "Space"),           // 空格：填入 Prompt
    ("submit_prompt", "Enter"),         // 回车：发送执行
    ("approve", "KeyS"),                // S：通过
    ("modify", "KeyX"),                 // X：开侧会话修改
    ("reject", "KeyZ"),                 // Z：打回
    ("edit_sop", "Super+KeyK"),         // ⌘K：编辑 SOP
    ("pin", "KeyP"),                    // P：固定面板
    ("node_help", "Super+KeyD"),        // ⌘D：查看节点 Skill 参数
    ("help", "Shift+Slash"),            // ?：快捷键说明
];

fn default_shortcuts() -> std::collections::HashMap<String, String> {
    DEFAULT_SHORTCUTS
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn is_global_action(action: &str) -> bool {
    action == "toggle_panel" || action == "focus_panel"
}

/// 全局快捷键表（action → tauri 快捷键串），setup 时从 shortcuts.json 加载。
static SHORTCUTS: std::sync::RwLock<Option<std::collections::HashMap<String, String>>> =
    std::sync::RwLock::new(None);

/// 当前某个 action 的绑定串；没加载到时回退默认值。
fn current_shortcut(action: &str) -> String {
    SHORTCUTS
        .read()
        .expect("shortcuts lock")
        .as_ref()
        .and_then(|m| m.get(action).cloned())
        .unwrap_or_else(|| default_shortcuts().get(action).cloned().unwrap_or_default())
}

fn shortcuts_path() -> std::path::PathBuf {
    agentsop_core::store::Paths::default_handle()
        .root()
        .join("shortcuts.json")
}

fn load_shortcuts() -> std::collections::HashMap<String, String> {
    let mut map = default_shortcuts();
    if let Ok(raw) = std::fs::read_to_string(shortcuts_path())
        && let Ok(serde_json::Value::Object(obj)) = serde_json::from_str::<serde_json::Value>(&raw)
    {
        for (key, value) in obj {
            if let Some(combo) = value.as_str()
                && map.contains_key(&key)
            {
                map.insert(key, combo.to_string());
            }
        }
    }
    map
}

fn save_shortcuts(map: &std::collections::HashMap<String, String>) -> Result<(), String> {
    let json = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    std::fs::write(shortcuts_path(), json).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_shortcuts() -> std::collections::HashMap<String, String> {
    load_shortcuts()
}

/// 用户在快捷键说明里改绑：校验格式与冲突 → 全局键先注册新的再退旧的 → 落盘。
/// 任一步失败都保持原绑定不动。
#[tauri::command]
fn set_shortcut(
    app: AppHandle,
    action: String,
    shortcut: String,
) -> Result<std::collections::HashMap<String, String>, String> {
    if !default_shortcuts().contains_key(&action) {
        return Err(format!("未知的快捷键动作：{}", action));
    }
    use std::str::FromStr;
    tauri_plugin_global_shortcut::Shortcut::from_str(&shortcut)
        .map_err(|e| format!("无法识别的按键组合「{}」：{}", shortcut, e))?;
    let mut map = load_shortcuts();
    // 按键不能和别的动作撞车（自己改回自己除外）。
    if let Some((owner, _)) = map
        .iter()
        .find(|(k, v)| v.as_str() == shortcut && k.as_str() != action)
    {
        return Err(format!("「{}」已经被「{}」占用了", shortcut, owner));
    }
    let old = map.get(&action).cloned().unwrap_or_default();
    if old != shortcut && is_global_action(&action) {
        app.global_shortcut()
            .register(shortcut.as_str())
            .map_err(|e| format!("注册失败（可能被其它应用占用）：{}", e))?;
        if !old.is_empty() {
            let _ = app.global_shortcut().unregister(old.as_str());
        }
    }
    map.insert(action, shortcut);
    save_shortcuts(&map)?;
    *SHORTCUTS.write().expect("shortcuts lock") = Some(map.clone());
    Ok(map)
}

fn activate_app(bundle: &str) -> bool {
    std::process::Command::new("open")
        .args(["-b", bundle])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// 激活 Agent App 并等它真正成为前台（轮询确认，最多 1.5s）再发按键。
/// `open -b` 返回成功不代表激活已完成：过早发出的 ⌘V 会落进当时的前台
/// （很可能是本面板），表现为「提示已填入但实际没填进去」。
fn activate_and_send(bundle: &str, key_action: &str) -> bool {
    let script = format!(
        r#"tell application "System Events"
  set agentProc to first application process whose bundle identifier is "{bundle}"
  set frontmost of agentProc to true
  repeat 15 times
    if frontmost of agentProc then exit repeat
    delay 0.1
  end repeat
  {key_action}
end tell"#,
    );
    run_osascript(&script)
}

fn run_osascript(script: &str) -> bool {
    std::process::Command::new("osascript")
        .args(["-e", script])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

fn copy_to_clipboard(text: &str) -> bool {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let Ok(mut child) = Command::new("pbcopy").stdin(Stdio::piped()).spawn() else {
        return false;
    };
    if let Some(stdin) = child.stdin.as_mut()
        && stdin.write_all(text.as_bytes()).is_err()
    {
        return false;
    }
    child.wait().map(|s| s.success()).unwrap_or(false)
}

/// 把节点 Prompt 填进 Agent 输入框：剪贴板 → 激活 App → ⌘V。
/// 返回 false 表示没粘进去（通常是没给 AgentSOP 开「辅助功能」），内容已留在剪贴板里。
#[tauri::command]
async fn fill_prompt(text: String, agent: Option<String>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !copy_to_clipboard(&text) {
            return Err("写剪贴板失败".to_string());
        }
        let bundle = bundle_for(agent.as_deref());
        if bundle.is_empty() {
            // 不知道目标 App，只能贴给当前前台。
            return Ok(run_osascript(
                "tell application \"System Events\" to keystroke \"v\" using command down",
            ));
        }
        Ok(activate_and_send(
            bundle,
            "keystroke \"v\" using command down",
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 在 Agent 输入框里按下回车，送出已经填好的 Prompt。
/// 先激活 Agent，避免焦点还在 AgentSOP 时把回车打给自己。
#[tauri::command]
async fn submit_prompt(agent: Option<String>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bundle = bundle_for(agent.as_deref());
        if bundle.is_empty() {
            return run_osascript("tell application \"System Events\" to key code 36");
        }
        activate_and_send(bundle, "key code 36")
    })
    .await
    .map_err(|e| e.to_string())
}

/// 「修改」：在 Codex 里开一个侧会话（Side chat，继承当前对话上下文），
/// 把等确认节点的上下文填进去，人可以在侧会话里处理完再回来决定。
/// 其它 Agent 没有稳定的侧会话入口，只把上下文放进剪贴板。
#[tauri::command]
async fn open_side_context(
    app: tauri::AppHandle,
    text: String,
    agent: Option<String>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !copy_to_clipboard(&text) {
            return Err("写剪贴板失败".to_string());
        }
        let bundle = bundle_for(agent.as_deref());
        if bundle.is_empty() || bundle != CODEX_BUNDLE {
            return Ok(false);
        }
        // 呼出热键（用户可改绑）同时是 Codex 的「Open side chat」，先让出再按。
        let toggle_combo = current_shortcut("toggle_panel");
        let _ = app.global_shortcut().unregister(toggle_combo.as_str());
        // 激活并等 Codex 真正到前台，再按 ⌘⌥S 打开侧会话。
        let opened = activate_and_send(bundle, "keystroke \"s\" using {command down, option down}");
        std::thread::sleep(std::time::Duration::from_millis(420));
        let pasted = opened
            && run_osascript(
                "tell application \"System Events\" to keystroke \"v\" using command down",
            );
        std::thread::sleep(std::time::Duration::from_millis(200));
        let _ = app.global_shortcut().register(toggle_combo.as_str());
        Ok(pasted)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn bundle_for(agent: Option<&str>) -> &'static str {
    match agent {
        Some("codex") => CODEX_BUNDLE,
        Some("claude-code") | Some("claude") => CLAUDE_BUNDLE,
        _ => "",
    }
}

fn launch_terminal(repo: &str, command: &str) -> bool {
    let escaped = repo.replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!(
        "tell application \"Terminal\" to do script \"cd {} && {}\"",
        escaped, command
    );
    std::process::Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

#[tauri::command]
fn save_sop(
    state: tauri::State<'_, PanelState>,
    name: String,
    yaml: String,
) -> Result<Value, String> {
    let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    kernel.paths().save_sop(&name, &yaml).map_err(err_str)?;
    let runs = kernel.reload_sop(&name, &name).map_err(err_str)?;
    Ok(json!({ "ok": true, "runs": runs }))
}

#[tauri::command]
fn get_sop(state: tauri::State<'_, PanelState>, name: String) -> Result<Value, String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    let yaml = kernel.paths().read_sop_yaml(&name).map_err(err_str)?;
    let sop = kernel.paths().load_sop(&name).map_err(err_str)?;
    Ok(json!({ "name": sop.sop, "title": sop.display_title(), "yaml": yaml, "sop": sop }))
}

#[tauri::command]
fn save_sop_json(
    state: tauri::State<'_, PanelState>,
    name: String,
    sop: Value,
    prev: Option<String>,
) -> Result<Value, String> {
    let parsed: agentsop_core::model::Sop =
        serde_json::from_value(sop).map_err(|e| format!("字段不完整：{}", e))?;
    agentsop_core::sop::validate(&parsed).map_err(err_str)?;
    let yaml = serde_yaml::to_string(&parsed).map_err(|e| e.to_string())?;
    let mut kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    kernel.paths().save_sop(&name, &yaml).map_err(err_str)?;
    // 改名时运行里记的还是旧名，两个名字都要匹配。
    let from = prev
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| name.clone());
    let runs = kernel.reload_sop(&from, &name).map_err(err_str)?;
    Ok(json!({ "ok": true, "yaml": yaml, "runs": runs }))
}

/// 编辑器里重命名 SOP 后删掉旧文件，避免留下重复条目。
#[tauri::command]
fn delete_sop(state: tauri::State<'_, PanelState>, name: String) -> Result<(), String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    kernel.paths().delete_sop(&name).map_err(err_str)
}

#[tauri::command]
fn list_sops(state: tauri::State<'_, PanelState>) -> Result<Value, String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    let sops: Vec<String> = kernel.paths().list_sops();
    Ok(json!({ "sops": sops }))
}

#[tauri::command]
fn context_markdown(state: tauri::State<'_, PanelState>, run_id: String) -> Result<String, String> {
    let kernel = state.kernel.lock().map_err(|e| e.to_string())?;
    kernel.context_md(&run_id).map_err(err_str)
}

#[tauri::command]
fn hide_panel(app: AppHandle) {
    set_panel_present(&app, false);
}

/// 把面板设为 key window 并让键盘焦点直接进 webview：
/// 非激活面板被点击时 macOS 不一定把 key 给它（尤其对方是全屏 App 时）。
/// 前端在面板上按下鼠标时调用，保证随后的空格/Enter/输入都能进面板。
#[tauri::command]
fn focus_panel(app: AppHandle) {
    set_panel_present(&app, true);
}

#[tauri::command]
fn open_state_dir() -> Result<(), String> {
    std::process::Command::new("open")
        .arg(Paths::default_root())
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn reveal_terminal(repo: String) -> Result<(), String> {
    std::process::Command::new("open")
        .arg("-a")
        .arg("Terminal")
        .arg(repo)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
