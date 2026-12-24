// Manual phase 2 smoke test against the real TikTok webcast API. Not part of the test
// suite: it needs two private assets and makes exactly three signed requests.
//
//   set AFKLIVEDESK_WEBMSSDK_PATH to a real webmssdk.js build (phase 1 loader resolves it)
//   set AFKLIVEDESK_COOKIES_PATH to a cookies.json export of a logged-in TikTok account
//
//   cargo run --manifest-path apps/tauri-desktop/src-tauri/Cargo.toml --example phase2_dual_flow
//
// Flow: load session -> GET create_info -> POST create (dual layout) -> verify four
// credentials -> POST finish. Everything printed is masked: no cookie values, tokens,
// full push URLs or stream keys ever reach stdout.

use afklivedesk_tauri_desktop::tiktok_rtmp::{auth, room, signer};

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("phase2 check failed: {error}");
        std::process::exit(1);
    }
    println!("phase2 check completed: room created and finished");
}

async fn run() -> Result<(), String> {
    let cookies_path =
        std::env::var("AFKLIVEDESK_COOKIES_PATH").map_err(|_| "AFKLIVEDESK_COOKIES_PATH is not set")?;
    if !signer::is_sdk_available() {
        return Err(format!(
            "webmssdk.js not resolvable; set {} to a real build",
            signer::SDK_ENV_VAR
        ));
    }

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
    if !capabilities.can_go_live {
        return Err("account cannot go live".to_string());
    }
    if !capabilities.allow_multi_stream {
        return Err("account is not multi-stream enabled; dual layout unavailable".to_string());
    }

    let config = room::RoomConfig {
        title: "afklivedesk phase 2 dual check".to_string(),
        category_id: None,
        game_tag_id: None,
        topic_id: None,
        region: None,
        dual_layout: true,
        gen_replay: false,
        age_restricted: false,
    };
    let credentials = room::create_live_room(&client, room::DEFAULT_USER_AGENT, &config)
        .await
        .map_err(|error| format!("create: {error}"))?;
    println!("credentials: {}", credentials.redacted());
    if !credentials.is_dual() {
        return Err("dual layout requested but fewer than four credentials arrived".to_string());
    }

    room::finish_live_room(
        &client,
        room::DEFAULT_USER_AGENT,
        &credentials.room_id,
        credentials.stream_id.as_deref(),
    )
    .await
    .map_err(|error| format!("finish: {error}"))?;
    Ok(())
}
