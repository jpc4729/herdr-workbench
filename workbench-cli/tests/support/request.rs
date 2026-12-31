//! A JSON request to workbench-search with the same reply size limit as Herdr.

use crate::fixture;
use serde_json::Value;
use std::borrow::Borrow;
use std::path::Path;

// The answer, which can be an error of the request.
pub fn run(home: &Path, request: impl Borrow<Value>) -> Value {
    let out = fixture::command(home)
        .arg(request.borrow().to_string())
        .output()
        .unwrap();
    assert!(out.status.success() && out.stderr.is_empty());
    assert!(
        out.stdout.len() < 8 * 1024 * 1024,
        "Herdr would truncate the reply"
    );
    serde_json::from_slice(&out.stdout).unwrap()
}
