mod assets;
mod block;
mod blocks;
mod error;
mod files;
mod import_export;
mod index;
mod agenda_gen;
mod ape;
mod links;
mod links_gen;
mod parser;
mod parser_gen;
mod query;
mod query_gen;
mod search;
mod search_gen;
mod srs;
mod srs_gen;
mod state;
mod sync;
mod tasks;
mod tasks_gen;
mod unlinked;
mod unlinked_gen;
mod linkgraph_gen;
mod whiteboard;
mod wiki;
mod workspace;

use std::sync::Arc;

use axum::{
    routing::{get, post},
    Router,
};
use tower_http::cors::{Any, CorsLayer};
use tracing::{error, info, warn};

use state::AppState;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let state = Arc::new(AppState::load_or_default());

    // Ensure wiki directory exists and build initial link index if a workspace is open.
    if let Some(root) = state.workspace_root() {
        if let Err(e) = state.ensure_wiki_dir() {
            warn!("Failed to create wiki directory: {e}");
        } else if let Err(e) = links::rebuild_index(state.clone()).await {
            warn!("Failed to build initial link index: {e}");
        } else {
            info!("Initial link index built for {}", root.display());
        }
    }

    // Spawn file watcher to keep link index up to date.
    let watcher_state = state.clone();
    tokio::spawn(async move {
        if let Err(e) = files::watch_wiki(watcher_state).await {
            warn!("File watcher exited: {e}");
        }
    });

    // The AutoVM server (JADE_GARDEN_SERVER=vm, Plan 022 Phase 3) went away
    // with the legacy AutoVM (auto-lang Plan 1317). The axum router is the
    // only backend; a stale selector must not be ignored silently.
    if let Ok(mode) = std::env::var("JADE_GARDEN_SERVER") {
        if !mode.is_empty() && mode != "axum" {
            error!("JADE_GARDEN_SERVER={mode:?} is not supported: the AutoVM server was retired; unset it or use \"axum\"");
            std::process::exit(2);
        }
    }

    let app = Router::new()
        // PLAN-013 T5（auto-os 桌面 daemon 链）：健康探针——桌面 launch 前置
        // ensure 的 ping 契约固定 `GET /api/health`（osconfig 同约定）。
        .route("/api/health", get(|| async { "ok" }))
        // Workspace
        .route("/api/workspace", get(workspace::get_workspace))
        .route("/api/workspace/open", post(workspace::open_workspace))
        // Files
        .route("/api/files", get(files::list_files))
        .route("/api/files/create", post(files::create_file))
        .route("/api/files/rename", post(files::rename_file))
        .route("/api/files/delete", post(files::delete_file))
        .route("/api/assets/upload", post(assets::upload_asset))
        // Wiki docs
        .route("/api/wiki/{*path}", get(wiki::read_wiki))
        .route("/api/wiki/{*path}", post(wiki::write_wiki))
        // Links
        .route("/api/backlinks/{title}", get(links::get_backlinks))
        .route("/api/outlinks/{title}", get(links::get_outlinks))
        .route("/api/graph", get(links::get_graph))
        // Search
        .route("/api/search", get(search::search))
        .route("/api/search/pages", get(search::search_pages))
        .route("/api/search/blocks", get(search::search_blocks))
        // Tasks / Agenda
        .route("/api/tasks", get(tasks::get_tasks))
        .route("/api/agenda", get(tasks::get_agenda))
        .route("/api/query", get(query::query))
        // SRS / Flashcards
        .route("/api/cards/due", get(srs::get_due_cards))
        .route("/api/cards/review", post(srs::review_card))
        // Import / Export
        .route("/api/export/markdown", get(import_export::export_markdown))
        .route("/api/import/markdown", post(import_export::import_markdown))
        // Sync
        .route("/api/sync/status", get(sync::sync_status))
        // Whiteboards
        .route("/api/whiteboard/{*path}", get(whiteboard::read_whiteboard))
        .route("/api/whiteboard/{*path}", post(whiteboard::write_whiteboard))
        // Blocks
        .route("/api/blocks/{id}", get(blocks::get_block))
        .route("/api/blocks/{title}/{id}", get(blocks::get_block_in_page))
        // Unlinked references
        .route("/api/unlinked/{title}", get(unlinked::get_unlinked_refs))
        // APE host endpoints (PLAN-1198)
        .route("/api/ape/status", get(ape::get_status))
        .route("/api/ape/outline/{*path}", get(ape::get_outline))
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        )
        .with_state(state);

    let port: u16 = std::env::var("JADE_GARDEN_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let addr = format!("127.0.0.1:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    info!("Jade Garden backend listening on http://{addr}");
    axum::serve(listener, app).await.unwrap();
}
