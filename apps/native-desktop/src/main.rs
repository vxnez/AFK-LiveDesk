#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod acquisition;
mod backend;
mod hotkeys;
mod hud_store;
mod inspector;
mod live_control;
mod menu;
mod model;
mod parity;
mod relay_diag;
mod scene_system;
mod shell;
mod system_shell;
mod ui;
mod updater;

use eframe::egui;
use shell::NativeDesktop;
use system_shell::SingleInstanceGuard;

fn main() -> eframe::Result {
    let Some(_instance) = SingleInstanceGuard::acquire() else {
        return Ok(());
    };
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("AFK Live Desk · Native")
            .with_inner_size([1280.0, 820.0])
            .with_min_inner_size([960.0, 640.0]),
        ..Default::default()
    };
    eframe::run_native(
        "AFK Live Desk",
        options,
        Box::new(|context| Ok(Box::new(NativeDesktop::new(context)))),
    )
}

#[cfg(test)]
mod tests {
    use crate::model::*;
    use crate::relay_diag::*;
    use std::io::{Read, Write};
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

    fn synthetic_pe(
        machine: u16,
        optional_magic: u16,
        optional_size: u16,
        pe_offset: usize,
        file_len: usize,
    ) -> Vec<u8> {
        let mut bytes = vec![0_u8; file_len];
        bytes[0..2].copy_from_slice(b"MZ");
        bytes[0x3c..0x40].copy_from_slice(&(pe_offset as u32).to_le_bytes());
        bytes[pe_offset..pe_offset + 4].copy_from_slice(b"PE\0\0");
        bytes[pe_offset + 4..pe_offset + 6].copy_from_slice(&machine.to_le_bytes());
        bytes[pe_offset + 20..pe_offset + 22].copy_from_slice(&optional_size.to_le_bytes());
        bytes[pe_offset + 24..pe_offset + 26].copy_from_slice(&optional_magic.to_le_bytes());
        bytes
    }

    #[test]
    fn pe_x64_validation_accepts_amd64_and_rejects_other_machines() {
        let min_len = FFMPEG_MINIMUM_SIZE_BYTES as usize;
        let valid = synthetic_pe(
            IMAGE_FILE_MACHINE_AMD64,
            IMAGE_NT_OPTIONAL_HDR64_MAGIC,
            0xf0,
            64,
            min_len,
        );
        assert!(validate_pe_x64_bytes(&valid));
        let x86 = synthetic_pe(0x014c, 0x010b, 0xf0, 64, min_len);
        assert!(!validate_pe_x64_bytes(&x86));
        let short_optional = synthetic_pe(
            IMAGE_FILE_MACHINE_AMD64,
            IMAGE_NT_OPTIONAL_HDR64_MAGIC,
            0x40,
            64,
            min_len,
        );
        assert!(!validate_pe_x64_bytes(&short_optional));
        assert!(!validate_pe_x64_bytes(&valid[..min_len - 1]));
    }

    #[test]
    fn redaction_hides_user_paths_and_sensitive_parameters() {
        let raw = r"http://127.0.0.1:8090/api?token=SECRET-1&key=SECRET-2&stream_key=SECRET-4&username=publico&cookie=SECRET-3 path=\\?\C:\Users\alice\AppData\Roaming\app\cookies.json";
        let clean = redact_diagnostic_text(raw);
        assert!(!clean.contains("SECRET-1"));
        assert!(!clean.contains("SECRET-2"));
        assert!(!clean.contains("SECRET-3"));
        assert!(!clean.contains("SECRET-4"));
        assert!(!clean.contains("alice"));
        assert!(clean.contains("username=publico"));
        assert!(clean.contains(r"C:\Users\[redacted]\AppData"));
    }

    #[test]
    fn diagnostic_report_never_leaks_secrets_or_user_paths() {
        let status = BackendStatus {
            checked: true,
            healthy: true,
            address: "http://127.0.0.1:8090/?token=LEAK-1".to_string(),
            ffmpeg: ProbeStatus {
                state: ProbeState::Ready,
                source: "Prueba".to_string(),
                detail: r"PE/x64 verificado · C:\Users\alice\AppData\ffmpeg.exe key=LEAK-2"
                    .to_string(),
            },
            ..BackendStatus::default()
        };
        let report = build_diagnostics_report(&status, true, Workspace::Broadcast);
        assert!(!report.contains("LEAK-1"));
        assert!(!report.contains("LEAK-2"));
        assert!(!report.contains("alice"));
        assert!(report.contains("service.healthy=true"));
        assert!(report.contains("relay.landscape=127.0.0.1:19350"));
    }

    #[test]
    fn hud_summary_only_counts_connected_platforms_and_stays_neutral_without_sources() {
        let idle = [PreviewPlatform {
            name: "TikTok".to_string(),
            connected: false,
            viewers: 1240,
        }];
        let summary = summarize_hud_viewers(&idle);
        assert_eq!(summary.total, None);
        assert!(summary.platforms.is_empty());

        let mixed = [
            PreviewPlatform {
                name: "TikTok".to_string(),
                connected: false,
                viewers: 1240,
            },
            PreviewPlatform {
                name: "Twitch".to_string(),
                connected: true,
                viewers: 40,
            },
            PreviewPlatform {
                name: "Kick".to_string(),
                connected: true,
                viewers: 60,
            },
            PreviewPlatform {
                name: "YouTube".to_string(),
                connected: true,
                viewers: 0,
            },
        ];
        let summary = summarize_hud_viewers(&mixed);
        assert_eq!(summary.total, Some(100));
        assert_eq!(
            summary.platforms,
            vec![("Twitch".to_string(), 40), ("Kick".to_string(), 60)]
        );

        let zero_only = [PreviewPlatform {
            name: "Twitch".to_string(),
            connected: true,
            viewers: 0,
        }];
        let idle = summarize_hud_viewers(&zero_only);
        assert_eq!(idle.total, None);
        assert!(idle.platforms.is_empty());
    }

    #[test]
    fn canonical_overlay_urls_never_include_appearance_params() {
        let base = "http://127.0.0.1:8090/";
        for (_, path) in OVERLAY_LINKS {
            let url = canonical_overlay_url(base, path);
            assert!(url.starts_with("http://127.0.0.1:8090/overlays/"));
            assert!(!url.contains("ov_"));
            assert!(!url.contains("//overlays/"));
        }
    }

    #[test]
    fn feed_filters_hide_configured_message_kinds() {
        let feed = [
            FeedMessage {
                id: "1".to_string(),
                platform: "tiktok".to_string(),
                user: "luna".to_string(),
                body: "Hola".to_string(),
                kind: FeedKind::Chat,
                audience: Audience::Follower,
                time: "12:04".to_string(),
            },
            FeedMessage {
                id: "2".to_string(),
                platform: "twitch".to_string(),
                user: "mateo".to_string(),
                body: "Envió Rosa x5".to_string(),
                kind: FeedKind::Gift,
                audience: Audience::Friend,
                time: "12:05".to_string(),
            },
            FeedMessage {
                id: "3".to_string(),
                platform: "kick".to_string(),
                user: "sofia".to_string(),
                body: "Empezó a seguir".to_string(),
                kind: FeedKind::Follow,
                audience: Audience::Follower,
                time: "12:06".to_string(),
            },
            FeedMessage {
                id: "4".to_string(),
                platform: "youtube".to_string(),
                user: "visitante".to_string(),
                body: "Hola".to_string(),
                kind: FeedKind::Chat,
                audience: Audience::Stranger,
                time: "12:07".to_string(),
            },
        ];
        let mut chat = ChatState {
            hide_gifts: true,
            hide_follows: true,
            ..ChatState::default()
        };
        assert!(!feed
            .iter()
            .any(|item| item.kind == FeedKind::Gift && feed_item_visible(item, &chat)));
        assert!(!feed
            .iter()
            .any(|item| item.kind == FeedKind::Follow && feed_item_visible(item, &chat)));
        chat.hide_gifts = false;
        chat.hide_follows = false;
        chat.hide_strangers = true;
        assert!(!feed
            .iter()
            .any(|item| item.audience == Audience::Stranger && feed_item_visible(item, &chat)));
        chat.hide_strangers = false;
        chat.filter = FeedFilter::Followers;
        assert!(!feed
            .iter()
            .any(|item| item.audience == Audience::Stranger && feed_item_visible(item, &chat)));
        chat.filter = FeedFilter::Friends;
        assert!(feed
            .iter()
            .filter(|item| feed_item_visible(item, &chat))
            .all(|item| item.audience == Audience::Friend));
    }
}
