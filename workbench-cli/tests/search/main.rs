//! workbench-search: the index of saved sessions, the search in it, and which session is safe to open.

#[path = "../support/mod.rs"]
mod fixture;
#[path = "../support/lsof.rs"]
mod lsof;
#[path = "../support/request.rs"]
mod request;

mod accounts;
mod agy;
mod claude_codex;
mod grok;
mod index;
mod pages;
mod query;
mod support;
mod targets;
