use crate::request;
use serde_json::{Value, json};
use std::path::Path;

pub(super) fn run(home: &Path, mut request: Value) -> Value {
    if request["op"].is_null() {
        request["op"] = json!("insights");
    }
    let reply = request::run(home, request);
    assert!(reply.to_string().len() <= 64 * 1024);
    reply
}

pub(super) fn refresh(home: &Path) -> Value {
    let response = run(home, json!({"op":"refresh"}));
    assert!(response["error"].is_null(), "{response}");
    response
}
