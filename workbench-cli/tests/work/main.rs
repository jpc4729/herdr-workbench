//! The Work view: the steps, tests, changed files and agents of the session in a terminal.

#[path = "../support/mod.rs"]
mod fixture;
#[path = "../support/lsof.rs"]
mod lsof;

mod agents;
mod commands;
mod replies;
mod saved_state;
mod support;
mod transcripts;
