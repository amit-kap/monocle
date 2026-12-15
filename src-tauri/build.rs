use std::process::Command;

fn main() {
    // The build number is the commit count, read from git at compile time and
    // never stored in a file. Without git (or history) it is left unset.
    let count = Command::new("git")
        .args(["rev-list", "--count", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(count) = count {
        println!("cargo:rustc-env=MONOCLE_BUILD={count}");
    }
    // The app's version comes from package.json, so the native About box
    // matches Settings instead of reading Cargo.toml's copy.
    if let Ok(package) = std::fs::read_to_string("../package.json") {
        if let Some(version) = package.lines().find_map(|line| {
            let line = line.trim();
            line.strip_prefix("\"version\":")
                .map(|rest| rest.trim().trim_matches(',').trim_matches('"').to_string())
                .filter(|v| !v.is_empty())
        }) {
            println!("cargo:rustc-env=MONOCLE_VERSION={version}");
        }
    }
    println!("cargo:rerun-if-changed=../package.json");
    println!("cargo:rerun-if-changed=../.git/HEAD");
    println!("cargo:rerun-if-changed=../.git/refs/heads");
    tauri_build::build()
}
