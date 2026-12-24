use crate::acquisition::AcquisitionState;
use crate::model::*;
use crate::relay_diag::*;
use crate::ui::*;
use eframe::egui::{self, Align, Layout, RichText, ScrollArea};

pub(crate) fn inspector_panel(
    ui: &mut egui::Ui,
    p: &Palette,
    status: &BackendStatus,
    acquisition: &AcquisitionState,
    dark: bool,
    workspace: Workspace,
    hud: &HudState,
) -> Option<Workspace> {
    let mut target = None;
    let service = service_url(status);
    let host = service
        .strip_prefix("http://")
        .unwrap_or(&service)
        .to_string();
    let summary = summarize_hud_viewers(&hud.preview_platforms);
    ui.horizontal(|ui| {
        ui.label(
            RichText::new("TELEMETRÍA")
                .size(10.0)
                .strong()
                .color(p.text),
        );
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let (label, tone) = if !status.checked {
                ("SONDEO", Tone::Warn)
            } else if status.healthy {
                ("EN LÍNEA", Tone::Good)
            } else {
                ("SIN ENLACE", Tone::Bad)
            };
            status_badge(ui, p, label, tone);
        });
    });
    hairline(ui, p);
    ScrollArea::vertical()
        .id_salt("native-inspector-scroll")
        .auto_shrink([false, false])
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.add_space(4.0);
            ui.label(
                RichText::new("SERVICIO LOCAL")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            detail_row(ui, p, "Dirección", host.as_str(), true, None);
            detail_row(
                ui,
                p,
                "Salud",
                if !status.checked {
                    "Comprobando"
                } else if status.healthy {
                    "200 en /api/health"
                } else {
                    "Sin respuesta"
                },
                true,
                Some(if status.healthy {
                    Tone::Good
                } else {
                    Tone::Bad
                }),
            );
            detail_row(ui, p, "Sondas", &status.ticks.to_string(), true, None);

            ui.add_space(8.0);
            hairline(ui, p);
            ui.add_space(4.0);
            ui.label(
                RichText::new("RELÉS RTMP")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            detail_row(
                ui,
                p,
                "19350 · landscape",
                if status.relay_landscape {
                    "Escuchando"
                } else {
                    "Inactivo"
                },
                true,
                Some(if status.relay_landscape {
                    Tone::Good
                } else {
                    Tone::Neutral
                }),
            );
            detail_row(
                ui,
                p,
                "19351 · portrait",
                if status.relay_portrait {
                    "Escuchando"
                } else {
                    "Inactivo"
                },
                true,
                Some(if status.relay_portrait {
                    Tone::Good
                } else {
                    Tone::Neutral
                }),
            );

            ui.add_space(8.0);
            hairline(ui, p);
            ui.add_space(4.0);
            ui.label(
                RichText::new("COMPONENTES")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            detail_row(
                ui,
                p,
                "ffmpeg.exe",
                status.ffmpeg.state.badge(),
                true,
                Some(status.ffmpeg.state.tone()),
            );
            detail_row(
                ui,
                p,
                "SDK local",
                status.sdk.state.badge(),
                true,
                Some(status.sdk.state.tone()),
            );
            detail_row(
                ui,
                p,
                "cookies.json",
                status.session.state.badge(),
                true,
                Some(status.session.state.tone()),
            );

            ui.add_space(8.0);
            hairline(ui, p);
            ui.add_space(4.0);
            ui.label(
                RichText::new("ACCIONES DE ADQUISICIÓN")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            detail_row(
                ui,
                p,
                "ffmpeg",
                acquisition.ffmpeg.phase.label(),
                true,
                Some(acquisition.ffmpeg.phase.tone()),
            );
            detail_row(
                ui,
                p,
                "SDK local",
                acquisition.sdk.phase.label(),
                true,
                Some(acquisition.sdk.phase.tone()),
            );
            detail_row(
                ui,
                p,
                "Sesión",
                acquisition.qr.phase.label(),
                true,
                Some(acquisition.qr.phase.tone()),
            );
            if !acquisition.qr.message.is_empty() {
                ui.label(
                    RichText::new(redact_diagnostic_text(&acquisition.qr.message))
                        .size(9.5)
                        .color(p.dim),
                );
            }
            if let Some(size) = acquisition.qr.image_size {
                ui.label(mono(format!("QR {} x {}", size[0], size[1]), 9.5, p.dim));
            }
            ui.add_space(8.0);
            hairline(ui, p);
            ui.add_space(4.0);
            ui.label(
                RichText::new("HUD · VISTA PREVIA")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            let viewer_line = match summary.total {
                Some(total) if hud.show_viewers => total.to_string(),
                Some(_) => "Oculto".to_string(),
                None => "Neutral".to_string(),
            };
            detail_row(
                ui,
                p,
                "VIEWERS",
                viewer_line.as_str(),
                true,
                Some(if summary.total.is_some() && hud.show_viewers {
                    Tone::Accent
                } else {
                    Tone::Neutral
                }),
            );
            detail_row(
                ui,
                p,
                "Opacidad",
                format!("{:.0}%", hud.opacity * 100.0).as_str(),
                true,
                None,
            );
            detail_row(
                ui,
                p,
                "Tema",
                if dark { "Oscuro" } else { "Claro" },
                false,
                None,
            );

            ui.add_space(8.0);
            hairline(ui, p);
            ui.add_space(4.0);
            ui.label(RichText::new("IR A").size(9.5).strong().color(p.muted));
            for item in Workspace::ALL {
                let selected = item == workspace;
                let response = ui.selectable_label(
                    selected,
                    RichText::new(format!("Ctrl+{}  {}", item.index(), item.short_title()))
                        .size(10.5)
                        .color(if selected { p.text } else { p.muted }),
                );
                if response.clicked() {
                    target = Some(item);
                }
            }
            ui.add_space(10.0);
            ui.label(
                RichText::new(
                    "Datos saneados: sin rutas de usuario, tokens ni valores de cookies.",
                )
                .size(9.5)
                .color(p.dim),
            );
        });
    target
}
