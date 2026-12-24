// Left-aligned menu widgets that stay anchored to their trigger and inside the viewport.

use eframe::egui::{self, Button, PopupCloseBehavior, RectAlign, RichText, Vec2};

use crate::ui::{hairline, toolbar_button, Palette};

const MENU_VIEWPORT_MARGIN: f32 = 10.0;
const MENU_DESIRED_WIDTH: f32 = 224.0;
const MENU_MIN_WIDTH: f32 = 172.0;
const SUBMENU_DESIRED_WIDTH: f32 = 208.0;
const SUBMENU_MIN_WIDTH: f32 = 160.0;
const NO_ALIGN_ALTERNATIVES: &[RectAlign] = &[];

pub(crate) fn clamped_menu_width(
    trigger_left: f32,
    viewport_right: f32,
    desired_width: f32,
    min_width: f32,
) -> f32 {
    let available = (viewport_right - MENU_VIEWPORT_MARGIN - trigger_left).max(0.0);
    desired_width.min(available).max(min_width.min(available))
}

fn menu_item_button(ui: &mut egui::Ui, p: &Palette, label: &str, selected: bool) -> egui::Response {
    let text = RichText::new(label)
        .size(11.0)
        .color(if selected { p.accent } else { p.text });
    let width = ui.available_width();
    ui.add(Button::new(text).min_size(Vec2::new(width, 24.0)))
}

pub(crate) fn menu_item(ui: &mut egui::Ui, p: &Palette, label: &str, selected: bool) -> bool {
    let response = menu_item_button(ui, p, label, selected);
    let clicked = response.clicked();
    if clicked {
        egui::Popup::close_all(ui.ctx());
    }
    clicked
}

pub(crate) fn separator(ui: &mut egui::Ui, p: &Palette) {
    ui.add_space(3.0);
    hairline(ui, p);
    ui.add_space(3.0);
}

pub(crate) fn submenu<R>(
    ui: &mut egui::Ui,
    p: &Palette,
    label: &str,
    open: &mut bool,
    content: impl FnOnce(&mut egui::Ui) -> R,
) -> Option<R> {
    let response = menu_item_button(ui, p, &format!("{label}  >"), *open);
    if response.hovered() || response.clicked() {
        *open = true;
    }
    let width = clamped_menu_width(
        response.rect.left(),
        ui.ctx().content_rect().right(),
        SUBMENU_DESIRED_WIDTH,
        SUBMENU_MIN_WIDTH,
    );
    let inner = egui::Popup::menu(&response)
        .open_bool(open)
        .align(RectAlign::BOTTOM_START)
        .align_alternatives(NO_ALIGN_ALTERNATIVES)
        .width(width)
        .close_behavior(PopupCloseBehavior::CloseOnClickOutside)
        .show(content);
    let child_hovered = inner
        .as_ref()
        .is_some_and(|inner| inner.response.contains_pointer());
    let pointer_moved = ui.input(|input| input.pointer.delta() != Vec2::ZERO);
    if *open && pointer_moved && !response.hovered() && !child_hovered && !response.has_focus() {
        *open = false;
    }
    inner.map(|inner| inner.inner)
}

pub(crate) fn top_menu_button(
    ui: &mut egui::Ui,
    p: &Palette,
    label: &str,
    submenu_open: &mut bool,
    content: impl FnOnce(&mut egui::Ui, &mut bool),
) -> egui::Response {
    let response = toolbar_button(ui, p, label, false);
    if response.clicked() {
        *submenu_open = false;
    }
    let width = clamped_menu_width(
        response.rect.left(),
        ui.ctx().content_rect().right(),
        MENU_DESIRED_WIDTH,
        MENU_MIN_WIDTH,
    );
    let _ = egui::Popup::menu(&response)
        .align(RectAlign::BOTTOM_START)
        .align_alternatives(NO_ALIGN_ALTERNATIVES)
        .width(width)
        .close_behavior(PopupCloseBehavior::CloseOnClickOutside)
        .show(|ui| content(ui, submenu_open));
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_width_stays_left_aligned_and_clamped_to_viewport() {
        assert_eq!(clamped_menu_width(40.0, 1280.0, 224.0, 172.0), 224.0);
        assert_eq!(clamped_menu_width(1090.0, 1280.0, 224.0, 172.0), 180.0);
        assert_eq!(clamped_menu_width(1200.0, 1280.0, 224.0, 172.0), 70.0);
        assert_eq!(clamped_menu_width(40.0, 200.0, 224.0, 172.0), 150.0);
        assert_eq!(clamped_menu_width(1300.0, 1280.0, 224.0, 172.0), 0.0);
    }
}
