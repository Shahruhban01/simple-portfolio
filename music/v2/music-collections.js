// Personalized Folders, Playlists, Artists & Albums Views for Ruhban Audio
import { MusicApi } from "/js/music/music-api.js";
import { formatTime } from "/js/music/player-ui.js";
import {
  downloadBulkTracks,
  escapeHtml,
  formatDateShort,
  formatTotalDuration,
  getCoverSrc,
  renderSongRowElement,
} from "/music/v2/music-ui-helpers.js";

export function renderArtistsView(container, artists, onSelectArtist) {
  container.innerHTML = `
    <div class="m-section-head">
      <div>
        <h1>Artists</h1>
        <p class="m-section-sub">Explore the library grouped by performing artists</p>
      </div>
    </div>
    <div id="artists-grid" class="m-cards-grid"></div>
  `;
  const grid = container.querySelector("#artists-grid");

  if (!artists || artists.length === 0) {
    grid.innerHTML = `<div class="m-card" style="grid-column: 1 / -1; text-align: center;">No artists found yet.</div>`;
    return;
  }

  artists.forEach((a) => {
    const card = document.createElement("div");
    card.className = "m-media-card";
    const cover = a.hasCover && a.sampleSongId ? MusicApi.getCoverUrl(a.sampleSongId) : "";
    card.innerHTML = `
      <div class="m-media-cover">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(a.name)}" loading="lazy" />` : `<span>🎙</span>`}
      </div>
      <div class="m-media-body">
        <div class="m-media-title">${escapeHtml(a.name)}</div>
        <div class="m-media-meta">${a.songCount} ${a.songCount === 1 ? "track" : "tracks"} &bull; ${formatTotalDuration(a.totalDuration)}</div>
        <div class="m-media-meta">▶ ${Number(a.totalPlays || 0).toLocaleString()} plays</div>
      </div>
    `;
    card.addEventListener("click", () => onSelectArtist(a.name));
    grid.appendChild(card);
  });
}

export function renderAlbumsView(container, albums, onSelectAlbum) {
  container.innerHTML = `
    <div class="m-section-head">
      <div>
        <h1>Albums</h1>
        <p class="m-section-sub">Browse curated albums and compilations</p>
      </div>
    </div>
    <div id="albums-grid" class="m-cards-grid"></div>
  `;
  const grid = container.querySelector("#albums-grid");

  if (!albums || albums.length === 0) {
    grid.innerHTML = `<div class="m-card" style="grid-column: 1 / -1; text-align: center;">No albums have been tagged on uploaded tracks yet.</div>`;
    return;
  }

  albums.forEach((al) => {
    const card = document.createElement("div");
    card.className = "m-media-card";
    const cover = al.hasCover && al.sampleSongId ? MusicApi.getCoverUrl(al.sampleSongId) : "";
    card.innerHTML = `
      <div class="m-media-cover">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(al.name)}" loading="lazy" />` : `<span>💿</span>`}
      </div>
      <div class="m-media-body">
        <div class="m-media-title">${escapeHtml(al.name)}</div>
        <div class="m-media-meta">${escapeHtml(al.artist)}</div>
        <div class="m-media-meta">${al.songCount} tracks &bull; ${formatTotalDuration(al.totalDuration)}</div>
      </div>
    `;
    card.addEventListener("click", () => onSelectAlbum(al.name));
    grid.appendChild(card);
  });
}

export function renderFoldersGridView(container, app, { folders, activeScope = "all" }) {
  container.innerHTML = `
    <div class="m-section-head">
      <div>
        <h1>Personalized Folders</h1>
        <p class="m-section-sub">Build mood collections, share public folders via link, or keep private folders</p>
      </div>
      <button type="button" class="m-btn m-btn-accent" id="btn-create-folder">+ Create Folder</button>
    </div>

    <div class="m-chips-row">
      <button type="button" class="m-chip ${activeScope === "all" ? "active" : ""}" data-fscope="all">All Visible Folders</button>
      <button type="button" class="m-chip ${activeScope === "mine" ? "active" : ""}" data-fscope="mine">My Folders</button>
    </div>

    <div id="folders-grid" class="m-cards-grid"></div>
  `;

  container.querySelector("#btn-create-folder").addEventListener("click", () => {
    app.openFolderModal(null);
  });

  container.querySelectorAll("[data-fscope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.loadFoldersView(btn.dataset.fscope);
    });
  });

  const grid = container.querySelector("#folders-grid");
  const filtered =
    activeScope === "mine" ? folders.filter((f) => f.isOwner) : folders;

  if (!filtered || filtered.length === 0) {
    grid.innerHTML = `
      <div class="m-card" style="grid-column: 1 / -1; text-align: center; padding: 36px 20px;">
        <div style="font-size: 2.2rem; margin-bottom: 8px;">🗂</div>
        <strong>${activeScope === "mine" ? "No personal folders yet" : "No folders created yet"}</strong>
        <p class="m-section-sub" style="margin-bottom: 14px;">Organize tracks into "Late Night", "Workout", or "Coding Music" folders backed safely to your identity.</p>
        <button type="button" class="m-btn m-btn-accent" id="empty-new-folder-btn">+ Create First Folder</button>
      </div>
    `;
    grid.querySelector("#empty-new-folder-btn")?.addEventListener("click", () => app.openFolderModal(null));
    return;
  }

  filtered.forEach((f) => {
    const card = document.createElement("div");
    card.className = "m-media-card";
    const fallbackCover = f.coverArtUrl || getCoverSrc(f.songs?.[0]) || "";
    card.innerHTML = `
      <div class="m-media-cover">
        ${fallbackCover ? `<img src="${escapeHtml(fallbackCover)}" alt="${escapeHtml(f.name)}" loading="lazy" />` : `<span>🗂</span>`}
        <div class="m-card-play-fab" title="Play Folder">▶</div>
      </div>
      <div class="m-media-body">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
          <div class="m-media-title">${escapeHtml(f.name)}</div>
          <span class="m-vis-badge" style="margin: 0;">${escapeHtml(f.visibility)}</span>
        </div>
        <div class="m-media-meta">${f.songCount || 0} tracks &bull; ${formatTotalDuration(f.totalDuration)}</div>
        <div class="m-media-meta">${f.isOwner ? "Owned by you" : `By ${escapeHtml(f.ownerName || "Visitor")}`}</div>
      </div>
    `;

    card.querySelector(".m-card-play-fab").addEventListener("click", (e) => {
      e.stopPropagation();
      if (f.songs && f.songs.length > 0) {
        app.queue.setQueue(f.songs, 0);
        app.engine.load(f.songs[0], true);
        MusicApi.recordFolderPlay(f.shareId);
      } else {
        app.playerUI.showToast("Folder has no songs yet.", true);
      }
    });

    card.addEventListener("click", () => {
      app.navigateMusicRoute(`/music/folder/${encodeURIComponent(f.shareId)}`);
    });

    grid.appendChild(card);
  });
}

export function renderPlaylistsGridView(container, app, { playlists, activeScope = "all" }) {
  container.innerHTML = `
    <div class="m-section-head">
      <div>
        <h1>Playlists</h1>
        <p class="m-section-sub">Curated site playlists and your personal shareable playlists</p>
      </div>
      <button type="button" class="m-btn m-btn-accent" id="btn-create-playlist">+ Create Playlist</button>
    </div>

    <div class="m-chips-row">
      <button type="button" class="m-chip ${activeScope === "all" ? "active" : ""}" data-pscope="all">All Visible Playlists</button>
      <button type="button" class="m-chip ${activeScope === "mine" ? "active" : ""}" data-pscope="mine">My Playlists</button>
    </div>

    <div id="playlists-grid" class="m-cards-grid"></div>
  `;

  container.querySelector("#btn-create-playlist").addEventListener("click", () => {
    app.openPlaylistModal(null);
  });

  container.querySelectorAll("[data-pscope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.loadPlaylistsView(btn.dataset.pscope);
    });
  });

  const grid = container.querySelector("#playlists-grid");
  const filtered =
    activeScope === "mine" ? playlists.filter((p) => p.isOwner) : playlists;

  if (!filtered || filtered.length === 0) {
    grid.innerHTML = `
      <div class="m-card" style="grid-column: 1 / -1; text-align: center; padding: 36px 20px;">
        <div style="font-size: 2.2rem; margin-bottom: 8px;">📂</div>
        <strong>No playlists found</strong>
        <p class="m-section-sub" style="margin-bottom: 14px;">Create your own playlist to group tracks and share the link.</p>
        <button type="button" class="m-btn m-btn-accent" id="empty-new-pl-btn">+ Create Playlist</button>
      </div>
    `;
    grid.querySelector("#empty-new-pl-btn")?.addEventListener("click", () => app.openPlaylistModal(null));
    return;
  }

  filtered.forEach((pl) => {
    const card = document.createElement("div");
    card.className = "m-media-card";
    const cover = pl.coverArtUrl || getCoverSrc(pl.songs?.[0]) || "";
    card.innerHTML = `
      <div class="m-media-cover">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(pl.name)}" loading="lazy" />` : `<span>📂</span>`}
        <div class="m-card-play-fab" title="Play Playlist">▶</div>
      </div>
      <div class="m-media-body">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
          <div class="m-media-title">${escapeHtml(pl.name)}</div>
          <span class="m-vis-badge" style="margin: 0;">${escapeHtml(pl.visibility)}</span>
        </div>
        <div class="m-media-meta">${pl.songCount || pl.songs?.length || 0} tracks &bull; ${formatTotalDuration(pl.totalDuration)}</div>
        <div class="m-media-meta">${pl.isOwner ? "Your playlist" : `Curated by ${escapeHtml(pl.ownerName || "Ruhban")}`}</div>
      </div>
    `;

    card.querySelector(".m-card-play-fab").addEventListener("click", (e) => {
      e.stopPropagation();
      if (pl.songs && pl.songs.length > 0) {
        app.queue.setQueue(pl.songs, 0);
        app.engine.load(pl.songs[0], true);
        MusicApi.recordPlaylistPlay(pl.shareId || pl._id);
      } else {
        app.playerUI.showToast("Playlist has no songs.", true);
      }
    });

    card.addEventListener("click", () => {
      app.navigateMusicRoute(`/music/playlist/${encodeURIComponent(pl.shareId || pl._id)}`);
    });

    grid.appendChild(card);
  });
}

/**
 * Shared Detail View for both /music/folder/:id and /music/playlist/:id
 */
export function renderCollectionDetailView(
  container,
  app,
  { type, item, sortMode = "custom", onRefresh }
) {
  const isFolder = type === "folder";
  const identifier = item.shareId || item._id;
  const songs = Array.isArray(item.songs) ? [...item.songs] : [];

  // Apply collection-specific sorting cleanly (reordering disabled when not in custom order)
  let displaySongs = [...songs];
  if (sortMode === "az") displaySongs.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  else if (sortMode === "za") displaySongs.sort((a, b) => (b.title || "").localeCompare(a.title || ""));
  else if (sortMode === "popular") displaySongs.sort((a, b) => (b.playCount || 0) - (a.playCount || 0));
  else if (sortMode === "duration") displaySongs.sort((a, b) => (b.duration || 0) - (a.duration || 0));
  else if (sortMode === "newest") displaySongs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const cover = item.coverArtUrl || getCoverSrc(songs[0]) || "";
  const fullShareUrl = `${window.location.origin}/music/${type}/${encodeURIComponent(identifier)}`;
  const canReorderNow = Boolean(item.isOwner && sortMode === "custom");

  container.innerHTML = `
    <div style="margin-bottom: 12px;">
      <button type="button" class="m-btn m-btn-sm m-btn-ghost" id="coll-back-btn">
        &larr; Back to ${isFolder ? "Folders" : "Playlists"}
      </button>
    </div>

    <div class="m-collection-hero">
      <div class="m-collection-art">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(item.name)}" />` : `<span>${isFolder ? "🗂" : "📂"}</span>`}
      </div>
      <div class="m-collection-info">
        <span class="m-vis-badge">${isFolder ? "Folder" : "Playlist"} &bull; ${escapeHtml(item.visibility)}</span>
        <h1 style="margin: 0 0 6px; font-size: 1.65rem;">${escapeHtml(item.name)}</h1>
        ${item.description ? `<p class="m-section-sub" style="margin-bottom: 8px;">${escapeHtml(item.description)}</p>` : ""}
        <div class="m-media-meta" style="font-size: 0.84rem;">
          ${songs.length} ${songs.length === 1 ? "track" : "tracks"} &bull;
          ${formatTotalDuration(item.totalDuration)} &bull;
          Created ${formatDateShort(item.createdAt)} &bull;
          Updated ${formatDateShort(item.updatedAt)}
        </div>

        <div class="m-collection-actions">
          <button type="button" class="m-btn m-btn-accent" id="coll-play-all">▶ Play All</button>
          <button type="button" class="m-btn" id="coll-shuffle-all">🔀 Shuffle</button>
          <button type="button" class="m-btn" id="coll-play-next">⏭ Play Next</button>
          <button type="button" class="m-btn" id="coll-queue-all">+ Add to Queue</button>
          <button type="button" class="m-btn" id="coll-share-btn">🔗 Share Link</button>
          <button type="button" class="m-btn" id="coll-zip-btn">⬇ Download ZIP</button>
          ${
            item.isOwner
              ? `<button type="button" class="m-btn" id="coll-add-songs-btn">+ Add Songs</button>
                 <button type="button" class="m-btn" id="coll-edit-btn">✎ Edit</button>
                 <button type="button" class="m-btn m-btn-danger" id="coll-delete-btn">🗑 Delete</button>`
              : ""
          }
        </div>
      </div>
    </div>

    <div class="m-list-toolbar">
      <div style="display: flex; align-items: center; gap: 10px;">
        <label style="font-size: 0.84rem; color: var(--m-text-muted); font-weight: 600;">Sort:</label>
        <select id="coll-sort-select" class="m-input" style="width: auto; padding: 6px 12px;">
          <option value="custom" ${sortMode === "custom" ? "selected" : ""}>Custom Order${item.isOwner ? " (Reorderable)" : ""}</option>
          <option value="newest" ${sortMode === "newest" ? "selected" : ""}>Newest Tracks</option>
          <option value="popular" ${sortMode === "popular" ? "selected" : ""}>Most Played</option>
          <option value="duration" ${sortMode === "duration" ? "selected" : ""}>Longest First</option>
          <option value="az" ${sortMode === "az" ? "selected" : ""}>Title (A-Z)</option>
          <option value="za" ${sortMode === "za" ? "selected" : ""}>Title (Z-A)</option>
        </select>
      </div>
      <div style="display: flex; gap: 8px;">
        <button type="button" class="m-btn m-btn-sm m-btn-ghost" id="coll-select-all-btn">☑ Select All</button>
      </div>
    </div>

    <div id="coll-songs-list" class="m-song-list"></div>
  `;

  container.querySelector("#coll-back-btn").addEventListener("click", () => {
    app.navigateMusicRoute(isFolder ? "/music/folders" : "/music/playlists");
  });

  const recordPlay = () => {
    if (isFolder) MusicApi.recordFolderPlay(identifier);
    else MusicApi.recordPlaylistPlay(identifier);
  };

  container.querySelector("#coll-play-all").addEventListener("click", () => {
    if (displaySongs.length === 0) return app.playerUI.showToast("No songs in this collection.", true);
    app.queue.setQueue(displaySongs, 0, { shuffle: false });
    app.engine.load(displaySongs[0], true);
    recordPlay();
  });

  container.querySelector("#coll-shuffle-all").addEventListener("click", () => {
    if (displaySongs.length === 0) return app.playerUI.showToast("No songs in this collection.", true);
    app.queue.setQueue(displaySongs, 0, { shuffle: true, shuffleAll: true });
    const first = app.queue.getCurrentSong();
    if (first) app.engine.load(first, true);
    recordPlay();
  });

  container.querySelector("#coll-play-next").addEventListener("click", () => {
    if (displaySongs.length === 0) return;
    app.queue.addManyNext(displaySongs);
    app.playerUI.showToast(`Queued ${displaySongs.length} tracks to play next.`);
  });

  container.querySelector("#coll-queue-all").addEventListener("click", () => {
    if (displaySongs.length === 0) return;
    app.queue.addManyToQueue(displaySongs);
    app.playerUI.showToast(`Added ${displaySongs.length} tracks to queue.`);
  });

  container.querySelector("#coll-share-btn").addEventListener("click", async () => {
    if (item.visibility === "private") {
      app.playerUI.showToast("This collection is Private. Switch visibility to Public or Unlisted to share.", true);
      return;
    }
    try {
      await navigator.clipboard.writeText(fullShareUrl);
      app.playerUI.showToast("Shareable link copied to clipboard!");
    } catch (_e) {
      prompt("Copy this share URL:", fullShareUrl);
    }
  });

  container.querySelector("#coll-zip-btn").addEventListener("click", (e) => {
    const ids = displaySongs.map((s) => s._id || s.id);
    downloadBulkTracks(ids, item.name || "collection", e.currentTarget, app.playerUI);
  });

  container.querySelector("#coll-sort-select").addEventListener("change", (e) => {
    renderCollectionDetailView(container, app, {
      type,
      item,
      sortMode: e.target.value,
      onRefresh,
    });
  });

  container.querySelector("#coll-select-all-btn").addEventListener("click", () => {
    app.setSelectionFromList(displaySongs, { type, identifier, isOwner: item.isOwner });
  });

  if (item.isOwner) {
    container.querySelector("#coll-add-songs-btn").addEventListener("click", () => {
      app.openAddSongsToCollectionModal({ type, item, onSaved: onRefresh });
    });

    container.querySelector("#coll-edit-btn").addEventListener("click", () => {
      if (isFolder) app.openFolderModal(item, onRefresh);
      else app.openPlaylistModal(item, onRefresh);
    });

    container.querySelector("#coll-delete-btn").addEventListener("click", async () => {
      if (!confirm(`Permanently delete "${item.name}"? Songs remain safe in the library.`)) return;
      try {
        if (isFolder) await MusicApi.deleteFolder(identifier);
        else await MusicApi.deleteVisitorPlaylist(identifier);
        app.playerUI.showToast(`${isFolder ? "Folder" : "Playlist"} deleted.`);
        app.loadUserProfile();
        app.navigateMusicRoute(isFolder ? "/music/folders" : "/music/playlists");
      } catch (err) {
        app.playerUI.showToast(err.message || "Delete failed.", true);
      }
    });
  }

  const listEl = container.querySelector("#coll-songs-list");
  if (displaySongs.length === 0) {
    listEl.innerHTML = `<div class="m-card" style="text-align: center; padding: 32px;">No tracks inside yet.${item.isOwner ? " Click '+ Add Songs' above to add tracks!" : ""}</div>`;
    return;
  }

  const handleReorder = async (fromIdx, toIdx) => {
    if (toIdx < 0 || toIdx >= songs.length) return;
    const ids = songs.map((s) => String(s._id || s.id));
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    try {
      if (isFolder) await MusicApi.updateFolderSongs(identifier, { action: "reorder", songIds: ids });
      else await MusicApi.updateVisitorPlaylistSongs(identifier, { action: "reorder", songIds: ids });
      onRefresh();
    } catch (err) {
      app.playerUI.showToast(err.message || "Reorder failed.", true);
    }
  };

  const handleRemoveSong = async (songId) => {
    try {
      if (isFolder) await MusicApi.updateFolderSongs(identifier, { action: "remove", songIds: [songId] });
      else await MusicApi.updateVisitorPlaylistSongs(identifier, { action: "remove", songIds: [songId] });
      app.playerUI.showToast("Track removed.");
      onRefresh();
    } catch (err) {
      app.playerUI.showToast(err.message || "Remove failed.", true);
    }
  };

  displaySongs.forEach((song, idx) => {
    const row = renderSongRowElement({
      song,
      idx,
      songList: displaySongs,
      app,
      selectionMode: app.selectionActive,
      selectedIds: app.selectedIds,
      canReorder: canReorderNow,
      canRemoveFromCollection: Boolean(item.isOwner),
      onToggleSelect: (id, checked) =>
        app.toggleSelectSong(id, checked, displaySongs, { type, identifier, isOwner: item.isOwner }),
      onMoveUp: (i) => handleReorder(i, i - 1),
      onMoveDown: (i) => handleReorder(i, i + 1),
      onRemoveFromCollection: handleRemoveSong,
    });
    listEl.appendChild(row);
  });
}
