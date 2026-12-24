// Read-only catalog helpers for the Go LIVE setup panel.
//
// TikTok exposes the live topic (hashtag_id) catalog and the game tag list from the
// same signed webcast endpoint. Everything here is read-only, returns display labels
// only (never cookies, signed URLs or raw request data), and caches the parsed lists
// for a short window so debounced game searches do not hammer TikTok.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::room::{RoomError, build_url, sanitize_display_text, webcast_json};

const STAGE_CATALOG: &str = "catalog";
const CATALOG_TTL: Duration = Duration::from_secs(300);
const CATALOG_PATH: &str = "/webcast/room/hashtag/list/";

/// A LIVE topic/category as the UI select shows it. `hashtag_id` is the exact value
/// room/create later serializes as `hashtag_id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomTopic {
    pub hashtag_id: String,
    pub name: String,
}

/// A TikTok game tag. `id` is serialized as `game_tag_id` on room/create.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameTag {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomTopicsResponse {
    pub topics: Vec<RoomTopic>,
    /// `live`, `cache`, `stale` or `fallback`.
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSearchResponse {
    pub games: Vec<GameTag>,
    /// `live`, `cache` or `stale`.
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

struct CatalogCache {
    at: Instant,
    topics: Vec<RoomTopic>,
    games: Vec<GameTag>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct CatalogCacheKey {
    session: u64,
    region: String,
}

impl CatalogCacheKey {
    fn new(session: u64, region: Option<&str>) -> Self {
        let region = region.map(str::trim).unwrap_or_default();
        let mut chars = region.chars();
        let valid_region = chars.next().is_some_and(|ch| ch.is_ascii_alphabetic())
            && chars.next().is_some_and(|ch| ch.is_ascii_alphabetic())
            && chars.next().is_none();
        Self {
            session,
            region: if valid_region {
                region.to_ascii_uppercase()
            } else {
                String::new()
            },
        }
    }
}

/// Short in-process cache shared by the topics and games commands.
pub struct CatalogSnapshot {
    pub topics: Vec<RoomTopic>,
    pub games: Vec<GameTag>,
    pub source: &'static str,
}

fn cache_slot() -> &'static Mutex<HashMap<CatalogCacheKey, CatalogCache>> {
    static CACHE: OnceLock<Mutex<HashMap<CatalogCacheKey, CatalogCache>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_lock() -> std::sync::MutexGuard<'static, HashMap<CatalogCacheKey, CatalogCache>> {
    cache_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn read_cache(
    key: &CatalogCacheKey,
    max_age: Option<Duration>,
) -> Option<(Vec<RoomTopic>, Vec<GameTag>)> {
    let guard = cache_lock();
    let entry = guard.get(key)?;
    if let Some(ttl) = max_age {
        if entry.at.elapsed() > ttl {
            return None;
        }
    }
    Some((entry.topics.clone(), entry.games.clone()))
}

fn write_cache(key: CatalogCacheKey, topics: &[RoomTopic], games: &[GameTag]) {
    let mut guard = cache_lock();
    guard.retain(|_, entry| entry.at.elapsed() <= Duration::from_secs(86_400));
    guard.insert(
        key,
        CatalogCache {
            at: Instant::now(),
            topics: topics.to_vec(),
            games: games.to_vec(),
        },
    );
    if guard.len() > 32 {
        if let Some(oldest) = guard
            .iter()
            .min_by_key(|(_, entry)| entry.at)
            .map(|(key, _)| key.clone())
        {
            guard.remove(&oldest);
        }
    }
}

/// Local catalog used when TikTok does not answer or omits the topic list. Mirrors the
/// labels the setup panel always shipped and the exact hashtag ids LIVE Studio posts.
pub fn fallback_topics() -> Vec<RoomTopic> {
    const FALLBACK: [(&str, &str); 9] = [
        ("5", "Juegos"),
        ("6", "Música"),
        ("42", "Charla y entrevistas"),
        ("9", "Belleza y moda"),
        ("3", "Baile"),
        ("13", "Fitness y deportes"),
        ("4", "Comida"),
        ("43", "Noticias y eventos"),
        ("45", "Educación"),
    ];
    FALLBACK
        .iter()
        .map(|(id, name)| RoomTopic {
            hashtag_id: (*id).to_string(),
            name: (*name).to_string(),
        })
        .collect()
}

fn clean_label(value: Option<&Value>) -> Option<String> {
    let text = sanitize_display_text(value?.as_str()?, 120);
    if text.is_empty() { None } else { Some(text) }
}

fn first_label(node: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| clean_label(node.get(*key)))
}

fn topic_id(node: &Value) -> Option<String> {
    let keys = ["hashtag_id", "id", "id_str", "hashtag_id_str"];
    for key in keys {
        let Some(value) = node.get(key) else { continue };
        let candidate = match value {
            Value::String(text) => text.trim().to_string(),
            Value::Number(number) => number.as_i64().filter(|id| *id > 0)?.to_string(),
            _ => continue,
        };
        if candidate.is_empty()
            || candidate.len() > 12
            || candidate.starts_with('0')
            || !candidate.chars().all(|ch| ch.is_ascii_digit())
        {
            continue;
        }
        return Some(candidate);
    }
    None
}

fn parse_topic_items(items: &[Value], out: &mut Vec<RoomTopic>) {
    for item in items {
        let nested = item.get("hashtag").filter(|value| value.is_object());
        let id = topic_id(item).or_else(|| nested.and_then(topic_id));
        let name = first_label(item, &["name", "show_name", "hashtag_name", "title", "text"])
            .or_else(|| nested.and_then(|inner| first_label(inner, &["name", "show_name", "title"])));
        let (Some(hashtag_id), Some(name)) = (id, name) else {
            continue;
        };
        if out.iter().any(|topic| topic.hashtag_id == hashtag_id) {
            continue;
        }
        out.push(RoomTopic { hashtag_id, name });
    }
}

/// Parses the topic/hashtag catalog from a webcast catalog body. Several field names are
/// accepted because TikTok's webcast payloads have used both `hashtag_list` and nested
/// hashtag shapes across client versions; unknown shapes return an empty list and the
/// caller falls back to the local catalog.
pub fn parse_topics(body: &Value) -> Vec<RoomTopic> {
    let data = body.get("data").unwrap_or(body);
    const KEYS: [&str; 7] = [
        "hashtag_list",
        "hashtag_info_list",
        "hashtag_list_v2",
        "topic_list",
        "topics",
        "room_hashtag_list",
        "hashtags",
    ];
    for key in KEYS {
        let Some(items) = data.get(key).and_then(Value::as_array) else {
            continue;
        };
        let mut topics = Vec::new();
        parse_topic_items(items, &mut topics);
        if !topics.is_empty() {
            topics.sort_by(|a, b| {
                a.name
                    .to_lowercase()
                    .cmp(&b.name.to_lowercase())
                    .then_with(|| a.hashtag_id.cmp(&b.hashtag_id))
            });
            return topics;
        }
    }
    Vec::new()
}

fn game_id(node: &Value) -> Option<i64> {
    for key in ["id", "game_tag_id", "tag_id", "id_str"] {
        let Some(value) = node.get(key) else { continue };
        let parsed = match value {
            Value::Number(number) => number.as_i64(),
            Value::String(text) => text.trim().parse::<i64>().ok(),
            _ => None,
        };
        if let Some(id) = parsed.filter(|id| *id > 0) {
            return Some(id);
        }
    }
    None
}

fn parse_game_items(items: &[Value], out: &mut Vec<GameTag>) {
    for item in items {
        let id = game_id(item);
        let name = first_label(item, &["show_name", "name", "title", "display_name"]);
        let (Some(id), Some(name)) = (id, name) else {
            continue;
        };
        if out.iter().any(|game| game.id == id) {
            continue;
        }
        out.push(GameTag { id, name });
    }
}

/// Parses the game tag list. TikTok's catalog endpoint carries it as `game_tag_list`
/// with `id` + `show_name`; older/alternate payloads use `games`/`game_list` and `name`.
pub fn parse_games(body: &Value) -> Vec<GameTag> {
    let data = body.get("data").unwrap_or(body);
    const KEYS: [&str; 4] = ["game_tag_list", "games", "game_list", "game_tags"];
    for key in KEYS {
        let Some(items) = data.get(key).and_then(Value::as_array) else {
            continue;
        };
        let mut games = Vec::new();
        parse_game_items(items, &mut games);
        if !games.is_empty() {
            games.sort_by(|a, b| {
                a.name
                    .to_lowercase()
                    .cmp(&b.name.to_lowercase())
                    .then_with(|| a.id.cmp(&b.id))
            });
            return games;
        }
    }
    Vec::new()
}

/// Case-insensitive multi-term search over the cached game catalog. Prefix matches sort
/// before substring matches; the id is searchable too. A query shorter than two
/// non-whitespace characters returns no rows (manual numeric entry stays available).
pub fn filter_games(games: &[GameTag], query: &str, limit: usize) -> Vec<GameTag> {
    let query = query.trim().to_lowercase();
    if query.chars().count() < 2 || limit == 0 {
        return Vec::new();
    }
    let terms: Vec<&str> = query.split_whitespace().collect();
    let mut ranked: Vec<(u8, &GameTag)> = Vec::new();
    for game in games {
        let name = game.name.to_lowercase();
        let id = game.id.to_string();
        let haystack = format!("{name} {id}");
        if !terms.iter().all(|term| haystack.contains(term)) {
            continue;
        }
        let score = if name.starts_with(&query) || id.starts_with(&query) {
            0
        } else if name
            .split(|ch: char| !ch.is_alphanumeric())
            .any(|word| word.starts_with(&query))
        {
            1
        } else {
            2
        };
        ranked.push((score, game));
    }
    ranked.sort_by(|(score_a, game_a), (score_b, game_b)| {
        score_a
            .cmp(score_b)
            .then_with(|| game_a.name.to_lowercase().cmp(&game_b.name.to_lowercase()))
            .then_with(|| game_a.id.cmp(&game_b.id))
    });
    ranked
        .into_iter()
        .take(limit)
        .map(|(_, game)| game.clone())
        .collect()
}

async fn fetch_catalog(
    client: &reqwest::Client,
    user_agent: &str,
) -> Result<(Vec<RoomTopic>, Vec<GameTag>), RoomError> {
    let url = build_url(
        CATALOG_PATH,
        &[("webcast_sdk_version", "1.0.0".to_string())],
    );
    let body = webcast_json(client, reqwest::Method::GET, &url, user_agent, STAGE_CATALOG).await?;
    Ok((parse_topics(&body), parse_games(&body)))
}

fn resolve_fetched_catalog(
    topics: Vec<RoomTopic>,
    games: Vec<GameTag>,
    previous: Option<(Vec<RoomTopic>, Vec<GameTag>)>,
) -> CatalogSnapshot {
    if !topics.is_empty() {
        return CatalogSnapshot {
            topics,
            games: if games.is_empty() {
                previous
                    .map(|(_, cached_games)| cached_games)
                    .unwrap_or_default()
            } else {
                games
            },
            source: "live",
        };
    }
    if let Some((cached_topics, cached_games)) = previous.filter(|(cached, _)| !cached.is_empty()) {
        CatalogSnapshot {
            topics: cached_topics,
            games: if games.is_empty() {
                cached_games
            } else {
                games
            },
            source: "stale",
        }
    } else {
        CatalogSnapshot {
            topics,
            games,
            source: "live",
        }
    }
}

/// Returns the session/region catalog from the five-minute cache, or performs one signed
/// GET when explicitly refreshed or expired. Empty topic responses never replace a
/// successful catalog; failures use its stale copy when available.
pub async fn load_catalog(
    client: &reqwest::Client,
    user_agent: &str,
    session_identity: u64,
    region: Option<&str>,
    refresh: bool,
) -> Result<CatalogSnapshot, RoomError> {
    let key = CatalogCacheKey::new(session_identity, region);
    if !refresh {
        if let Some((topics, games)) = read_cache(&key, Some(CATALOG_TTL)) {
            return Ok(CatalogSnapshot {
                topics,
                games,
                source: "cache",
            });
        }
    }
    let previous = read_cache(&key, None);
    match fetch_catalog(client, user_agent).await {
        Ok((topics, games)) => {
            let snapshot = resolve_fetched_catalog(topics, games, previous);
            if snapshot.source == "live" && !snapshot.topics.is_empty() {
                write_cache(key, &snapshot.topics, &snapshot.games);
            }
            Ok(snapshot)
        }
        Err(error) => {
            if let Some((topics, games)) = previous {
                Ok(CatalogSnapshot {
                    topics,
                    games,
                    source: "stale",
                })
            } else {
                Err(error)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_topic_catalog_from_hashtag_and_topic_shapes() {
        let body = json!({
            "status_code": 0,
            "data": {
                "hashtag_list": [
                    { "hashtag_id": "5", "hashtag_name": "Gaming" },
                    { "id_str": "42", "name": "Chat & Interview" },
                    { "hashtag_id": "5", "name": "Duplicate" },
                    { "hashtag_id": "bad", "name": "Ignored" },
                    { "hashtag_id": "6" }
                ]
            }
        });
        let topics = parse_topics(&body);
        assert_eq!(
            topics,
            vec![
                RoomTopic { hashtag_id: "42".into(), name: "Chat & Interview".into() },
                RoomTopic { hashtag_id: "5".into(), name: "Gaming".into() },
            ]
        );
        let alternate = json!({
            "data": { "topic_list": [{ "id": 9, "show_name": "Beauty & Fashion" }] }
        });
        assert_eq!(
            parse_topics(&alternate),
            vec![RoomTopic { hashtag_id: "9".into(), name: "Beauty & Fashion".into() }]
        );
        assert!(parse_topics(&json!({ "data": {} })).is_empty());
    }

    #[test]
    fn parses_game_catalog_and_filters_queries_deterministically() {
        let body = json!({
            "status_code": 0,
            "data": {
                "game_tag_list": [
                    { "id": 1234, "show_name": "Fortnite" },
                    { "id_str": "5655", "name": "Fortnite Creative" },
                    { "id": 99, "show_name": "Minecraft" },
                    { "id": 99, "show_name": "Minecraft duplicate" },
                    { "id": 0, "show_name": "Ignored" },
                    { "id": 77, "show_name": "" }
                ]
            }
        });
        let games = parse_games(&body);
        assert_eq!(
            games,
            vec![
                GameTag { id: 1234, name: "Fortnite".into() },
                GameTag { id: 5655, name: "Fortnite Creative".into() },
                GameTag { id: 99, name: "Minecraft".into() },
            ]
        );
        assert_eq!(
            filter_games(&games, "fort", 10),
            vec![
                GameTag { id: 1234, name: "Fortnite".into() },
                GameTag { id: 5655, name: "Fortnite Creative".into() },
            ]
        );
        assert_eq!(
            filter_games(&games, "  FORTNITE   creative ", 10),
            vec![GameTag { id: 5655, name: "Fortnite Creative".into() }]
        );
        assert_eq!(
            filter_games(&games, "5655", 10),
            vec![GameTag { id: 5655, name: "Fortnite Creative".into() }]
        );
        assert_eq!(filter_games(&games, "f", 10), Vec::<GameTag>::new());
        assert_eq!(filter_games(&games, "fort", 1).len(), 1);
        assert_eq!(
            filter_games(&games, "mine", 10),
            vec![GameTag { id: 99, name: "Minecraft".into() }]
        );
    }

    #[test]
    fn cache_roundtrip_respects_ttl() {
        let key = CatalogCacheKey::new(u64::MAX - 1, Some("mx"));
        assert!(read_cache(&key, None).is_none());
        let topics = fallback_topics();
        let games = vec![GameTag {
            id: 42,
            name: "Test Game".into(),
        }];
        write_cache(key.clone(), &topics, &games);
        assert_eq!(
            read_cache(&key, Some(CATALOG_TTL)),
            Some((topics.clone(), games.clone()))
        );
        assert!(read_cache(&key, Some(Duration::ZERO)).is_none());
        assert_eq!(read_cache(&key, None), Some((topics, games)));
    }

    #[test]
    fn cache_is_isolated_by_session_and_region() {
        let session_mx = CatalogCacheKey::new(u64::MAX - 2, Some("mx"));
        let session_us = CatalogCacheKey::new(u64::MAX - 2, Some("US"));
        let other_session_mx = CatalogCacheKey::new(u64::MAX - 3, Some("MX"));
        let topics = fallback_topics();
        let games = vec![GameTag {
            id: 7,
            name: "Test".into(),
        }];
        write_cache(session_mx.clone(), &topics, &games);

        assert_eq!(session_mx.region, "MX");
        assert_eq!(CatalogCacheKey::new(u64::MAX - 2, Some(" MX ")), session_mx);
        assert!(read_cache(&session_us, None).is_none());
        assert!(read_cache(&other_session_mx, None).is_none());
        assert_eq!(read_cache(&session_mx, None), Some((topics, games)));
    }

    #[test]
    fn empty_live_topic_response_keeps_last_successful_topics() {
        let previous_topics = fallback_topics();
        let previous_games = vec![GameTag {
            id: 27,
            name: "Juego anterior".into(),
        }];
        let snapshot = resolve_fetched_catalog(
            Vec::new(),
            Vec::new(),
            Some((previous_topics.clone(), previous_games.clone())),
        );

        assert_eq!(snapshot.source, "stale");
        assert_eq!(snapshot.topics, previous_topics);
        assert_eq!(snapshot.games, previous_games);
    }

    #[test]
    fn fallback_catalog_contains_valid_unique_hashtag_ids() {
        let topics = fallback_topics();
        assert_eq!(topics.len(), 9);
        let mut ids: Vec<&str> = topics.iter().map(|topic| topic.hashtag_id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), topics.len());
        assert!(topics.iter().all(|topic| !topic.name.trim().is_empty()));
        assert!(topics.iter().any(|topic| topic.hashtag_id == "5"));
    }

    #[test]
    fn labels_strip_controls_collapse_whitespace_and_cap_length() {
        assert_eq!(
            clean_label(Some(&json!("  Gaming\n\t&\u{0007} Chat  "))),
            Some("Gaming & Chat".to_string())
        );
        assert_eq!(clean_label(Some(&json!(" \n\t "))), None);
        let long: String = std::iter::repeat('é').take(200).collect();
        let cleaned = clean_label(Some(&json!(long))).expect("label");
        assert_eq!(cleaned.chars().count(), 120);
        assert!(!cleaned.chars().any(char::is_control));
    }
}
