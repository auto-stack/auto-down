use std::path::PathBuf;
use std::sync::Arc;

use auto_ape::{
    ExtensionRegistry, OutlineItem, OutlineProvider, PackageStore, OUTLINE_POINT,
};
use axum::{
    extract::{Path, State},
    response::Json,
};
use serde::Serialize;

use crate::error::ApiError;
use crate::state::AppState;

pub const HOST_ID: &str = "autodown";

#[derive(Debug, Serialize)]
pub struct ApePackageStatus {
    pub id: String,
    pub version: String,
    pub point: String,
    pub suffix: String,
    pub language: String,
    pub authorized: bool,
    pub generation: u64,
}

#[derive(Debug, Serialize)]
pub struct ApeStatusResponse {
    pub enabled: bool,
    pub host: &'static str,
    pub revision: u64,
    pub packages: Vec<ApePackageStatus>,
}

#[derive(Debug, Serialize)]
pub struct ApeOutlineEntry {
    pub title: String,
    pub level: u8,
    pub start: usize,
    pub end: usize,
    pub line: usize,
}

#[derive(Debug, Serialize)]
pub struct ApeOutlineResponse {
    pub host: &'static str,
    pub enabled: bool,
    pub revision: u64,
    pub generation: Option<u64>,
    pub package: Option<String>,
    pub items: Vec<ApeOutlineEntry>,
}

pub struct AutoDownApeHost {
    store: PackageStore,
    registry: ExtensionRegistry,
}

impl AutoDownApeHost {
    pub fn from_env() -> Result<Option<Self>, String> {
        let Some(root) = std::env::var_os("AUTO_APE_ROOT").filter(|v| !v.is_empty()) else {
            return Ok(None);
        };
        Self::new(PathBuf::from(root))
            .map(Some)
            .map_err(|e| e.to_string())
    }

    pub fn new(root: impl Into<PathBuf>) -> Result<Self, auto_ape::Error> {
        let store = PackageStore::for_host(root, HOST_ID)?;
        let registry = ExtensionRegistry::autodown_default();
        Ok(Self { store, registry })
    }

    pub fn status(&self) -> Result<ApeStatusResponse, auto_ape::Error> {
        let catalog = self.store.catalog()?;
        let raw = serde_json::to_value(&catalog)
            .map_err(|err| auto_ape::Error::Manifest(err.to_string()))?;
        let mut packages = Vec::new();
        if let Some(plugins) = raw.get("plugins").and_then(|v| v.as_object()) {
            for (id, record) in plugins {
                let decl = record
                    .get("active")
                    .and_then(|a| a.get("declaration").or(Some(a)));
                let str_field = |k: &str| {
                    decl
                        .and_then(|a| a.get(k))
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string()
                };
                let preferred_contrib = decl
                    .and_then(|a| a.get("contributes").or_else(|| a.get("contributions")))
                    .and_then(|v| v.as_array())
                    .and_then(|items| {
                        items
                            .iter()
                            .find(|c| c.get("point").and_then(|p| p.as_str()) == Some(OUTLINE_POINT))
                            .or_else(|| items.first())
                    });
                let point = preferred_contrib
                    .and_then(|c| c.get("point").and_then(|v| v.as_str()))
                    .map(str::to_string)
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| str_field("point"));
                let suffix = preferred_contrib
                    .and_then(|c| c.get("suffixes").and_then(|v| v.as_array()))
                    .and_then(|arr| arr.first().and_then(|s| s.as_str()))
                    .map(str::to_string)
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| str_field("suffix"));
                let language = preferred_contrib
                    .and_then(|c| c.get("language").and_then(|v| v.as_str()))
                    .map(str::to_string)
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| str_field("language"));
                packages.push(ApePackageStatus {
                    id: id.clone(),
                    version: str_field("version"),
                    point,
                    suffix,
                    language,
                    authorized: catalog.is_authorized(id).unwrap_or(false),
                    generation: record
                        .get("generation")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0),
                });
            }
        }
        Ok(ApeStatusResponse {
            enabled: true,
            host: HOST_ID,
            revision: catalog.revision(),
            packages,
        })
    }

    pub fn outline(&self, suffix: &str, text: &str) -> Result<ApeOutlineResponse, auto_ape::Error> {
        let catalog = self.store.catalog()?;
        let revision = catalog.revision();
        let selected = match catalog.select_contribution(OUTLINE_POINT, suffix) {
            Ok(Some(triple)) => triple,
            Ok(None) | Err(auto_ape::Error::Permission(_)) => {
                return Ok(ApeOutlineResponse {
                    host: HOST_ID,
                    enabled: true,
                    revision,
                    generation: None,
                    package: None,
                    items: Vec::new(),
                });
            }
            Err(err) => return Err(err),
        };
        let (package, contrib, generation) = selected;
        self.registry.verify_package(HOST_ID, package)?;
        let bytes = self.store.read_contribution_payload(package, &contrib)?;
        let provider = OutlineProvider::prepare(contrib.payload, &bytes)?;
        let raw_items = provider.outline(text)?;
        let items = raw_items
            .into_iter()
            .map(|item| to_entry(text, item))
            .collect();
        Ok(ApeOutlineResponse {
            host: HOST_ID,
            enabled: true,
            revision,
            generation: Some(generation),
            package: Some(package.id().to_string()),
            items,
        })
    }
}

fn to_entry(text: &str, item: OutlineItem) -> ApeOutlineEntry {
    let line = text[..item.start.min(text.len())]
        .bytes()
        .filter(|&b| b == b'\n')
        .count();
    ApeOutlineEntry {
        title: item.title,
        level: item.level,
        start: item.start,
        end: item.end,
        line,
    }
}

pub async fn get_status() -> Result<Json<ApeStatusResponse>, ApiError> {
    let Some(host) = AutoDownApeHost::from_env()? else {
        return Ok(Json(ApeStatusResponse {
            enabled: false,
            host: HOST_ID,
            revision: 0,
            packages: Vec::new(),
        }));
    };
    host.status().map(Json).map_err(|e| ApiError::from(e.to_string()))
}

pub async fn get_outline(
    State(state): State<Arc<AppState>>,
    Path(path): Path<String>,
) -> Result<Json<ApeOutlineResponse>, ApiError> {
    let target = state
        .resolve_wiki_path(&path)
        .ok_or_else(|| ApiError::bad_request("Invalid path"))?;
    if !target.exists() {
        return Err(ApiError::bad_request(format!("File not found: {path}")));
    }
    let text = std::fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read file: {e}"))?;
    let suffix = target
        .extension()
        .and_then(|s| s.to_str())
        .map(|ext| format!(".{}", ext.to_ascii_lowercase()))
        .unwrap_or_else(|| ".md".to_string());
    let Some(host) = AutoDownApeHost::from_env()? else {
        return Ok(Json(ApeOutlineResponse {
            host: HOST_ID,
            enabled: false,
            revision: 0,
            generation: None,
            package: None,
            items: Vec::new(),
        }));
    };
    host.outline(&suffix, &text)
        .map(Json)
        .map_err(|e| ApiError::from(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use auto_ape::{Command, Error as ApeError};

    fn try_pack_outline(
        dir: &std::path::Path,
        name: &str,
        id: &str,
        version: &str,
        point: &str,
        host: Option<&str>,
    ) -> Result<PathBuf, auto_ape::Error> {
        let decl = dir.join(format!("{name}.at"));
        let host_line = host
            .map(|h| format!("host: \"{h}\"\n  "))
            .unwrap_or_default();
        std::fs::write(
            &decl,
            format!(
                "{{\n  schema: \"ape.plugin/v1\"\n  id: \"{id}\"\n  version: \"{version}\"\n  point: \"{point}\"\n  {host_line}language: \"markdown\"\n  suffix: \".md\"\n  payload: \"resource\"\n}}\n"
            ),
        )
        .unwrap();
        let rules = dir.join(format!("{name}.json"));
        std::fs::write(
            &rules,
            r####"[{"prefix":"# ","level":1},{"prefix":"## ","level":2},{"prefix":"### ","level":3}]"####,
        )
        .unwrap();
        let pkg = dir.join(format!("{name}-pkg"));
        auto_ape::store::pack(&decl, &rules, &pkg)?;
        Ok(pkg)
    }

    #[test]
    fn autodown_outline_and_host_isolation() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("ape-root");
        let md_v1 =
            try_pack_outline(dir.path(), "md_v1", "ape.outline.md", "0.1.0", OUTLINE_POINT, None)
                .unwrap();
        let autoedit_only = try_pack_outline(
            dir.path(),
            "ae_only",
            "autoedit.only",
            "0.1.0",
            OUTLINE_POINT,
            Some("autoedit"),
        )
        .unwrap();
        assert!(matches!(
            try_pack_outline(
                dir.path(),
                "bad_point",
                "ape.outline.v2",
                "0.1.0",
                "editor.outline/v2",
                None,
            ),
            Err(ApeError::Compatibility(_))
        ));
        let syntax_decl = dir.path().join("syntax.at");
        std::fs::write(
            &syntax_decl,
            "{\n  schema: \"ape.plugin/v1\"\n  id: \"ape.syntax.md\"\n  version: \"0.1.0\"\n  point: \"editor.syntax/v1\"\n  language: \"markdown\"\n  suffix: \".md\"\n  payload: \"resource\"\n}\n",
        )
        .unwrap();
        let syntax_rules = dir.path().join("syntax.json");
        std::fs::write(&syntax_rules, r#"[{"word":"true","category":"constant"}]"#).unwrap();
        let syntax_pkg = dir.path().join("syntax-pkg");
        auto_ape::store::pack(&syntax_decl, &syntax_rules, &syntax_pkg).unwrap();

        let host = AutoDownApeHost::new(&root).unwrap();
        let ad_store = PackageStore::for_host(&root, HOST_ID).unwrap();
        let ae_store = PackageStore::for_host(&root, "autoedit").unwrap();

        // Install into autoedit does not expose to autodown.
        ae_store
            .apply(0, Command::Install(&md_v1))
            .unwrap();
        assert!(host.outline(".md", "# 章节\n").unwrap().items.is_empty());

        // Wrong-host and unsupported-point packages rejected for autodown.
        assert!(matches!(
            ad_store.apply_with(0, Command::Install(&autoedit_only), |pkg, _| {
                ExtensionRegistry::autodown_default().verify_package(HOST_ID, pkg)
            }),
            Err(ApeError::Compatibility(_))
        ));
        assert!(matches!(
            ad_store.apply_with(0, Command::Install(&syntax_pkg), |pkg, _| {
                ExtensionRegistry::autodown_default().verify_package(HOST_ID, pkg)
            }),
            Err(ApeError::Compatibility(_))
        ));

        // Install into autodown returns nested Unicode headings; revoke empties autodown only.
        ad_store
            .apply_with(0, Command::Install(&md_v1), |pkg, _| {
                ExtensionRegistry::autodown_default().verify_package(HOST_ID, pkg)
            })
            .unwrap();
        let resp = host
            .outline(".md", "# 章节一\n正文\n## 二级标题\n### 三级\n")
            .unwrap();
        assert_eq!(resp.host, "autodown");
        assert_eq!(resp.items.len(), 3);
        assert_eq!(resp.items[0].title, "章节一");
        assert_eq!(resp.items[0].line, 0);
        assert_eq!(resp.items[1].title, "二级标题");
        assert_eq!(resp.items[1].line, 2);
        assert_eq!(resp.items[2].title, "三级");
        assert_eq!(resp.items[2].line, 3);

        ad_store.apply(1, Command::Revoke("ape.outline.md")).unwrap();
        assert!(host.outline(".md", "# 章节一\n").unwrap().items.is_empty());
        assert!(ae_store
            .catalog()
            .unwrap()
            .select_for_point(OUTLINE_POINT, ".md")
            .unwrap()
            .is_some());
    }

    #[test]
    fn autodown_v2_auto_parser_package_e2e() {
        let dir = tempfile::tempdir().unwrap();
        let src_dir = dir.path().join("src");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::write(
            src_dir.join("syntax_v2.json"),
            r#"{"words":[{"word":"TODO","category":"keyword"}],"line_comments":[],"string_delimiters":["`"],"highlight_numbers":true}"#,
        )
        .unwrap();
        std::fs::write(
            src_dir.join("folding.json"),
            r#"[{"strategy":"marker_pair","start_prefix":"```","end_prefix":"```","kind":"region"}]"#,
        )
        .unwrap();
        std::fs::write(
            src_dir.join("outline.json"),
            r#####"[{"prefix":"#### ","level":4,"strip_prefix":true},{"prefix":"### ","level":3,"strip_prefix":true},{"prefix":"## ","level":2,"strip_prefix":true},{"prefix":"# ","level":1,"strip_prefix":true}]"#####,
        )
        .unwrap();
        let decl = src_dir.join("plugin.at");
        std::fs::write(
            &decl,
            r#"{
  schema: "ape.plugin/v2"
  id: "auto.lang.autodown.e2e"
  version: "0.1.0"
  host: "autodown"
  host_api: "1.0.0"
  contributes: [
    { id: "syntax", point: "editor.syntax/v2", payload: "resource", file: "syntax_v2.json", language: "autodown", suffixes: [".md", ".ad"] }
    { id: "folding", point: "editor.folding/v1", payload: "resource", file: "folding.json", language: "autodown", suffixes: [".md", ".ad"] }
    { id: "outline", point: "editor.outline/v1", payload: "resource", file: "outline.json", language: "autodown", suffixes: [".md", ".ad"] }
  ]
}
"#,
        )
        .unwrap();
        let pkg_v2 = dir.path().join("autodown-v2.apepkg");
        auto_ape::store::pack_apepkg(&decl, &src_dir, &pkg_v2).unwrap();

        let root = dir.path().join("ape-root");
        let store = PackageStore::for_host(&root, HOST_ID).unwrap();
        auto_ape::sideload_apepkg(&store, 0, &pkg_v2, |pkg, _| {
            ExtensionRegistry::autodown_default().verify_package(HOST_ID, pkg)
        })
        .unwrap();

        let host = AutoDownApeHost::new(&root).unwrap();
        let status = host.status().unwrap();
        assert_eq!(status.packages.len(), 1);
        assert_eq!(status.packages[0].id, "auto.lang.autodown.e2e");
        assert_eq!(status.packages[0].point, OUTLINE_POINT);
        assert_eq!(status.packages[0].suffix, ".md");
        assert_eq!(status.packages[0].language, "autodown");

        let resp = host
            .outline(".md", "# 一级\n正文\n## 二级\n### 三级\n#### 四级\n")
            .unwrap();
        assert_eq!(resp.package.as_deref(), Some("auto.lang.autodown.e2e"));
        assert_eq!(resp.items.len(), 4);
        assert_eq!(
            resp.items
                .iter()
                .map(|i| (i.level, i.line, i.title.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (1, 0, "一级"),
                (2, 2, "二级"),
                (3, 3, "三级"),
                (4, 4, "四级"),
            ]
        );

        // When invoked with a real `auto-parser pack grammars/autodown --host autodown` artifact, verify end-to-end.
        if let Some(real_pkg) = std::env::var_os("PLAN008_AUTODOWN_APEPKG") {
            let real_root = dir.path().join("real-root");
            let real_store = PackageStore::for_host(&real_root, HOST_ID).unwrap();
            auto_ape::sideload_apepkg(&real_store, 0, std::path::Path::new(&real_pkg), |pkg, _| {
                ExtensionRegistry::autodown_default().verify_package(HOST_ID, pkg)
            })
            .unwrap();
            let real_host = AutoDownApeHost::new(&real_root).unwrap();
            let real_status = real_host.status().unwrap();
            assert_eq!(real_status.packages.len(), 1);
            assert_eq!(real_status.packages[0].point, OUTLINE_POINT);
            let real_outline = real_host
                .outline(".md", "# Architecture\nbody\n## Parser\n### CST\n#### Node\n")
                .unwrap();
            assert_eq!(
                real_outline
                    .items
                    .iter()
                    .map(|i| (i.level, i.line, i.title.as_str()))
                    .collect::<Vec<_>>(),
                vec![
                    (1, 0, "Architecture"),
                    (2, 2, "Parser"),
                    (3, 3, "CST"),
                    (4, 4, "Node"),
                ]
            );
        }
    }
}
