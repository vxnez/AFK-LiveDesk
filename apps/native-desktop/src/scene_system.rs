use crate::model::*;
use crate::relay_diag::*;
use crate::shell::NativeDesktop;
use crate::ui::*;
use eframe::egui::{self, Align, Frame, Layout, Margin, RichText, ScrollArea, Sense, Stroke};

impl NativeDesktop {
    pub(crate) fn scene_workspace(
        &mut self,
        ui: &mut egui::Ui,
        p: &Palette,
        status: &BackendStatus,
    ) {
        let enabled_rules = self.rules.iter().filter(|rule| rule.enabled).count();
        let alert_rules = self
            .rules
            .iter()
            .filter(|rule| rule.enabled && rule.action.to_ascii_lowercase().contains("alerta"))
            .count();
        let metrics = [
            MetricCard {
                label: "REGLAS ACTIVAS",
                value: format!("{enabled_rules}/{}", self.rules.len()),
                detail: "lista unificada local".to_string(),
                tone: if enabled_rules > 0 {
                    Tone::Good
                } else {
                    Tone::Neutral
                },
            },
            MetricCard {
                label: "ALERTAS ACTIVAS",
                value: alert_rules.to_string(),
                detail: "acciones con aviso visual".to_string(),
                tone: if alert_rules > 0 {
                    Tone::Accent
                } else {
                    Tone::Neutral
                },
            },
            MetricCard {
                label: "MEDIA DE EJEMPLO",
                value: DEMO_MEDIA.len().to_string(),
                detail: "referencias de inventario".to_string(),
                tone: Tone::Neutral,
            },
            MetricCard {
                label: "URLS OBS",
                value: OVERLAY_LINKS.len().to_string(),
                detail: "enlaces canónicos fijos".to_string(),
                tone: Tone::Accent,
            },
        ];
        metric_cards(ui, p, &metrics);
        ui.add_space(8.0);

        let rules = &mut self.rules;
        let ranking = &mut self.ranking;
        let ranking_notice = &mut self.ranking_notice;
        let notice = &mut self.notice;
        if ui.available_width() >= 780.0 {
            ui.columns(2, |cols| {
                rules_pane(&mut cols[0], p, &mut *rules);
                cols[0].add_space(8.0);
                actions_pane(&mut cols[0], p);
                media_ranking_pane(&mut cols[1], p, &mut *ranking, &mut *ranking_notice);
            });
        } else {
            rules_pane(ui, p, &mut *rules);
            ui.add_space(8.0);
            actions_pane(ui, p);
            ui.add_space(8.0);
            media_ranking_pane(ui, p, &mut *ranking, &mut *ranking_notice);
        }
        ui.add_space(8.0);

        let base = service_url(status);
        overlays_pane(ui, p, &base, &mut *notice);
    }

    pub(crate) fn system_workspace(
        &mut self,
        ui: &mut egui::Ui,
        p: &Palette,
        status: &BackendStatus,
    ) {
        let metrics = [
            MetricCard {
                label: "TEMA",
                value: if self.dark { "Oscuro" } else { "Claro" }.to_string(),
                detail: if self.dark {
                    "Predeterminado de la shell"
                } else {
                    "Contraste alto"
                }
                .to_string(),
                tone: Tone::Accent,
            },
            MetricCard {
                label: "SESIÓN",
                value: match status.session.state {
                    ProbeState::Ready => "Presente",
                    ProbeState::Warning => "Vacía",
                    ProbeState::Missing => "Ausente",
                    ProbeState::Invalid => "Inválida",
                    ProbeState::Unknown => "Sondeando",
                }
                .to_string(),
                detail: "cookies.json · sin leer valores".to_string(),
                tone: status.session.state.tone(),
            },
            MetricCard {
                label: "DIAGNÓSTICO",
                value: "Saneado".to_string(),
                detail: format!("{} sondas automáticas", status.ticks),
                tone: Tone::Good,
            },
            MetricCard {
                label: "SHELL NATIVA",
                value: format!("v{APP_VERSION}"),
                detail: "Rust + egui · eframe".to_string(),
                tone: Tone::Neutral,
            },
        ];
        metric_cards(ui, p, &metrics);
        ui.add_space(8.0);

        let dark = &mut self.dark;
        let notice = &mut self.notice;
        if ui.available_width() >= 780.0 {
            ui.columns(2, |cols| {
                appearance_pane(&mut cols[0], p, &mut *dark);
                session_pane(&mut cols[1], p, status);
            });
            ui.add_space(8.0);
            ui.columns(2, |cols| {
                diagnostics_pane(&mut cols[0], p, status, *dark, self.workspace, &mut *notice);
                shortcuts_pane(&mut cols[1], p);
            });
        } else {
            appearance_pane(ui, p, &mut *dark);
            ui.add_space(8.0);
            session_pane(ui, p, status);
            ui.add_space(8.0);
            diagnostics_pane(ui, p, status, *dark, self.workspace, &mut *notice);
            ui.add_space(8.0);
            shortcuts_pane(ui, p);
        }
    }
}

pub(crate) fn rules_pane(ui: &mut egui::Ui, p: &Palette, rules: &mut [AutomationRule]) {
    card(ui, p, |ui| {
        let active = rules.iter().filter(|rule| rule.enabled).count();
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("REGLAS UNIFICADAS")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                badge(
                    ui,
                    p,
                    &format!("{active}/{} ACTIVAS", rules.len()),
                    Tone::Neutral,
                );
            });
        });
        ui.label(
            RichText::new("Disparadores y acciones en una sola lista local. Los cambios solo viven en esta shell.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        for rule in rules.iter_mut() {
            let name = rule.name;
            let enabled_now = rule.enabled;
            let label_color = if enabled_now { p.text } else { p.muted };
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(8, 6))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.horizontal(|ui| {
                        ui.checkbox(
                            &mut rule.enabled,
                            RichText::new(name).size(11.5).strong().color(label_color),
                        );
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            badge(
                                ui,
                                p,
                                rule.trigger,
                                if enabled_now {
                                    Tone::Accent
                                } else {
                                    Tone::Neutral
                                },
                            );
                        });
                    });
                    ui.label(
                        RichText::new(format!("Acción: {}", rule.action))
                            .size(10.0)
                            .color(p.muted),
                    );
                });
            ui.add_space(4.0);
        }
        ui.label(
            RichText::new("El motor real de reglas y acciones sigue en la app estable; aquí no se ejecutan automatizaciones.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn actions_pane(ui: &mut egui::Ui, p: &Palette) {
    const ACTIONS: [(&str, &str); 4] = [
        (
            "Alerta en pantalla",
            "Reproduce la media y el texto definidos por la regla.",
        ),
        (
            "Soundboard",
            "Atajos globales y reproducción local en la app estable.",
        ),
        (
            "Puntos y ranking",
            "Suma puntos por usuario; el reinicio es por sala.",
        ),
        (
            "Meta y HUD",
            "Actualiza la meta de espectadores y el resumen del HUD.",
        ),
    ];
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("ACCIONES")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                badge(ui, p, "CATÁLOGO DELEGADO", Tone::Neutral);
            });
        });
        ui.label(
            RichText::new("Acciones disponibles para reglas y soundboard. La ejecución real permanece en la app estable.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        for (name, detail) in ACTIONS {
            ui.horizontal_wrapped(|ui| {
                dot(ui, p.accent, 2.5);
                ui.label(RichText::new(name).size(11.0).strong().color(p.text));
                ui.label(RichText::new(detail).size(10.0).color(p.muted));
            });
        }
        ui.add_space(2.0);
        ui.label(
            RichText::new("Esta shell no dispara acciones ni reproduce audio; declara las acciones para la transición.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn media_ranking_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    ranking: &mut [RankEntry],
    ranking_notice: &mut String,
) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("MEDIA Y ALERTAS")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                badge(ui, p, "CATÁLOGO DE EJEMPLO", Tone::Neutral);
            });
        });
        ui.label(
            RichText::new("Inventario de referencia para alertas y media. Los archivos reales los sirve el servidor local.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        for item in &DEMO_MEDIA {
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(8, 5))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.horizontal(|ui| {
                        badge(ui, p, item.kind, Tone::Neutral);
                        ui.label(RichText::new(item.name).size(10.5).color(p.text));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.label(mono(item.meta, 9.5, p.dim));
                        });
                    });
                });
            ui.add_space(4.0);
        }

        ui.add_space(2.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("RANKING POR SALA")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if mini_button(ui, p, "Reiniciar ranking").clicked() {
                    for entry in ranking.iter_mut() {
                        entry.points = 0;
                    }
                    *ranking_notice =
                        "Reinicio local por sala aplicado al ranking de ejemplo.".to_string();
                }
            });
        });
        for (index, entry) in ranking.iter().enumerate() {
            ui.horizontal(|ui| {
                ui.label(mono(format!("{:02}", index + 1), 10.0, p.dim));
                ui.label(RichText::new(entry.name).size(11.0).color(p.text));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(mono(entry.points.to_string(), 11.0, p.text));
                });
            });
        }
        ui.label(
            RichText::new(ranking_notice.as_str())
                .size(9.5)
                .color(p.muted),
        );
        ui.label(
            RichText::new("Contrato conservado: los rankings se reinician por sala; esta acción solo reinicia los puntos de ejemplo.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn overlays_pane(ui: &mut egui::Ui, p: &Palette, base: &str, notice: &mut String) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("URLS DE OVERLAYS · OBS BROWSER SOURCE")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                badge(ui, p, "HTML/CSS/JS SIN CAMBIOS", Tone::Good);
            });
        });
        ui.label(
            RichText::new("Enlaces canónicos servidos por el servicio local. No se agregan ni reescriben parámetros de apariencia ov_*; las fuentes de OBS siguen funcionando.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        if ui.available_width() >= 680.0 {
            ui.columns(2, |cols| {
                for pair in OVERLAY_LINKS.chunks(2) {
                    overlay_link_card(&mut cols[0], p, pair[0].0, pair[0].1, base, notice);
                    cols[0].add_space(4.0);
                    if let Some(second) = pair.get(1) {
                        overlay_link_card(&mut cols[1], p, second.0, second.1, base, notice);
                    }
                    cols[1].add_space(4.0);
                }
            });
        } else {
            for (name, path) in OVERLAY_LINKS {
                overlay_link_card(ui, p, name, path, base, notice);
                ui.add_space(4.0);
            }
        }
        ui.label(
            RichText::new(
                "Puertos RTMP fijos: 127.0.0.1:19350 (landscape) y 127.0.0.1:19351 (portrait).",
            )
            .size(9.5)
            .color(p.dim),
        );
    });
}

pub(crate) fn overlay_link_card(
    ui: &mut egui::Ui,
    p: &Palette,
    name: &str,
    path: &str,
    base: &str,
    notice: &mut String,
) {
    let url = canonical_overlay_url(base, path);
    Frame::new()
        .fill(p.panel_alt)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(3)
        .inner_margin(Margin::symmetric(8, 6))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(RichText::new(name).size(11.0).strong().color(p.text));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if mini_button(ui, p, "Copiar").clicked() {
                        ui.ctx().copy_text(url.clone());
                        *notice = format!("URL canónica copiada: {name}");
                    }
                });
            });
            ui.label(
                RichText::new(url.as_str())
                    .monospace()
                    .size(9.5)
                    .color(p.muted),
            );
        });
}

pub(crate) fn theme_choice(
    ui: &mut egui::Ui,
    p: &Palette,
    title: &str,
    subtitle: &str,
    selected: bool,
) -> egui::Response {
    let response = Frame::new()
        .fill(if selected { p.accent_soft } else { p.panel_alt })
        .stroke(Stroke::new(1.0, if selected { p.accent } else { p.border }))
        .corner_radius(4)
        .inner_margin(Margin::same(10))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(RichText::new(title).size(12.0).strong().color(if selected {
                    p.text
                } else {
                    p.muted
                }));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    badge(
                        ui,
                        p,
                        if selected { "ACTIVO" } else { "ELEGIR" },
                        if selected {
                            Tone::Accent
                        } else {
                            Tone::Neutral
                        },
                    );
                });
            });
            ui.label(RichText::new(subtitle).size(10.0).color(p.muted));
        })
        .response;
    response.interact(Sense::click())
}

pub(crate) fn appearance_pane(ui: &mut egui::Ui, p: &Palette, dark: &mut bool) {
    card(ui, p, |ui| {
        ui.label(
            RichText::new("APARIENCIA")
                .size(10.0)
                .strong()
                .color(p.accent),
        );
        ui.label(
            RichText::new("Paleta neutral sobria con bordes de 1 px, rejilla de 4 px y cifras monoespaciadas para métricas, puertos y contadores.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        let current = *dark;
        if theme_choice(
            ui,
            p,
            "Oscuro",
            "Predeterminado. Superficie carbón neutral y acento azul acero contenido.",
            current,
        )
        .clicked()
        {
            *dark = true;
            apply_theme(ui.ctx(), true);
        }
        ui.add_space(4.0);
        if theme_choice(
            ui,
            p,
            "Claro",
            "Superficie clara con contraste alto para escritorios luminosos.",
            !current,
        )
        .clicked()
        {
            *dark = false;
            apply_theme(ui.ctx(), false);
        }
        ui.add_space(4.0);
        ui.label(
            RichText::new("El HUD flotante conserva una superficie neutral semitransparente, independiente de este tema de escritorio.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn info_line(ui: &mut egui::Ui, p: &Palette, label: &str, value: &str) {
    ui.horizontal_wrapped(|ui| {
        ui.label(RichText::new(label).size(10.0).strong().color(p.muted));
        ui.label(RichText::new(value).size(10.5).color(p.text));
    });
}

pub(crate) fn session_pane(ui: &mut egui::Ui, p: &Palette, status: &BackendStatus) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("SESIÓN Y COOKIES")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                status_badge(
                    ui,
                    p,
                    status.session.state.badge(),
                    status.session.state.tone(),
                );
            });
        });
        ui.label(
            RichText::new("Solo se comprueba la presencia del archivo de sesión; nunca se leen ni muestran valores de cookies.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.label(
            RichText::new("RUTA LÓGICA")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.label(mono(
            r"%APPDATA%\app.afklivedesk.desktop\cookies.json",
            10.0,
            p.text,
        ));
        ui.add_space(4.0);
        info_line(ui, p, "Estado:", status.session.detail.as_str());
        info_line(
            ui,
            p,
            "Valores:",
            "ocultos por contrato; los diagnósticos se sanean antes de mostrarse o copiarse.",
        );
        info_line(
            ui,
            p,
            "Login:",
            "WebView2 efímero reservado para la app estable; esta shell no abre sesión.",
        );
        ui.add_space(4.0);
        ui.label(
            RichText::new(
                "Errores y diagnósticos nunca incluyen cookies, tokens ni claves de transmisión.",
            )
            .size(9.5)
            .color(p.dim),
        );
    });
}

pub(crate) fn diagnostics_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    status: &BackendStatus,
    dark: bool,
    workspace: Workspace,
    notice: &mut String,
) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("DIAGNÓSTICO SANEADO")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if mini_button(ui, p, "Copiar diagnóstico").clicked() {
                    let report = build_diagnostics_report(status, dark, workspace);
                    ui.ctx().copy_text(report);
                    *notice = "Diagnóstico saneado copiado.".to_string();
                }
            });
        });
        ui.label(
            RichText::new("Resumen de sondas automáticas cada 3 segundos. Rutas de usuario y parámetros sensibles se redactan antes de mostrarse.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        let report = build_diagnostics_report(status, dark, workspace);
        Frame::new()
            .fill(p.input)
            .stroke(Stroke::new(1.0, p.border))
            .corner_radius(3)
            .inner_margin(Margin::same(8))
            .show(ui, |ui| {
                ui.set_min_width(ui.available_width());
                ScrollArea::vertical()
                    .id_salt("native-diagnostics-scroll")
                    .max_height(196.0)
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        ui.label(mono(report.as_str(), 9.5, p.muted));
                    });
            });
        ui.add_space(4.0);
        ui.label(
            RichText::new("Detección de solo lectura: no inicia procesos, no descarga archivos y no modifica el entorno.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn shortcut_row(ui: &mut egui::Ui, p: &Palette, keys: &str, label: &str) {
    ui.horizontal(|ui| {
        Frame::new()
            .fill(p.panel_alt)
            .stroke(Stroke::new(1.0, p.border))
            .corner_radius(3)
            .inner_margin(Margin::symmetric(6, 2))
            .show(ui, |ui| {
                ui.label(mono(keys, 9.5, p.text));
            });
        ui.label(RichText::new(label).size(10.5).color(p.muted));
    });
}

pub(crate) fn shortcuts_pane(ui: &mut egui::Ui, p: &Palette) {
    card(ui, p, |ui| {
        ui.label(RichText::new("ATAJOS").size(10.0).strong().color(p.accent));
        ui.label(
            RichText::new("Atajos de teclado de esta shell nativa. Se ignoran mientras escribes en un campo de texto.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        shortcut_row(ui, p, "Ctrl + 1", "En Vivo / Control");
        shortcut_row(ui, p, "Ctrl + 2", "Emisión · Go Live");
        shortcut_row(ui, p, "Ctrl + 3", "Escena y Eventos");
        shortcut_row(ui, p, "Ctrl + 4", "Sistema");
        shortcut_row(ui, p, "Ctrl + B", "Mostrar u ocultar inspector");
        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.label(
            RichText::new("ATAJOS GLOBALES DEL SOUNDBOARD")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.label(
            RichText::new("Los atajos globales del soundboard y del HUD siguen registrados en la app estable. Esta shell no captura teclas fuera de su ventana.")
                .size(10.0)
                .color(p.muted),
        );
    });
}
