use crate::acquisition::AcquisitionState;
use crate::backend::{BackendCommand, BackendRuntime, BackendSnapshot};
use crate::model::*;
use crate::relay_diag::*;
use crate::shell::NativeDesktop;
use crate::system_shell::SystemShell;
use crate::ui::*;
use eframe::egui::{
    self, Align, Frame, Layout, Margin, Rect, RichText, ScrollArea, Sense, Stroke, Vec2,
};

impl NativeDesktop {
    pub(crate) fn scene_workspace(
        &mut self,
        ui: &mut egui::Ui,
        p: &Palette,
        status: &BackendStatus,
        snapshot: &BackendSnapshot,
    ) {
        let enabled_rules = snapshot.rules.iter().filter(|rule| rule.enabled).count();
        let alert_rules = snapshot
            .rules
            .iter()
            .filter(|rule| rule.enabled && rule.action.to_ascii_lowercase().contains("alerta"))
            .count();
        let metrics = [
            MetricCard {
                label: "REGLAS ACTIVAS",
                value: format!("{enabled_rules}/{}", snapshot.rules.len()),
                detail: "servidor local /api/multichat/rules".to_string(),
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
                label: "MEDIA",
                value: snapshot.media.len().to_string(),
                detail: "archivos del servidor local /api/media".to_string(),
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

        if !snapshot.ops_notice.is_empty() {
            ui.label(
                RichText::new(&snapshot.ops_notice)
                    .size(10.0)
                    .color(p.muted),
            );
        }
        let runtime = &self.runtime;
        let scene = &mut self.scene;
        let notice = &mut self.notice;
        if ui.available_width() >= 780.0 {
            ui.columns(2, |cols| {
                rules_pane(&mut cols[0], p, runtime, snapshot, scene);
                cols[0].add_space(8.0);
                actions_pane(&mut cols[0], p);
                cols[0].add_space(8.0);
                stream_controls_pane(&mut cols[0], p, runtime, snapshot);
                media_ranking_pane(&mut cols[1], p, runtime, snapshot, scene, notice);
            });
        } else {
            rules_pane(ui, p, runtime, snapshot, scene);
            ui.add_space(8.0);
            actions_pane(ui, p);
            ui.add_space(8.0);
            stream_controls_pane(ui, p, runtime, snapshot);
            ui.add_space(8.0);
            media_ranking_pane(ui, p, runtime, snapshot, scene, notice);
        }
        ui.add_space(8.0);

        let base = if !snapshot.server_url.trim().is_empty() {
            snapshot.server_url.clone()
        } else if !runtime.base_url.trim().is_empty() {
            runtime.base_url.clone()
        } else {
            service_url(status)
        };
        overlays_pane(ui, p, runtime, &base, notice, snapshot, scene);
    }

    pub(crate) fn system_workspace(
        &mut self,
        ui: &mut egui::Ui,
        p: &Palette,
        status: &BackendStatus,
        snapshot: &BackendSnapshot,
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
            MetricCard {
                label: "ACTUALIZACIONES",
                value: if snapshot.update_check.available {
                    "Disponible"
                } else {
                    "Actualizada"
                }
                .to_string(),
                detail: format!("canal {}", snapshot.update_channel),
                tone: if snapshot.update_check.available {
                    Tone::Accent
                } else {
                    Tone::Neutral
                },
            },
        ];
        metric_cards(ui, p, &metrics);
        ui.add_space(8.0);

        let dark = &mut self.dark;
        let notice = &mut self.notice;
        let acquisition = &mut self.acquisition;
        let runtime = &self.runtime;
        let system_shell = &self.system_shell;
        let startup_notice = self.startup_notice.as_str();
        let workspace = self.workspace;
        if ui.available_width() >= 780.0 {
            ui.columns(2, |cols| {
                appearance_pane(&mut cols[0], p, &mut *dark);
                session_pane(&mut cols[1], p, status, acquisition, notice);
            });
            ui.add_space(8.0);
            ui.columns(2, |cols| {
                diagnostics_pane(&mut cols[0], p, status, *dark, workspace, notice);
                updates_pane(&mut cols[1], p, runtime, snapshot, notice, startup_notice);
            });
            ui.add_space(8.0);
            ui.columns(2, |cols| {
                shortcuts_pane(&mut cols[0], p, system_shell);
                cols[1].add_space(8.0);
            });
        } else {
            appearance_pane(ui, p, &mut *dark);
            ui.add_space(8.0);
            session_pane(ui, p, status, acquisition, notice);
            ui.add_space(8.0);
            diagnostics_pane(ui, p, status, *dark, workspace, notice);
            ui.add_space(8.0);
            updates_pane(ui, p, runtime, snapshot, notice, startup_notice);
            ui.add_space(8.0);
            shortcuts_pane(ui, p, system_shell);
        }
    }
}

pub(crate) fn rules_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    snapshot: &BackendSnapshot,
    scene: &mut SceneUiState,
) {
    let rules = &snapshot.rules;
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
            RichText::new("Reglas del servidor local. Activa, edita o elimina cada regla; los cambios se guardan en /api/multichat/rules.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        if rules.is_empty() {
            ui.label(
                RichText::new(
                    "Sin reglas configuradas. Crea la primera con el formulario inferior.",
                )
                .size(10.5)
                .color(p.muted),
            );
            ui.add_space(4.0);
        }
        for rule in rules {
            let enabled_now = rule.enabled;
            let label_color = if enabled_now { p.text } else { p.muted };
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(8, 6))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.horizontal_wrapped(|ui| {
                        ui.label(
                            RichText::new(&rule.name)
                                .size(11.5)
                                .strong()
                                .color(label_color),
                        );
                        badge(
                            ui,
                            p,
                            &rule.trigger,
                            if enabled_now {
                                Tone::Accent
                            } else {
                                Tone::Neutral
                            },
                        );
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let enabled_text = if enabled_now { "Desactivar" } else { "Activar" };
                            if mini_button(ui, p, enabled_text).clicked() {
                                runtime.send(BackendCommand::ToggleRule {
                                    id: rule.id.clone(),
                                    enabled: !enabled_now,
                                });
                                ui.ctx().request_repaint();
                            }
                            if mini_button(ui, p, "Eliminar").clicked() {
                                runtime.send(BackendCommand::DeleteRule {
                                    id: rule.id.clone(),
                                });
                                ui.ctx().request_repaint();
                            }
                            if mini_button(ui, p, "Editar").clicked() {
                                if let Some(raw) = snapshot
                                    .rules_raw
                                    .get("rules")
                                    .and_then(serde_json::Value::as_array)
                                    .and_then(|items| {
                                        items.iter().find(|item| {
                                            item.get("id").and_then(serde_json::Value::as_str)
                                                == Some(rule.id.as_str())
                                        })
                                    })
                                {
                                    scene.rule_draft =
                                        crate::parity::rule_draft_from_raw(raw, &rule.id);
                                    scene.rule_error.clear();
                                } else {
                                    scene.rule_error =
                                        "No se pudo cargar la regla desde el servidor.".to_string();
                                }
                                ui.ctx().request_repaint();
                            }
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

        hairline(ui, p);
        ui.add_space(6.0);
        ui.label(
            RichText::new(if scene.rule_draft.original_id.is_empty() {
                "CREAR REGLA"
            } else {
                "EDITAR REGLA"
            })
            .size(9.5)
            .strong()
            .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("ID").size(10.0).color(p.muted));
            ui.add(
                egui::TextEdit::singleline(&mut scene.rule_draft.id)
                    .hint_text("regalo_feliz")
                    .desired_width(150.0),
            );
            ui.checkbox(
                &mut scene.rule_draft.enabled,
                RichText::new("Activa").size(10.5),
            );
        });
        ui.add(
            egui::TextEdit::singleline(&mut scene.rule_draft.name)
                .hint_text("Nombre de la regla")
                .desired_width(f32::INFINITY),
        );
        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("Eventos").size(10.0).color(p.muted));
            ui.add(
                egui::TextEdit::singleline(&mut scene.rule_draft.trigger_types)
                    .hint_text("chat, gift, bits")
                    .desired_width(220.0),
            );
            ui.label(RichText::new("Palabra clave").size(10.0).color(p.muted));
            ui.add(
                egui::TextEdit::singleline(&mut scene.rule_draft.keyword)
                    .hint_text("opcional")
                    .desired_width(140.0),
            );
        });
        ui.label(
            RichText::new(
                "Pasos (uno por línea): speak, sound, media, obsScene, webhook, counter, obs",
            )
            .size(9.5)
            .color(p.dim),
        );
        ui.add(
            egui::TextEdit::multiline(&mut scene.rule_draft.steps)
                .hint_text(crate::parity::STEP_HINT)
                .desired_rows(4)
                .desired_width(f32::INFINITY),
        );
        if !scene.rule_error.is_empty() {
            ui.label(RichText::new(&scene.rule_error).size(10.0).color(p.bad));
        }
        ui.horizontal_wrapped(|ui| {
            if button(ui, p, "Guardar regla", true, true).clicked() {
                match crate::parity::build_rule_payload(&scene.rule_draft) {
                    Ok(raw) => {
                        runtime.send(BackendCommand::SaveRule { raw });
                        scene.rule_draft = RuleDraft::default();
                        scene.rule_error.clear();
                        ui.ctx().request_repaint();
                    }
                    Err(error) => scene.rule_error = error,
                }
            }
            if button(ui, p, "Limpiar", false, true).clicked() {
                scene.rule_draft = RuleDraft::default();
                scene.rule_error.clear();
            }
        });

        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("SIMULADOR LOCAL · MODO DE PRUEBA")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
        });
        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("Plataforma").size(10.0).color(p.muted));
            egui::ComboBox::from_id_salt("rule-sim-platform")
                .selected_text(scene.sim_draft.platform.clone())
                .show_ui(ui, |ui| {
                    for platform in crate::parity::PLATFORMS {
                        ui.selectable_value(
                            &mut scene.sim_draft.platform,
                            platform.to_string(),
                            platform,
                        );
                    }
                });
            ui.label(RichText::new("Evento").size(10.0).color(p.muted));
            egui::ComboBox::from_id_salt("rule-sim-type")
                .selected_text(scene.sim_draft.event_type.clone())
                .show_ui(ui, |ui| {
                    for event_type in crate::parity::EVENT_TYPES {
                        ui.selectable_value(
                            &mut scene.sim_draft.event_type,
                            event_type.to_string(),
                            event_type,
                        );
                    }
                });
        });
        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("Usuario").size(10.0).color(p.muted));
            ui.add(
                egui::TextEdit::singleline(&mut scene.sim_draft.username)
                    .hint_text("afk_viewer")
                    .desired_width(130.0),
            );
            ui.label(RichText::new("Regalo").size(10.0).color(p.muted));
            ui.add(
                egui::TextEdit::singleline(&mut scene.sim_draft.gift_name)
                    .hint_text("Rosa")
                    .desired_width(110.0),
            );
            ui.label(RichText::new("Cantidad").size(10.0).color(p.muted));
            ui.add(
                egui::DragValue::new(&mut scene.sim_draft.gift_count)
                    .range(0..=10_000)
                    .speed(1),
            );
        });
        ui.add(
            egui::TextEdit::singleline(&mut scene.sim_draft.message)
                .hint_text("Mensaje simulado")
                .desired_width(f32::INFINITY),
        );
        if !scene.sim_error.is_empty() {
            ui.label(RichText::new(&scene.sim_error).size(10.0).color(p.bad));
        }
        ui.horizontal_wrapped(|ui| {
            if button(ui, p, "Simular evento", true, true).clicked() {
                match crate::parity::build_sim_payload(&scene.sim_draft) {
                    Ok(request) => {
                        runtime.send(BackendCommand::Simulate { request });
                        scene.sim_error.clear();
                        ui.ctx().request_repaint();
                    }
                    Err(error) => scene.sim_error = error,
                }
            }
            ui.label(
                RichText::new("Los eventos simulados no tocan el historial ni los puntos reales.")
                    .size(9.5)
                    .color(p.dim),
            );
        });
        if !snapshot.simulate_actions.is_empty() {
            ui.add_space(2.0);
            ui.label(
                RichText::new("Acciones simuladas")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            for action in &snapshot.simulate_actions {
                ui.label(RichText::new(action).size(10.0).color(p.text));
            }
        }
        if !snapshot.ops_notice.is_empty() {
            ui.label(RichText::new(&snapshot.ops_notice).size(9.5).color(p.muted));
        }
        ui.label(
            RichText::new("El motor de reglas del servidor local evalúa cada evento y dispara las acciones configuradas para los overlays de OBS.")
                .size(9.5)
                .color(p.dim),
        );
    });
}

pub(crate) fn stream_controls_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    snapshot: &BackendSnapshot,
) {
    card(ui, p, |ui| {
        ui.label(
            RichText::new("OBS · ALERTAS · TTS · SOUNDBOARD")
                .size(10.0)
                .strong()
                .color(p.accent),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.horizontal_wrapped(|ui| {
            ui.label(
                RichText::new(format!(
                    "OBS: {} · Escena actual: {}",
                    if snapshot.obs.state.is_empty() {
                        "desconectado"
                    } else {
                        snapshot.obs.state.as_str()
                    },
                    if snapshot.obs.current_scene.is_empty() {
                        "ninguna"
                    } else {
                        snapshot.obs.current_scene.as_str()
                    }
                ))
                .size(10.5)
                .color(p.text),
            );
            if mini_button(ui, p, "Actualizar escenas").clicked() {
                runtime.send(BackendCommand::RefreshObsScenes);
                ui.ctx().request_repaint();
            }
        });
        if !snapshot.obs.error.is_empty() {
            ui.label(
                RichText::new(redact_diagnostic_text(&snapshot.obs.error))
                    .size(10.0)
                    .color(p.bad),
            );
        }
        if snapshot.obs.scenes.is_empty() {
            ui.label(
                RichText::new("Sin escenas cargadas de OBS.")
                    .size(10.0)
                    .color(p.muted),
            );
        } else {
            ui.horizontal_wrapped(|ui| {
                for scene_name in &snapshot.obs.scenes {
                    let selected = snapshot.obs.current_scene == *scene_name;
                    if ui
                        .selectable_label(selected, RichText::new(scene_name).size(10.0))
                        .clicked()
                    {
                        runtime.send(BackendCommand::SetObsScene {
                            scene: scene_name.clone(),
                        });
                        ui.ctx().request_repaint();
                    }
                }
            });
        }

        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(4.0);
        ui.horizontal_wrapped(|ui| {
            ui.label(
                RichText::new(format!(
                    "Alertas: {}",
                    if snapshot.simulate_actions.is_empty() {
                        "en espera"
                    } else {
                        "activas en simulación"
                    }
                ))
                .size(10.5)
                .color(p.text),
            );
            for (label, action) in [("Saltar alerta", "skip"), ("Limpiar alertas", "clear")] {
                if mini_button(ui, p, label).clicked() {
                    runtime.send(BackendCommand::AlertControl {
                        action: action.to_string(),
                    });
                    ui.ctx().request_repaint();
                }
            }
        });

        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(4.0);
        ui.horizontal_wrapped(|ui| {
            ui.label(
                RichText::new(format!(
                    "TTS: {}{}{}",
                    if snapshot.tts.pending > 0 {
                        format!("{} pendientes", snapshot.tts.pending)
                    } else {
                        "sin pendientes".to_string()
                    },
                    if !snapshot.tts.speaking.is_empty() {
                        format!(" · hablando ({})", snapshot.tts.speaking)
                    } else {
                        String::new()
                    },
                    if snapshot.tts.muted {
                        " · silenciado".to_string()
                    } else {
                        String::new()
                    }
                ))
                .size(10.5)
                .color(p.text),
            );
            for (label, action) in [
                ("Saltar", "skip"),
                ("Limpiar", "clear"),
                (
                    if snapshot.tts.muted {
                        "Reanudar voz"
                    } else {
                        "Silenciar"
                    },
                    if snapshot.tts.muted { "unmute" } else { "mute" },
                ),
            ] {
                if mini_button(ui, p, label).clicked() {
                    runtime.send(BackendCommand::TtsControl {
                        action: action.to_string(),
                    });
                    ui.ctx().request_repaint();
                }
            }
        });

        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(4.0);
        ui.label(
            RichText::new("PADS DE SONIDO")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        if snapshot.soundboard.is_empty() {
            ui.label(
                RichText::new("Sin pads configurados en /api/soundboard.")
                    .size(10.0)
                    .color(p.muted),
            );
        } else {
            ui.horizontal_wrapped(|ui| {
                for pad in &snapshot.soundboard {
                    let label = if pad.shortcut.is_empty() {
                        pad.label.clone()
                    } else {
                        format!("{} · {}", pad.label, pad.shortcut)
                    };
                    if mini_button(ui, p, &label).clicked() {
                        runtime.send(BackendCommand::PlaySoundboard { id: pad.id.clone() });
                        ui.ctx().request_repaint();
                    }
                }
            });
        }
        if !snapshot.ops_notice.is_empty() {
            ui.label(RichText::new(&snapshot.ops_notice).size(9.5).color(p.muted));
        }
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
            "Atajos globales y reproducción en la app estable.",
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
                badge(ui, p, "CATÁLOGO DE REGLAS", Tone::Neutral);
            });
        });
        ui.label(
            RichText::new("Acciones disponibles para las reglas del servidor local y el soundboard de la app estable.")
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
    });
}

fn infer_content_type(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") {
        "audio/ogg"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else {
        "application/octet-stream"
    }
}

pub(crate) fn media_ranking_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    snapshot: &BackendSnapshot,
    scene: &mut SceneUiState,
    notice: &mut String,
) {
    let media = &snapshot.media;
    let ranking = &snapshot.ranking;
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("MEDIA Y ALERTAS")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                badge(ui, p, "SERVIDOR LOCAL", Tone::Neutral);
            });
        });
        ui.label(
            RichText::new("Sube, busca, importa, renombra, elimina y previsualiza archivos de media servidos por /api/media y /media/:file.")
                .size(11.0)
                .color(p.muted),
        );
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);

        ui.label(
            RichText::new("SUBIR ARCHIVO LOCAL")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.add(
                egui::TextEdit::singleline(&mut scene.media_draft.upload_path)
                    .hint_text("Ruta local del archivo")
                    .desired_width(220.0),
            );
            ui.add(
                egui::TextEdit::singleline(&mut scene.media_draft.upload_name)
                    .hint_text("Nombre (opcional)")
                    .desired_width(140.0),
            );
            if mini_button(ui, p, "Subir archivo").clicked() {
                let path = scene.media_draft.upload_path.trim().to_string();
                if path.is_empty() {
                    scene.media_error = "Indica la ruta de un archivo local.".to_string();
                } else {
                    match std::fs::read(&path) {
                        Ok(bytes) => {
                            let default_name = std::path::Path::new(&path)
                                .file_name()
                                .and_then(|name| name.to_str())
                                .unwrap_or("archivo")
                                .to_string();
                            let name = if scene.media_draft.upload_name.trim().is_empty() {
                                default_name
                            } else {
                                scene.media_draft.upload_name.trim().to_string()
                            };
                            if !name.is_ascii() {
                                scene.media_error =
                                    "El nombre del archivo debe usar caracteres ASCII.".to_string();
                            } else {
                                let content_type = infer_content_type(&name).to_string();
                                runtime.send(BackendCommand::UploadMedia {
                                    name,
                                    content_type,
                                    bytes,
                                });
                                scene.media_draft.upload_path.clear();
                                scene.media_draft.upload_name.clear();
                                scene.media_error.clear();
                                ui.ctx().request_repaint();
                            }
                        }
                        Err(error) => {
                            scene.media_error =
                                format!("No se pudo leer el archivo local: {error}");
                        }
                    }
                }
            }
        });

        ui.add_space(4.0);
        ui.label(
            RichText::new("IMPORTAR DESDE URL")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.add(
                egui::TextEdit::singleline(&mut scene.media_draft.import_url)
                    .hint_text("https://… o URL de resultado")
                    .desired_width(210.0),
            );
            ui.add(
                egui::TextEdit::singleline(&mut scene.media_draft.import_name)
                    .hint_text("Nombre")
                    .desired_width(110.0),
            );
            egui::ComboBox::from_id_salt("media-import-kind")
                .selected_text(scene.media_draft.import_kind.label())
                .show_ui(ui, |ui| {
                    for kind in [
                        MediaKindFilter::Image,
                        MediaKindFilter::Video,
                        MediaKindFilter::Audio,
                    ] {
                        ui.selectable_value(&mut scene.media_draft.import_kind, kind, kind.label());
                    }
                });
            if mini_button(ui, p, "Importar URL").clicked() {
                let url = scene.media_draft.import_url.trim().to_string();
                if url.is_empty() {
                    scene.media_error = "Indica la URL que quieres importar.".to_string();
                } else {
                    runtime.send(BackendCommand::ImportMedia {
                        url,
                        name: scene.media_draft.import_name.trim().to_string(),
                        kind: scene.media_draft.import_kind.raw().to_string(),
                    });
                    scene.media_error.clear();
                    ui.ctx().request_repaint();
                }
            }
        });

        ui.add_space(4.0);
        ui.label(
            RichText::new("BUSCAR MEDIA EN LÍNEA")
                .size(9.5)
                .strong()
                .color(p.muted),
        );
        ui.horizontal_wrapped(|ui| {
            ui.add(
                egui::TextEdit::singleline(&mut scene.media_draft.search_query)
                    .hint_text("Consulta")
                    .desired_width(180.0),
            );
            egui::ComboBox::from_id_salt("media-search-type")
                .selected_text(scene.media_draft.search_type.label())
                .show_ui(ui, |ui| {
                    for kind in [
                        MediaKindFilter::Image,
                        MediaKindFilter::Video,
                        MediaKindFilter::Audio,
                    ] {
                        ui.selectable_value(&mut scene.media_draft.search_type, kind, kind.label());
                    }
                });
            if mini_button(ui, p, "Buscar").clicked() {
                runtime.send(BackendCommand::SearchMedia {
                    query: scene.media_draft.search_query.trim().to_string(),
                    media_type: scene.media_draft.search_type.raw().to_string(),
                });
                ui.ctx().request_repaint();
            }
        });
        for result in &snapshot.media_search {
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(8, 5))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.horizontal_wrapped(|ui| {
                        ui.label(RichText::new(&result.title).size(10.5).color(p.text));
                        if mini_button(ui, p, "Usar URL").clicked() {
                            scene.media_draft.import_url = result.url.clone();
                            if !result.title.is_empty() {
                                scene.media_draft.import_name = result.title.clone();
                            }
                            ui.ctx().request_repaint();
                        }
                        if mini_button(ui, p, "Importar").clicked() {
                            runtime.send(BackendCommand::ImportMedia {
                                url: result.url.clone(),
                                name: result.title.clone(),
                                kind: scene.media_draft.import_kind.raw().to_string(),
                            });
                            ui.ctx().request_repaint();
                        }
                    });
                    ui.label(
                        RichText::new(result.url.as_str())
                            .monospace()
                            .size(9.0)
                            .color(p.dim),
                    );
                    if !result.page_url.is_empty() {
                        ui.label(
                            RichText::new(format!("Página: {}", result.page_url))
                                .size(9.0)
                                .color(p.dim),
                        );
                    }
                    if !result.thumb.is_empty() {
                        ui.label(
                            RichText::new(format!("Miniatura: {}", result.thumb))
                                .size(9.0)
                                .color(p.dim),
                        );
                    }
                });
        }

        if !scene.media_error.is_empty() {
            ui.label(RichText::new(&scene.media_error).size(10.0).color(p.bad));
        }

        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.horizontal_wrapped(|ui| {
            ui.label(
                RichText::new("BIBLIOTECA")
                    .size(9.5)
                    .strong()
                    .color(p.muted),
            );
            for kind in MediaKindFilter::ALL {
                ui.selectable_value(
                    &mut scene.media_draft.filter,
                    kind,
                    RichText::new(kind.label()).size(10.0),
                );
            }
            ui.add(
                egui::TextEdit::singleline(&mut scene.media_draft.query)
                    .hint_text("Filtrar por nombre")
                    .desired_width(140.0),
            );
        });
        let query = scene.media_draft.query.trim().to_ascii_lowercase();
        let filtered: Vec<&MediaItem> = media
            .iter()
            .filter(|item| scene.media_draft.filter.matches(&item.raw_kind))
            .filter(|item| {
                query.is_empty() || item.name.to_ascii_lowercase().contains(query.as_str())
            })
            .collect();
        if filtered.is_empty() {
            ui.label(
                RichText::new(
                    "Sin media para el filtro actual en la biblioteca del servidor local.",
                )
                .size(10.5)
                .color(p.muted),
            );
        }
        for item in filtered {
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(8, 5))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.horizontal_wrapped(|ui| {
                        badge(ui, p, &item.kind, Tone::Neutral);
                        ui.label(RichText::new(&item.name).size(10.5).color(p.text));
                        ui.label(mono(&item.meta, 9.5, p.dim));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if mini_button(ui, p, "Eliminar").clicked() {
                                runtime.send(BackendCommand::DeleteMedia {
                                    id: item.id.clone(),
                                });
                                ui.ctx().request_repaint();
                            }
                            if mini_button(ui, p, "Renombrar").clicked() {
                                scene.rename_id = item.id.clone();
                                scene.rename_name = item.name.clone();
                            }
                            if mini_button(ui, p, "Abrir carpeta").clicked() {
                                runtime.send(BackendCommand::RevealMedia {
                                    id: item.id.clone(),
                                });
                                ui.ctx().request_repaint();
                            }
                            if mini_button(ui, p, "Vista previa").clicked() {
                                runtime.send(BackendCommand::PreviewMedia {
                                    id: item.id.clone(),
                                    url: item.url.clone(),
                                });
                                ui.ctx().request_repaint();
                            }
                        });
                    });
                    ui.label(
                        RichText::new(format!(
                            "{} · {} · {} bytes",
                            item.content_type, item.url, item.size
                        ))
                        .size(9.0)
                        .color(p.dim),
                    );
                    if scene.rename_id == item.id {
                        ui.horizontal_wrapped(|ui| {
                            ui.add(
                                egui::TextEdit::singleline(&mut scene.rename_name)
                                    .desired_width(180.0),
                            );
                            if mini_button(ui, p, "Guardar nombre").clicked() {
                                let name = scene.rename_name.trim().to_string();
                                if name.is_empty() {
                                    scene.media_error =
                                        "El nombre no puede estar vacío.".to_string();
                                } else {
                                    runtime.send(BackendCommand::RenameMedia {
                                        id: item.id.clone(),
                                        name,
                                    });
                                    scene.rename_id.clear();
                                    scene.media_error.clear();
                                    ui.ctx().request_repaint();
                                }
                            }
                        });
                    }
                });
            ui.add_space(4.0);
        }

        if let Some(preview) = &snapshot.media_preview {
            ui.add_space(4.0);
            Frame::new()
                .fill(p.input)
                .stroke(Stroke::new(1.0, p.border))
                .corner_radius(3)
                .inner_margin(Margin::same(8))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.horizontal_wrapped(|ui| {
                        ui.label(
                            RichText::new(format!("Vista previa: {}", preview.name))
                                .size(10.5)
                                .strong()
                                .color(p.text),
                        );
                        badge(ui, p, &preview.kind, Tone::Neutral);
                    });
                    if !preview.error.is_empty() {
                        ui.label(
                            RichText::new(redact_diagnostic_text(&preview.error))
                                .size(10.0)
                                .color(p.bad),
                        );
                    } else if preview.bytes.is_empty() {
                        ui.label(
                            RichText::new("El servidor no devolvió bytes para este archivo.")
                                .size(10.0)
                                .color(p.muted),
                        );
                    } else if preview.kind.starts_with("image") || preview.kind == "image" {
                        let marker = format!("{}|", preview.id);
                        let already_failed =
                            scene.preview_texture_error.starts_with(marker.as_str());
                        let matches_texture = scene
                            .preview_texture
                            .as_ref()
                            .is_some_and(|(id, _)| id == &preview.id);
                        if !matches_texture && !already_failed {
                            match image::load_from_memory(&preview.bytes) {
                                Ok(dynamic) => {
                                    let rgba = dynamic.to_rgba8();
                                    let size = [rgba.width() as usize, rgba.height() as usize];
                                    let color =
                                        egui::ColorImage::from_rgba_unmultiplied(size, rgba.as_raw());
                                    let texture = ui.ctx().load_texture(
                                        format!("native-media-preview-{}", preview.id),
                                        color,
                                        egui::TextureOptions::LINEAR,
                                    );
                                    scene.preview_texture =
                                        Some((preview.id.clone(), texture));
                                    scene.preview_texture_error.clear();
                                }
                                Err(error) => {
                                    scene.preview_texture_error =
                                        format!("{}Formato de imagen no soportado en la vista previa: {error}", marker);
                                }
                            }
                        }
                        if let Some((id, texture)) = &scene.preview_texture {
                            if id == &preview.id {
                                let max_width = (ui.available_width() - 16.0).max(80.0);
                                let size = texture.resolution_vec2();
                                let scale = (max_width / size.x).min(180.0 / size.y).min(1.0);
                                ui.add(
                                    egui::Image::new((texture.id(), size * scale))
                                        .max_width(max_width),
                                );
                            }
                        } else if scene.preview_texture_error.starts_with(marker.as_str()) {
                            ui.label(
                                RichText::new(
                                    scene
                                        .preview_texture_error
                                        .trim_start_matches(marker.as_str()),
                                )
                                .size(9.5)
                                .color(p.warn),
                            );
                        }
                    } else {
                        ui.label(
                            RichText::new(format!(
                                "Contenido {} de {} bytes listo para overlays; la vista previa integrada muestra imágenes PNG.",
                                preview.kind,
                                preview.bytes.len()
                            ))
                            .size(10.0)
                            .color(p.muted),
                        );
                    }
                    ui.label(
                        RichText::new(format!("{} bytes recibidos", preview.bytes.len()))
                            .size(9.0)
                            .color(p.dim),
                    );
                });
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
                    runtime.send(BackendCommand::ResetRanking);
                    *notice = "Reinicio de ranking solicitado al servidor local.".to_string();
                    ui.ctx().request_repaint();
                }
            });
        });
        if ranking.is_empty() {
            ui.label(
                RichText::new("Sin puntos de sala registrados en el servidor local.")
                    .size(10.5)
                    .color(p.muted),
            );
        } else {
            for (index, entry) in ranking.iter().enumerate() {
                ui.horizontal(|ui| {
                    ui.label(mono(format!("{:02}", index + 1), 10.0, p.dim));
                    ui.label(RichText::new(&entry.name).size(11.0).color(p.text));
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(mono(entry.points.to_string(), 11.0, p.text));
                    });
                });
            }
        }
        if !snapshot.ranking_notice.is_empty() {
            ui.label(
                RichText::new(&snapshot.ranking_notice)
                    .size(9.5)
                    .color(p.muted),
            );
        }
        ui.label(
            RichText::new(
                "Contrato conservado: los rankings se reinician por sala en el servidor local.",
            )
            .size(9.5)
            .color(p.dim),
        );
    });
}

pub(crate) fn overlays_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    base: &str,
    notice: &mut String,
    snapshot: &BackendSnapshot,
    scene: &mut SceneUiState,
) {
    const OVERLAY_SOURCE_TABS: [&str; 7] = [
        "chat",
        "alerts",
        "goal",
        "leaderboard",
        "poll",
        "wheel",
        "social",
    ];
    let source = &snapshot.overlay_source;
    if source.name == scene.overlay_tab && source.loaded {
        let same_draft = source.html == scene.overlay_draft.html
            && source.css == scene.overlay_draft.css
            && source.js == scene.overlay_draft.js;
        if scene.overlay_dirty {
            if same_draft {
                scene.overlay_dirty = false;
                scene.overlay_draft = source.clone();
            }
        } else if !same_draft {
            scene.overlay_draft = source.clone();
        }
    }
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("URLS DE OVERLAYS · OBS BROWSER SOURCE")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if source.customized && source.name == scene.overlay_tab {
                    badge(ui, p, "OVERLAY PERSONALIZADO", Tone::Warn);
                } else {
                    badge(ui, p, "HTML/CSS/JS SIN CAMBIOS", Tone::Good);
                }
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

        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);
        ui.label(
            RichText::new("EDITOR DE OVERLAYS · HTML / CSS / JS")
                .size(10.0)
                .strong()
                .color(p.accent),
        );
        ui.label(
            RichText::new("Personaliza la fuente de cada overlay. El servidor guarda los cambios por nombre y sirve la versión personalizada a OBS.")
                .size(10.5)
                .color(p.muted),
        );
        ui.add_space(4.0);
        ui.horizontal_wrapped(|ui| {
            for tab in OVERLAY_SOURCE_TABS {
                let selected = scene.overlay_tab == tab;
                if ui
                    .selectable_label(selected, RichText::new(tab).size(10.0))
                    .clicked()
                    && !selected
                {
                    scene.overlay_tab = tab.to_string();
                    scene.overlay_dirty = false;
                    scene.overlay_draft = OverlaySource {
                        name: tab.to_string(),
                        ..OverlaySource::default()
                    };
                    runtime.send(BackendCommand::LoadOverlaySource {
                        name: tab.to_string(),
                    });
                    ui.ctx().request_repaint();
                }
            }
            if scene.overlay_dirty {
                ui.label(
                    RichText::new("CAMBIOS LOCALES SIN CONFIRMAR")
                        .size(9.0)
                        .color(p.warn),
                );
            }
        });
        ui.label(
            RichText::new(format!(
                "Overlay activo: {} · Estado: {}",
                scene.overlay_tab,
                if source.name == scene.overlay_tab && source.loaded {
                    if source.customized {
                        "personalizado"
                    } else {
                        "original del servidor"
                    }
                } else {
                    "cargando"
                }
            ))
            .size(9.5)
            .color(p.dim),
        );
        ui.add_space(4.0);
        ui.label(RichText::new("HTML").size(9.5).strong().color(p.muted));
        let html_changed = ui
            .add(
                egui::TextEdit::multiline(&mut scene.overlay_draft.html)
                    .desired_rows(7)
                    .desired_width(f32::INFINITY)
                    .hint_text("HTML del overlay"),
            )
            .changed();
        ui.label(RichText::new("CSS").size(9.5).strong().color(p.muted));
        let css_changed = ui
            .add(
                egui::TextEdit::multiline(&mut scene.overlay_draft.css)
                    .desired_rows(4)
                    .desired_width(f32::INFINITY)
                    .hint_text("CSS del overlay"),
            )
            .changed();
        ui.label(RichText::new("JS").size(9.5).strong().color(p.muted));
        let js_changed = ui
            .add(
                egui::TextEdit::multiline(&mut scene.overlay_draft.js)
                    .desired_rows(4)
                    .desired_width(f32::INFINITY)
                    .hint_text("JavaScript del overlay"),
            )
            .changed();
        if html_changed || css_changed || js_changed {
            scene.overlay_dirty = true;
        }
        ui.horizontal_wrapped(|ui| {
            if button(ui, p, "Guardar overlay", true, true).clicked() {
                runtime.send(BackendCommand::SaveOverlaySource {
                    name: scene.overlay_tab.clone(),
                    html: scene.overlay_draft.html.clone(),
                    css: scene.overlay_draft.css.clone(),
                    js: scene.overlay_draft.js.clone(),
                });
                scene.overlay_dirty = true;
                ui.ctx().request_repaint();
            }
            if mini_button(ui, p, "Recargar").clicked() {
                scene.overlay_dirty = false;
                runtime.send(BackendCommand::LoadOverlaySource {
                    name: scene.overlay_tab.clone(),
                });
                ui.ctx().request_repaint();
            }
            if mini_button(ui, p, "Restaurar original").clicked() {
                scene.overlay_dirty = false;
                runtime.send(BackendCommand::ResetOverlaySource {
                    name: scene.overlay_tab.clone(),
                });
                ui.ctx().request_repaint();
            }
        });
        if !snapshot.ops_notice.is_empty() {
            ui.label(RichText::new(&snapshot.ops_notice).size(9.5).color(p.muted));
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

pub(crate) fn session_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    status: &BackendStatus,
    acquisition: &mut AcquisitionState,
    notice: &mut String,
) {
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
            RichText::new("Importa y valida cookies.json, usa el flujo QR oficial o limpia la sesión con confirmación. Los valores nunca se leen ni se muestran.")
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
            "flujo QR oficial en la shell o importación local validada.",
        );
        ui.add_space(6.0);
        hairline(ui, p);
        ui.add_space(6.0);
        crate::live_control::session_controls(ui, p, acquisition, notice);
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

pub(crate) fn shortcuts_pane(ui: &mut egui::Ui, p: &Palette, system: &SystemShell) {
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
            RichText::new("Registrados por la shell nativa con el sistema operativo; funcionan aunque la ventana no tenga foco. Cerrar la ventana la oculta en la bandeja del sistema.")
                .size(10.0)
                .color(p.muted),
        );
        let labels = system.registered_labels();
        if labels.is_empty() {
            ui.label(
                RichText::new("Sin atajos globales registrados. Configura atajos en los pads del soundboard para activarlos.")
                    .size(10.0)
                    .color(p.dim),
            );
        } else {
            for label in labels {
                ui.horizontal(|ui| {
                    dot(ui, p.good, 2.5);
                    ui.label(RichText::new(label).size(10.0).color(p.text));
                });
            }
        }
        for warning in system.warnings() {
            ui.label(RichText::new(warning).size(9.5).color(p.warn));
        }
    });
}

pub(crate) fn updates_pane(
    ui: &mut egui::Ui,
    p: &Palette,
    runtime: &BackendRuntime,
    snapshot: &BackendSnapshot,
    notice: &mut String,
    startup_notice: &str,
) {
    card(ui, p, |ui| {
        ui.horizontal(|ui| {
            ui.label(
                RichText::new("ACTUALIZACIONES · GITHUB RELEASES")
                    .size(10.0)
                    .strong()
                    .color(p.accent),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let tone = if snapshot.update_check.available {
                    Tone::Accent
                } else {
                    Tone::Neutral
                };
                let channel_label = if snapshot.update_channel == "stable" {
                    "Estable"
                } else {
                    "Canary"
                };
                badge(ui, p, channel_label, tone);
            });
        });
        ui.label(
            RichText::new("Consulta https://github.com/vxnez/AFK-LiveDesk/releases. Canal Estable solo acepta etiquetas stable-<YYYYMMDD>-<slug>-<HHMM>; canal Canary usa canary-<YYYYMMDD>-<slug>-<HHMM>.")
                .size(10.5)
                .color(p.muted),
        );
        if !startup_notice.is_empty() {
            ui.add_space(2.0);
            Frame::new()
                .fill(p.panel_alt)
                .stroke(Stroke::new(1.0, p.accent_soft))
                .corner_radius(3)
                .inner_margin(Margin::symmetric(8, 5))
                .show(ui, |ui| {
                    ui.set_min_width(ui.available_width());
                    ui.label(RichText::new(startup_notice).size(10.0).color(p.good));
                });
        }
        ui.add_space(4.0);
        hairline(ui, p);
        ui.add_space(6.0);

        let check = &snapshot.update_check;
        let install = &snapshot.update_install;
        let expected_channel = if !check.channel.is_empty() {
            check.channel.as_str()
        } else if snapshot.update_channel == "stable" {
            "stable"
        } else {
            "canary"
        };
        let tag_matches_channel = check.latest_tag.is_empty()
            || crate::updater::valid_release_tag(&check.latest_tag, expected_channel);

        ui.horizontal(|ui| {
            ui.label(
                RichText::new("Versión instalada:")
                    .size(10.0)
                    .color(p.muted),
            );
            ui.label(mono(&check.current_version, 10.0, p.text));
        });
        ui.add_space(2.0);
        ui.horizontal(|ui| {
            ui.label(RichText::new("Última etiqueta:").size(10.0).color(p.muted));
            if check.latest_tag.is_empty() {
                ui.label(mono("ninguna", 10.0, p.dim));
            } else {
                ui.label(mono(&check.latest_tag, 10.0, p.text));
            }
        });
        ui.add_space(2.0);
        if !check.latest_title.is_empty() {
            ui.label(RichText::new(&check.latest_title).size(10.0).color(p.text));
        }
        if !check.notes.is_empty() {
            ui.label(RichText::new(&check.notes).size(9.5).color(p.muted));
            ui.add_space(2.0);
        }
        if !tag_matches_channel {
            ui.label(
                RichText::new(format!(
                    "La etiqueta {} no cumple el contrato del canal {}.",
                    check.latest_tag, expected_channel
                ))
                .size(9.5)
                .color(p.warn),
            );
        }
        if !check.asset_name.is_empty() {
            ui.label(
                RichText::new(format!("Activo publicado: {}", check.asset_name))
                    .monospace()
                    .size(9.0)
                    .color(p.muted),
            );
        }
        if check.asset_size > 0 {
            ui.label(
                RichText::new(format!("Tamaño publicado: {} bytes", check.asset_size))
                    .size(9.5)
                    .color(p.muted),
            );
        }
        if !check.source.is_empty() {
            ui.label(
                RichText::new(format!("Fuente de la consulta: {}", check.source))
                    .size(9.0)
                    .color(p.dim),
            );
        }
        if !check.expected_sha256.is_empty() {
            ui.label(
                RichText::new(format!("SHA-256 esperado: {}", check.expected_sha256))
                    .monospace()
                    .size(8.5)
                    .color(p.muted),
            );
        }
        if !check.error.is_empty() {
            ui.label(
                RichText::new(redact_diagnostic_text(&check.error))
                    .size(9.5)
                    .color(p.warn),
            );
            ui.add_space(2.0);
        }

        let available = check.available && !check.latest_tag.is_empty();
        let already_downloading = install.status == "downloading" || install.status == "downloaded";

        ui.horizontal_wrapped(|ui| {
            if mini_button(ui, p, "Comprobar actualizaciones").clicked() {
                runtime.send(BackendCommand::CheckUpdates);
                ui.ctx().request_repaint();
            }
            if available && !already_downloading {
                if mini_button(ui, p, "Descargar instalador").clicked() {
                    runtime.send(BackendCommand::DownloadUpdate);
                    ui.ctx().request_repaint();
                }
            }
            if install.checksum_verified
                && !install.file_path.is_empty()
                && install.status != "downloading"
                && install.status != "installing"
            {
                if button(ui, p, "Instalar y reiniciar", true, true).clicked() {
                    runtime.send(BackendCommand::InstallUpdate);
                    *notice =
                        "Verificando SHA-256 e iniciando el instalador silencioso…".to_string();
                    ui.ctx().request_repaint();
                }
            }
            if mini_button(ui, p, "Abrir carpeta de descargas").clicked() {
                if let Err(error) =
                    afklivedesk_tauri_desktop::updates::reveal_package(&install.file_path)
                {
                    *notice = format!("No se pudo abrir la carpeta: {error}");
                } else {
                    *notice = "Carpeta de descargas abierta.".to_string();
                }
                ui.ctx().request_repaint();
            }
        });
        ui.add_space(4.0);

        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("Canal:").size(10.0).color(p.muted));
            let canary_selected = snapshot.update_channel == "canary";
            let stable_selected = snapshot.update_channel == "stable";
            if ui
                .selectable_label(canary_selected, RichText::new("Canary").size(10.0))
                .clicked()
                && !canary_selected
            {
                runtime.send(BackendCommand::SetUpdateChannel("canary".to_string()));
                ui.ctx().request_repaint();
            }
            if ui
                .selectable_label(stable_selected, RichText::new("Estable").size(10.0))
                .clicked()
                && !stable_selected
            {
                runtime.send(BackendCommand::SetUpdateChannel("stable".to_string()));
                ui.ctx().request_repaint();
            }
            ui.label(
                RichText::new(
                    "Estable solo publica versiones promovidas; Canary recibe compilaciones de prueba.",
                )
                .size(8.5)
                .color(p.dim),
            );
        });

        ui.add_space(4.0);
        if !install.status.is_empty() && install.status != "idle" {
            ui.label(
                RichText::new(format!("Estado: {}", install.status))
                    .size(10.0)
                    .color(p.text),
            );
        }
        if !install.message.is_empty() {
            ui.label(RichText::new(&install.message).size(10.0).color(p.muted));
        }
        if install.percent > 0.0 && install.percent < 100.0 {
            ui.add_space(2.0);
            let progress = install.percent.clamp(0.0, 100.0) / 100.0;
            let bar_rect = ui.available_rect_before_wrap();
            let desired_width = bar_rect.width();
            let (rect, _) = ui.allocate_exact_size(Vec2::new(desired_width, 6.0), Sense::hover());
            let painter = ui.painter_at(rect);
            painter.rect_filled(rect, 2, p.border);
            let fill_width = rect.width() * progress as f32;
            if fill_width > 1.0 {
                let fill =
                    Rect::from_min_size(rect.left_top(), Vec2::new(fill_width, rect.height()));
                painter.rect_filled(fill, 2, p.accent);
            }
        }
        if install.size > 0 {
            ui.label(
                RichText::new(format!("Bytes descargados: {}", install.size))
                    .size(9.0)
                    .color(p.dim),
            );
        }
        if !install.sha256.is_empty() {
            ui.label(
                RichText::new(format!("SHA-256 del archivo: {}", install.sha256))
                    .monospace()
                    .size(8.5)
                    .color(p.muted),
            );
        }
        if !install.tag.is_empty() && install.checksum_verified {
            ui.label(
                RichText::new(format!("Descargado y verificado: {}", install.tag))
                    .size(9.5)
                    .color(p.good),
            );
        }
        if !install.asset_name.is_empty() {
            ui.label(
                RichText::new(format!("Archivo: {}", install.asset_name))
                    .monospace()
                    .size(9.0)
                    .color(p.muted),
            );
        }
        ui.label(
            RichText::new("La shell verifica localmente el SHA-256 del archivo antes de lanzar el instalador en modo silencioso (/S). Al instalar se reinicia y muestra el aviso de arranque.")
                .size(9.0)
                .color(p.dim),
        );
    });
}
