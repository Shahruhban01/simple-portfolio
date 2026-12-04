// Shared UI helpers for Ruhban Audio Platform
import { formatTime } from "/js/music/player-ui.js";
import { MusicApi } from "/js/music/music-api.js";

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function formatSize(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

export function formatTotalDuration(seconds) {
  const s = Math.round(Number(seconds) || 0);
  if (s <= 0) return "0m";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${s % 60}s`;
  return `${s}s`;
}

export function formatDateShort(isoStr) {
  if (!isoStr) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(isoStr));
  } catch (_e) {
    return "";
  }
}

export function getCoverSrc(song) {
  if (!song) return "";
  const id = song._id || song.id;
  if (song.coverArtKey && id) return MusicApi.getCoverUrl(id);
  if (song.coverArtUrl && !song.coverArtUrl.includes("undefined")) return song.coverArtUrl;
  return "";
}

export const RecentSearchStore = {
  KEY: "portfolio_music_recent_searches",
  getAll() {
    try {
      const raw = localStorage.getItem(this.KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(0, 8) : [];
    } catch (_e) {
      return [];
    }
  },
  add(term) {
    const clean = String(term || "").trim().slice(0, 80);
    if (clean.length < 2) return;
    try {
      const list = this.getAll().filter((t) => t.toLowerCase() !== clean.toLowerCase());
      list.unshift(clean);
      localStorage.setItem(this.KEY, JSON.stringify(list.slice(0, 8)));
    } catch (_e) {}
  },
  clear() {
    try {
      localStorage.removeItem(this.KEY);
    } catch (_e) {}
  },
};

export async function downloadSingleTrack(song, btnEl, playerUI) {
  if (!song) return;
  if (song.allowDownload === false) {
    playerUI?.showToast("Downloads are disabled for this track.", true);
    return;
  }
  const orig = btnEl ? btnEl.innerHTML : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = "⏳";
  }
  try {
    const prep = await MusicApi.prepareSingleDownload(song._id || song.id);
    const url = MusicApi.getDownloadAbsoluteUrl(prep.downloadUrl);
    const a = document.createElement("a");
    a.href = url;
    a.setAttribute("download", prep.filename || "");
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1500);
    playerUI?.showToast(`Downloading "${prep.filename}" (${formatSize(prep.fileSize)})`);
  } catch (err) {
    playerUI?.showToast(err.message || "Download failed.", true);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = orig;
    }
  }
}

export async function downloadBulkTracks(songIds, archiveName, btnEl, playerUI) {
  if (!Array.isArray(songIds) || songIds.length === 0) return;
  const orig = btnEl ? btnEl.innerHTML : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "Preparing ZIP...";
  }
  playerUI?.showToast(`Preparing ZIP archive for ${songIds.length} track(s)...`);

  try {
    const prep = await MusicApi.prepareBulkDownload(songIds, archiveName || "ruhban-audio-pack");
    const url = MusicApi.getDownloadAbsoluteUrl(prep.downloadUrl);
    const a = document.createElement("a");
    a.href = url;
    a.setAttribute("download", prep.filename || "music-pack.zip");
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 2000);

    let msg = `Streaming ${prep.filename} (${prep.fileCount} files, ${formatSize(prep.totalBytes)})`;
    if (prep.skippedCount > 0) {
      msg += ` • ${prep.skippedCount} restricted track(s) skipped`;
    }
    playerUI?.showToast(msg);
  } catch (err) {
    playerUI?.showToast(err.message || "Bulk ZIP download failed.", true);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = orig;
    }
  }
}

export function renderSongRowElement({
  song,
  idx,
  songList,
  app,
  selectionMode = false,
  selectedIds = new Set(),
  canReorder = false,
  canRemoveFromCollection = false,
  onToggleSelect,
  onMoveUp,
  onMoveDown,
  onRemoveFromCollection,
}) {
  const songId = String(song._id || song.id);
  const currentId = String(app.engine.currentSong?._id || app.engine.currentSong?.id || "");
  const isCurrent = currentId === songId;
  const isFav = app.playlists.isFavorite(songId);
  const isSelected = selectedIds.has(songId);
  const coverUrl = getCoverSrc(song);
  const canDl = song.allowDownload !== false;

  const row = document.createElement("div");
  row.className = `m-song-row ${isCurrent ? "active" : ""} ${isSelected ? "selected" : ""}`;
  row.dataset.songId = songId;

  row.innerHTML = `
    <input
      type="checkbox"
      class="m-select-checkbox"
      aria-label="Select ${escapeHtml(song.title)}"
      ${isSelected ? "checked" : ""}
      style="display: ${selectionMode || isSelected ? "inline-block" : "inline-block"};"
    />
    <div class="m-song-thumb">
      ${
        coverUrl
          ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(song.title)}" loading="lazy" />`
          : `<span>🎵</span>`
      }
    </div>
    <div class="m-song-main">
      <div class="m-song-title">${isCurrent ? "▶ " : ""}${escapeHtml(song.title)}</div>
      <div class="m-song-sub">
        ${escapeHtml(song.artist || "Unknown Artist")}
        ${song.album ? ` &bull; ${escapeHtml(song.album)}` : ""}
        ${song.genre ? ` &bull; ${escapeHtml(song.genre)}` : ""}
      </div>
    </div>
    <div class="m-song-stats">
      <span class="m-stat-hide-sm" title="Total Plays">▶ ${Number(song.playCount || 0).toLocaleString()}</span>
      <span class="m-stat-hide-sm" title="Unique Likes">❤️ <span class="row-like-count">${Number(song.likeCount || 0)}</span></span>
      <span>${formatTime(song.duration)}</span>
    </div>
    <div class="m-row-actions">
      <button type="button" class="m-row-btn btn-row-fav ${isFav ? "liked" : ""}" title="${isFav ? "Unlike" : "Like"}" aria-label="Favorite ${escapeHtml(song.title)}">
        ${isFav ? "❤️" : "🤍"}
      </button>
      <button type="button" class="m-row-btn btn-row-download m-btn-hide-sm" title="${canDl ? "Download" : "Downloads disabled"}" aria-label="Download ${escapeHtml(song.title)}" style="opacity: ${canDl ? "1" : "0.35"};">
        ⬇
      </button>
      <button type="button" class="m-row-btn btn-row-queue m-btn-hide-sm" title="Add to Queue" aria-label="Add to Queue">+</button>
      ${
        canReorder
          ? `<button type="button" class="m-row-btn btn-row-up" title="Move Up" aria-label="Move Up">↑</button>
             <button type="button" class="m-row-btn btn-row-down" title="Move Down" aria-label="Move Down">↓</button>`
          : ""
      }
      ${
        canRemoveFromCollection
          ? `<button type="button" class="m-row-btn btn-row-remove" title="Remove from collection" aria-label="Remove">✕</button>`
          : ""
      }
      <button type="button" class="m-row-btn btn-row-more" title="Track Actions" aria-label="More track options">⋮</button>
    </div>
  `;

  const checkbox = row.querySelector(".m-select-checkbox");
  checkbox.addEventListener("click", (e) => {
    e.stopPropagation();
    if (onToggleSelect) onToggleSelect(songId, checkbox.checked);
  });

  row.addEventListener("click", (e) => {
    if (e.target.closest(".m-row-actions") || e.target.closest(".m-select-checkbox")) return;
    if (app.selectionActive) {
      const next = !selectedIds.has(songId);
      checkbox.checked = next;
      if (onToggleSelect) onToggleSelect(songId, next);
      return;
    }
    app.queue.setQueue(songList, idx);
    app.engine.load(song, true);
  });

  const favBtn = row.querySelector(".btn-row-fav");
  favBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      const res = await app.playlists.toggleFavorite(song);
      favBtn.classList.toggle("liked", res.isFavorite);
      favBtn.innerHTML = res.isFavorite ? "❤️" : "🤍";
      const countEl = row.querySelector(".row-like-count");
      if (countEl && typeof res.likeCount === "number") {
        countEl.textContent = String(res.likeCount);
      }
    } catch (err) {
      app.playerUI?.showToast(err.message || "Could not update like.", true);
    }
  });

  const dlBtn = row.querySelector(".btn-row-download");
  if (dlBtn) {
    dlBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      downloadSingleTrack(song, dlBtn, app.playerUI);
    });
  }

  const qBtn = row.querySelector(".btn-row-queue");
  if (qBtn) {
    qBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      app.queue.addToQueue(song);
      app.playerUI?.showToast(`Added "${song.title}" to queue`);
    });
  }

  if (canReorder) {
    row.querySelector(".btn-row-up")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (onMoveUp) onMoveUp(idx);
    });
    row.querySelector(".btn-row-down")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (onMoveDown) onMoveDown(idx);
    });
  }

  if (canRemoveFromCollection) {
    row.querySelector(".btn-row-remove")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (onRemoveFromCollection) onRemoveFromCollection(songId);
    });
  }

  row.querySelector(".btn-row-more").addEventListener("click", (e) => {
    e.stopPropagation();
    app.openTrackActionSheet(song, { canRemoveFromCollection, onRemoveFromCollection });
  });

  return row;
}
