//! The model a new conversation starts on when the person picked none in this
//! window (#285), chosen the way the jouzu TUI chooses it at startup:
//!
//! 1. The model last used to send a message (`model-picker.json` → `last`, else
//!    the newest global recent). The runtime's model picker writes it on every
//!    send, in every mode; only its interactive startup reads it back, so a
//!    runtime started for Desktop does not. If that model is not offered now,
//!    nothing else is picked: the runtime's own model stays, as in the TUI.
//! 2. With no last model: the first catalog default (`metadata.default`, highest
//!    priority first) that the runtimes offer now. The control program reads
//!    them from the active catalogs with the runtime's own code.
//! 3. Otherwise none: the runtime's own start model.
//!
//! References name a catalog model by its offering's provider and model id; the
//! runtime lists it under `catalog:<catalogId>:<provider>[:binding]`.

use std::path::Path;

use serde_json::Value;

/// A model as the runtime's model picker records it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reference {
    pub provider: String,
    pub model_id: String,
    pub catalog_id: Option<String>,
}

impl Reference {
    pub fn from_value(value: &Value) -> Option<Self> {
        let provider = value.get("provider")?.as_str()?.trim();
        let model_id = value.get("modelId")?.as_str()?.trim();
        if provider.is_empty() || model_id.is_empty() {
            return None;
        }
        Some(Self {
            provider: provider.to_string(),
            model_id: model_id.to_string(),
            catalog_id: value.get("catalogId").and_then(Value::as_str).map(str::to_string),
        })
    }
}

/// The last model used to send a message, as the runtime recorded it under
/// `<runtime home>/state/model-picker.json`. `None` when there is none or the
/// file cannot be read.
pub fn last_used(runtime_home: &Path) -> Option<Reference> {
    let text = std::fs::read_to_string(runtime_home.join("state").join("model-picker.json")).ok()?;
    let state: Value = serde_json::from_str(&text).ok()?;
    state
        .get("last")
        .and_then(Reference::from_value)
        .or_else(|| {
            state
                .get("recents")
                .and_then(|recents| recents.get("global"))
                .and_then(Value::as_array)
                .and_then(|global| global.first())
                .and_then(Reference::from_value)
        })
}

fn decode(part: &str) -> Option<String> {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = std::str::from_utf8(bytes.get(index + 1..index + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `catalog:<catalogId>:<provider>[:binding]` → (catalogId, provider).
fn catalog_identity(provider: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = provider.split(':').collect();
    if (parts.len() != 3 && parts.len() != 4) || parts[0] != "catalog" {
        return None;
    }
    Some((decode(parts[1])?, decode(parts[2])?))
}

/// The one model the runtimes offer now for this reference, as
/// (runtime provider, model id). `None` when none or more than one match.
pub fn resolve(reference: &Reference, offered: &[Value]) -> Option<(String, String)> {
    let matches: Vec<(String, String)> = offered
        .iter()
        .filter_map(|model| {
            let provider = model.get("provider")?.as_str()?;
            let id = model.get("id")?.as_str()?;
            if id != reference.model_id {
                return None;
            }
            let same = match catalog_identity(provider) {
                Some((catalog, inner)) => {
                    inner == reference.provider
                        && reference.catalog_id.as_deref().is_none_or(|wanted| wanted == catalog)
                }
                None => reference.catalog_id.is_none() && provider == reference.provider,
            };
            same.then(|| (provider.to_string(), id.to_string()))
        })
        .collect();
    match matches.as_slice() {
        [one] => Some(one.clone()),
        _ => None,
    }
}

/// The model to ask for, in the TUI's order (see the module comment).
pub fn choose(last: Option<&Reference>, catalog_defaults: &[Reference], offered: &[Value]) -> Option<(String, String)> {
    if let Some(last) = last {
        return resolve(last, offered);
    }
    catalog_defaults.iter().find_map(|reference| resolve(reference, offered))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn reference(provider: &str, model_id: &str, catalog_id: Option<&str>) -> Reference {
        Reference { provider: provider.into(), model_id: model_id.into(), catalog_id: catalog_id.map(str::to_string) }
    }

    fn offered() -> Vec<Value> {
        vec![
            json!({ "provider": "catalog:shisa-api:qwen:0123456789abcdef", "id": "qwen-3.7-max" }),
            json!({ "provider": "catalog:shisa-api:shisa", "id": "shisa-v3" }),
            json!({ "provider": "openai-codex", "id": "gpt-6.1-sol" }),
        ]
    }

    #[test]
    fn the_last_model_is_kept_when_another_provider_is_added() {
        let last = reference("qwen", "qwen-3.7-max", Some("shisa-api"));
        assert_eq!(
            choose(Some(&last), &[], &offered()),
            Some(("catalog:shisa-api:qwen:0123456789abcdef".into(), "qwen-3.7-max".into()))
        );
        let plain = reference("openai-codex", "gpt-6.1-sol", None);
        assert_eq!(choose(Some(&plain), &[], &offered()), Some(("openai-codex".into(), "gpt-6.1-sol".into())));
    }

    #[test]
    fn a_last_model_not_offered_now_leaves_the_runtime_model_like_the_tui() {
        let gone = reference("qwen", "retired", Some("shisa-api"));
        let defaults = [reference("shisa", "shisa-v3", Some("shisa-api"))];
        assert_eq!(choose(Some(&gone), &defaults, &offered()), None);
    }

    #[test]
    fn with_no_last_model_the_first_offered_catalog_default_is_taken() {
        let defaults = [reference("missing", "x", Some("shisa-api")), reference("shisa", "shisa-v3", Some("shisa-api"))];
        assert_eq!(choose(None, &defaults, &offered()), Some(("catalog:shisa-api:shisa".into(), "shisa-v3".into())));
        assert_eq!(choose(None, &[], &offered()), None);
    }

    #[test]
    fn a_catalog_reference_does_not_match_another_catalog_or_a_plain_provider() {
        assert_eq!(resolve(&reference("qwen", "qwen-3.7-max", Some("other")), &offered()), None);
        assert_eq!(resolve(&reference("openai-codex", "gpt-6.1-sol", Some("shisa-api")), &offered()), None);
    }

    #[test]
    fn the_last_model_is_read_from_the_runtime_state_with_recents_as_fallback() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(last_used(home.path()), None);
        std::fs::create_dir_all(home.path().join("state")).unwrap();
        let file = home.path().join("state").join("model-picker.json");
        std::fs::write(&file, json!({ "version": 1, "recents": { "global": [{ "provider": "openai-codex", "modelId": "gpt-6.1-sol", "lastUsedAt": "t", "useCount": 1 }], "projects": {} } }).to_string()).unwrap();
        assert_eq!(last_used(home.path()), Some(reference("openai-codex", "gpt-6.1-sol", None)));
        std::fs::write(&file, json!({ "last": { "catalogId": "shisa-api", "offeringId": "o", "provider": "qwen", "modelId": "qwen-3.7-max", "usedAt": "t" }, "recents": { "global": [] } }).to_string()).unwrap();
        assert_eq!(last_used(home.path()), Some(reference("qwen", "qwen-3.7-max", Some("shisa-api"))));
        std::fs::write(&file, "not json").unwrap();
        assert_eq!(last_used(home.path()), None);
    }
}
