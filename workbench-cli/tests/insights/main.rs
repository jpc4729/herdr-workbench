//! Prompt Insights in workbench-search: totals, prompts, repeated instructions and reviews.

mod index;
mod patterns;
mod prompts;
mod reader;
mod review;
#[path = "../support/mod.rs"]
#[expect(dead_code, reason = "no test here needs lsof")]
mod support;

use serde_json::{Value, json};
use std::path::Path;

fn run(home: &Path, mut request: Value) -> Value {
    if request["op"].is_null() {
        request["op"] = json!("insights");
    }
    let reply = support::run(home, request);
    assert!(reply.to_string().len() <= 64 * 1024);
    reply
}
