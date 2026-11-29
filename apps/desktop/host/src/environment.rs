use std::{io::Write, path::Path};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Entry {
    pub name: String,
    pub value: String,
    pub enabled: bool,
}

pub(crate) fn validate(entries: &[Entry]) -> Result<(), String> {
    let mut names = std::collections::HashSet::new();
    for entry in entries {
        if entry.name.is_empty()
            || entry.name.len() > 128
            || !entry
                .name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
            || entry.name.as_bytes()[0].is_ascii_digit()
            || entry.value.contains('\0')
            || entry.value.len() > 32767
        {
            return Err("Invalid environment entry".into());
        }
        let name = entry.name.to_ascii_uppercase();
        if ["JOUZU_HOME", "JOUZU_LAUNCHER_BASH", "NODE_OPTIONS", "PATH"].contains(&name.as_str())
            || name.starts_with("JOUZU_DESKTOP_DEV_")
        {
            return Err("This variable is managed by Jouzu Desktop".into());
        }
        if !names.insert(name) {
            return Err("Duplicate variable name".into());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn protect(input: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    #[repr(C)]
    struct Blob {
        count: u32,
        data: *mut u8,
    }
    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            input: *const Blob,
            description: *const u16,
            entropy: *const Blob,
            reserved: *mut u8,
            prompt: *mut u8,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const Blob,
            description: *mut *mut u16,
            entropy: *const Blob,
            reserved: *mut u8,
            prompt: *mut u8,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(pointer: *mut u8) -> *mut u8;
    }
    let data = Blob {
        count: input
            .len()
            .try_into()
            .map_err(|_| "Environment data too large")?,
        data: input.as_ptr() as *mut u8,
    };
    let mut output = Blob {
        count: 0,
        data: std::ptr::null_mut(),
    };
    unsafe {
        let ok = if decrypt {
            CryptUnprotectData(
                &data,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        } else {
            CryptProtectData(
                &data,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        };
        if ok == 0 {
            return Err("Windows credential protection failed".into());
        }
        let bytes = std::slice::from_raw_parts(output.data, output.count as usize).to_vec();
        LocalFree(output.data);
        Ok(bytes)
    }
}

/// macOS and Linux: the variables are kept as plain JSON in a file only this
/// user can read (mode 0600), like the runtime keeps `agent/auth.json`. There
/// is no second store (Keychain, Secret Service): everything stays in the one
/// data home (#277).
#[cfg(not(windows))]
fn protect(input: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Ok(input.to_vec())
}

/// Saved variables cannot be kept on this system (the Windows data protection
/// service refused, or the file system cannot keep the file private to this
/// user). The Environment setting is then shown disabled with this reason.
pub const STORAGE_UNAVAILABLE: &str = "environment-storage-unavailable";

/// Why a save was refused, with the code the configuration result carries.
#[derive(Debug)]
pub struct SaveError {
    pub code: &'static str,
    pub message: String,
}

impl SaveError {
    fn failed(message: &str) -> Self {
        Self { code: "config-failed", message: message.into() }
    }
    fn unavailable(message: String) -> Self {
        Self { code: STORAGE_UNAVAILABLE, message }
    }
}

fn path(home: &Path) -> std::path::PathBuf {
    home.join("launcher-environment.bin")
}

pub fn read(home: &Path) -> Result<Vec<Entry>, String> {
    let bytes = match std::fs::read(path(home)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("Cannot read environment settings".into()),
    };
    let entries: Vec<Entry> =
        serde_json::from_slice(&protect(&bytes, true)?).map_err(|_| "Invalid environment settings")?;
    validate(&entries)?;
    Ok(entries)
}

/// The enabled saved variables, read from disk at the moment of the call. Every
/// process the host starts (configuration service, warm and session runtimes)
/// calls this at start, so a saved change applies to the next process without a
/// host restart and nothing holds a stale copy.
pub fn enabled(home: &Path) -> Result<Vec<(String, String)>, String> {
    Ok(read(home)?
        .into_iter()
        .filter(|entry| entry.enabled)
        .map(|entry| (entry.name, entry.value))
        .collect())
}

/// Replace the saved variables. The new file is written beside the old one
/// and renamed over it once it is complete and on disk, so a crash or a full
/// disk leaves the previous settings, never a partial file.
pub fn save(home: &Path, entries: &[Entry]) -> Result<(), SaveError> {
    validate(entries).map_err(|message| SaveError::failed(&message))?;
    std::fs::create_dir_all(home).map_err(|_| SaveError::failed("Cannot create settings directory"))?;
    let bytes = serde_json::to_vec(entries).map_err(|_| SaveError::failed("Cannot encode environment settings"))?;
    let stored = protect(&bytes, false).map_err(SaveError::unavailable)?;
    let target = path(home);
    let temp = target.with_extension("bin.tmp");
    let written = write_private(&temp, &stored).and_then(|()| {
        std::fs::rename(&temp, &target).map_err(|_| SaveError::failed("Cannot replace environment settings"))
    });
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    written
}

/// Write a new file only this user can read. On macOS and Linux it is created
/// with mode 0600 (never created readable and narrowed later), and a file
/// system that does not keep that mode is refused rather than trusted.
fn write_private(temp: &Path, bytes: &[u8]) -> Result<(), SaveError> {
    match std::fs::remove_file(temp) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(SaveError::failed("Cannot prepare settings file")),
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(temp).map_err(|_| SaveError::failed("Cannot prepare settings file"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = file
            .metadata()
            .map_err(|_| SaveError::failed("Cannot prepare settings file"))?
            .permissions()
            .mode();
        if mode & 0o077 != 0 {
            return Err(SaveError::unavailable(format!(
                "This file system cannot keep the settings file private to this user (mode {:o})",
                mode & 0o777
            )));
        }
    }
    file.write_all(bytes).map_err(|_| SaveError::failed("Cannot save environment settings"))?;
    file.sync_all().map_err(|_| SaveError::failed("Cannot save environment settings"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, value: &str, enabled: bool) -> Entry {
        Entry { name: name.into(), value: value.into(), enabled }
    }

    #[test]
    fn nothing_saved_is_an_empty_list() {
        let home = tempfile::tempdir().unwrap();
        assert!(enabled(home.path()).unwrap().is_empty());
    }

    #[test]
    fn an_unreadable_file_is_an_error_not_an_empty_list() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(path(home.path()), b"not protected data").unwrap();
        assert!(enabled(home.path()).is_err());
    }

    /// #277: on macOS and Linux the saved file is readable by this user only,
    /// including when an earlier save left a readable temporary file behind,
    /// and nothing but the settings file is left in the folder.
    #[cfg(unix)]
    #[test]
    fn the_saved_file_is_private_to_this_user() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let temp = path(home.path()).with_extension("bin.tmp");
        std::fs::write(&temp, b"left over").unwrap();
        std::fs::set_permissions(&temp, std::fs::Permissions::from_mode(0o644)).unwrap();
        save(home.path(), &[entry("SHISA_API_KEY", "secret", true)]).unwrap();
        let mode = std::fs::metadata(path(home.path())).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert!(!temp.exists());
        let names: Vec<_> = std::fs::read_dir(home.path()).unwrap().map(|item| item.unwrap().file_name()).collect();
        assert_eq!(names, vec![std::ffi::OsString::from("launcher-environment.bin")]);
    }

    /// A refused save leaves the previous settings as they were.
    #[test]
    fn a_refused_save_keeps_the_previous_settings() {
        let home = tempfile::tempdir().unwrap();
        save(home.path(), &[entry("SHISA_API_KEY", "kept", true)]).unwrap();
        let refused = save(home.path(), &[entry("PATH", "x", true)]).unwrap_err();
        assert_eq!(refused.code, "config-failed");
        assert_eq!(enabled(home.path()).unwrap(), vec![("SHISA_API_KEY".to_string(), "kept".to_string())]);
    }

    /// Issue #63: a value saved now is what the next read returns, and disabled
    /// entries are left out.
    #[test]
    fn the_next_read_sees_what_was_just_saved() {
        let home = tempfile::tempdir().unwrap();
        save(home.path(), &[entry("SHISA_API_KEY", "first", true), entry("OFF", "x", false)]).unwrap();
        assert_eq!(enabled(home.path()).unwrap(), vec![("SHISA_API_KEY".to_string(), "first".to_string())]);
        save(home.path(), &[entry("SHISA_API_KEY", "second", true)]).unwrap();
        assert_eq!(enabled(home.path()).unwrap(), vec![("SHISA_API_KEY".to_string(), "second".to_string())]);
    }
}
