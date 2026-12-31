use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::acquisition::AcquisitionState;
use crate::backend::{start_backend, BackendCommand, BackendRuntime, BackendSnapshot, Sidecar};
use crate::hud_store::{self, HudConfigFile};
use crate::inspector::inspector_panel;
use crate::menu;
use crate::model::*;
use crate::relay_diag::*;
use crate::system_shell::{ShellEvent, SystemShell};
use crate::ui::*;
use crate::updater;
use eframe::egui::{
    self, Align, Color32, Frame, Layout, Margin, Pos2, Rect, RichText, ScrollArea, Sense, Stroke,
    Vec2, ViewportBuilder, ViewportCommand, ViewportId, WindowLevel,
};

pub(crate) struct NativeDesktop {
    pub(crate) workspace: Workspace,
    pub(crate) dark: bool,
    pub(crate) inspector_open: bool,
    pub(crate) backend: Arc<Mutex<BackendStatus>>,
    pub(crate) runtime: BackendRuntime,
    pub(crate) _sidecar: Option<Sidecar>,
    pub(crate) chat: ChatState,
    pub(crate) hud: HudState,
    pub(crate) scene: SceneUiState,
    pub(crate) connect: ConnectDraft,
    pub(crate) room: RoomControls,
    pub(crate) notice: String,
    pub(crate) menu_submenu_open: bool,
    pub(crate) acquisition: AcquisitionState,
    pub(crate) system_shell: SystemShell,
    pub(crate) startup_notice: String,
    saved_hud: HudConfigFile,
    applied_hud: Option<HudConfigFile>,
    applied_hud_visible: Option<bool>,
    quitting: bool,
    hidden_to_tray: bool,
    restart_handled: bool,
}

const HUD_VIEWPORT_KEY: &str = "afklivedesk-native-hud";

// ---------------------------------------------------------------------------
// Application shell
// ---------------------------------------------------------------------------

impl NativeDesktop {
    pub(crate) fn new(context: &eframe::CreationContext<'_>) -> Self {
        apply_theme(&context.egui_ctx, true);
        let backend = Arc::new(Mutex::new(BackendStatus::default()));
        start_backend_monitor(Arc::clone(&backend));
        let (runtime, sidecar) = start_backend(&backend);
        let mut hud = HudState::default();
        hud_store::load_into(&mut hud);
        let saved_hud = HudConfigFile::from_hud(&hud);
        let system_shell = SystemShell::new();
        let startup_notice = updater::take_restart_notice(&updater::data_dir())
            .map(|tag| {
                format!(
                    "La actualización {tag} quedó instalada; esta sesión arrancó con la nueva versión."
                )
            })
            .unwrap_or_default();
        let notice = startup_notice.clone();
        Self {
            workspace: Workspace::Live,
            dark: true,
            inspector_open: true,
            backend,
            runtime,
            _sidecar: sidecar,
            chat: ChatState::default(),
            hud,
            scene: SceneUiState::default(),
            connect: ConnectDraft::default(),
            room: RoomControls::default(),
            notice,
            menu_submenu_open: false,
            acquisition: AcquisitionState::new(),
            system_shell,
            startup_notice,
            saved_hud,
            applied_hud: None,
            applied_hud_visible: None,
            quitting: false,
            hidden_to_tray: false,
            restart_handled: false,
        }
    }

    fn show_main(&mut self, ctx: &egui::Context) {
        self.hidden_to_tray = false;
        ctx.send_viewport_cmd(ViewportCommand::Visible(true));
        ctx.send_viewport_cmd(ViewportCommand::Minimized(false));
        ctx.send_viewport_cmd(ViewportCommand::Focus);
        ctx.request_repaint();
    }

    fn poll_shell_events(&mut self, ctx: &egui::Context) {
        for event in self.system_shell.poll() {
            match event {
                ShellEvent::Open => self.show_main(ctx),
                ShellEvent::Refresh => {
                    self.runtime.send(BackendCommand::Refresh);
                    self.notice = "Estado solicitado al servidor local.".to_string();
                }
                ShellEvent::ToggleHud => {
                    self.hud.enabled = !self.hud.enabled;
                    self.hud.last_action = if self.hud.enabled {
                        "HUD visible desde la bandeja.".to_string()
                    } else {
                        "HUD oculto desde la bandeja.".to_string()
                    };
                    ctx.request_repaint();
                }
                ShellEvent::Quit => {
                    self.quitting = true;
                    ctx.send_viewport_cmd(ViewportCommand::Close);
                }
                ShellEvent::Pad(id) => {
                    self.runtime.send(BackendCommand::PlaySoundboard { id });
                    self.notice = "Sonido de pad enviado al servidor.".to_string();
                }
            }
        }
    }

    fn sync_hotkeys(&mut self, snapshot: &BackendSnapshot) {
        self.system_shell.sync_hotkeys(&snapshot.soundboard);
    }

    fn hud_viewport(
        &self,
        ctx: &egui::Context,
        snapshot: &BackendSnapshot,
        effective_visible: bool,
    ) -> Option<(f32, f32, f32, f32)> {
        let cfg = HudConfigFile::from_hud(&self.hud);
        let level = if cfg.always_on_top {
            WindowLevel::AlwaysOnTop
        } else {
            WindowLevel::Normal
        };
        let builder = ViewportBuilder::default()
            .with_title("AFK Live Desk · HUD")
            .with_decorations(false)
            .with_transparent(true)
            .with_taskbar(false)
            .with_resizable(true)
            .with_visible(effective_visible)
            .with_position(Pos2::new(cfg.x, cfg.y))
            .with_inner_size(Vec2::new(cfg.width, cfg.height))
            .with_window_level(level)
            .with_mouse_passthrough(cfg.click_through);
        let viewport_id = ViewportId::from_hash_of(HUD_VIEWPORT_KEY);
        let hud = &self.hud;
        let chat = &self.chat;
        let quitting = self.quitting;
        let mut geometry_update = None;
        ctx.show_viewport_immediate(viewport_id, builder, |ui, _class| {
            let viewport = ui.input(|input| input.viewport().clone());
            if viewport.close_requested() && !quitting {
                ui.ctx().send_viewport_cmd(ViewportCommand::CancelClose);
            }
            if effective_visible {
                if let Some(outer) = viewport.outer_rect {
                    let width = viewport
                        .inner_rect
                        .map_or(outer.width(), |rect| rect.width());
                    let height = viewport
                        .inner_rect
                        .map_or(outer.height(), |rect| rect.height());
                    if (outer.min.x - hud.x).abs() > 1.5
                        || (outer.min.y - hud.y).abs() > 1.5
                        || (width - hud.width).abs() > 1.5
                        || (height - hud.height).abs() > 1.5
                    {
                        geometry_update = Some((outer.min.x, outer.min.y, width, height));
                    }
                }
            }
            render_hud_viewport(ui, hud, chat, snapshot);
        });
        geometry_update
    }

    fn sync_hud_commands(&mut self, ctx: &egui::Context, effective_visible: bool) {
        let viewport_id = ViewportId::from_hash_of(HUD_VIEWPORT_KEY);
        let cfg = HudConfigFile::from_hud(&self.hud);
        if let Some(previous) = &self.applied_hud {
            if (previous.x - cfg.x).abs() > 0.01 || (previous.y - cfg.y).abs() > 0.01 {
                ctx.send_viewport_cmd_to(
                    viewport_id,
                    ViewportCommand::OuterPosition(Pos2::new(cfg.x, cfg.y)),
                );
            }
            if (previous.width - cfg.width).abs() > 0.01
                || (previous.height - cfg.height).abs() > 0.01
            {
                ctx.send_viewport_cmd_to(
                    viewport_id,
                    ViewportCommand::InnerSize(Vec2::new(cfg.width, cfg.height)),
                );
            }
            if previous.always_on_top != cfg.always_on_top {
                let level = if cfg.always_on_top {
                    WindowLevel::AlwaysOnTop
                } else {
                    WindowLevel::Normal
                };
                ctx.send_viewport_cmd_to(viewport_id, ViewportCommand::WindowLevel(level));
            }
            if previous.click_through != cfg.click_through {
                ctx.send_viewport_cmd_to(
                    viewport_id,
                    ViewportCommand::MousePassthrough(cfg.click_through),
                );
            }
        }
        if self.applied_hud_visible != Some(effective_visible) {
            ctx.send_viewport_cmd_to(viewport_id, ViewportCommand::Visible(effective_visible));
            self.applied_hud_visible = Some(effective_visible);
        }
        self.applied_hud = Some(cfg);
    }

    fn persist_hud(&mut self) {
        let cfg = HudConfigFile::from_hud(&self.hud);
        if cfg != self.saved_hud {
            match hud_store::save(&self.hud) {
                Ok(()) => {
                    self.saved_hud = cfg;
                }
                Err(error) => {
                    self.saved_hud = cfg;
                    self.notice = format!("No se pudo guardar la configuración del HUD: {error}");
                }
            }
        }
    }

    pub(crate) fn handle_shortcuts(&mut self, ui: &egui::Ui) {
        if ui.ctx().egui_wants_keyboard_input() {
            return;
        }
        let (one, two, three, four, inspector) = ui.input(|input| {
            let ctrl = input.modifiers.ctrl;
            (
                ctrl && input.key_pressed(egui::Key::Num1),
                ctrl && input.key_pressed(egui::Key::Num2),
                ctrl && input.key_pressed(egui::Key::Num3),
                ctrl && input.key_pressed(egui::Key::Num4),
                ctrl && input.key_pressed(egui::Key::B),
            )
        });
        if one {
            self.workspace = Workspace::Live;
        }
        if two {
            self.workspace = Workspace::Broadcast;
        }
        if three {
            self.workspace = Workspace::Scene;
        }
        if four {
            self.workspace = Workspace::System;
        }
        if inspector {
            self.inspector_open = !self.inspector_open;
        }
    }

    pub(crate) fn rail(&mut self, ui: &mut egui::Ui, p: &Palette) {
        ui.add_space(2.0);
        let (brand_response, brand_painter) =
            ui.allocate_painter(Vec2::new(36.0, 36.0), Sense::hover());
        paint_brand(&brand_painter, brand_response.rect, p);
        let _ = brand_response.on_hover_text("AFK Live Desk · shell nativo");
        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);

        for workspace in Workspace::ALL {
            let (response, painter) = ui.allocate_painter(Vec2::new(36.0, 36.0), Sense::click());
            let selected = self.workspace == workspace;
            let fill = if selected {
                p.accent_soft
            } else if response.hovered() {
                p.hover
            } else {
                p.rail
            };
            painter.rect_filled(response.rect.shrink(1.0), 4, fill);
            if selected {
                let marker = Rect::from_min_size(
                    Pos2::new(response.rect.left() + 1.0, response.rect.center().y - 8.0),
                    Vec2::new(2.0, 16.0),
                );
                painter.rect_filled(marker, 1, p.accent);
            }
            let icon_color = if selected {
                p.accent
            } else if response.hovered() {
                p.text
            } else {
                p.muted
            };
            paint_workspace_icon(&painter, response.rect, workspace, icon_color, fill);
            if response.clicked() {
                self.workspace = workspace;
            }
            let _ = response.on_hover_text(workspace.tooltip());
            ui.add_space(2.0);
        }

        ui.with_layout(Layout::bottom_up(Align::Center), |ui| {
            ui.label(mono(format!("v{APP_VERSION}"), 8.5, p.dim));
            ui.label(RichText::new("NATIVO").size(8.0).strong().color(p.dim));
            ui.add_space(4.0);
            let (flag, _) = ui.allocate_exact_size(Vec2::new(10.0, 10.0), Sense::hover());
            let _ = flag;
            ui.add_space(2.0);
        });
    }

    pub(crate) fn top_bar(&mut self, ui: &mut egui::Ui, p: &Palette, status: &BackendStatus) {
        let workspace = self.workspace;
        let dark = self.dark;
        let inspector_open = self.inspector_open;
        let service = service_url(status);
        let service_host = service
            .strip_prefix("http://")
            .unwrap_or(&service)
            .to_string();
        let mut submenu_open = self.menu_submenu_open;
        let mut pending_workspace = None;
        let mut toggle_inspector = false;
        let mut toggle_theme = false;
        ui.horizontal(|ui| {
            ui.set_min_height(32.0);
            ui.label(mono(format!("{:02}", workspace.index()), 10.0, p.dim));
            ui.label(
                RichText::new(workspace.title())
                    .size(12.5)
                    .strong()
                    .color(p.text),
            );
            ui.label(RichText::new("/").size(10.0).color(p.dim));
            ui.label(
                RichText::new(workspace.subtitle())
                    .size(10.5)
                    .color(p.muted),
            );
            ui.add_space(4.0);
            egui::MenuBar::new().ui(ui, |ui| {
                menu::top_menu_button(ui, p, "Menú", &mut submenu_open, |ui, submenu_open| {
                    menu::submenu(ui, p, "Ir a", submenu_open, |ui| {
                        for target in Workspace::ALL {
                            if menu::menu_item(ui, p, target.title(), target == workspace) {
                                pending_workspace = Some(target);
                            }
                        }
                    });
                    menu::separator(ui, p);
                    if menu::menu_item(
                        ui,
                        p,
                        if inspector_open {
                            "Ocultar telemetría (Ctrl+B)"
                        } else {
                            "Mostrar telemetría (Ctrl+B)"
                        },
                        false,
                    ) {
                        toggle_inspector = true;
                    }
                    if menu::menu_item(
                        ui,
                        p,
                        if dark {
                            "Cambiar a tema claro"
                        } else {
                            "Cambiar a tema oscuro"
                        },
                        false,
                    ) {
                        toggle_theme = true;
                    }
                });
            });

            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if toolbar_button(ui, p, "Inspector", inspector_open)
                    .on_hover_text("Mostrar u ocultar telemetría (Ctrl+B)")
                    .clicked()
                {
                    self.inspector_open = !inspector_open;
                }
                if toolbar_button(
                    ui,
                    p,
                    if dark { "Tema: oscuro" } else { "Tema: claro" },
                    false,
                )
                .on_hover_text("Cambiar tema de la shell")
                .clicked()
                {
                    self.dark = !dark;
                    apply_theme(ui.ctx(), self.dark);
                }
                Frame::new()
                    .fill(p.panel_alt)
                    .stroke(Stroke::new(1.0, p.border))
                    .corner_radius(3)
                    .inner_margin(Margin::symmetric(8, 4))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            let (tone, text) = if !status.checked {
                                (Tone::Warn, "Sondeando")
                            } else if status.healthy {
                                (Tone::Good, "Local en línea")
                            } else {
                                (Tone::Bad, "Local sin conexión")
                            };
                            dot(ui, tone_color(p, tone), 2.6);
                            ui.label(RichText::new(text).size(10.0).color(p.text));
                            ui.label(mono(service_host.as_str(), 10.0, p.muted));
                        });
                    });
            });
        });
        self.menu_submenu_open = submenu_open;
        if let Some(target) = pending_workspace {
            self.workspace = target;
        }
        if toggle_inspector {
            self.inspector_open = !inspector_open;
        }
        if toggle_theme {
            self.dark = !dark;
            apply_theme(ui.ctx(), self.dark);
        }
    }

    pub(crate) fn status_bar(&mut self, ui: &mut egui::Ui, p: &Palette, status: &BackendStatus) {
        let service = service_url(status);
        ui.horizontal(|ui| {
            ui.set_min_height(18.0);
            let (tone, text) = if !status.checked {
                (Tone::Warn, "Comprobando")
            } else if status.healthy {
                (Tone::Good, "Servicio activo")
            } else {
                (Tone::Bad, "Servicio inactivo")
            };
            dot(ui, tone_color(p, tone), 2.5);
            ui.label(RichText::new(text).size(10.0).color(p.muted));
            ui.label(mono(service.as_str(), 10.0, p.muted));
            ui.label(RichText::new("|").size(10.0).color(p.dim));
            ui.label(RichText::new("RTMP").size(9.5).strong().color(p.muted));
            ui.label(mono(
                LANDSCAPE_PORT.to_string(),
                10.0,
                if status.relay_landscape {
                    p.good
                } else {
                    p.muted
                },
            ));
            ui.label(mono(
                PORTRAIT_PORT.to_string(),
                10.0,
                if status.relay_portrait {
                    p.good
                } else {
                    p.muted
                },
            ));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !self.notice.is_empty() {
                    ui.label(
                        RichText::new(self.notice.as_str())
                            .size(10.0)
                            .color(p.accent),
                    );
                    ui.label(RichText::new("·").size(10.0).color(p.dim));
                }
                ui.label(
                    RichText::new("Shell nativo Rust + egui · app estable conservada")
                        .size(10.0)
                        .color(p.muted),
                );
            });
        });
    }
}

fn feed_allowed_in_hud(hud: &HudState, chat: &ChatState, kind: FeedKind) -> bool {
    match kind {
        FeedKind::Chat => hud.show_chat,
        FeedKind::Gift => hud.show_gifts && !chat.hide_gifts,
        FeedKind::Follow => (hud.show_follows || hud.show_subscriptions) && !chat.hide_follows,
        FeedKind::Share => hud.show_shares,
        FeedKind::System => hud.show_special,
    }
}

fn render_hud_viewport(
    ui: &mut egui::Ui,
    hud: &HudState,
    chat: &ChatState,
    snapshot: &BackendSnapshot,
) {
    let p = Palette::for_mode(true);
    let alpha = (hud.opacity.clamp(0.10, 1.0) * 255.0).round() as u8;
    let background = Color32::from_rgba_unmultiplied(14, 17, 21, alpha);
    let border = Color32::from_rgba_unmultiplied(255, 255, 255, 32);
    let rect = ui.max_rect();
    ui.painter().rect_filled(rect, 0.0, background);
    ui.painter().rect_stroke(
        rect,
        0.0,
        Stroke::new(1.0, border),
        egui::StrokeKind::Inside,
    );
    if !hud.click_through {
        let header_rect = Rect::from_min_size(rect.min, Vec2::new(rect.width(), 28.0));
        let drag = ui.interact(
            header_rect,
            egui::Id::unique("hud-drag-handle"),
            Sense::click_and_drag(),
        );
        if drag.drag_started() {
            ui.ctx().send_viewport_cmd(ViewportCommand::StartDrag);
        }
        let grip_rect =
            Rect::from_min_size(rect.max - Vec2::new(18.0, 18.0), Vec2::new(18.0, 18.0));
        let grip = ui.interact(
            grip_rect,
            egui::Id::unique("hud-resize-grip"),
            Sense::drag(),
        );
        if grip.drag_started() {
            ui.ctx().send_viewport_cmd(ViewportCommand::BeginResize(
                egui::ResizeDirection::SouthEast,
            ));
        }
        let grip_color = if grip.hovered() { p.accent } else { p.muted };
        for index in 0..3 {
            let offset = 4.0 + index as f32 * 4.0;
            ui.painter().line_segment(
                [
                    Pos2::new(rect.max.x - offset, rect.max.y - 4.0),
                    Pos2::new(rect.max.x - 4.0, rect.max.y - offset),
                ],
                Stroke::new(1.0, grip_color),
            );
        }
    }
    Frame::new().inner_margin(Margin::same(12)).show(ui, |ui| {
        ui.set_min_size(ui.available_size());
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("HUD · AFK LIVE DESK")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let viewers = summarize_hud_viewers(&hud.preview_platforms);
                if hud.show_viewers {
                    let text = viewers
                        .total
                        .map(|total| format!("{total} espectadores"))
                        .unwrap_or_else(|| "Sin espectadores".to_string());
                    ui.label(RichText::new(text).size(10.0).color(p.muted));
                }
            });
        });
        ui.add_space(4.0);
        let visible_messages: Vec<&FeedMessage> = snapshot
            .feed
            .iter()
            .rev()
            .filter(|item| {
                feed_allowed_in_hud(hud, chat, item.kind)
                    && !(chat.hide_strangers && item.audience == Audience::Stranger)
            })
            .take(8)
            .collect();
        if visible_messages.is_empty() {
            ui.label(
                RichText::new("Sin actividad para los filtros activos.")
                    .size(10.5)
                    .color(p.muted),
            );
        } else {
            ScrollArea::vertical()
                .id_salt("hud-viewport-feed")
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    for item in visible_messages {
                        ui.horizontal(|ui| {
                            ui.label(
                                RichText::new(format!(
                                    "{} · {}",
                                    platform_display_name(&item.platform),
                                    item.user
                                ))
                                .size(10.5)
                                .strong()
                                .color(p.text),
                            );
                            ui.label(
                                RichText::new(item.kind.label())
                                    .size(9.0)
                                    .color(tone_color(&p, item.kind.tone())),
                            );
                        });
                        let body: String = item.body.chars().take(120).collect();
                        ui.label(RichText::new(body).size(10.0).color(p.muted));
                    }
                });
        }
        ui.with_layout(Layout::bottom_up(Align::LEFT), |ui| {
            if hud.click_through {
                ui.label(
                    RichText::new("Modo clic a través activo")
                        .size(9.0)
                        .color(p.dim),
                );
            }
        });
    });
}

impl eframe::App for NativeDesktop {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        [0.0, 0.0, 0.0, 0.0]
    }

    fn logic(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let snapshot = self.runtime.snapshot();
        self.sync_hotkeys(&snapshot);
        self.poll_shell_events(ctx);
        if snapshot.restart_requested && !self.restart_handled {
            self.restart_handled = true;
            self.quitting = true;
            self.notice = "Actualización instalada; reiniciando la shell para aplicar los cambios."
                .to_string();
            ctx.send_viewport_cmd(ViewportCommand::Close);
        }
        if ctx.input(|input| input.viewport().close_requested()) && !self.quitting {
            ctx.send_viewport_cmd(ViewportCommand::CancelClose);
            ctx.send_viewport_cmd(ViewportCommand::Visible(false));
            self.hidden_to_tray = true;
            self.notice = "AFK Live Desk sigue ejecutándose en la bandeja del sistema.".to_string();
        }
        let minimized = ctx.input(|input| input.viewport().minimized.unwrap_or(false));
        let hud_needs_paint = self.hud.enabled || (self.hud.auto_show_on_minimize && minimized);
        if (self.hidden_to_tray || minimized) && hud_needs_paint {
            ctx.send_viewport_cmd(ViewportCommand::RequestPaintWhileHidden);
        }
        ctx.request_repaint_after(Duration::from_millis(400));
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        if ctx.input(|input| input.viewport().close_requested()) && !self.quitting {
            ctx.send_viewport_cmd(ViewportCommand::CancelClose);
            ctx.send_viewport_cmd(ViewportCommand::Visible(false));
            self.hidden_to_tray = true;
            self.notice = "AFK Live Desk sigue ejecutándose en la bandeja del sistema.".to_string();
        }
        if self.quitting {
            ctx.send_viewport_cmd(ViewportCommand::Close);
        }
        self.handle_shortcuts(ui);
        self.acquisition.poll(&ctx, &self.backend);
        let palette = Palette::for_mode(self.dark);
        let status = self
            .backend
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let snapshot = self.runtime.snapshot();
        let root_minimized = ctx.input(|input| input.viewport().minimized.unwrap_or(false));
        let effective_hud = self.hud.enabled || (self.hud.auto_show_on_minimize && root_minimized);
        if let Some((x, y, width, height)) = self.hud_viewport(&ctx, &snapshot, effective_hud) {
            self.hud.x = x.clamp(0.0, HUD_STAGE_WIDTH);
            self.hud.y = y.clamp(0.0, HUD_STAGE_HEIGHT);
            self.hud.width = width.clamp(240.0, 960.0);
            self.hud.height = height.clamp(200.0, HUD_STAGE_HEIGHT);
            self.hud.last_action = "HUD movido o redimensionado.".to_string();
        }
        self.sync_hud_commands(&ctx, effective_hud);
        self.persist_hud();
        if self.hidden_to_tray {
            ctx.request_repaint_after(Duration::from_millis(400));
            return;
        }

        egui::Panel::left("native-rail")
            .resizable(false)
            .default_size(48.0)
            .min_size(48.0)
            .max_size(48.0)
            .frame(
                Frame::new()
                    .fill(palette.rail)
                    .inner_margin(Margin::symmetric(6, 8)),
            )
            .show(ui, |ui| self.rail(ui, &palette));

        egui::Panel::top("native-topbar")
            .resizable(false)
            .default_size(44.0)
            .min_size(44.0)
            .max_size(44.0)
            .frame(
                Frame::new()
                    .fill(palette.panel)
                    .inner_margin(Margin::symmetric(12, 6)),
            )
            .show(ui, |ui| self.top_bar(ui, &palette, &status));

        egui::Panel::bottom("native-statusbar")
            .resizable(false)
            .default_size(26.0)
            .min_size(26.0)
            .max_size(26.0)
            .frame(
                Frame::new()
                    .fill(palette.rail)
                    .inner_margin(Margin::symmetric(12, 4)),
            )
            .show(ui, |ui| self.status_bar(ui, &palette, &status));

        let mut inspector_open = self.inspector_open;
        let inspector_response = egui::Panel::right("native-inspector")
            .resizable(true)
            .drag_to_open(false)
            .default_size(286.0)
            .min_size(236.0)
            .max_size(360.0)
            .frame(
                Frame::new()
                    .fill(palette.panel)
                    .inner_margin(Margin::same(12)),
            )
            .show_collapsible(ui, &mut inspector_open, |ui| {
                inspector_panel(
                    ui,
                    &palette,
                    &status,
                    &self.acquisition,
                    self.dark,
                    self.workspace,
                    &self.hud,
                )
            });
        self.inspector_open = inspector_open;
        if let Some(inner) = inspector_response {
            if let Some(target) = inner.inner {
                self.workspace = target;
            }
        }

        egui::CentralPanel::default()
            .frame(Frame::new().fill(palette.bg).inner_margin(Margin::same(12)))
            .show(ui, |ui| {
                let workspace = self.workspace;
                ScrollArea::vertical()
                    .id_salt(("workspace-scroll", workspace.code()))
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        ui.set_min_width(ui.available_width());
                        match workspace {
                            Workspace::Live => {
                                self.live_workspace(ui, &palette, &status, &snapshot)
                            }
                            Workspace::Broadcast => self.broadcast_workspace(ui, &palette, &status),
                            Workspace::Scene => {
                                self.scene_workspace(ui, &palette, &status, &snapshot)
                            }
                            Workspace::System => {
                                self.system_workspace(ui, &palette, &status, &snapshot)
                            }
                        }
                        ui.add_space(8.0);
                    });
            });

        ui.ctx().request_repaint_after(Duration::from_millis(500));
    }
}
