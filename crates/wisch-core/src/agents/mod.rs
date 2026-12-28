//! Help for assistants without WebMCP (docs/spec/agents.md): the format
//! guide, "Copy for AI", "Paste from AI" and "Set up for agents". Mirrors
//! the retired TypeScript core
mod agents_md;
mod copy_for_ai;
mod paste_from_ai;

pub use agents_md::{
    AGENTS_MD_MARKER, AGENTS_MD_PATH, WriteAgentsMd, agents_md_content, write_agents_md,
};
pub use copy_for_ai::{CopyForAi, build_copy_for_ai_text, collect_copy_for_ai_text, fence_for};
pub use paste_from_ai::extract_markdown_from_ai_answer;

/// The format guide for the Rust core. It describes MiniJinja placeholders;
/// the TypeScript core's guide in the retired TypeScript core describes Liquid.
pub const FORMAT_GUIDE: &str = include_str!("format-guide.md");
