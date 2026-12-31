use crate::acquisition::{action_line, AcquisitionState};
use crate::backend::{
    BackendCommand, BackendRuntime, BackendSnapshot, PlatformSnapshot, StreamAction,
};
use crate::hud_store;
use crate::model::*;
use crate::relay_diag::*;
use crate::shell::NativeDesktop;
use crate::ui::*;
use eframe::egui::{
    self, Align, Align2, Color32, DragValue, FontId, Frame, Layout, Margin, Pos2, RichText,
    ScrollArea, Sense, Stroke, StrokeKind, Vec2,
};

impl NativeDesktop {
    pub(crate) fn live_workspace(
        &mut self,
        ui: &mut egui::Ui,
        p: &Palette,
        status: &BackendStatus,
        snapshot: &BackendSnapshot,
    ) {
        let summary = summarize_hud_viewers(&self.hud.preview_platforms);
        let viewer_value = if !self.hud.show_viewers {
            "Oculto".to_string()
        } else {
            match summary.total {
                Some(total) => total.to_string(),
                None => "Neutral".to_string(),
            }
        };
        let viewer_detail = if !self.hud.show_viewers {
            "Filtro VIEWERS desactivado"
        } else if summary.total.is_some() {
            "Solo fuentes conectadas"
        } else {
            "Sin plataformas conectadas"
        };
        let service = service_url(status);
        let service_host = service
            .strip_prefix("http://")
            .unwrap_or(&service)
            .to_string();
        let metrics = [
            MetricCard {
                label: "SERVICIO LOCAL",
                value: if !status.checked {
                    "Sondeando".to_string()
                } else if status.healthy {
                    "En línea".to_string()
                } else {
                    "Sin conexión".to_string()
                },
                detail: service_host,
                tone: if status.healthy {
                    Tone::Good
                } else if status.checked {
                    Tone::Bad
                } else {
                    Tone::Warn
                },
            },
            MetricCard {
                label: "VIEWERS · HUD",
                value: viewer_value,
                detail: viewer_detail.to_string(),
                tone: if summary.total.is_some() && self.hud.show_viewers {
                    Tone::Accent
                } else {
                    Tone::Neutral
                },
            },
            MetricCard {
                label: "OPACIDAD HUD",
                value: format!("{:.0}%", self.hud.opacity * 100.0),
                detail: if self.hud.enabled {
                    format!(
                        "{} x {} · activo",
                        self.hud.width.round(),
                        self.hud.height.round()
                    )
                } else {
                    "HUD oculto".to_string()
                },
                tone: if self.hud.enabled {
                    Tone::Accent
                } else {
                    Tone::Neutral
                },
            },
            MetricCard {
                label: "PLATAFORMAS",
                value: snapshot.platforms.len().to_string(),
                detail: "conectadas / sincronizadas con el servidor local".to_string(),
                tone: if snapshot.connected {
                    Tone::Good
                } else {
                    Tone::Neutral
                },
            },
        ];
        metric_cards(ui, p, &metrics);
        ui.add_space(8.0);

        let chat = &mut self.chat;
        let hud = &mut self.hud;
        let connect = &mut self.connect;
        let runtime = &self.runtime;
        if ui.available_width() >= 780.0 {
            ui.columns(2, |cols| {
                multichat_pane(&mut cols[0], p, runtime, &mut *chat, connect, snapshot);
                hud_pane(&mut cols[1], p, runtime, &mut *hud);
            });
        } else {
            multichat_pane(ui, p, runtime, &mut *chat, connect, snapshot);
            ui.add_space(8.0);
            hud_pane(ui, p, runtime, &mut *hud);
        }
    }

    pub(crate) fn broadcast_workspace(
        &mut self,
        ui: &mut egui::Ui,
        p: &Palette,
        status: &BackendStatus,
    ) {
        let metrics = [
            MetricCard {
                label: "RTMP 19350",
                value: if status.relay_landscape {
                    "Escuchando"
                } else {
                    "Inactivo"
                }
                .to_string(),
                detail: "landscape · loopback".to_string(),
                tone: if status.relay_landscape {
                    Tone::Good
                } else {
                    Tone::Neutral
                },
            },
            MetricCard {
                label: "RTMP 19351",
                value: if status.relay_portrait {
                    "Escuchando"
                } else {
                    "Inactivo"
                }
                .to_string(),
                detail: "portrait · loopback".to_string(),
                tone: if status.relay_portrait {
                    Tone::Good
                } else {
                    Tone::Neutral
                },
            },
            MetricCard {
                label: "FFMPEG.EXE",
                value: match status.ffmpeg.state {
                    ProbeState::Ready => "PE/x64",
                    ProbeState::Missing => "Ausente",
                    ProbeState::Invalid => "Inválido",
                    ProbeState::Warning => "Aviso",
                    ProbeState::Unknown => "Sondeando",
                }
                .to_string(),
                detail: if status.ffmpeg.source.is_empty() {
                    "Sin resolver".to_string()
                } else {
                    status.ffmpeg.source.clone()
                },
                tone: status.ffmpeg.state.tone(),
            },
            MetricCard {
                label: "SDK LOCAL",
                value: match status.sdk.state {
                    ProbeState::Ready => "Copia lista",
                    ProbeState::Missing => "Ausente",
                    ProbeState::Invalid => "Inválido",
                    ProbeState::Warning => "Aviso",
                    ProbeState::Unknown => "Sondeando",
                }
                .to_string(),
                detail: if status.sdk.source.is_empty() {
                    "webmssdk.js".to_string()
                } else {
                    status.sdk.source.clone()
                },
                tone: status.sdk.state.tone(),
            },
        ];
        metric_cards(ui, p, &metrics);
        ui.add_space(8.0);

        card(ui, p, |ui| {
            ui.horizontal(|ui| {
                ui.label(
                    RichText::new("RELÉS RTMP LOOPBACK")
                        .size(10.0)
                        .strong()
                        .color(p.accent),
                );
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    badge(ui, p, "PUERTOS Y CLAVES FIJOS", Tone::Neutral);
                });
            });
            ui.label(
                RichText::new("Dos procesos ffmpeg -c copy escuchan solo en loopback. La app estable conserva su control.")
                    .size(11.0)
                    .color(p.muted),
            );
            ui.add_space(4.0);
            hairline(ui, p);
            ui.add_space(6.0);
            relay_row(
                ui,
                p,
                "Horizontal",
                RELAY_KEY_LANDSCAPE,
                LANDSCAPE_PORT,
                status.relay_landscape,
                &mut self.notice,
            );
            ui.add_space(4.0);
            hairline(ui, p);
            ui.add_space(4.0);
            relay_row(
                ui,
                p,
                "Vertical",
                RELAY_KEY_PORTRAIT,
                PORTRAIT_PORT,
                status.relay_portrait,
                &mut self.notice,
            );
            ui.add_space(4.0);
            ui.label(
                RichText::new("La sonda solo comprueba si el puerto loopback acepta conexión; no inicia ni detiene relés.")
                    .size(9.5)
                    .color(p.dim),
            );
        });
        ui.add_space(8.0);

        let acquisition = &mut self.acquisition;
        let notice = &mut self.notice;
        if ui.available_width() >= 760.0 {
            ui.columns(2, |cols| {
                health_pane(&mut cols[0], p, status, acquisition, notice);
                room_pane(&mut cols[1], p, &mut self.room, &self.runtime);
            });
        } else {
            health_pane(ui, p, status, acquisition, notice);
            ui.add_space(8.0);
            room_pane(ui, p, &mut self.room, &self.runtime);
        }
    }
}

pub(crate) fn relay_row(
    ui: &mut egui::Ui,
    p: &Palette,
    name: &str,
    key: &str,
    port: u16,
    listening: bool,
    notice: &mut String,
) {
    let address = format!("{LOOPBACK_HOST}:{port}");
    ui.horizontal(|ui| {
        dot(ui, if listening { p.good } else { p.dim }, 3.0);
        ui.vertical(|ui| {
            ui.horizontal(|ui| {
                ui.label(RichText::new(name).size(11.5).strong().color(p.text));
                badge(ui, p, key, Tone::Accent);
                ui.label(
                    RichText::new(if listening {
                        "Escuchando"
                    } else {
                        "Sin proceso"
                    })
                    .size(10.0)
                    .color(if listening { p.good } else { p.muted }),
                );
            });
            ui.label(mono(address.as_str(), 11.0, p.text));
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if mini_button(ui, p, "Copiar clave").clicked() {
                ui.ctx().copy_text(key.to_string());
                *notice = format!("Clave copiada: {key}");
            }
            if mini_button(ui, p, "Copiar dirección").clicked() {
                ui.ctx().copy_text(address.clone());
                *notice = format!("Dirección copiada: {address}");
            }
        });
    });
}

pub(crate) fn health_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    status: &BackendStatus,
    acquisition: &mut AcquisitionState,
    notice: &mut String,
) {
    card(ui, p, |ui| {
        ui.label(
            RichText::new("SALUD Y ADQUISICIÓN DE COMPONENTES")
                .size(10.0)
                .strong()
                .color(p.accent),
        );
        ui.label(
            RichText::new("Sondas automáticas cada 3 segundos y acciones explícitas para ffmpeg, SDK local y sesión. Los valores sensibles nunca se muestran.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);

        probe_block(ui, p, "ffmpeg.exe · PE/x64", &status.ffmpeg);
        ui.label(
            RichText::new("Ruta local de ffmpeg.exe para validar PE/x64 y ejecutar -version:")
                .size(10.0)
                .color(p.muted),
        );
        path_input(ui, p, &mut acquisition.ffmpeg_path, r"C:\ruta\a\ffmpeg.exe");
        let ffmpeg_busy = acquisition.ffmpeg.is_running();
        ui.horizontal_wrapped(|ui| {
            if button(
                ui,
                p,
                "Validar y usar",
                true,
                !ffmpeg_busy && !acquisition.ffmpeg_path.trim().is_empty(),
            )
            .clicked()
            {
                acquisition.start_ffmpeg_validate();
                *notice = "Validación de ffmpeg.exe iniciada.".to_string();
                ui.ctx().request_repaint();
            }
            if button(ui, p, "Re-sondear", false, !ffmpeg_busy).clicked() {
                acquisition.start_ffmpeg_probe();
                *notice = "Sonda de ffmpeg.exe en curso.".to_string();
                ui.ctx().request_repaint();
            }
            if button(ui, p, "Detección automática", false, !ffmpeg_busy).clicked() {
                acquisition.start_ffmpeg_auto();
                *notice = "Detección automática de ffmpeg restablecida.".to_string();
                ui.ctx().request_repaint();
            }
        });
        action_line(ui, p, &acquisition.ffmpeg);

        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);
        probe_block(ui, p, "SDK local · webmssdk.js", &status.sdk);
        ui.label(
            RichText::new("Ruta local de webmssdk.js para importar a la caché privada:")
                .size(10.0)
                .color(p.muted),
        );
        path_input(ui, p, &mut acquisition.sdk_path, r"C:\ruta\a\webmssdk.js");
        let sdk_busy = acquisition.sdk.is_running();
        ui.horizontal_wrapped(|ui| {
            if button(
                ui,
                p,
                "Importar SDK local",
                true,
                !sdk_busy && !acquisition.sdk_path.trim().is_empty(),
            )
            .clicked()
            {
                acquisition.start_sdk_import();
                *notice = "Importación local de webmssdk.js en curso.".to_string();
                ui.ctx().request_repaint();
            }
            if button(ui, p, "Sincronizar por HTTPS", false, !sdk_busy).clicked() {
                acquisition.start_sdk_sync();
                *notice = "Sincronización HTTPS de webmssdk.js en curso.".to_string();
                ui.ctx().request_repaint();
            }
            if button(ui, p, "Re-sondear SDK", false, !sdk_busy).clicked() {
                acquisition.start_sdk_probe();
                *notice = "Sonda del SDK local en curso.".to_string();
                ui.ctx().request_repaint();
            }
        });
        action_line(ui, p, &acquisition.sdk);

        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);
        probe_block(ui, p, "Sesión · cookies.json", &status.session);
        session_controls(ui, p, acquisition, notice);

        ui.add_space(6.0);
        ui.label(
            RichText::new("ffmpeg se valida por cabecera PE/x64 y -version sin mostrar rutas de usuario. El SDK solo se acepta por tamaño, marcador y HTTPS oficial. Las cookies nunca se registran ni se muestran en diagnósticos.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

fn path_input(ui: &mut egui::Ui, p: &Palette, value: &mut String, hint: &str) {
    let width = ui.available_width();
    ui.add(
        egui::TextEdit::singleline(value)
            .hint_text(hint)
            .desired_width(width)
            .font(egui::TextStyle::Monospace)
            .text_color(p.text)
            .background_color(p.input),
    );
}

pub(crate) fn session_controls(
    ui: &mut egui::Ui,
    p: &Palette,
    acquisition: &mut AcquisitionState,
    notice: &mut String,
) {
    ui.label(
        RichText::new("Ruta local de cookies.json para importar y validar sin mostrar valores:")
            .size(10.0)
            .color(p.muted),
    );
    path_input(
        ui,
        p,
        &mut acquisition.session_path,
        r"C:\ruta\a\cookies.json",
    );
    let session_busy = acquisition.session.is_running();
    let qr_active = acquisition.qr.job.is_some();
    ui.horizontal_wrapped(|ui| {
        if button(
            ui,
            p,
            "Importar y validar",
            true,
            !session_busy && !acquisition.session_path.trim().is_empty(),
        )
        .clicked()
        {
            acquisition.start_session_import();
            *notice = "Validación e importación de cookies.json en curso.".to_string();
            ui.ctx().request_repaint();
        }
        if button(ui, p, "Buscar en LIVE Studio", false, !session_busy).clicked() {
            acquisition.start_session_import_live_studio();
            *notice = "Búsqueda de sesión JSON de TikTok LIVE Studio en curso.".to_string();
            ui.ctx().request_repaint();
        }
        if button(ui, p, "Iniciar sesión QR", false, !qr_active).clicked() {
            acquisition.start_qr_login();
            *notice = "Flujo QR oficial de TikTok iniciado.".to_string();
            ui.ctx().request_repaint();
        }
        if qr_active && button(ui, p, "Cancelar QR", false, true).clicked() {
            acquisition.cancel_qr_login();
            *notice = "Flujo QR cancelado.".to_string();
            ui.ctx().request_repaint();
        }
    });
    action_line(ui, p, &acquisition.session);
    qr_panel(ui, p, acquisition);
    ui.add_space(4.0);
    ui.checkbox(
        &mut acquisition.confirm_clear_session,
        RichText::new("Confirmo eliminar el archivo local cookies.json")
            .size(10.0)
            .color(p.muted),
    );
    let can_clear =
        !session_busy && AcquisitionState::can_clear_session(acquisition.confirm_clear_session);
    if button(ui, p, "Limpiar sesión", false, can_clear).clicked() {
        acquisition.start_session_clear();
        *notice = "Sesión local eliminada.".to_string();
        ui.ctx().request_repaint();
    }
}

pub(crate) fn qr_panel(ui: &mut egui::Ui, p: &Palette, acquisition: &AcquisitionState) {
    let qr = &acquisition.qr;
    if qr.phase == crate::acquisition::QrPhase::Idle && qr.job.is_none() && qr.message.is_empty() {
        return;
    }
    ui.add_space(4.0);
    Frame::new()
        .fill(p.panel_alt)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(3)
        .inner_margin(Margin::same(8))
        .show(ui, |ui| {
            ui.horizontal_wrapped(|ui| {
                ui.label(
                    RichText::new("ACCESO QR OFICIAL")
                        .size(9.5)
                        .strong()
                        .color(p.muted),
                );
                status_badge(ui, p, qr.phase.label(), qr.phase.tone());
            });
            if !qr.message.is_empty() {
                ui.label(
                    RichText::new(redact_diagnostic_text(&qr.message))
                        .size(10.0)
                        .color(p.muted),
                );
            }
            if let (Some(texture), Some([width, height])) = (&qr.texture, qr.image_size) {
                let width_f = width.max(1) as f32;
                let height_f = height.max(1) as f32;
                let scale = (180.0 / width_f).min(1.0);
                let size = Vec2::new(width_f * scale, height_f * scale);
                ui.add_space(4.0);
                ui.add(
                    egui::Image::new(egui::load::SizedTexture::new(texture.id(), size))
                        .fit_to_exact_size(size),
                );
            }
        });
}

pub(crate) fn probe_block(ui: &mut egui::Ui, p: &Palette, title: &str, probe: &ProbeStatus) {
    ui.horizontal(|ui| {
        ui.label(RichText::new(title).size(11.0).strong().color(p.text));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            status_badge(ui, p, probe.state.badge(), probe.state.tone());
        });
    });
    if !probe.source.is_empty() {
        ui.label(
            RichText::new(probe.source.as_str())
                .size(10.0)
                .color(p.muted),
        );
    }
    if !probe.detail.is_empty() {
        ui.label(
            RichText::new(redact_diagnostic_text(&probe.detail))
                .size(10.0)
                .color(p.muted),
        );
    }
}

pub(crate) fn room_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    room: &mut RoomControls,
    runtime: &BackendRuntime,
) {
    let stream = runtime.stream_ui();
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("SALA DE EMISIÓN")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                status_badge(ui, p, stream.phase.label(), stream.phase.tone());
            });
        });
        if !stream.message.is_empty() {
            ui.label(
                RichText::new(redact_diagnostic_text(&stream.message))
                    .size(11.0)
                    .color(p.muted),
            );
        }
        if !stream.blocked_reason.is_empty() {
            ui.label(
                RichText::new(format!("Bloqueada: {}", stream.blocked_reason))
                    .size(10.0)
                    .color(p.warn),
            );
        }
        if !stream.error.is_empty() {
            ui.label(
                RichText::new(redact_diagnostic_text(&stream.error))
                    .size(10.0)
                    .color(p.bad),
            );
        }
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        let editable = matches!(
            stream.phase,
            RoomPhase::Draft | RoomPhase::Ready | RoomPhase::Ended
        );
        ui.add_enabled_ui(editable, |ui| {
            ui.label(RichText::new("Usuario de sala").size(10.0).color(p.muted));
            let width = ui.available_width();
            ui.add(
                egui::TextEdit::singleline(&mut room.handle)
                    .hint_text("usuario de TikTok")
                    .desired_width(width),
            );
            ui.add_space(2.0);
            ui.label(RichText::new("Título de la sala").size(10.0).color(p.muted));
            let width = ui.available_width();
            ui.add(
                egui::TextEdit::singleline(&mut room.title)
                    .hint_text("Título de la emisión en TikTok")
                    .desired_width(width),
            );
            ui.add_space(2.0);
            ui.checkbox(
                &mut room.dual_layout,
                RichText::new("Diseño dual (landscape y portrait)").size(10.5),
            );
        });
        ui.add_space(6.0);
        let handle_ok = !room.handle.trim().is_empty();
        let title_ok = !room.title.trim().is_empty();
        let can_start = handle_ok && title_ok && !stream.busy;
        ui.horizontal_wrapped(|ui| {
            if button(ui, p, "Consultar elegibilidad", false, !stream.busy).clicked() {
                runtime.submit_stream(StreamAction::CheckEligibility);
                ui.ctx().request_repaint();
            }
            if button(
                ui,
                p,
                "Iniciar",
                true,
                can_start && stream.eligibility_checked && stream.can_go_live,
            )
            .clicked()
            {
                runtime.submit_stream(StreamAction::Start {
                    title: room.title.clone(),
                    dual_layout: room.dual_layout,
                });
                ui.ctx().request_repaint();
            }
            if button(
                ui,
                p,
                "Pausar",
                false,
                !stream.busy && matches!(stream.phase, RoomPhase::Live),
            )
            .clicked()
            {
                runtime.submit_stream(StreamAction::Pause);
                ui.ctx().request_repaint();
            }
            if button(
                ui,
                p,
                "Reanudar",
                false,
                !stream.busy && matches!(stream.phase, RoomPhase::Paused),
            )
            .clicked()
            {
                runtime.submit_stream(StreamAction::Resume);
                ui.ctx().request_repaint();
            }
            if button(
                ui,
                p,
                "Finalizar",
                false,
                !stream.busy && matches!(stream.phase, RoomPhase::Live | RoomPhase::Paused),
            )
            .clicked()
            {
                runtime.submit_stream(StreamAction::Stop);
                ui.ctx().request_repaint();
            }
        });
        if !stream.room_id.is_empty() {
            ui.add_space(4.0);
            ui.label(
                RichText::new(format!("Sala activa: {}", stream.room_id))
                    .size(10.0)
                    .color(p.text),
            );
        }
        ui.add_space(4.0);
        ui.label(
            RichText::new(
                "Las operaciones de sala usan el backend compartido de la app estable: crear sala, arrancar/detener relés RTMP en 127.0.0.1:19350 y 127.0.0.1:19351, y cerrar la sala en TikTok.",
            )
            .size(9.5)
            .color(p.dim),
        );
    });
}

pub(crate) fn multichat_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    chat: &mut ChatState,
    connect: &mut ConnectDraft,
    snapshot: &BackendSnapshot,
) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("MULTICHAT")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let tone = if snapshot.connected {
                    Tone::Good
                } else {
                    Tone::Bad
                };
                badge(ui, p, "SERVIDOR LOCAL", tone);
            });
        });
        if !snapshot.error.is_empty() {
            ui.label(
                RichText::new(redact_diagnostic_text(&snapshot.error))
                    .size(10.0)
                    .color(p.bad),
            );
        }
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);

        ui.label(
            RichText::new("PLATAFORMAS Y OBS")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        for key in ["tiktok", "twitch", "kick", "youtube"] {
            let fallback = PlatformSnapshot {
                platform: key.to_string(),
                name: platform_display_name(key).to_string(),
                state: "disconnected".to_string(),
                viewers: 0,
                detail: String::new(),
            };
            let platform = snapshot
                .platforms
                .iter()
                .find(|item| item.platform == key)
                .unwrap_or(&fallback);
            platform_card(ui, p, runtime, connect, platform);
        }
        obs_card(ui, p, runtime, &snapshot.obs);
        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);

        let feed = &snapshot.feed;
        let total = feed.len();
        let visible = feed
            .iter()
            .filter(|item| feed_item_visible(item, chat))
            .count();
        ui.horizontal_wrapped(|ui| {
            for (label, filter) in [
                ("Todos", FeedFilter::All),
                ("Seguidores", FeedFilter::Followers),
                ("Amigos", FeedFilter::Friends),
            ] {
                ui.selectable_value(&mut chat.filter, filter, RichText::new(label).size(10.5));
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.label(mono(format!("{visible:02}/{total:02}"), 10.0, p.muted));
            });
        });
        ui.add_space(2.0);
        ui.horizontal_wrapped(|ui| {
            ui.checkbox(
                &mut chat.hide_strangers,
                RichText::new("Ocultar desconocidos").size(10.5),
            );
            ui.checkbox(
                &mut chat.hide_gifts,
                RichText::new("Ocultar regalos").size(10.5),
            );
            ui.checkbox(
                &mut chat.hide_follows,
                RichText::new("Ocultar follows").size(10.5),
            );
            if mini_button(ui, p, if chat.paused { "Reanudar" } else { "Pausar" }).clicked() {
                chat.paused = !chat.paused;
            }
        });
        ui.add_space(4.0);
        if chat.paused {
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(10, 10))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.label(
                        RichText::new("Vista en pausa")
                            .size(11.0)
                            .strong()
                            .color(p.warn),
                    );
                    ui.label(
                        RichText::new(
                            "El feed queda congelado. Pulsa Reanudar para volver a mostrarlo.",
                        )
                        .size(10.5)
                        .color(p.muted),
                    );
                });
        } else if visible == 0 {
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(10, 10))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.label(RichText::new("Sin eventos para estos filtros").size(11.0).color(p.muted));
                    ui.label(
                        RichText::new("Cambia las pestañas o desactiva algún filtro para recuperar los eventos del servidor local.")
                            .size(10.5)
                            .color(p.dim),
                    );
                });
        } else {
            ScrollArea::vertical()
                .id_salt("native-feed-scroll")
                .max_height(324.0)
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    for item in feed.iter().filter(|item| feed_item_visible(item, chat)) {
                        feed_row(ui, p, item);
                        ui.add_space(4.0);
                    }
                });
        }
        ui.add_space(4.0);
        ui.label(
            RichText::new("Feed en tiempo real desde /api/multichat/history del servidor local; los filtros se aplican localmente sobre los eventos recibidos.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

fn connection_tone(state: &str) -> Tone {
    let lower = state.to_ascii_lowercase();
    if lower == "connected" || lower == "live" || lower == "ready" {
        Tone::Good
    } else if lower.contains("error") || lower.contains("failed") {
        Tone::Bad
    } else if lower.is_empty() || lower == "disconnected" || lower == "idle" {
        Tone::Neutral
    } else {
        Tone::Warn
    }
}

fn connection_active(state: &str) -> bool {
    matches!(connection_tone(state), Tone::Good)
}

fn platform_card(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    connect: &mut ConnectDraft,
    platform: &PlatformSnapshot,
) {
    Frame::new()
        .fill(p.panel_alt)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(3)
        .inner_margin(Margin::symmetric(8, 6))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.horizontal_wrapped(|ui| {
                ui.label(
                    RichText::new(&platform.name)
                        .size(11.0)
                        .strong()
                        .color(p.text),
                );
                let state = if platform.state.is_empty() {
                    "disconnected"
                } else {
                    platform.state.as_str()
                };
                badge(ui, p, &state.to_ascii_uppercase(), connection_tone(state));
                if platform.viewers > 0 {
                    ui.label(mono(format!("{} viewers", platform.viewers), 9.5, p.muted));
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if connection_active(state) {
                        if mini_button(ui, p, "Desconectar").clicked() {
                            runtime.send(BackendCommand::Disconnect {
                                platform: platform.platform.clone(),
                            });
                            ui.ctx().request_repaint();
                        }
                    } else {
                        let can_connect =
                            platform.platform != "tiktok" || !connect.tiktok.trim().is_empty();
                        if mini_button(ui, p, "Conectar").clicked() && can_connect {
                            runtime.send(BackendCommand::Connect {
                                platform: platform.platform.clone(),
                                value: connect.value_for(&platform.platform),
                            });
                            ui.ctx().request_repaint();
                        }
                    }
                });
            });
            match platform.platform.as_str() {
                "tiktok" => {
                    ui.add(
                        egui::TextEdit::singleline(&mut connect.tiktok)
                            .hint_text("Usuario de TikTok LIVE")
                            .desired_width(f32::INFINITY),
                    );
                }
                "kick" => {
                    ui.add(
                        egui::TextEdit::singleline(&mut connect.kick)
                            .hint_text("Canal de Kick (opcional)")
                            .desired_width(f32::INFINITY),
                    );
                }
                "youtube" => {
                    ui.add(
                        egui::TextEdit::singleline(&mut connect.youtube)
                            .hint_text("Fuente de YouTube (opcional)")
                            .desired_width(f32::INFINITY),
                    );
                }
                _ => {}
            }
            if !platform.detail.is_empty() {
                ui.label(
                    RichText::new(redact_diagnostic_text(&platform.detail))
                        .size(9.5)
                        .color(p.muted),
                );
            }
        });
}

fn obs_card(ui: &mut egui::Ui, p: &Palette, runtime: &BackendRuntime, obs: &ObsSnapshot) {
    Frame::new()
        .fill(p.panel_alt)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(3)
        .inner_margin(Margin::symmetric(8, 6))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            let state = if obs.state.is_empty() {
                "disconnected"
            } else {
                obs.state.as_str()
            };
            ui.horizontal_wrapped(|ui| {
                ui.label(
                    RichText::new("OBS Studio")
                        .size(11.0)
                        .strong()
                        .color(p.text),
                );
                badge(ui, p, &state.to_ascii_uppercase(), connection_tone(state));
                if !obs.current_scene.is_empty() {
                    ui.label(
                        RichText::new(format!("Escena: {}", obs.current_scene))
                            .size(9.5)
                            .color(p.muted),
                    );
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if connection_active(state) {
                        if mini_button(ui, p, "Desconectar").clicked() {
                            runtime.send(BackendCommand::Disconnect {
                                platform: "obs".to_string(),
                            });
                            ui.ctx().request_repaint();
                        }
                    } else if mini_button(ui, p, "Conectar").clicked() {
                        runtime.send(BackendCommand::Connect {
                            platform: "obs".to_string(),
                            value: String::new(),
                        });
                        ui.ctx().request_repaint();
                    }
                });
            });
            if !obs.error.is_empty() {
                ui.label(
                    RichText::new(redact_diagnostic_text(&obs.error))
                        .size(10.0)
                        .color(p.bad),
                );
            } else if !obs.scenes.is_empty() {
                ui.label(
                    RichText::new(format!("{} escenas disponibles", obs.scenes.len()))
                        .size(9.5)
                        .color(p.muted),
                );
            }
        });
}

pub(crate) fn feed_row(ui: &mut egui::Ui, p: &Palette, item: &FeedMessage) {
    Frame::new()
        .fill(p.panel_alt)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(3)
        .inner_margin(Margin::symmetric(8, 6))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(mono(item.time.clone(), 9.5, p.dim));
                ui.label(
                    RichText::new(platform_display_name(&item.platform))
                        .size(9.5)
                        .color(p.accent),
                );
                let short_id: String = item.id.chars().take(10).collect();
                ui.label(mono(short_id, 9.0, p.dim));
                ui.label(
                    RichText::new(item.user.clone())
                        .size(11.0)
                        .strong()
                        .color(p.text),
                );
                badge(ui, p, item.kind.label(), item.kind.tone());
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(RichText::new(item.audience.label()).size(9.5).color(p.dim));
                });
            });
            ui.label(RichText::new(item.body.clone()).size(10.5).color(p.muted));
        });
}

pub(crate) fn hud_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    hud: &mut HudState,
) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("HUD FLOTANTE")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let (label, tone) = if hud.enabled {
                    ("ACTIVO", Tone::Good)
                } else {
                    ("OCULTO", Tone::Neutral)
                };
                status_badge(ui, p, label, tone);
            });
        });
        ui.label(
            RichText::new("Superficie neutral independiente del tema de escritorio. VIEWERS solo muestra plataformas conectadas con audiencia; sin fuentes conectadas o con cero queda en estado neutral, sin ceros.")
                .size(10.5)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);

        hud_preview(ui, p, hud);
        ui.add_space(6.0);

        ui.label(
            RichText::new("VISIBILIDAD")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.checkbox(&mut hud.enabled, RichText::new("Habilitar HUD").size(10.5));
            ui.checkbox(
                &mut hud.auto_show_on_minimize,
                RichText::new("Auto al minimizar").size(10.5),
            );
            ui.checkbox(
                &mut hud.always_on_top,
                RichText::new("Siempre encima").size(10.5),
            );
            ui.checkbox(
                &mut hud.click_through,
                RichText::new("Clic a través").size(10.5),
            );
        });
        ui.add_space(2.0);

        ui.label(
            RichText::new("GEOMETRÍA · LIENZO DE REFERENCIA 1920x1080")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("X").size(10.0).color(p.muted));
            ui.add(
                DragValue::new(&mut hud.x)
                    .speed(1.0)
                    .range(0.0..=HUD_STAGE_WIDTH)
                    .suffix(" px"),
            );
            ui.label(RichText::new("Y").size(10.0).color(p.muted));
            ui.add(
                DragValue::new(&mut hud.y)
                    .speed(1.0)
                    .range(0.0..=HUD_STAGE_HEIGHT)
                    .suffix(" px"),
            );
            ui.label(RichText::new("Ancho").size(10.0).color(p.muted));
            ui.add(
                DragValue::new(&mut hud.width)
                    .speed(1.0)
                    .range(240.0..=960.0)
                    .suffix(" px"),
            );
            ui.label(RichText::new("Alto").size(10.0).color(p.muted));
            ui.add(
                DragValue::new(&mut hud.height)
                    .speed(1.0)
                    .range(200.0..=HUD_STAGE_HEIGHT)
                    .suffix(" px"),
            );
        });
        ui.horizontal_wrapped(|ui| {
            for (label, preset) in [
                ("Arriba izq.", CornerPreset::TopLeft),
                ("Arriba der.", CornerPreset::TopRight),
                ("Abajo izq.", CornerPreset::BottomLeft),
                ("Abajo der.", CornerPreset::BottomRight),
                ("Centro", CornerPreset::Center),
            ] {
                if mini_button(ui, p, label).clicked() {
                    apply_hud_preset(hud, preset);
                }
            }
        });
        ui.add_space(2.0);

        ui.horizontal(|ui| {
            ui.label(RichText::new("Opacidad de fondo").size(10.5).color(p.muted));
            ui.add(egui::Slider::new(&mut hud.opacity, 0.10..=1.0).show_value(false));
            ui.label(mono(format!("{:.0}%", hud.opacity * 100.0), 10.0, p.text));
        });
        ui.add_space(2.0);

        ui.label(
            RichText::new("FILTROS DE CONTENIDO")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.checkbox(&mut hud.show_viewers, RichText::new("VIEWERS").size(10.5));
            ui.checkbox(&mut hud.show_chat, RichText::new("Chat").size(10.5));
            ui.checkbox(&mut hud.show_gifts, RichText::new("Regalos").size(10.5));
            ui.checkbox(
                &mut hud.show_follows,
                RichText::new("Seguidores").size(10.5),
            );
            ui.checkbox(
                &mut hud.show_subscriptions,
                RichText::new("Suscripciones").size(10.5),
            );
            ui.checkbox(
                &mut hud.show_shares,
                RichText::new("Compartidos").size(10.5),
            );
            ui.checkbox(
                &mut hud.show_special,
                RichText::new("Eventos especiales").size(10.5),
            );
        });
        ui.add_space(2.0);

        ui.label(
            RichText::new("FUENTES DE VISTA PREVIA · SIMULACIÓN LOCAL")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            for platform in &mut hud.preview_platforms {
                ui.checkbox(
                    &mut platform.connected,
                    RichText::new(platform.name.clone()).size(10.5),
                );
                ui.label(mono(format!("(muestra {})", platform.viewers), 9.5, p.dim));
            }
        });
        ui.add_space(4.0);
        ui.horizontal_wrapped(|ui| {
            if mini_button(ui, p, "Actualizar vista").clicked() {
                runtime.send(BackendCommand::Refresh);
                hud.last_action =
                    "Vista previa actualizada con el estado del servidor.".to_string();
            }
            if mini_button(ui, p, "Reiniciar HUD").clicked() {
                let _ = hud_store::load_into(hud);
                hud.last_action = "Configuración del HUD recargada desde disco.".to_string();
            }
            if mini_button(ui, p, "Restaurar valores").clicked() {
                hud_store::reset(hud);
                hud.last_action = "HUD restaurado a valores predeterminados.".to_string();
            }
        });
        ui.label(
            RichText::new(hud.last_action.as_str())
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn hud_preview(ui: &mut egui::Ui, p: &Palette, hud: &HudState) {
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(Vec2::new(width, 164.0), Sense::hover());
    let painter = ui.painter_at(rect);
    let alpha = ((hud.opacity.clamp(0.10, 1.0) * 224.0).round() as u8).max(30);
    let glass = Color32::from_rgba_unmultiplied(16, 18, 20, alpha);
    let border = Color32::from_rgba_unmultiplied(232, 236, 240, 40);
    let bright = Color32::from_rgba_unmultiplied(238, 241, 243, 232);
    let dim = Color32::from_rgba_unmultiplied(180, 188, 195, 210);
    painter.rect_filled(rect, 4, glass);
    painter.rect_stroke(rect, 4, Stroke::new(1.0, border), StrokeKind::Inside);

    let active_filters = [
        hud.show_viewers,
        hud.show_chat,
        hud.show_gifts,
        hud.show_follows,
        hud.show_subscriptions,
        hud.show_shares,
        hud.show_special,
    ]
    .iter()
    .filter(|enabled| **enabled)
    .count();
    let left = rect.left() + 10.0;
    painter.text(
        Pos2::new(left, rect.top() + 8.0),
        Align2::LEFT_TOP,
        "HUD FLOTANTE · VISTA PREVIA",
        FontId::proportional(8.5),
        dim,
    );
    painter.text(
        Pos2::new(rect.right() - 10.0, rect.top() + 8.0),
        Align2::RIGHT_TOP,
        format!("{active_filters}/7 FILTROS"),
        FontId::monospace(8.0),
        p.accent,
    );

    if !hud.enabled {
        painter.text(
            rect.center(),
            Align2::CENTER_CENTER,
            "HUD oculto",
            FontId::proportional(12.0),
            bright,
        );
        return;
    }

    let summary = summarize_hud_viewers(&hud.preview_platforms);
    if hud.show_viewers {
        painter.text(
            Pos2::new(left, rect.top() + 26.0),
            Align2::LEFT_TOP,
            "VIEWERS",
            FontId::proportional(8.5),
            dim,
        );
        match summary.total {
            Some(total) => {
                painter.text(
                    Pos2::new(left, rect.top() + 38.0),
                    Align2::LEFT_TOP,
                    total.to_string(),
                    FontId::monospace(23.0),
                    bright,
                );
                let mut row_y = rect.top() + 68.0;
                for (name, viewers) in summary.platforms.iter().take(4) {
                    painter.text(
                        Pos2::new(left, row_y),
                        Align2::LEFT_TOP,
                        name.clone(),
                        FontId::proportional(10.0),
                        dim,
                    );
                    painter.text(
                        Pos2::new(rect.right() - 10.0, row_y),
                        Align2::RIGHT_TOP,
                        viewers.to_string(),
                        FontId::monospace(10.0),
                        bright,
                    );
                    row_y += 14.0;
                }
            }
            None => {
                painter.text(
                    Pos2::new(left, rect.top() + 42.0),
                    Align2::LEFT_TOP,
                    "Sin plataformas conectadas",
                    FontId::proportional(12.0),
                    bright,
                );
                painter.text(
                    Pos2::new(left, rect.top() + 62.0),
                    Align2::LEFT_TOP,
                    "Estado neutral: no se muestran ceros",
                    FontId::proportional(9.0),
                    dim,
                );
            }
        }
    } else {
        painter.text(
            Pos2::new(left, rect.top() + 42.0),
            Align2::LEFT_TOP,
            "VIEWERS oculto por filtro",
            FontId::proportional(11.0),
            bright,
        );
    }

    let filters_line = match (hud.show_chat, hud.show_gifts, hud.show_follows) {
        (true, true, true) => "Chat, regalos y follows visibles",
        (true, false, _) => "Chat visible · regalos ocultos",
        (false, true, _) => "Regalos visibles · chat oculto",
        _ => "Feed de actividad atenuado por filtros",
    };
    painter.text(
        Pos2::new(left, rect.bottom() - 12.0),
        Align2::LEFT_BOTTOM,
        filters_line,
        FontId::proportional(9.0),
        dim,
    );
}
