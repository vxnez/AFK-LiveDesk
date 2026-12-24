// Manual read-only go-live probe (verification aid, not part of the suite).
//
//   set AFKLIVEDESK_COOKIES_PATH to the app's cookies.json
//   cargo run --manifest-path apps/tauri-desktop/src-tauri/Cargo.toml --example golive_probe
//
// Flow: resolve SDK -> sign a sample URL -> GET create_info -> GET eco/violation_list.
// Nothing is created or finished. Output is counts, lengths and booleans only: no cookie
// values, tokens or URLs ever reach stdout.

use afklivedesk_tauri_desktop::tiktok_rtmp::{auth, room, safety, signer};

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("probe failed: {error}");
        std::process::exit(1);
    }
    println!("probe completed (read-only)");
}

async fn run() -> Result<(), String> {
    let cookies_path = std::env::var("AFKLIVEDESK_COOKIES_PATH")
        .map_err(|_| "AFKLIVEDESK_COOKIES_PATH is not set".to_string())?;

    if !signer::is_sdk_available() {
        return Err("webmssdk.js still not resolvable from cache candidates".to_string());
    }
    println!("sdk: resolvable from local cache");

    let sample = "https://webcast.tiktok.com/webcast/room/create_info/?aid=1988";
    let signed = signer::sign_url(sample, room::DEFAULT_USER_AGENT)
        .map_err(|error| format!("sign_url: {error}"))?;
    let bogus = signed.header("X-Bogus").map(str::len).unwrap_or(0);
    let gnarly = signed.header("X-Gnarly").map(str::len).unwrap_or(0);
    println!("sign ok (X-Bogus len {bogus}, X-Gnarly len {gnarly})");

    let session = auth::TikTokSession::load_file(&cookies_path)
        .map_err(|error| format!("session: {error}"))?;
    println!(
        "session ok (marker {}, {} cookies installed)",
        session.session_marker(),
        session.cookie_count()
    );

    let client = session
        .build_client(room::DEFAULT_USER_AGENT)
        .map_err(|error| format!("client: {error}"))?;

    let capabilities = room::check_eligibility(&client, room::DEFAULT_USER_AGENT, None)
        .await
        .map_err(|error| format!("create_info: {error}"))?;
    println!(
        "eligibility: canGoLive={} allowMultiStream={} status={}",
        capabilities.can_go_live, capabilities.allow_multi_stream, capabilities.raw_status
    );

    let safety_status = safety::fetch_safety(&client, room::DEFAULT_USER_AGENT)
        .await
        .map_err(|error| format!("safety: {error}"))?;
    println!(
        "safety: active={} history={} eea={}",
        safety_status.active_count, safety_status.history_count, safety_status.is_eea
    );
    Ok(())
}
