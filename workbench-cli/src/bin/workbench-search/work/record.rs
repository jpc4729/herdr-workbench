//! Parses one line of a transcript, without the large fields that no step uses.

use crate::field;
use serde::de::{Deserialize, Deserializer, Error, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Number, Value};
use std::fmt;

// Image data and copies of text that no step uses. They are most of the bytes
// of a transcript, so a parse skips them and never allocates them.
const HEAVY: [&str; 12] = [
    "aggregated_output",
    "base64",
    "base_instructions",
    "data",
    "encrypted_content",
    "image_url",
    "originalFile",
    "replacement_history",
    "signature",
    "stderr",
    "stdout",
    "thinking",
];

const CLAUDE: [&[u8]; 4] = [b"user", b"assistant", b"attachment", b"queue-operation"];
const CODEX: [&[u8]; 4] = [
    b"session_meta",
    b"turn_context",
    b"event_msg",
    b"response_item",
];
const CODEX_PAYLOADS: [&[u8]; 7] = [
    b"item_completed",
    b"user_message",
    b"agent_message",
    b"message",
    b"task_started",
    b"task_complete",
    b"turn_aborted",
];

// A JSON value without its heavy fields.
struct Lean(Value);

impl<'de> Deserialize<'de> for Lean {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(LeanVisitor).map(Lean)
    }
}

struct LeanVisitor;

impl<'de> Visitor<'de> for LeanVisitor {
    type Value = Value;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a JSON value")
    }

    fn visit_unit<E: Error>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }

    fn visit_bool<E: Error>(self, v: bool) -> Result<Value, E> {
        Ok(Value::Bool(v))
    }

    fn visit_i64<E: Error>(self, v: i64) -> Result<Value, E> {
        Ok(v.into())
    }

    fn visit_u64<E: Error>(self, v: u64) -> Result<Value, E> {
        Ok(v.into())
    }

    fn visit_f64<E: Error>(self, v: f64) -> Result<Value, E> {
        Ok(Number::from_f64(v).map_or(Value::Null, Value::Number))
    }

    fn visit_str<E: Error>(self, v: &str) -> Result<Value, E> {
        Ok(v.into())
    }

    fn visit_string<E: Error>(self, v: String) -> Result<Value, E> {
        Ok(Value::String(v))
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Value, A::Error> {
        let mut items = Vec::new();
        while let Some(Lean(item)) = seq.next_element()? {
            items.push(item);
        }
        Ok(Value::Array(items))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Value, A::Error> {
        let mut fields = Map::new();
        while let Some(key) = map.next_key::<String>()? {
            if HEAVY.contains(&key.as_str()) {
                map.next_value::<IgnoredAny>()?;
            } else {
                fields.insert(key, map.next_value::<Lean>()?.0);
            }
        }
        Ok(Value::Object(fields))
    }
}

// The value of the first `type` field and the bytes after it, if no other
// object or list starts before it. Such a field belongs to the outer object.
fn kind(json: &[u8]) -> Option<(&[u8], &[u8])> {
    const KEY: &[u8] = b"\"type\":\"";
    let json = json.strip_prefix(b"{")?;
    let nested = json.iter().position(|b| matches!(b, b'{' | b'['));
    let at = json[..nested.unwrap_or(json.len())]
        .windows(KEY.len())
        .position(|w| w == KEY)?;
    let value = &json[at + KEY.len()..];
    let end = value.iter().position(|b| *b == b'"')?;
    Some((&value[..end], &value[end + 1..]))
}

// Tell from the first bytes of a line that no step comes from it. Records of
// API requests repeat earlier steps, so they must not reach the parser.
fn skipped(tool: &str, line: &[u8]) -> bool {
    let Some((outer, rest)) = kind(line) else {
        return false;
    };
    if tool == "claude" {
        return !CLAUDE.contains(&outer);
    }
    !CODEX.contains(&outer)
        || matches!(outer, b"event_msg" | b"response_item")
            && rest
                .strip_prefix(b",\"payload\":")
                .and_then(kind)
                .is_some_and(|(inner, _)| !CODEX_PAYLOADS.contains(&inner))
}

pub(super) fn parse(tool: &str, line: &[u8]) -> Option<Value> {
    if skipped(tool, line) {
        return None;
    }
    serde_json::from_slice(line).ok().map(|Lean(record)| record)
}

// The time of a record in ms since the epoch. Both tools write UTC times such
// as 2026-01-31T09:30:00.123Z.
pub(super) fn time(record: &Value) -> Option<i64> {
    let text = field(record, "timestamp").strip_suffix('Z')?;
    let (date, clock) = text.split_once('T')?;
    let (clock, fraction) = clock.split_once('.').unwrap_or((clock, "0"));
    let [year, month, day] = numbers(date, '-')?;
    let [hour, minute, second] = numbers(clock, ':')?;
    let millis: i64 = format!("{fraction:0<3}").get(..3)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1970..=9999).contains(&year) {
        return None;
    }
    // Count from March, so that a leap day is the last day of its year.
    let (year, month) = if month > 2 {
        (year, month - 3)
    } else {
        (year - 1, month + 9)
    };
    let days = year * 365 + year / 4 - year / 100 + year / 400 + (month * 153 + 2) / 5 + day;
    const EPOCH: i64 = 719_469;
    Some((((days - EPOCH) * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis)
}

fn numbers(text: &str, separator: char) -> Option<[i64; 3]> {
    let parts: Vec<i64> = text
        .split(separator)
        .map(|n| n.parse().ok().filter(|n| (0..=9999).contains(n)))
        .collect::<Option<_>>()?;
    parts.try_into().ok()
}

#[cfg(test)]
mod tests {
    use super::time;
    use serde_json::json;
    #[test]
    fn a_time_is_ms_since_the_epoch() {
        for (text, ms) in [
            ("1970-01-01T00:00:00.000Z", Some(0)),
            ("2026-01-02T03:04:00.050Z", Some(1_767_323_040_050)),
            ("2028-02-29T23:59:59Z", Some(1_835_481_599_000)),
            ("2026-13-02T03:04:00.000Z", None),
            ("yesterday", None),
        ] {
            assert_eq!(time(&json!({"timestamp":text})), ms, "{text}");
        }
    }
}
