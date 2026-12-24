use crate::model::{Tone, Workspace};
use eframe::egui::{
    self, pos2, vec2, Align, Color32, Frame, Layout, Margin, Painter, Rect, RichText, Sense,
    Stroke, StrokeKind, Vec2,
};

#[derive(Clone, Copy)]
pub(crate) struct Palette {
    pub(crate) bg: Color32,
    pub(crate) rail: Color32,
    pub(crate) panel: Color32,
    pub(crate) panel_alt: Color32,
    pub(crate) input: Color32,
    pub(crate) hover: Color32,
    pub(crate) border: Color32,
    pub(crate) border_strong: Color32,
    pub(crate) text: Color32,
    pub(crate) muted: Color32,
    pub(crate) dim: Color32,
    pub(crate) accent: Color32,
    pub(crate) accent_soft: Color32,
    pub(crate) good: Color32,
    pub(crate) warn: Color32,
    pub(crate) bad: Color32,
}

impl Palette {
    pub(crate) fn for_mode(dark: bool) -> Self {
        if dark {
            Self {
                bg: Color32::from_rgb(11, 12, 14),
                rail: Color32::from_rgb(15, 16, 18),
                panel: Color32::from_rgb(18, 20, 22),
                panel_alt: Color32::from_rgb(23, 25, 28),
                input: Color32::from_rgb(13, 15, 17),
                hover: Color32::from_rgb(31, 35, 39),
                border: Color32::from_rgb(38, 42, 47),
                border_strong: Color32::from_rgb(58, 64, 71),
                text: Color32::from_rgb(230, 233, 236),
                muted: Color32::from_rgb(139, 146, 156),
                dim: Color32::from_rgb(92, 99, 108),
                accent: Color32::from_rgb(111, 168, 194),
                accent_soft: Color32::from_rgb(26, 42, 51),
                good: Color32::from_rgb(103, 181, 143),
                warn: Color32::from_rgb(199, 163, 95),
                bad: Color32::from_rgb(207, 111, 111),
            }
        } else {
            Self {
                bg: Color32::from_rgb(242, 244, 246),
                rail: Color32::from_rgb(231, 234, 237),
                panel: Color32::from_rgb(252, 253, 253),
                panel_alt: Color32::from_rgb(245, 247, 248),
                input: Color32::from_rgb(255, 255, 255),
                hover: Color32::from_rgb(232, 236, 239),
                border: Color32::from_rgb(214, 219, 224),
                border_strong: Color32::from_rgb(176, 184, 192),
                text: Color32::from_rgb(23, 26, 29),
                muted: Color32::from_rgb(88, 97, 107),
                dim: Color32::from_rgb(132, 140, 149),
                accent: Color32::from_rgb(43, 107, 137),
                accent_soft: Color32::from_rgb(215, 232, 240),
                good: Color32::from_rgb(42, 122, 88),
                warn: Color32::from_rgb(145, 105, 35),
                bad: Color32::from_rgb(166, 65, 65),
            }
        }
    }
}

pub(crate) fn tone_color(p: &Palette, tone: Tone) -> Color32 {
    match tone {
        Tone::Neutral => p.muted,
        Tone::Accent => p.accent,
        Tone::Good => p.good,
        Tone::Warn => p.warn,
        Tone::Bad => p.bad,
    }
}

pub(crate) fn tone_soft(tone: Tone, p: &Palette) -> Color32 {
    let color = tone_color(p, tone);
    Color32::from_rgba_unmultiplied(
        color.r(),
        color.g(),
        color.b(),
        if p.text.r() > 128 { 28 } else { 38 },
    )
}

pub(crate) fn apply_theme(context: &egui::Context, dark: bool) {
    let p = Palette::for_mode(dark);
    let theme = if dark {
        egui::Theme::Dark
    } else {
        egui::Theme::Light
    };
    context.set_theme(theme);
    context.style_mut_of(theme, |style| {
        style.visuals = if dark {
            egui::Visuals::dark()
        } else {
            egui::Visuals::light()
        };
        style.visuals.panel_fill = p.bg;
        style.visuals.window_fill = p.panel;
        style.visuals.extreme_bg_color = p.input;
        style.visuals.faint_bg_color = p.panel_alt;
        style.visuals.override_text_color = Some(p.text);
        style.visuals.window_stroke = Stroke::new(1.0, p.border);
        style.visuals.selection.bg_fill = p.accent_soft;
        style.visuals.selection.stroke = Stroke::new(1.0, p.accent);
        style.visuals.widgets.noninteractive.bg_fill = p.panel;
        style.visuals.widgets.noninteractive.bg_stroke = Stroke::new(1.0, p.border);
        style.visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0, p.text);
        style.visuals.widgets.inactive.bg_fill = p.panel_alt;
        style.visuals.widgets.inactive.weak_bg_fill = p.panel_alt;
        style.visuals.widgets.inactive.bg_stroke = Stroke::new(1.0, p.border);
        style.visuals.widgets.inactive.fg_stroke = Stroke::new(1.0, p.text);
        style.visuals.widgets.hovered.bg_fill = p.hover;
        style.visuals.widgets.hovered.weak_bg_fill = p.hover;
        style.visuals.widgets.hovered.bg_stroke = Stroke::new(1.0, p.border_strong);
        style.visuals.widgets.hovered.fg_stroke = Stroke::new(1.0, p.text);
        style.visuals.widgets.active.bg_fill = p.accent_soft;
        style.visuals.widgets.active.weak_bg_fill = p.accent_soft;
        style.visuals.widgets.active.bg_stroke = Stroke::new(1.0, p.accent);
        style.visuals.widgets.active.fg_stroke = Stroke::new(1.0, p.text);
        style.visuals.widgets.open.bg_fill = p.panel_alt;
        style.visuals.widgets.open.weak_bg_fill = p.panel_alt;
        style.visuals.widgets.open.bg_stroke = Stroke::new(1.0, p.border_strong);
        style.visuals.widgets.open.fg_stroke = Stroke::new(1.0, p.text);
        style.spacing.item_spacing = Vec2::new(4.0, 4.0);
        style.spacing.button_padding = Vec2::new(8.0, 4.0);
        style.spacing.interact_size = Vec2::new(24.0, 22.0);
    });
}

// ---------------------------------------------------------------------------
// Shared interface primitives
// ---------------------------------------------------------------------------

pub(crate) fn mono(text: impl Into<String>, size: f32, color: Color32) -> RichText {
    RichText::new(text).monospace().size(size).color(color)
}

pub(crate) fn hairline(ui: &mut egui::Ui, p: &Palette) {
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(Vec2::new(width, 1.0), Sense::hover());
    ui.painter().rect_filled(rect, 0, p.border);
}

pub(crate) fn dot(ui: &mut egui::Ui, color: Color32, radius: f32) {
    let (rect, _) = ui.allocate_exact_size(Vec2::splat(radius * 2.0 + 3.0), Sense::hover());
    ui.painter().circle_filled(rect.center(), radius, color);
}

pub(crate) fn badge(ui: &mut egui::Ui, p: &Palette, text: &str, tone: Tone) {
    let color = tone_color(p, tone);
    Frame::new()
        .fill(tone_soft(tone, p))
        .stroke(Stroke::new(1.0, color))
        .corner_radius(3)
        .inner_margin(Margin::symmetric(6, 2))
        .show(ui, |ui| {
            ui.label(RichText::new(text).size(9.5).strong().color(color));
        });
}

pub(crate) fn status_badge(ui: &mut egui::Ui, p: &Palette, text: &str, tone: Tone) {
    let color = tone_color(p, tone);
    Frame::new()
        .fill(tone_soft(tone, p))
        .stroke(Stroke::new(1.0, color))
        .corner_radius(3)
        .inner_margin(Margin::symmetric(6, 2))
        .show(ui, |ui| {
            ui.horizontal(|ui| {
                dot(ui, color, 2.5);
                ui.label(RichText::new(text).size(9.5).strong().color(color));
            });
        });
}

pub(crate) fn card(ui: &mut egui::Ui, p: &Palette, add: impl FnOnce(&mut egui::Ui)) {
    let outer_width = ui.available_width();
    Frame::new()
        .fill(p.panel)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(4)
        .inner_margin(Margin::same(12))
        .show(ui, |ui| {
            ui.set_min_width((outer_width - 24.0).max(120.0));
            add(ui);
        });
}

pub(crate) fn button(
    ui: &mut egui::Ui,
    p: &Palette,
    label: &str,
    accent: bool,
    enabled: bool,
) -> egui::Response {
    let color = if !enabled { p.dim } else { p.text };
    let widget = egui::Button::new(RichText::new(label).size(11.0).color(color))
        .fill(if accent { p.accent_soft } else { p.panel_alt })
        .stroke(Stroke::new(1.0, if accent { p.accent } else { p.border }))
        .corner_radius(3);
    ui.add_enabled(enabled, widget)
}

pub(crate) fn mini_button(ui: &mut egui::Ui, p: &Palette, label: &str) -> egui::Response {
    let widget = egui::Button::new(RichText::new(label).size(10.0).color(p.muted))
        .fill(p.panel_alt)
        .stroke(Stroke::new(1.0, p.border))
        .corner_radius(3);
    ui.add(widget)
}

pub(crate) fn toolbar_button(
    ui: &mut egui::Ui,
    p: &Palette,
    label: &str,
    selected: bool,
) -> egui::Response {
    let widget = egui::Button::new(RichText::new(label).size(11.0).color(if selected {
        p.text
    } else {
        p.muted
    }))
    .fill(if selected { p.accent_soft } else { p.panel_alt })
    .stroke(Stroke::new(1.0, if selected { p.accent } else { p.border }))
    .corner_radius(3);
    ui.add(widget)
}

pub(crate) fn detail_row(
    ui: &mut egui::Ui,
    p: &Palette,
    label: &str,
    value: &str,
    mono_value: bool,
    tone: Option<Tone>,
) {
    ui.horizontal(|ui| {
        ui.label(RichText::new(label).size(11.0).color(p.muted));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let color = tone.map(|t| tone_color(p, t)).unwrap_or(p.text);
            let mut text = RichText::new(value).size(11.0).color(color);
            if mono_value {
                text = text.monospace();
            }
            ui.label(text);
        });
    });
}

pub(crate) struct MetricCard {
    pub(crate) label: &'static str,
    pub(crate) value: String,
    pub(crate) detail: String,
    pub(crate) tone: Tone,
}

pub(crate) fn metric_cards(ui: &mut egui::Ui, p: &Palette, cards: &[MetricCard]) {
    let per_row = if ui.available_width() >= 680.0 {
        cards.len().min(4)
    } else {
        cards.len().min(2)
    };
    if per_row == 0 {
        return;
    }
    for chunk in cards.chunks(per_row) {
        let columns = chunk.len();
        ui.columns(columns, |cols| {
            for (index, item) in chunk.iter().enumerate() {
                let width = cols[index].available_width();
                Frame::new()
                    .fill(p.panel)
                    .stroke(Stroke::new(1.0, p.border))
                    .corner_radius(4)
                    .inner_margin(Margin::same(10))
                    .show(&mut cols[index], |ui| {
                        ui.set_min_width((width - 20.0).max(80.0));
                        ui.label(RichText::new(item.label).size(9.5).strong().color(p.muted));
                        ui.add_space(2.0);
                        ui.label(
                            RichText::new(item.value.as_str())
                                .size(17.0)
                                .strong()
                                .monospace()
                                .color(tone_color(p, item.tone)),
                        );
                        ui.label(
                            RichText::new(item.detail.as_str())
                                .size(10.0)
                                .color(p.muted),
                        );
                    });
            }
        });
        ui.add_space(4.0);
    }
}

// ---------------------------------------------------------------------------
// Vector icons for the navigation rail
// ---------------------------------------------------------------------------

pub(crate) fn paint_brand(painter: &Painter, rect: Rect, p: &Palette) {
    let inner = rect.shrink(5.0);
    painter.rect_filled(inner, 5, p.accent_soft);
    painter.rect_stroke(inner, 5, Stroke::new(1.0, p.accent), StrokeKind::Inside);
    let c = inner.center();
    let stroke = Stroke::new(1.6, p.accent);
    painter.line_segment([pos2(c.x - 4.5, c.y + 5.5), pos2(c.x, c.y - 5.5)], stroke);
    painter.line_segment([pos2(c.x, c.y - 5.5), pos2(c.x + 4.5, c.y + 5.5)], stroke);
    painter.line_segment(
        [pos2(c.x - 2.4, c.y + 1.6), pos2(c.x + 2.4, c.y + 1.6)],
        Stroke::new(1.2, p.text),
    );
}

pub(crate) fn paint_workspace_icon(
    painter: &Painter,
    rect: Rect,
    workspace: Workspace,
    color: Color32,
    knob_fill: Color32,
) {
    let c = rect.center();
    let main = Stroke::new(1.6, color);
    let thin = Stroke::new(1.2, color);
    match workspace {
        Workspace::Live => {
            let body = Rect::from_center_size(c + vec2(-2.0, 0.0), Vec2::new(12.0, 9.0));
            painter.rect_stroke(body, 2, thin, StrokeKind::Inside);
            painter.line_segment([pos2(c.x + 4.5, c.y), pos2(c.x + 8.0, c.y - 3.0)], main);
            painter.line_segment([pos2(c.x + 4.5, c.y), pos2(c.x + 8.0, c.y + 3.0)], main);
            painter.line_segment(
                [pos2(c.x + 8.0, c.y - 3.0), pos2(c.x + 8.0, c.y + 3.0)],
                main,
            );
        }
        Workspace::Broadcast => {
            painter.line_segment([pos2(c.x, c.y - 7.0), pos2(c.x, c.y + 2.0)], main);
            painter.line_segment([pos2(c.x, c.y - 7.0), pos2(c.x - 3.5, c.y - 3.5)], main);
            painter.line_segment([pos2(c.x, c.y - 7.0), pos2(c.x + 3.5, c.y - 3.5)], main);
            painter.line_segment(
                [pos2(c.x - 6.0, c.y + 2.0), pos2(c.x - 6.0, c.y + 6.0)],
                thin,
            );
            painter.line_segment(
                [pos2(c.x - 6.0, c.y + 6.0), pos2(c.x + 6.0, c.y + 6.0)],
                thin,
            );
            painter.line_segment(
                [pos2(c.x + 6.0, c.y + 6.0), pos2(c.x + 6.0, c.y + 2.0)],
                thin,
            );
        }
        Workspace::Scene => {
            let points = [
                pos2(c.x, c.y - 7.0),
                pos2(c.x + 7.0, c.y - 2.5),
                pos2(c.x, c.y + 2.0),
                pos2(c.x - 7.0, c.y - 2.5),
            ];
            for index in 0..4 {
                painter.line_segment([points[index], points[(index + 1) % 4]], main);
            }
            painter.line_segment([pos2(c.x - 6.0, c.y + 2.5), pos2(c.x, c.y + 6.5)], thin);
            painter.line_segment([pos2(c.x, c.y + 6.5), pos2(c.x + 6.0, c.y + 2.5)], thin);
        }
        Workspace::System => {
            for (dy, knob_x) in [(-5.0_f32, -3.0_f32), (0.0, 3.0), (5.0, -1.0)] {
                painter.line_segment([pos2(c.x - 7.0, c.y + dy), pos2(c.x + 7.0, c.y + dy)], thin);
                painter.circle_filled(pos2(c.x + knob_x, c.y + dy), 2.3, knob_fill);
                painter.circle_stroke(pos2(c.x + knob_x, c.y + dy), 2.3, Stroke::new(1.2, color));
            }
        }
    }
}
