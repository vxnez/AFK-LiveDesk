// Read-only view of the account's LIVE safety state: the same webcast eco violation list
// the producer tools surface as the Safety / Violations panel (columns Room, Violation,
// Reason, Start, End). Only signed GETs are issued — appeals and any other write action are
// deliberately out of scope for this connector. Errors stay sanitized (`super::room`
// classification: stage + status code, never response bodies), and record text is
// user-visible moderation copy sanitized before crossing to the frontend (control and
// whitespace runs collapsed, trimmed, length-capped).
//
// Wire facts mirrored from observed webcast responses (reference implementations parse the
// same shapes): `data.records[]` carries `live_info.title`, `punish_info.punish_title`,
// `punish_info.punish_reason` (fallback `perception_code`), and epoch-second windows in
// `punish_start_time` with the effective end being the MAX of `punish_end_time`,
// `punish_expected_end_time` and `punish_real_end_time`. Times may arrive as numbers or as
// numeric strings.

use serde::Serialize;
use serde_json::Value;

use super::room::{build_url, flag_at, sanitize_display_text, string_at, RoomError};

/// Stage label for both violation-list fetches; the caller never sees bodies, only this tag.
const STAGE_SAFETY: &str = "safety";

/// One row of the violations table. `active` follows the reference rule: no end time at all
/// and already started, or started and the effective end is still in the future.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyViolation {
    pub id: String,
    /// Title of the room the punishment applies to (`live_info.title`).
    pub room: String,
    /// `punish_info.punish_title` (or top-level fallback).
    pub violation: String,
    /// `punish_info.punish_reason`, falling back to the perception code.
    pub reason: String,
    /// Epoch seconds; `None` only when the record carries no parseable start.
    pub start_time: Option<i64>,
    /// Max(end, expected_end, real_end) in epoch seconds; `None` when no end was set.
    pub end_time: Option<i64>,
    pub active: bool,
}

/// Aggregated safety status safe to serialize to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyStatus {
    pub active_count: i64,
    pub history_count: i64,
    /// Active records first (newest start first), then history (newest first).
    pub records: Vec<SafetyViolation>,
    pub is_eea: bool,
}

/// Walk `path` and read an epoch-seconds field tolerant of numbers and numeric strings.
fn epoch_at(body: &Value, path: &[&str]) -> Option<i64> {
    let mut node = body;
    for key in path {
        node = node.get(*key)?;
    }
    match node {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

/// First non-empty string among the candidate paths (punish_info nested vs top-level shapes).
fn text_first(body: &Value, paths: &[&[&str]]) -> String {
    paths
        .iter()
        .find_map(|path| string_at(body, path))
        .unwrap_or_default()
}

fn max_epoch(body: &Value, paths: &[&[&str]]) -> Option<i64> {
    paths
        .iter()
        .filter_map(|path| epoch_at(body, path))
        .filter(|value| *value > 0)
        .max()
}

/// Pure mapping of one record object. Never fails: unusable records degrade to empty
/// display text rather than being fabricated or dropped silently by the caller.
fn parse_record(record: &Value, index: usize, now: i64) -> SafetyViolation {
    let id = ["violation_id_str", "violation_id", "punish_record_id_str", "punish_record_id", "punish_id"]
        .iter()
        .find_map(|key| {
            let raw = record.get(*key).and_then(|value| {
                value
                    .as_str()
                    .map(str::to_string)
                    .or_else(|| value.as_i64().map(|n| n.to_string()))
            })?;
            let clean = sanitize_display_text(&raw, 128);
            if clean.is_empty() { None } else { Some(clean) }
        })
        .unwrap_or_else(|| format!("violation-{index}"));
    let room = sanitize_display_text(
        &text_first(
            record,
            &[
                &["live_info", "title"],
                &["room_info", "title"],
                &["title"],
            ],
        ),
        200,
    );
    let violation = sanitize_display_text(
        &text_first(
            record,
            &[
                &["punish_info", "punish_title"],
                &["punish_title"],
                &["punish_info", "title"],
            ],
        ),
        200,
    );
    let reason = sanitize_display_text(
        &text_first(
            record,
            &[
                &["punish_info", "punish_reason"],
                &["punish_reason"],
                &["perception_info", "perception_code"],
                &["perception_code"],
            ],
        ),
        200,
    );
    let start_time = [
        &["punish_start_time"][..],
        &["punish_info", "punish_start_time"],
        &["start_time"],
    ]
    .iter()
    .find_map(|path| epoch_at(record, path));
    let end_time = max_epoch(
        record,
        &[
            &["punish_real_end_time"],
            &["punish_expected_end_time"],
            &["punish_end_time"],
            &["punish_info", "punish_end_time"],
        ],
    );
    let active = match start_time {
        Some(start) if start <= now => end_time.is_none() || end_time.is_some_and(|end| end > now),
        _ => false,
    };
    SafetyViolation {
        id,
        room,
        violation,
        reason,
        start_time,
        end_time,
        active,
    }
}

/// Pure parser for a violation_list body (either violation_list_type). A non-zero status or
/// a missing `data` yields an empty page instead of an error: the caller already handled
/// transport/classification, and display must not break on a shape drift.
/// Returns (rows, reported count, is_eea).
fn parse_violation_page(body: &Value, now: i64) -> (Vec<SafetyViolation>, i64, bool) {
    if body.get("status_code").and_then(Value::as_i64) != Some(0) {
        return (Vec::new(), 0, false);
    }
    let data = match body.get("data") {
        Some(data) => data,
        None => return (Vec::new(), 0, false),
    };
    let is_eea = flag_at(data, &["is_eea"]).unwrap_or(false);
    let records = data
        .get("records")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let rows: Vec<SafetyViolation> = records
        .iter()
        .enumerate()
        .map(|(index, record)| parse_record(record, index, now))
        .collect();
    let reported = data
        .get("active_count")
        .or_else(|| data.get("history_count"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| rows.iter().filter(|row| row.active).count() as i64);
    (rows, reported, is_eea)
}

/// GET `/webcast/eco/violation_list/` once. `violation_list_type` 0 = active window,
/// 1 = history, the same split the producer UI polls. Short per-call ceiling so a stalled
/// webcast cannot hang the panel refresh.
async fn violation_list(
    client: &reqwest::Client,
    user_agent: &str,
    list_type: i64,
) -> Result<Value, RoomError> {
    let url = build_url(
        "/webcast/eco/violation_list/",
        &[
            ("violation_list_type", list_type.to_string()),
            ("count", "50".to_string()),
        ],
    );
    super::room::webcast_request(
        client,
        reqwest::Method::GET,
        &url,
        user_agent,
        STAGE_SAFETY,
        None,
        Some(std::time::Duration::from_secs(10)),
    )
    .await
}

/// Fetch both violation lists and merge into one table payload. The active list is
/// mandatory (its error propagates: usually an expired session or a challenge); a failed
/// history fetch only trims the table, because the safety status itself is already known.
pub async fn fetch_safety(
    client: &reqwest::Client,
    user_agent: &str,
) -> Result<SafetyStatus, RoomError> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    let active_body = violation_list(client, user_agent, 0).await?;
    let (mut rows, active_count, is_eea) = parse_violation_page(&active_body, now);

    let history_body = violation_list(client, user_agent, 1).await.ok();
    let mut history_count = 0;
    if let Some(body) = &history_body {
        let (history_rows, reported, _) = parse_violation_page(body, now);
        history_count = reported;
        let known: Vec<String> = rows.iter().map(|row| row.id.clone()).collect();
        for row in history_rows {
            if !known.iter().any(|id| *id == row.id) {
                rows.push(row);
            }
        }
    }

    rows.sort_by(|a, b| {
        b.active.cmp(&a.active).then_with(|| {
            b.start_time.unwrap_or(0).cmp(&a.start_time.unwrap_or(0))
        })
    });

    Ok(SafetyStatus {
        active_count,
        history_count,
        records: rows,
        is_eea,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn now() -> i64 {
        1_700_000_000
    }

    #[test]
    fn maps_active_record_with_string_times() {
        let body = json!({
            "status_code": 0,
            "data": {
                "active_count": 1,
                "is_eea": true,
                "records": [{
                    "violation_id_str": "7412",
                    "live_info": { "title": "Mi live" },
                    "punish_info": {
                        "punish_title": "Contenido bloqueado",
                        "punish_reason": "Normas de comunidad"
                    },
                    "punish_start_time": "1699990000",
                    "punish_end_time": "1700090000"
                }]
            }
        });
        let (rows, count, eea) = parse_violation_page(&body, now());
        assert_eq!(count, 1);
        assert!(eea);
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row.id, "7412");
        assert_eq!(row.room, "Mi live");
        assert_eq!(row.violation, "Contenido bloqueado");
        assert_eq!(row.reason, "Normas de comunidad");
        assert_eq!(row.start_time, Some(1_699_990_000));
        assert_eq!(row.end_time, Some(1_700_090_000));
        assert!(row.active, "window still open at now()");
    }

    #[test]
    fn end_is_max_of_candidates_and_closed_window_is_inactive() {
        let body = json!({
            "status_code": 0,
            "data": { "records": [{
                "violation_id": 99,
                "punish_start_time": 1_600_000_000,
                "punish_end_time": 1_650_000_000,
                "punish_expected_end_time": 1_680_000_000,
                "punish_real_end_time": 1_610_000_000
            }]}
        });
        let (rows, _, _) = parse_violation_page(&body, now());
        assert_eq!(rows[0].end_time, Some(1_680_000_000));
        assert!(!rows[0].active);
        assert_eq!(rows[0].id, "99");
    }

    #[test]
    fn open_ended_record_started_in_past_is_active() {
        let body = json!({
            "status_code": 0,
            "data": { "records": [{
                "punish_record_id_str": "abc",
                "punish_info": { "punish_reason": "perception only" },
                "perception_code": "PC-12",
                "punish_start_time": 1_690_000_000
            }]}
        });
        let (rows, reported, _) = parse_violation_page(&body, now());
        assert!(rows[0].active);
        assert_eq!(rows[0].reason, "perception only");
        // No active_count in the body: falls back to the computed rows.
        assert_eq!(reported, 1);
    }

    #[test]
    fn non_zero_status_and_missing_data_are_empty_pages() {
        let rejected = json!({ "status_code": 8, "data": { "records": [{"punish_id": 1}] } });
        let (rows, count, _) = parse_violation_page(&rejected, now());
        assert!(rows.is_empty());
        assert_eq!(count, 0);
        let (rows, _, _) = parse_violation_page(&json!({ "status_code": 0 }), now());
        assert!(rows.is_empty());
    }

    #[test]
    fn record_text_is_sanitized_collapsed_and_capped() {
        let long_room = format!("  Sala\n\t{}\u{0007}  ", "x".repeat(300));
        let body = json!({
            "status_code": 0,
            "data": { "records": [
                {
                    "violation_id_str": " \n\t\u{0007} ",
                    "live_info": { "title": long_room },
                    "punish_info": {
                        "punish_title": "Linea1\nLinea2\u{0007}fin",
                        "punish_reason": "razón\r\ncon\tcontroles"
                    },
                    "punish_start_time": 1_690_000_000
                },
                {
                    "punish_record_id_str": "abc\n123",
                    "punish_title": "otra"
                }
            ]}
        });
        let (rows, _, _) = parse_violation_page(&body, now());
        assert_eq!(rows[0].id, "violation-0");
        assert_eq!(rows[0].violation, "Linea1 Linea2 fin");
        assert_eq!(rows[0].reason, "razón con controles");
        assert!(rows[0].room.chars().count() <= 200);
        assert!(!rows[0].room.chars().any(char::is_control));
        assert!(rows[0].room.starts_with("Sala "));
        assert_eq!(rows[1].id, "abc 123");
    }
}
