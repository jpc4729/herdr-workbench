//! The tool logos of the picker, as images in the terminal of the Herdr window.

use crate::env_set;
use anyhow::Result;
use std::env;
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;

struct Images {
    rgb: String,
    upload: String,
    delete: String,
}

pub(crate) fn configure(cmd: &mut Command) {
    if let Some(images) = IMAGES.as_ref() {
        cmd.env("WORKBENCH_LOGOS", "kitty")
            .env("WORKBENCH_LOGO_RGB", &images.rgb);
    } else if automatic()
        && let Some(home) = env::var_os("HOME")
        && PathBuf::from(home)
            .join("Library/Fonts/HerdrTools.ttf")
            .is_file()
    {
        // The user can install this font from assets/, for logos in a terminal with no images.
        cmd.env("WORKBENCH_LOGOS", "font");
    }
}
fn automatic() -> bool {
    cfg!(target_os = "macos")
        && env::var_os("WORKBENCH_LOGOS").is_none()
        && !["SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY"]
            .into_iter()
            .any(env_set)
}

// fzf preserves the 24-bit foreground on Kitty placeholder cells. Use the
// picker's PID for the first two bytes of the image ID and the tool for the last.
static IMAGES: LazyLock<Option<Images>> = LazyLock::new(|| {
    if !automatic()
        || !env_set("HC_TERMINAL_ID")
        || env_set("TMUX")
        || env_set("HERDR_ENV")
        || !io::stdin().is_terminal()
        || !io::stdout().is_terminal()
        || !io::stderr().is_terminal()
    {
        return None;
    }
    let prefix = std::process::id() % 65535 + 1;
    let (upload, delete) = image_commands(prefix);
    Some(Images {
        rgb: format!("{};{}", prefix >> 8, prefix & 255),
        upload,
        delete,
    })
});

fn image_commands(prefix: u32) -> (String, String) {
    // Herdr app icons, rendered with rsvg-convert -w 32 and encoded with base64.
    let pngs = [
        include_str!("../../../../assets/claude.png.b64"),
        include_str!("../../../../assets/codex.png.b64"),
        include_str!("../../../../assets/antigravity.png.b64"),
    ];
    let mut upload = String::new();
    let mut delete = String::new();
    for (png, tool) in pngs.into_iter().zip(1..) {
        let id = (prefix << 8) | tool;
        let data = png.trim();
        upload.push_str(&format!(
            "\x1b_Ga=T,U=1,f=100,c=2,r=1,q=2,i={id};{data}\x1b\\"
        ));
        delete.push_str(&format!("\x1b_Ga=d,d=I,q=2,i={id}\x1b\\"));
    }
    (upload, delete)
}

// The start binding transmits these after fzf enters its alternate screen.
pub(super) fn write(tmp: &Path) -> Result<bool> {
    if let Some(images) = IMAGES.as_ref() {
        std::fs::write(tmp.join("logos"), &images.upload)?;
        return Ok(true);
    }
    Ok(false)
}

// A single match can bypass the UI. Only the start binding empties this file.
pub(super) fn clear(tmp: &Path) -> Result<()> {
    if let Some(images) = IMAGES.as_ref()
        && std::fs::metadata(tmp.join("logos"))?.len() == 0
    {
        io::stderr().write_all(images.delete.as_bytes())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::image_commands;
    #[test]
    fn upload_and_delete_only_the_three_picker_images() {
        let (upload, delete) = image_commands(0x1234);
        assert_eq!(upload.matches("\x1b_G").count(), 3);
        assert_eq!(delete.matches("\x1b_G").count(), 3);
        for id in [1192961, 1192962, 1192963] {
            assert!(upload.contains(&format!("\x1b_Ga=T,U=1,f=100,c=2,r=1,q=2,i={id};iVBOR")));
            assert!(delete.contains(&format!("\x1b_Ga=d,d=I,q=2,i={id}\x1b\\")));
        }
    }
}
