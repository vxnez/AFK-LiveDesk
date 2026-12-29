use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::acquisition::AcquisitionState;
use crate::backend::{start_backend, BackendRuntime, Sidecar};
use crate::inspector::inspector_panel;
use crate::menu;
use crate::model::*;
use crate::relay_diag::*;
use crate::ui::*;
use eframe::egui::{
    self, Align, Frame, Layout, Margin, Pos2, Rect, RichText, ScrollArea, Sense, Stroke, Vec2,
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
    pub(crate) room: RoomControls,
    pub(crate) notice: String,
    pub(crate) menu_submenu_open: bool,
    pub(crate) acquisition: AcquisitionState,
}

// ---------------------------------------------------------------------------
// Application shell
// ---------------------------------------------------------------------------

impl NativeDesktop {
    pub(crate) fn new(context: &eframe::CreationContext<'_>) -> Self {
        apply_theme(&context.egui_ctx, true);
        let backend = Arc::new(Mutex::new(BackendStatus::default()));
        start_backend_monitor(Arc::clone(&backend));
        let (runtime, sidecar) = start_backend(&backend);
        Self {
            workspace: Workspace::Live,
            dark: true,
            inspector_open: true,
            backend,
            runtime,
            _sidecar: sidecar,
            chat: ChatState::default(),
            hud: HudState::default(),
            room: RoomControls::default(),
            notice: String::new(),
            menu_submenu_open: false,
            acquisition: AcquisitionState::new(),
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

impl eframe::App for NativeDesktop {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        self.handle_shortcuts(ui);
        self.acquisition.poll(ui.ctx(), &self.backend);
        let palette = Palette::for_mode(self.dark);
        let status = self
            .backend
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let snapshot = self.runtime.snapshot();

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
