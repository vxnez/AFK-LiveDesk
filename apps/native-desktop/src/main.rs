use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use eframe::egui::{self, Align, Color32, Frame, Layout, RichText, Stroke, Vec2};

const BG: Color32 = Color32::from_rgb(13, 16, 22);
const PANEL: Color32 = Color32::from_rgb(20, 24, 32);
const PANEL_RAISED: Color32 = Color32::from_rgb(27, 32, 42);
const BORDER: Color32 = Color32::from_rgb(43, 50, 64);
const TEXT: Color32 = Color32::from_rgb(237, 241, 247);
const MUTED: Color32 = Color32::from_rgb(143, 153, 170);
const ACCENT: Color32 = Color32::from_rgb(129, 112, 255);
const GREEN: Color32 = Color32::from_rgb(57, 205, 143);
const RED: Color32 = Color32::from_rgb(239, 100, 115);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Page {
    Overview,
    Diagnostics,
}

impl Page {
    fn title(self) -> &'static str {
        match self {
            Self::Overview => "Centro de control",
            Self::Diagnostics => "Diagnósticos",
        }
    }

    fn subtitle(self) -> &'static str {
        match self {
            Self::Overview => "Tu espacio de trabajo para directos, comunidad y overlays.",
            Self::Diagnostics => "Estado del servicio local y conectividad de la aplicación.",
        }
    }
}

#[derive(Clone, Default)]
struct BackendStatus {
    checked: bool,
    healthy: bool,
    address: String,
}

struct NativeDesktop {
    page: Page,
    backend: Arc<Mutex<BackendStatus>>,
}

impl NativeDesktop {
    fn new(context: &eframe::CreationContext<'_>) -> Self {
        context.egui_ctx.style_mut_of(egui::Theme::Dark, |style| {
            style.visuals = egui::Visuals::dark();
            style.visuals.panel_fill = BG;
            style.visuals.window_fill = PANEL;
            style.visuals.widgets.noninteractive.bg_fill = PANEL;
            style.visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0, TEXT);
            style.visuals.widgets.inactive.bg_fill = PANEL_RAISED;
            style.visuals.widgets.inactive.fg_stroke = Stroke::new(1.0, TEXT);
            style.visuals.widgets.hovered.bg_fill = Color32::from_rgb(43, 48, 65);
            style.visuals.widgets.hovered.fg_stroke = Stroke::new(1.0, TEXT);
            style.visuals.widgets.active.bg_fill = ACCENT;
            style.spacing.item_spacing = Vec2::new(10.0, 10.0);
        });

        let backend = Arc::new(Mutex::new(BackendStatus::default()));
        start_health_monitor(Arc::clone(&backend));
        Self {
            page: Page::Overview,
            backend,
        }
    }

    fn sidebar(&mut self, ui: &mut egui::Ui) {
        egui::Panel::left("native-sidebar")
            .default_size(244.0)
            .min_size(244.0)
            .max_size(244.0)
            .resizable(false)
            .frame(Frame::new().fill(PANEL).inner_margin(18.0))
            .show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.label(RichText::new("AFK").size(21.0).strong().color(TEXT));
                    ui.label(RichText::new("LIVE DESK").size(12.0).strong().color(ACCENT));
                });
                ui.add_space(6.0);
                ui.label(RichText::new("CREATOR STUDIO").size(10.0).strong().color(MUTED));
                ui.add_space(18.0);

                self.nav_item(ui, Page::Overview, "⌂", "Inicio");
                self.nav_item(ui, Page::Diagnostics, "◈", "Diagnósticos");

                ui.add_space(24.0);
                ui.label(
                    RichText::new("MIGRACIÓN NATIVA")
                        .size(10.0)
                        .strong()
                        .color(MUTED),
                );
                ui.add_space(8.0);
                ui.label(
                    RichText::new("Las vistas se trasladarán por etapas. El escritorio actual y sus funciones siguen disponibles durante la migración.")
                        .size(12.0)
                        .color(MUTED),
                );

                ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
                    ui.separator();
                    ui.label(RichText::new("Nativo · Rust + egui").size(11.0).color(MUTED));
                    ui.label(RichText::new("AFK LiveDesk").strong().color(TEXT));
                });
            });
    }

    fn nav_item(&mut self, ui: &mut egui::Ui, page: Page, icon: &str, label: &str) {
        let selected = self.page == page;
        let fill = if selected {
            Color32::from_rgb(45, 43, 78)
        } else {
            PANEL
        };
        let color = if selected { TEXT } else { MUTED };
        let response = Frame::new()
            .fill(fill)
            .corner_radius(10)
            .inner_margin(egui::Margin::symmetric(12, 10))
            .show(ui, |ui| {
                ui.set_min_width(ui.available_width());
                ui.horizontal(|ui| {
                    ui.label(RichText::new(icon).size(18.0).color(if selected {
                        ACCENT
                    } else {
                        MUTED
                    }));
                    ui.label(RichText::new(label).size(13.0).strong().color(color));
                });
            })
            .response
            .interact(egui::Sense::click());
        if response.clicked() {
            self.page = page;
        }
    }

    fn header(&self, ui: &mut egui::Ui, status: &BackendStatus) {
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(
                    RichText::new(self.page.title())
                        .size(25.0)
                        .strong()
                        .color(TEXT),
                );
                ui.label(RichText::new(self.page.subtitle()).size(13.0).color(MUTED));
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let (dot, label) = if status.healthy {
                    (GREEN, "Servicio conectado")
                } else {
                    (RED, "Servicio sin conexión")
                };
                Frame::new()
                    .fill(PANEL)
                    .stroke(Stroke::new(1.0, BORDER))
                    .corner_radius(18)
                    .inner_margin(egui::Margin::symmetric(12, 7))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(RichText::new("●").color(dot));
                            ui.label(RichText::new(label).size(12.0).color(TEXT));
                        });
                    });
            });
        });
        ui.add_space(22.0);
    }

    fn overview(&self, ui: &mut egui::Ui, status: &BackendStatus) {
        ui.horizontal(|ui| {
            stat_card(
                ui,
                "SERVIDOR LOCAL",
                if status.healthy {
                    "En línea"
                } else {
                    "Sin conexión"
                },
                &status.address,
                if status.healthy { GREEN } else { RED },
            );
            stat_card(
                ui,
                "APLICACIÓN ACTUAL",
                "Conservada",
                "Sin cambios durante la migración",
                ACCENT,
            );
            stat_card(
                ui,
                "OVERLAYS OBS",
                "Sin cambios",
                "Continúan servidos por el servidor local",
                GREEN,
            );
        });

        ui.add_space(16.0);
        section_card(
            ui,
            "Tu estudio",
            "Nuevo shell nativo en desarrollo. La aplicación actual sigue disponible hasta que cada flujo tenga paridad.",
            |ui| {
                ui.horizontal_wrapped(|ui| {
                    action_tile(
                        ui,
                        "Go Live",
                        "Se conserva en la aplicación actual",
                        ACCENT,
                    );
                    action_tile(
                        ui,
                        "Multichat",
                        "Se conserva en la aplicación actual",
                        Color32::from_rgb(71, 160, 240),
                    );
                    action_tile(
                        ui,
                        "Overlays",
                        "OBS continúa sin cambios",
                        GREEN,
                    );
                    action_tile(
                        ui,
                        "Biblioteca",
                        "Pendiente de portar con sus funciones",
                        Color32::from_rgb(239, 173, 83),
                    );
                });
            },
        );

        ui.add_space(16.0);
        section_card(
            ui,
            "Diseñado para trabajar en vivo",
            "Una interfaz clara, densa cuando hace falta y siempre legible.",
            |ui| {
                ui.horizontal_wrapped(|ui| {
                    feature(
                        ui,
                        "01",
                        "Estado de un vistazo",
                        "Salud del servidor y componentes locales.",
                    );
                    feature(
                        ui,
                        "02",
                        "Flujos sin interrupciones",
                        "La migración conserva el servidor y los overlays OBS.",
                    );
                    feature(
                        ui,
                        "03",
                        "Ventanas mínimas",
                        "WebView2 queda reservado para funciones que lo necesitan.",
                    );
                });
            },
        );
    }

    fn diagnostics(&self, ui: &mut egui::Ui, status: &BackendStatus) {
        section_card(
            ui,
            "Conexión local",
            "Comprobación de salud del servidor loopback.",
            |ui| {
                detail_row(ui, "Dirección", &status.address);
                detail_row(
                    ui,
                    "Estado",
                    if !status.checked {
                        "Comprobando…"
                    } else if status.healthy {
                        "Conectado · /api/health respondió correctamente"
                    } else {
                        "Sin respuesta · verifica que el servidor esté iniciado"
                    },
                );
                detail_row(
                    ui,
                    "Seguridad",
                    "Loopback 127.0.0.1 · sin exponer puertos externos",
                );
            },
        );
        ui.add_space(14.0);
        section_card(ui, "Compatibilidad durante la transición", "Las funciones actuales permanecen en la aplicación estable hasta completar su equivalente nativo.", |ui| {
            detail_row(ui, "Servidor y protocolo", "Sin cambios");
            detail_row(ui, "Overlays OBS", "Se mantienen en HTML/CSS/JS");
            detail_row(ui, "Login y captura del SDK", "WebView2 efímero, bajo demanda");
        });
    }
}

impl eframe::App for NativeDesktop {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let context = ui.ctx().clone();
        let status = self
            .backend
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        self.sidebar(ui);

        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG).inner_margin(egui::Margin::same(28)))
            .show(ui, |ui| {
                self.header(ui, &status);
                match self.page {
                    Page::Overview => self.overview(ui, &status),
                    Page::Diagnostics => self.diagnostics(ui, &status),
                }
                ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
                    ui.label(
                        RichText::new("AFK LiveDesk · interfaz nativa en desarrollo")
                            .size(11.0)
                            .color(MUTED),
                    );
                });
            });
        context.request_repaint_after(Duration::from_millis(500));
    }
}

fn stat_card(ui: &mut egui::Ui, title: &str, value: &str, detail: &str, accent: Color32) {
    Frame::new()
        .fill(PANEL)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(14)
        .inner_margin(16.0)
        .show(ui, |ui| {
            ui.set_min_width(190.0);
            ui.set_min_height(102.0);
            ui.label(RichText::new(title).size(10.0).strong().color(MUTED));
            ui.add_space(8.0);
            ui.label(RichText::new(value).size(20.0).strong().color(accent));
            ui.label(RichText::new(detail).size(11.0).color(MUTED));
        });
}

fn section_card(
    ui: &mut egui::Ui,
    title: &str,
    subtitle: &str,
    content: impl FnOnce(&mut egui::Ui),
) {
    Frame::new()
        .fill(PANEL)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(14)
        .inner_margin(18.0)
        .show(ui, |ui| {
            ui.label(RichText::new(title).size(16.0).strong().color(TEXT));
            ui.label(RichText::new(subtitle).size(12.0).color(MUTED));
            ui.add_space(14.0);
            content(ui);
        });
}

fn action_tile(ui: &mut egui::Ui, title: &str, detail: &str, accent: Color32) {
    Frame::new()
        .fill(PANEL_RAISED)
        .corner_radius(11)
        .inner_margin(14.0)
        .show(ui, |ui| {
            ui.set_min_size(Vec2::new(190.0, 72.0));
            ui.label(RichText::new(title).size(14.0).strong().color(accent));
            ui.label(RichText::new(detail).size(11.0).color(MUTED));
        });
}

fn feature(ui: &mut egui::Ui, number: &str, title: &str, detail: &str) {
    ui.vertical(|ui| {
        ui.set_max_width(240.0);
        ui.label(RichText::new(number).size(12.0).strong().color(ACCENT));
        ui.label(RichText::new(title).size(13.0).strong().color(TEXT));
        ui.label(RichText::new(detail).size(11.0).color(MUTED));
    });
}

fn detail_row(ui: &mut egui::Ui, label: &str, value: &str) {
    ui.horizontal(|ui| {
        ui.set_min_width(520.0);
        ui.label(RichText::new(label).size(12.0).color(MUTED));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            ui.label(RichText::new(value).size(12.0).color(TEXT));
        });
    });
}

fn start_health_monitor(status: Arc<Mutex<BackendStatus>>) {
    std::thread::spawn(move || {
        let port = std::env::var("AFKLIVEDESK_DESKTOP_PORT")
            .ok()
            .and_then(|value| value.parse::<u16>().ok())
            .unwrap_or(8090);
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        loop {
            let healthy = check_health(address);
            let mut current = status.lock().unwrap_or_else(|error| error.into_inner());
            current.checked = true;
            current.healthy = healthy;
            current.address = format!("http://{address}");
            drop(current);
            std::thread::sleep(Duration::from_secs(3));
        }
    });
}

fn check_health(address: SocketAddr) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let request =
        format!("GET /api/health HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = [0_u8; 128];
    matches!(
        stream.read(&mut response),
        Ok(length) if String::from_utf8_lossy(&response[..length]).starts_with("HTTP/1.1 200")
            || String::from_utf8_lossy(&response[..length]).starts_with("HTTP/1.0 200")
    )
}

fn main() -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("AFK LiveDesk · Native")
            .with_inner_size([1280.0, 820.0])
            .with_min_inner_size([960.0, 640.0]),
        ..Default::default()
    };
    eframe::run_native(
        "AFK LiveDesk",
        options,
        Box::new(|context| Ok(Box::new(NativeDesktop::new(context)))),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn check_fixture(status_line: &'static str) -> bool {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind fixture");
        let address = listener.local_addr().expect("fixture address");
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept health request");
            let mut request = [0_u8; 256];
            let _ = stream.read(&mut request);
            write!(
                stream,
                "{status_line}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )
            .expect("write fixture response");
        });
        let healthy = check_health(address);
        server.join().expect("join fixture server");
        healthy
    }

    #[test]
    fn health_check_accepts_http_success() {
        assert!(check_fixture("HTTP/1.1 200 OK"));
    }

    #[test]
    fn health_check_rejects_http_errors() {
        assert!(!check_fixture("HTTP/1.1 503 Service Unavailable"));
    }
}
