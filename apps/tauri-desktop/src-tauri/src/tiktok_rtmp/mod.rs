// tiktok_rtmp: self-contained module for TikTok LIVE publishing over local RTMP relays.
//
// Built out in phases. Phase 1 ships the local request signer (signer): it loads
// webmssdk.js into an embedded QuickJS context and produces X-Bogus / X-Gnarly tokens,
// with no external signing service and no headless browser. Phase 2 adds auth (cookies.json
// session validation + reqwest cookie jar) and room (create_info eligibility, standard and
// dual-layout create/finish over signed webcast calls). Phase 3 adds relay: two local
// ffmpeg -c copy processes on 127.0.0.1:19350 (landscape) and 127.0.0.1:19351 (portrait),
// the managed TikTokLiveState, and the three commands the dashboard calls in phase 4:
// tiktok_check_eligibility, tiktok_start_stream and tiktok_stop_stream. The phase 4 panel
// landed, so permissions/tiklive.toml lists these commands in both permission sets and the
// dashboard's Go Live overlay invokes them through the Tauri bridge.
//
// Privacy rule for the whole module: no command returns or logs cookies, stream keys or
// signed URLs. StartStreamResponse carries the redacted() summary only, every error type
// in here wraps a variant that names fields and stages, never secrets, and the ffmpeg
// children run with null stdio (see relay.rs).

pub mod auth;
pub mod relay;
pub mod room;
pub mod signer;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use thiserror::Error;

use auth::AuthError;
use relay::RelayError;
use room::RoomError;
use signer::SignerError;

/// The single error type the phase 3 commands return. Keeps the `kind` wire tag used
/// by SignerError/AuthError/RoomError/RelayError and nests the specific source under
/// `source`, so the frontend sees both the failing phase and the original kind. The
/// Display text delegates to the inner error, which is sanitized by construction.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TikTokLiveError {
    #[error("{source}")]
    Auth { source: AuthError },
    #[error("{source}")]
    Room { source: RoomError },
    #[error("{source}")]
    Sign { source: SignerError },
    #[error("{source}")]
    Relay { source: RelayError },
    #[error("a TikTok LIVE session is already active; stop it before starting a new one")]
    AlreadyActive,
}

impl From<AuthError> for TikTokLiveError {
    fn from(source: AuthError) -> Self {
        Self::Auth { source }
    }
}

impl From<RoomError> for TikTokLiveError {
    fn from(source: RoomError) -> Self {
        Self::Room { source }
    }
}

impl From<SignerError> for TikTokLiveError {
    fn from(source: SignerError) -> Self {
        Self::Sign { source }
    }
}

impl From<RelayError> for TikTokLiveError {
    fn from(source: RelayError) -> Self {
        Self::Relay { source }
    }
}

/// Room metadata needed to stop a session later. Held together under one lock so the
/// commands swap all fields atomically. Never contains cookies or stream keys.
#[derive(Default)]
struct RoomGuard {
    active_room_id: Option<String>,
    cookies_path: Option<PathBuf>,
    user_agent: String,
}

/// Tauri-managed state for the LIVE module. The fields are Mutex-wrapped because
/// tauri::State only hands out shared references, and commands are async: no guard is
/// ever held across an await point (every command locks, releases, then awaits).
#[derive(Default)]
pub struct TikTokLiveState {
    room: Mutex<RoomGuard>,
    relays: Mutex<relay::RelayManager>,
}

/// Lock a state slot, surviving a poisoned mutex: a panic in one command leaves the
/// Option/String fields consistent, and the app must still be able to stop its relays.
fn lock_slot<T>(slot: &Mutex<T>) -> MutexGuard<'_, T> {
    slot.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl TikTokLiveState {
    /// Kill and reap every relay process. Called from the window-destroy hook in
    /// lib.rs so closing the dashboard can never leave an orphaned ffmpeg behind, and
    /// safe to call again afterwards (the relay manager ignores empty slots).
    pub fn shutdown_relays(&self) {
        lock_slot(&self.relays).stop_all();
    }
}

/// What the frontend needs to point OBS at, plus a display-safe credential summary.
/// The raw push URLs and stream keys never leave the Rust side.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartStreamResponse {
    pub room_id: String,
    pub is_dual: bool,
    pub landscape_listen_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub portrait_listen_url: Option<String>,
    /// StreamCredentials::redacted(): room id, push bases and masked keys only.
    pub redacted_credentials: String,
}

/// Result of the stop flow, so the UI can tell "room finished on TikTok" apart from
/// "nothing was active".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StopStreamResponse {
    pub room_id: Option<String>,
    /// Live ffmpeg relays that were killed (0, 1 or 2).
    pub relays_stopped: usize,
    /// Whether webcast accepted room/finish (false when there was no room to close).
    pub room_finished: bool,
}

/// The full TikTok push url ffmpeg must hand to `-f flv`: the base (which always ends
/// with a slash after split_push_url) plus the key.
fn push_target(base: &str, key: &str) -> String {
    format!("{base}{key}")
}

/// The UA every webcast call (and the signer) must use. The same string goes into the
/// request header and the signature, matching the browser that exported the cookies.
fn resolve_user_agent(user_agent: Option<String>) -> String {
    user_agent
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| room::DEFAULT_USER_AGENT.to_string())
}

/// GET create_info with a fresh session. Pure network path, no shared state, so the
/// UI can poll eligibility without touching the relays.
async fn check_eligibility_impl(
    cookies_path: &str,
    user_agent: Option<String>,
) -> Result<room::AccountCapabilities, TikTokLiveError> {
    let user_agent = resolve_user_agent(user_agent);
    let session = auth::TikTokSession::load_file(cookies_path)?;
    let client = session.build_client(&user_agent)?;
    Ok(room::check_eligibility(&client, &user_agent).await?)
}

/// Close a live room with the stored session. An Err means the room is still open on
/// TikTok, which is exactly the case the caller must keep retrying.
async fn close_room(
    cookies_path: &Path,
    user_agent: &str,
    room_id: &str,
) -> Result<(), TikTokLiveError> {
    let session = auth::TikTokSession::load_file(cookies_path)?;
    let client = session.build_client(user_agent)?;
    room::finish_live_room(&client, user_agent, room_id).await?;
    Ok(())
}

/// A relay failed to start after the room was already live. Record the room so the
/// stop command can retry, attempt room/finish immediately so TikTok does not keep an
/// orphan stream, and return the original error (the one thing the user needs to know).
/// When the finish succeeds the record is cleared; when it fails, the room id stays.
async fn after_failed_start(
    state: &TikTokLiveState,
    cookies_path: &str,
    user_agent: &str,
    room_id: &str,
    original: RelayError,
) -> TikTokLiveError {
    {
        let mut guard = lock_slot(&state.room);
        guard.active_room_id = Some(room_id.to_string());
        guard.cookies_path = Some(PathBuf::from(cookies_path));
        guard.user_agent = user_agent.to_string();
    }
    if close_room(Path::new(cookies_path), user_agent, room_id)
        .await
        .is_ok()
    {
        let mut guard = lock_slot(&state.room);
        if guard.active_room_id.as_deref() == Some(room_id) {
            guard.active_room_id = None;
        }
    }
    TikTokLiveError::Relay { source: original }
}

/// Full start flow behind the command: preflight, room/create, then relays on the
/// fixed ports. Takes &TikTokLiveState so it is unit-testable without a Tauri runtime.
async fn start_stream_impl(
    state: &TikTokLiveState,
    cookies_path: &str,
    config: &room::RoomConfig,
    user_agent: Option<String>,
) -> Result<StartStreamResponse, TikTokLiveError> {
    let user_agent = resolve_user_agent(user_agent);

    // The fixed ports host exactly one session at a time.
    {
        let guard = lock_slot(&state.room);
        if guard.active_room_id.is_some() {
            return Err(TikTokLiveError::AlreadyActive);
        }
    }
    {
        let mut relays = lock_slot(&state.relays);
        let status = relays.status();
        if status.landscape_active || status.portrait_active {
            return Err(TikTokLiveError::AlreadyActive);
        }
    }
    // Preflight ffmpeg before creating anything: a missing binary must not leave a
    // live room behind on TikTok.
    relay::check_ffmpeg_available()?;

    let session = auth::TikTokSession::load_file(cookies_path)?;
    let client = session.build_client(&user_agent)?;
    let credentials = room::create_live_room(&client, &user_agent, config).await?;

    let landscape_target = push_target(
        &credentials.landscape_rtmp_url,
        &credentials.landscape_stream_key,
    );
    let portrait_target = match (
        credentials.portrait_rtmp_url.as_deref(),
        credentials.portrait_stream_key.as_deref(),
    ) {
        (Some(base), Some(key)) => Some(push_target(base, key)),
        _ => None,
    };

    // Start both relays while holding the manager lock, then release it before any
    // await: the cleanup call below finishes the room asynchronously.
    let started = {
        let mut relays = lock_slot(&state.relays);
        relays
            .start_landscape(&landscape_target)
            .and_then(|()| match portrait_target.as_deref() {
                Some(target) => relays.start_portrait(target).map_err(|error| {
                    // Roll the first relay back so a failed dual start is atomic.
                    relays.stop_all();
                    error
                }),
                None => Ok(()),
            })
    };
    if let Err(error) = started {
        return Err(after_failed_start(
            state,
            cookies_path,
            &user_agent,
            &credentials.room_id,
            error,
        )
        .await);
    }

    {
        let mut guard = lock_slot(&state.room);
        guard.active_room_id = Some(credentials.room_id.clone());
        guard.cookies_path = Some(PathBuf::from(cookies_path));
        guard.user_agent = user_agent.clone();
    }

    Ok(StartStreamResponse {
        room_id: credentials.room_id.clone(),
        is_dual: credentials.is_dual(),
        landscape_listen_url: relay::LANDSCAPE_LISTEN_URL.to_string(),
        portrait_listen_url: if credentials.is_dual() {
            Some(relay::PORTRAIT_LISTEN_URL.to_string())
        } else {
            None
        },
        redacted_credentials: credentials.redacted(),
    })
}

/// Full stop flow behind the command: relays first (the encoder must stop as soon as
/// the user asks, whatever webcast answers later), then room/finish if one is tracked.
/// Idempotent: stopping an idle state is a success with roomFinished false. When the
/// finish fails the room id is kept so calling stop again retries it.
async fn stop_stream_impl(state: &TikTokLiveState) -> Result<StopStreamResponse, TikTokLiveError> {
    let relays_stopped = {
        let mut relays = lock_slot(&state.relays);
        relays.stop_all()
    };
    let pending = {
        let guard = lock_slot(&state.room);
        guard.active_room_id.as_ref().map(|room_id| {
            (
                room_id.clone(),
                guard.cookies_path.clone(),
                guard.user_agent.clone(),
            )
        })
    };
    let Some((room_id, cookies_path, user_agent)) = pending else {
        return Ok(StopStreamResponse {
            room_id: None,
            relays_stopped,
            room_finished: false,
        });
    };
    let Some(cookies_path) = cookies_path else {
        // No session path recorded (start never completed a full save): the relays
        // are stopped, and roomFinished false tells the UI to re-export cookies and
        // finish manually if needed.
        return Ok(StopStreamResponse {
            room_id: Some(room_id),
            relays_stopped,
            room_finished: false,
        });
    };
    let user_agent = resolve_user_agent(Some(user_agent));
    // `?` propagates on failure with active_room_id intact: retry stop to close it.
    close_room(&cookies_path, &user_agent, &room_id).await?;
    {
        let mut guard = lock_slot(&state.room);
        if guard.active_room_id.as_deref() == Some(room_id.as_str()) {
            guard.active_room_id = None;
        }
    }
    Ok(StopStreamResponse {
        room_id: Some(room_id),
        relays_stopped,
        room_finished: true,
    })
}

/// Report whether the signed-in account can go live and whether dual layout is
/// allowed. Reads the cookie export locally; the only network call is create_info.
#[tauri::command]
pub async fn tiktok_check_eligibility(
    cookies_path: String,
    user_agent: Option<String>,
) -> Result<room::AccountCapabilities, TikTokLiveError> {
    check_eligibility_impl(&cookies_path, user_agent).await
}

/// Create the webcast room and raise the local relays. Returns only the fixed listen
/// URLs (for OBS) and the redacted credential summary; the stream keys stay in Rust.
#[tauri::command]
pub async fn tiktok_start_stream(
    state: tauri::State<'_, TikTokLiveState>,
    cookies_path: String,
    config: room::RoomConfig,
    user_agent: Option<String>,
) -> Result<StartStreamResponse, TikTokLiveError> {
    start_stream_impl(&state, &cookies_path, &config, user_agent).await
}

/// Tear the session down: kill both relays, then finish the active room on TikTok.
#[tauri::command]
pub async fn tiktok_stop_stream(
    state: tauri::State<'_, TikTokLiveState>,
) -> Result<StopStreamResponse, TikTokLiveError> {
    stop_stream_impl(&state).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind_of(error: &TikTokLiveError) -> String {
        serde_json::to_value(error).unwrap()["kind"]
            .as_str()
            .expect("kind tag")
            .to_string()
    }

    fn source_kind_of(error: &TikTokLiveError) -> String {
        serde_json::to_value(error).unwrap()["source"]["kind"]
            .as_str()
            .expect("nested kind tag")
            .to_string()
    }

    #[test]
    fn default_state_is_idle() {
        let state = TikTokLiveState::default();
        let status = lock_slot(&state.relays).status();
        assert!(!status.landscape_active);
        assert!(!status.portrait_active);
        assert!(lock_slot(&state.room).active_room_id.is_none());
        // shutdown on a fresh state must not panic.
        state.shutdown_relays();
    }

    #[test]
    fn unified_error_keeps_kind_and_nested_source() {
        let room_error = TikTokLiveError::Room {
            source: RoomError::Api {
                code: 71001003,
                stage: "create",
            },
        };
        assert_eq!(kind_of(&room_error), "room");
        assert_eq!(source_kind_of(&room_error), "api");

        let auth_error = TikTokLiveError::from(AuthError::MissingSessionCookie);
        assert_eq!(kind_of(&auth_error), "auth");
        assert_eq!(source_kind_of(&auth_error), "missing_session_cookie");

        let relay_error = TikTokLiveError::from(RelayError::FfmpegNotFound);
        assert_eq!(kind_of(&relay_error), "relay");
        assert_eq!(source_kind_of(&relay_error), "ffmpeg_not_found");

        let sign_error = TikTokLiveError::from(SignerError::NoTokens);
        assert_eq!(kind_of(&sign_error), "sign");
        assert_eq!(source_kind_of(&sign_error), "no_tokens");

        let already = TikTokLiveError::AlreadyActive;
        assert_eq!(kind_of(&already), "already_active");
        assert!(serde_json::to_value(&already)
            .unwrap()
            .get("source")
            .is_none());
    }

    #[test]
    fn serialized_errors_never_leak_credentials() {
        let error = TikTokLiveError::Room {
            source: RoomError::BadPushUrl,
        };
        let text = serde_json::to_string(&error).unwrap();
        assert!(!text.contains("rtmp"));
        assert!(!text.contains("key"));
        // Display delegates to the inner error, both sanitized upstream.
        assert_eq!(
            error.to_string(),
            "the RTMP push URL returned by webcast is malformed"
        );

        let relay = TikTokLiveError::from(RelayError::InvalidTarget);
        let text = serde_json::to_string(&relay).unwrap();
        assert!(!text.contains("rtmp"));
        assert!(!text.contains("stream"));
    }

    #[test]
    fn start_response_wire_shape() {
        let response = StartStreamResponse {
            room_id: "7456".to_string(),
            is_dual: false,
            landscape_listen_url: relay::LANDSCAPE_LISTEN_URL.to_string(),
            portrait_listen_url: None,
            redacted_credentials: "room 7456 | landscape rtmp://h/app/ [key ***ab (len 8)]"
                .to_string(),
        };
        let value = serde_json::to_value(&response).unwrap();
        assert_eq!(value["roomId"], "7456");
        assert_eq!(value["isDual"], false);
        assert_eq!(value["landscapeListenUrl"], relay::LANDSCAPE_LISTEN_URL);
        assert!(value.get("portraitListenUrl").is_none());
        assert!(value["redactedCredentials"]
            .as_str()
            .unwrap()
            .contains("***ab"));

        let dual = StartStreamResponse {
            is_dual: true,
            portrait_listen_url: Some(relay::PORTRAIT_LISTEN_URL.to_string()),
            ..response
        };
        let value = serde_json::to_value(&dual).unwrap();
        assert_eq!(value["isDual"], true);
        assert_eq!(value["portraitListenUrl"], relay::PORTRAIT_LISTEN_URL);
    }

    #[test]
    fn user_agent_falls_back_to_the_signing_default() {
        assert_eq!(resolve_user_agent(None), room::DEFAULT_USER_AGENT);
        assert_eq!(
            resolve_user_agent(Some("   ".to_string())),
            room::DEFAULT_USER_AGENT
        );
        assert_eq!(
            resolve_user_agent(Some(" custom /1 ".to_string())),
            "custom /1"
        );
    }

    #[test]
    fn push_target_concatenates_base_and_key() {
        assert_eq!(push_target("rtmp://h/app/", "key1"), "rtmp://h/app/key1");
    }

    #[tokio::test]
    async fn stop_is_idempotent_when_idle() {
        let state = TikTokLiveState::default();
        let first = stop_stream_impl(&state).await.unwrap();
        assert_eq!(first.room_id, None);
        assert_eq!(first.relays_stopped, 0);
        assert!(!first.room_finished);
        let second = stop_stream_impl(&state).await.unwrap();
        assert_eq!(second, first);
    }

    #[tokio::test]
    async fn start_is_refused_while_a_session_is_active() {
        let state = TikTokLiveState::default();
        lock_slot(&state.room).active_room_id = Some("7456".to_string());
        let config = room::RoomConfig {
            title: "t".to_string(),
            category_id: None,
            dual_layout: false,
        };
        // Rejected before any ffmpeg probe, file read or network call: a nonexistent
        // cookie path proves nothing was touched.
        let error = start_stream_impl(&state, "does-not-exist.json", &config, None)
            .await
            .unwrap_err();
        assert_eq!(kind_of(&error), "already_active");
        assert_eq!(
            lock_slot(&state.room).active_room_id.as_deref(),
            Some("7456")
        );
    }
}
