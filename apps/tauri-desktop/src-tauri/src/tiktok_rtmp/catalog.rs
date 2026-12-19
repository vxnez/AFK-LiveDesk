// Read-only catalog helpers for the Go LIVE setup panel.
//
// TikTok exposes the live topic (hashtag_id) catalog and the game tag list from the
// same signed webcast endpoint. Everything here is read-only, returns display labels
// only (never cookies, signed URLs or raw request data), and caches the parsed lists
// for a short window so debounced game searches do not hammer TikTok.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::room::{build_url, webcast_json, RoomError};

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

/// Short in-process cache shared by the topics and games commands.
pub struct CatalogSnapshot {
    pub topics: Vec<RoomTopic>,
    pub games: Vec<GameTag>,
    pub source: &'static str,
}

fn cache_slot() -> &'static Mutex<Option<CatalogCache>> {
    static CACHE: OnceLock<Mutex<Option<CatalogCache>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn cache_lock() -> std::sync::MutexGuard<'static, Option<CatalogCache>> {
    cache_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn read_cache(max_age: Option<Duration>) -> Option<(Vec<RoomTopic>, Vec<GameTag>)> {
    let guard = cache_lock();
    let entry = guard.as_ref()?;
    if let Some(ttl) = max_age {
        if entry.at.elapsed() > ttl {
            return None;
        }
    }
    Some((entry.topics.clone(), entry.games.clone()))
}

fn write_cache(topics: &[RoomTopic], games: &[GameTag]) {
    let mut guard = cache_lock();
    *guard = Some(CatalogCache {
        at: Instant::now(),
        topics: topics.to_vec(),
        games: games.to_vec(),
    });
}

#[cfg(test)]
fn clear_cache() {
    *cache_lock() = None;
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
    let text = value?.as_str()?.trim();
    if text.is_empty() {
        None
    } else {
        Some(text.chars().take(120).collect())
    }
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

/// Returns the catalog from the five-minute cache, or performs one signed GET and caches
/// it. If the network call fails and an expired cache exists, the stale copy is used and
/// the source reports `stale` instead of dropping the panel to an error.
pub async fn load_catalog(
    client: &reqwest::Client,
    user_agent: &str,
) -> Result<CatalogSnapshot, RoomError> {
    if let Some((topics, games)) = read_cache(Some(CATALOG_TTL)) {
        return Ok(CatalogSnapshot {
            topics,
            games,
            source: "cache",
        });
    }
    match fetch_catalog(client, user_agent).await {
        Ok((topics, games)) => {
            write_cache(&topics, &games);
            Ok(CatalogSnapshot {
                topics,
                games,
                source: "live",
            })
        }
        Err(error) => {
            if let Some((topics, games)) = read_cache(None) {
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
    fn cache_roundtrip_respects_ttl_and_clears() {
        clear_cache();
        assert!(read_cache(None).is_none());
        let topics = fallback_topics();
        let games = vec![GameTag { id: 42, name: "Test Game".into() }];
        write_cache(&topics, &games);
        assert_eq!(read_cache(Some(CATALOG_TTL)), Some((topics.clone(), games.clone())));
        assert_eq!(read_cache(None), Some((topics, games)));
        clear_cache();
        assert!(read_cache(None).is_none());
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
}
