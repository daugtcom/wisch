//! `wisch guide`: the format guide for people and agents writing documents.
use super::Context;
use crate::failure::Result;
use serde_json::json;
use std::process::ExitCode;
use wisch_core::agents::FORMAT_GUIDE;

pub fn run(context: &Context) -> Result<ExitCode> {
    if context.json {
        context.print_json(&Ok(json!({"guide": FORMAT_GUIDE})));
    } else {
        print!("{FORMAT_GUIDE}");
    }
    Ok(ExitCode::SUCCESS)
}
