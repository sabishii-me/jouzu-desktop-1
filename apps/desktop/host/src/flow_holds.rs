//! Saved sessions where the runtime's Flow control may hold new messages (#145).
//!
//! When a reply is cut off before its model request has an outcome (the
//! runtime died while it ran, or the person stopped it), Flow saves that
//! request with the session file and holds every new message there until
//! someone decides (`/flow clear`). The person already decided: the reply
//! failed, or they stopped it. So the host releases the hold the next time a
//! runtime opens the file, or as soon as the runtime holds a message there.
//!
//! The hold lives in the session file, not in the host's session: a session
//! that failed and is opened again, or a host that restarted, must still
//! release it. So the host keeps one entry per session file here, in the host
//! home, until the runtime confirms the release or a new run starts normally.
//! The runtime does not report the hold itself in a form the host can read
//! (only as notice text), so this record is what the host knows.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct FlowHolds {
    /// Where the entries are kept; none in tests that need no file.
    path: Option<PathBuf>,
    sessions: Mutex<BTreeSet<String>>,
}

impl FlowHolds {
    /// Entries for session files that are gone are dropped: nothing can open them.
    pub fn new(path: Option<PathBuf>) -> Self {
        let mut sessions: BTreeSet<String> = path
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let before = sessions.len();
        sessions.retain(|session| Path::new(session).is_file());
        let store = Self { path, sessions: Mutex::new(BTreeSet::new()) };
        if sessions.len() != before {
            store.save(&sessions);
        }
        *store.lock() = sessions;
        store
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, BTreeSet<String>> {
        self.sessions.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn save(&self, sessions: &BTreeSet<String>) {
        let Some(path) = &self.path else { return };
        let Ok(bytes) = serde_json::to_vec(sessions) else { return };
        let temp = path.with_extension("json.tmp");
        let _ = std::fs::write(&temp, bytes).and_then(|_| std::fs::rename(&temp, path));
    }

    /// A reply in the session saved at `session` was cut off.
    pub fn mark(&self, session: &str) {
        let mut sessions = self.lock();
        if sessions.insert(session.to_string()) {
            self.save(&sessions);
        }
    }

    /// Nothing holds messages there any more.
    pub fn clear(&self, session: &str) {
        let mut sessions = self.lock();
        if sessions.remove(session) {
            self.save(&sessions);
        }
    }

    pub fn contains(&self, session: &str) -> bool {
        self.lock().contains(session)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_outlives_the_host_until_it_is_cleared() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join("session.jsonl");
        std::fs::write(&file, "{}\n").unwrap();
        let key = file.to_string_lossy().into_owned();
        let store = home.path().join("flow-holds.json");
        FlowHolds::new(Some(store.clone())).mark(&key);
        let again = FlowHolds::new(Some(store.clone()));
        assert!(again.contains(&key));
        again.clear(&key);
        assert!(!FlowHolds::new(Some(store)).contains(&key));
    }

    #[test]
    fn an_entry_for_a_deleted_session_is_dropped() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join("gone.jsonl");
        std::fs::write(&file, "{}\n").unwrap();
        let key = file.to_string_lossy().into_owned();
        let store = home.path().join("flow-holds.json");
        FlowHolds::new(Some(store.clone())).mark(&key);
        std::fs::remove_file(&file).unwrap();
        assert!(!FlowHolds::new(Some(store)).contains(&key));
    }
}
