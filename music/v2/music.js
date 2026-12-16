// Main Music Streaming Platform Application Controller for Ruhban Audio
import { MusicApi } from "/js/music/music-api.js";
import { AudioEngine } from "/js/music/audio-engine.js";
import { QueueManager } from "/js/music/queue.js";
import { PlaylistManager } from "/js/music/playlists.js";
import { PlayerUI, formatTime } from "/js/music/player-ui.js";
import { PageNavigator } from "/js/music/page-navigator.js";
import { MusicAccessController } from "/js/music/access-control.js";
import {
  downloadBulkTracks,
  downloadSingleTrack,
  escapeHtml,
  formatTotalDuration,
  getCoverSrc,
  RecentSearchStore,
  renderSongRowElement,
} from "/music/v2/music-ui-helpers.js";
import {
  renderAlbumsView,
  renderArtistsView,
  renderCollectionDetailView,
  renderFoldersGridView,
  renderPlaylistsGridView,
} from "/music/v2/music-collections.js";
import { renderSongRequestsView } from "/music/v2/music-requests.js";

class MusicPlatformApp {
  constructor() {
    this.engine = null;
    this.queue = null;
    this.playlists = null;
    this.playerUI = null;
    this.navigator = null;

    this.currentRoute = "explore";
    this.routeParam = null;
    this.allSongsCache = [];
    this.filteredSongs = [];
    this.facets = { genres: [], artists: [], albums: [] };
    this.pagination = { page: 1, limit: 40, total: 0, totalPages: 1 };

    this.filters = {
      search: "",
      genre: "All",
      artist: "All",
      album: "All",
      durationPreset: "",
      addedRange: "",
      downloadable: false,
      favoritesOnly: false,
      minPlays: "",
      sort: "newest",
    };

    this.selectionActive = false;
    this.selectedIds = new Set();
    this.selectionSongListRef = [];
    this.activeCollectionContext = null;

    this._searchDebounce = null;
    this._popoverIdx = -1;
    this._eventsBound = false;
  }

  async init() {
    if (window.sharedAudioPlayer) {
      this.engine = window.sharedAudioPlayer.engine;
      this.queue = window.sharedAudioPlayer.queue;
      this.playlists = window.sharedAudioPlayer.playlists;
      this.playerUI = window.sharedAudioPlayer.playerUI;
    } else {
      this.engine = new AudioEngine();
      this.queue = new QueueManager();
      this.playlists = new PlaylistManager();
      this.playerUI = new PlayerUI({
        engine: this.engine,
        queue: this.queue,
        playlists: this.playlists,
      });
      window.sharedAudioPlayer = {
        engine: this.engine,
        queue: this.queue,
        playlists: this.playlists,
        playerUI: this.playerUI,
      };
    }

    if (!window.portfolioNavigator) {
      this.navigator = new PageNavigator();
      window.portfolioNavigator = this.navigator;
    } else {
      this.navigator = window.portfolioNavigator;
    }

    this._bindGlobalEvents();
    this._bindDOMListeners();
    if (!window.sharedMusicAccessController) {
      window.sharedMusicAccessController = new MusicAccessController({
        onSessionExpired: () => {
          this.allSongsCache = [];
          this.filteredSongs = [];
        },
      });
    }
    this.accessController = window.sharedMusicAccessController;
    const allowed = await this.accessController.ensureAccess();
    if (!allowed) return;
    await this.loadUserProfile();
    await this.handleUrlRoute(window.location.pathname, false);
  }

  _bindGlobalEvents() {
    if (this._globalBound) return;
    this._globalBound = true;

    this.engine.on("trackloaded", () => this._highlightPlayingRow());
    this.engine.on("play", () => this._highlightPlayingRow());
    this.engine.on("pause", () => this._highlightPlayingRow());

    this.playlists.on("favoriteschanged", () => {
      const favBadge = document.getElementById("nav-fav-count");
      if (favBadge) favBadge.textContent = String(this.playlists.likedIds.size);
      if (this.currentRoute === "favorites") {
        this.loadRouteData();
      }
    });

    this.navigator.on("musicRouteChanged", ({ pathname }) => {
      this.handleUrlRoute(pathname, false);
    });
    this.navigator.on("musicLoaded", async () => {
      this._eventsBound = false;
      this._bindDOMListeners();
      if (this.accessController) {
        const allowed = await this.accessController.ensureAccess();
        if (!allowed) return;
      }
      this.loadUserProfile();
      this.handleUrlRoute(window.location.pathname, false);
    });
  }

  _bindDOMListeners() {
    if (this._eventsBound) return;
    const root = document.getElementById("music-app-root");
    if (!root) return;
    this._eventsBound = true;

    // Sidebar & Mobile Nav Routing
    root.querySelectorAll("[data-route]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const r = btn.dataset.route;
        this.navigateMusicRoute(r === "explore" ? "/music" : `/music/${r}`);
      });
    });

    // Theme Toggle
    const themeBtn = document.getElementById("m-theme-toggle");
    themeBtn?.addEventListener("click", () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      const next = isDark ? "light" : "dark";
      if (next === "dark") document.documentElement.setAttribute("data-theme", "dark");
      else document.documentElement.removeAttribute("data-theme");
      localStorage.setItem("portfolio_theme", next);
      MusicApi.updatePreferences({ theme: next }).catch(() => {});
    });

    // Both Privacy Blank Screen Buttons in Topbar
    document.getElementById("btn-privacy-emergency-stop")?.addEventListener("click", () => {
      this.playerUI.activatePrivacyMode("emergency_stop");
    });
    document.getElementById("btn-privacy-visual-blank")?.addEventListener("click", () => {
      this.playerUI.activatePrivacyMode("visual_blank");
    });

    // Identity Sync Button
    document.getElementById("open-identity-btn")?.addEventListener("click", () => this.openIdentityModal());
    document.getElementById("m-mobile-identity-btn")?.addEventListener("click", () => this.openIdentityModal());

    // Search Input, Debounce, Popover & Keyboard Navigation
    const searchInput = document.getElementById("m-search-input");
    const searchClear = document.getElementById("m-search-clear");
    const popover = document.getElementById("m-search-popover");

    searchInput?.addEventListener("focus", () => this._renderSearchPopover());
    searchInput?.addEventListener("input", () => {
      const val = searchInput.value;
      searchClear.style.display = val ? "inline-block" : "none";
      this._renderSearchPopover();

      clearTimeout(this._searchDebounce);
      this._searchDebounce = setTimeout(() => {
        this.filters.search = val.trim();
        if (this.filters.search.length >= 2) RecentSearchStore.add(this.filters.search);
        if (this.currentRoute !== "songs" && this.filters.search) {
          this.navigateMusicRoute("/music/songs");
        } else {
          this.pagination.page = 1;
          this.loadRouteData();
        }
      }, 280);
    });

    searchClear?.addEventListener("click", () => {
      searchInput.value = "";
      searchClear.style.display = "none";
      this.filters.search = "";
      popover.style.display = "none";
      this.pagination.page = 1;
      this.loadRouteData();
      searchInput.focus();
    });

    searchInput?.addEventListener("keydown", (e) => {
      const items = Array.from(popover.querySelectorAll(".m-search-suggest-item"));
      if (e.key === "ArrowDown" && items.length > 0) {
        e.preventDefault();
        this._popoverIdx = (this._popoverIdx + 1) % items.length;
        items.forEach((el, i) => el.classList.toggle("kb-active", i === this._popoverIdx));
      } else if (e.key === "ArrowUp" && items.length > 0) {
        e.preventDefault();
        this._popoverIdx = (this._popoverIdx - 1 + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle("kb-active", i === this._popoverIdx));
      } else if (e.key === "Enter" && this._popoverIdx >= 0 && items[this._popoverIdx]) {
        e.preventDefault();
        items[this._popoverIdx].click();
      } else if (e.key === "Escape") {
        popover.style.display = "none";
      }
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#m-search-wrap") && popover) {
        popover.style.display = "none";
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== searchInput) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (tag !== "input" && tag !== "textarea" && tag !== "select") {
          e.preventDefault();
          searchInput?.focus();
        }
      }
    });

    // Filters Sheet Modal
    const filterModal = document.getElementById("m-filter-modal");
    document.getElementById("m-open-filters-btn")?.addEventListener("click", () => {
      this._syncFiltersToModalUI();
      filterModal.style.display = "flex";
    });
    document.getElementById("m-filter-close")?.addEventListener("click", () => {
      filterModal.style.display = "none";
    });
    filterModal?.addEventListener("click", (e) => {
      if (e.target === filterModal) filterModal.style.display = "none";
    });
    document.getElementById("m-filter-clear-all")?.addEventListener("click", () => {
      this.resetAllFilters();
      this._syncFiltersToModalUI();
      filterModal.style.display = "none";
      this.loadRouteData();
    });
    document.getElementById("m-filter-apply")?.addEventListener("click", () => {
      this._readModalFiltersToState();
      filterModal.style.display = "none";
      this.pagination.page = 1;
      if (this.currentRoute !== "songs") {
        this.navigateMusicRoute("/music/songs");
      } else {
        this.loadRouteData();
      }
    });

    // Selection Action Bar Bindings
    document.getElementById("m-sel-all-btn")?.addEventListener("click", () => {
      this.setSelectionFromList(this.selectionSongListRef, this.activeCollectionContext);
    });
    document.getElementById("m-sel-clear-btn")?.addEventListener("click", () => {
      this.clearSelection();
    });
    document.getElementById("m-sel-play-btn")?.addEventListener("click", () => {
      const selectedSongs = this.getSelectedSongs();
      if (selectedSongs.length === 0) return;
      this.queue.setQueue(selectedSongs, 0);
      this.engine.load(selectedSongs[0], true);
      this.playerUI.showToast(`Playing ${selectedSongs.length} selected tracks.`);
    });
    document.getElementById("m-sel-queue-btn")?.addEventListener("click", () => {
      const selectedSongs = this.getSelectedSongs();
      if (selectedSongs.length === 0) return;
      this.queue.addManyToQueue(selectedSongs);
      this.playerUI.showToast(`Added ${selectedSongs.length} tracks to queue.`);
    });
    document.getElementById("m-sel-fav-btn")?.addEventListener("click", async () => {
      const ids = Array.from(this.selectedIds);
      if (ids.length === 0) return;
      try {
        await MusicApi.bulkFavorites(ids, "add");
        await this.playlists.syncFromServer(MusicApi);
        this.playerUI.showToast(`Added ${ids.length} tracks to Favorites.`);
        this.clearSelection();
        this.loadRouteData();
      } catch (err) {
        this.playerUI.showToast(err.message || "Bulk favorite failed.", true);
      }
    });
    document.getElementById("m-sel-folder-btn")?.addEventListener("click", () => {
      this.openPickDestinationModal("folder", Array.from(this.selectedIds));
    });
    document.getElementById("m-sel-playlist-btn")?.addEventListener("click", () => {
      this.openPickDestinationModal("playlist", Array.from(this.selectedIds));
    });
    document.getElementById("m-sel-download-btn")?.addEventListener("click", (e) => {
      const ids = Array.from(this.selectedIds);
      downloadBulkTracks(ids, "selected-tracks", e.currentTarget, this.playerUI);
    });
    document.getElementById("m-sel-remove-collection-btn")?.addEventListener("click", async () => {
      const ctx = this.activeCollectionContext;
      const ids = Array.from(this.selectedIds);
      if (!ctx || !ctx.isOwner || ids.length === 0) return;
      try {
        if (ctx.type === "folder") {
          await MusicApi.updateFolderSongs(ctx.identifier, { action: "remove", songIds: ids });
        } else {
          await MusicApi.updateVisitorPlaylistSongs(ctx.identifier, { action: "remove", songIds: ids });
        }
        this.clearSelection();
        this.loadRouteData();
        this.playerUI.showToast(`Removed ${ids.length} track(s).`);
      } catch (err) {
        this.playerUI.showToast(err.message || "Remove failed.", true);
      }
    });

    // Dynamic Modal Backdrop Close
    const dynModal = document.getElementById("m-dynamic-modal");
    dynModal?.addEventListener("click", (e) => {
      if (e.target === dynModal) this.closeDynamicModal();
    });
  }

  async loadUserProfile() {
    try {
      const me = await this.playlists.syncFromServer(MusicApi);
      if (me?.listener) {
        const nameEl = document.getElementById("sidebar-listener-name");
        const idEl = document.getElementById("sidebar-listener-id");
        const favBadge = document.getElementById("nav-fav-count");
        const folderBadge = document.getElementById("nav-folder-count");
        if (nameEl) nameEl.textContent = me.listener.displayName || "Music Listener";
        if (idEl) idEl.textContent = me.listener.publicId || "Identity Active";
        if (favBadge) favBadge.textContent = String((me.likedSongIds || []).length);
        if (folderBadge) folderBadge.textContent = String(me.listener.foldersCount || 0);
        if (me.listener.preferences) {
          this.engine.applyServerPreferences(me.listener.preferences);
        }
      }
      if (me?.queueState) {
        this.queue.hydrateFromServer(me.queueState);
      }
    } catch (_e) {}
  }

  _getBasePrefix() {
    const p = (window.location.pathname || "/music").replace(/\/+$/, "");
    return p === "/music/v2" || p.startsWith("/music/v2/") ? "/music/v2" : "/music";
  }

  navigateMusicRoute(path) {
    const base = this._getBasePrefix();
    let normalized = (path || "/music").replace(/\/+$/, "");
    if (base === "/music/v2" && (normalized === "/music" || normalized.startsWith("/music/")) && !normalized.startsWith("/music/v2")) {
      normalized = normalized.replace(/^\/music/, "/music/v2");
    }
    const targetUrl = `${window.location.origin}${normalized}`;
    if (window.location.pathname !== normalized) {
      window.history.pushState({ targetType: "music", url: targetUrl }, "", targetUrl);
    }
    this.handleUrlRoute(normalized, true);
  }

  async handleUrlRoute(pathname, scrollTop = true) {
    let rawClean = (pathname || "/music").replace(/\/+$/, "");
    if (rawClean === "/music/index.html" || rawClean === "/music/v2/index.html") {
      rawClean = rawClean.startsWith("/music/v2") ? "/music/v2" : "/music";
    }
    const clean = rawClean === "/music/v2" || rawClean.startsWith("/music/v2/")
      ? rawClean.replace(/^\/music\/v2/, "/music")
      : rawClean;
    this.activeCollectionContext = null;
    this.clearSelection();

    const folderMatch = clean.match(/^\/music\/folder\/([^/]+)$/);
    const playlistMatch = clean.match(/^\/music\/playlist\/([^/]+)$/);

    if (folderMatch) {
      this.currentRoute = "folder_detail";
      this.routeParam = decodeURIComponent(folderMatch[1]);
    } else if (playlistMatch) {
      this.currentRoute = "playlist_detail";
      this.routeParam = decodeURIComponent(playlistMatch[1]);
    } else if (clean === "/music/songs") {
      this.currentRoute = "songs";
    } else if (clean === "/music/artists") {
      this.currentRoute = "artists";
    } else if (clean === "/music/albums") {
      this.currentRoute = "albums";
    } else if (clean === "/music/favorites") {
      this.currentRoute = "favorites";
    } else if (clean === "/music/recents") {
      this.currentRoute = "recents";
    } else if (clean === "/music/folders") {
      this.currentRoute = "folders";
    } else if (clean === "/music/playlists") {
      this.currentRoute = "playlists";
    } else if (clean === "/music/requests") {
      this.currentRoute = "requests";
    } else {
      this.currentRoute = "explore";
    }

    this._updateNavHighlight();
    if (scrollTop) window.scrollTo({ top: 0, behavior: "instant" });
    await this.loadRouteData();
  }

  _updateNavHighlight() {
    let highlightKey = this.currentRoute;
    if (highlightKey === "folder_detail") highlightKey = "folders";
    if (highlightKey === "playlist_detail") highlightKey = "playlists";

    document.querySelectorAll("[data-route]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.route === highlightKey);
    });
  }

  async loadRouteData() {
    const loading = document.getElementById("m-loading-state");
    const container = document.getElementById("m-view-container");
    if (!container) return;

    this._updateFilterBadge();
    if (loading) loading.style.display = "flex";

    try {
      switch (this.currentRoute) {
        case "explore":
          await this.renderExploreHome(container);
          break;
        case "songs":
          await this.renderSongsLibrary(container, "all");
          break;
        case "favorites":
          await this.renderFavoritesView(container);
          break;
        case "recents":
          await this.renderRecentsView(container);
          break;
        case "artists": {
          const data = await MusicApi.getArtists();
          renderArtistsView(container, data.artists || [], (artistName) => {
            this.resetAllFilters();
            this.filters.artist = artistName;
            this.navigateMusicRoute("/music/songs");
          });
          break;
        }
        case "albums": {
          const data = await MusicApi.getAlbums();
          renderAlbumsView(container, data.albums || [], (albumName) => {
            this.resetAllFilters();
            this.filters.album = albumName;
            this.navigateMusicRoute("/music/songs");
          });
          break;
        }
        case "folders":
          await this.loadFoldersView("all");
          break;
        case "folder_detail": {
          const data = await MusicApi.getFolder(this.routeParam);
          this.activeCollectionContext = {
            type: "folder",
            identifier: data.folder.shareId,
            isOwner: data.folder.isOwner,
          };
          renderCollectionDetailView(container, this, {
            type: "folder",
            item: data.folder,
            onRefresh: () => this.loadRouteData(),
          });
          break;
        }
        case "playlists":
          await this.loadPlaylistsView("all");
          break;
        case "playlist_detail": {
          const data = await MusicApi.getPlaylist(this.routeParam);
          this.activeCollectionContext = {
            type: "playlist",
            identifier: data.playlist.shareId || data.playlist._id,
            isOwner: data.playlist.isOwner,
          };
          renderCollectionDetailView(container, this, {
            type: "playlist",
            item: data.playlist,
            onRefresh: () => this.loadRouteData(),
          });
          break;
        }
        case "requests":
          renderSongRequestsView(container, this);
          break;
      }
    } catch (err) {
      container.innerHTML = `<div class="m-card" style="color: var(--m-danger); padding: 28px; text-align: center;">Could not load view: ${escapeHtml(err.message)}</div>`;
    } finally {
      if (loading) loading.style.display = "none";
    }
  }

  async loadFoldersView(scope = "all") {
    const container = document.getElementById("m-view-container");
    const data = await MusicApi.getFolders(scope);
    renderFoldersGridView(container, this, {
      folders: data.folders || [],
      activeScope: scope,
    });
  }

  async loadPlaylistsView(scope = "all") {
    const container = document.getElementById("m-view-container");
    const data = await MusicApi.getPlaylists(scope);
    renderPlaylistsGridView(container, this, {
      playlists: data.playlists || [],
      activeScope: scope,
    });
  }

  // =========================================================================
  // HOME / EXPLORE DISCOVERY VIEW
  // =========================================================================

  async renderExploreHome(container) {
    const [songsData, foldersData, playlistsData, highlightsData] = await Promise.all([
      MusicApi.getSongs({ sort: "newest", limit: 12 }),
      MusicApi.getFolders("all"),
      MusicApi.getPlaylists("all"),
      MusicApi.getHighlights().catch(() => ({ totals: {} })),
    ]);

    this.allSongsCache = songsData.songs || [];
    this.facets = {
      genres: songsData.genres || [],
      artists: songsData.artists || [],
      albums: songsData.albums || [],
    };
    if (songsData.likedSongIds) {
      this.playlists.setLikedIdsFromSongsResponse(songsData.likedSongIds);
    }

    const totals = highlightsData.totals || {};
    const recents = this.playlists.getRecents().slice(0, 6);
    const folders = (foldersData.folders || []).slice(0, 4);
    const playlists = (playlistsData.playlists || []).slice(0, 4);

    container.innerHTML = `
      <div class="m-hero-banner">
        <div style="flex: 1; min-width: 240px;">
          <h1 style="margin: 0 0 6px; font-size: 1.7rem;">Discover &amp; Stream</h1>
          <p class="m-section-sub" style="margin-bottom: 14px;">
            Full-length audio streaming with R2 Range seeking, custom folders, playlists, and ZIP downloads.
          </p>
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <button type="button" class="m-btn m-btn-accent" id="hero-play-latest">▶ Play Latest</button>
            <button type="button" class="m-btn" id="hero-shuffle-all">🔀 Shuffle Library</button>
            <button type="button" class="m-btn" id="hero-new-folder">+ New Folder</button>
          </div>
        </div>
        <div class="m-hero-stats">
          <div class="m-stat-chip">
            <strong>${Number(totals.totalSongs || songsData.pagination?.total || 0)}</strong>
            <span>Tracks</span>
          </div>
          <div class="m-stat-chip">
            <strong>${Number(totals.totalPlays || 0).toLocaleString()}</strong>
            <span>Total Plays</span>
          </div>
          <div class="m-stat-chip">
            <strong>${formatTotalDuration(totals.totalDuration || 0)}</strong>
            <span>Audio Runtime</span>
          </div>
        </div>
      </div>

      ${
        recents.length > 0
          ? `<div class="m-section-head">
               <div><h2>Recently Played</h2><p class="m-section-sub">Pick up right where you left off</p></div>
               <button type="button" class="m-link-btn" id="see-all-recents">See all &rarr;</button>
             </div>
             <div id="home-recents-grid" class="m-cards-grid"></div>`
          : ""
      }

      <div class="m-section-head">
        <div><h2>Recently Added</h2><p class="m-section-sub">Latest uploads in the library</p></div>
        <button type="button" class="m-link-btn" id="see-all-songs">Browse all &rarr;</button>
      </div>
      <div id="home-recent-added-list" class="m-song-list" style="margin-bottom: 28px;"></div>

      <div class="m-section-head">
        <div><h2>Featured Folders</h2><p class="m-section-sub">Personal and shared mood collections</p></div>
        <button type="button" class="m-link-btn" id="see-all-folders">All folders &rarr;</button>
      </div>
      <div id="home-folders-grid" class="m-cards-grid"></div>

      <div class="m-section-head">
        <div><h2>Playlists</h2><p class="m-section-sub">Curated listening experiences</p></div>
        <button type="button" class="m-link-btn" id="see-all-playlists">All playlists &rarr;</button>
      </div>
      <div id="home-playlists-grid" class="m-cards-grid"></div>
    `;

    container.querySelector("#hero-play-latest")?.addEventListener("click", () => {
      if (this.allSongsCache.length > 0) {
        this.queue.setQueue(this.allSongsCache, 0);
        this.engine.load(this.allSongsCache[0], true);
      }
    });

    container.querySelector("#hero-shuffle-all")?.addEventListener("click", async () => {
      const full = await MusicApi.getSongs({ limit: 100 });
      if (full.songs && full.songs.length > 0) {
        this.queue.setQueue(full.songs, 0, { shuffle: true, shuffleAll: true });
        const first = this.queue.getCurrentSong();
        if (first) this.engine.load(first, true);
      }
    });

    container.querySelector("#hero-new-folder")?.addEventListener("click", () => this.openFolderModal(null));
    container.querySelector("#see-all-recents")?.addEventListener("click", () => this.navigateMusicRoute("/music/recents"));
    container.querySelector("#see-all-songs")?.addEventListener("click", () => this.navigateMusicRoute("/music/songs"));
    container.querySelector("#see-all-folders")?.addEventListener("click", () => this.navigateMusicRoute("/music/folders"));
    container.querySelector("#see-all-playlists")?.addEventListener("click", () => this.navigateMusicRoute("/music/playlists"));

    if (recents.length > 0) {
      const rGrid = container.querySelector("#home-recents-grid");
      recents.forEach((s) => {
        const card = document.createElement("div");
        card.className = "m-media-card";
        const cover = getCoverSrc(s);
        card.innerHTML = `
          <div class="m-media-cover">
            ${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(s.title)}" loading="lazy" />` : `<span>🎵</span>`}
            <div class="m-card-play-fab">▶</div>
          </div>
          <div class="m-media-body">
            <div class="m-media-title">${escapeHtml(s.title)}</div>
            <div class="m-media-meta">${escapeHtml(s.artist || "Unknown")}</div>
          </div>
        `;
        card.addEventListener("click", () => {
          this.queue.setQueue(recents, recents.indexOf(s));
          this.engine.load(s, true);
        });
        rGrid.appendChild(card);
      });
    }

    const addedList = container.querySelector("#home-recent-added-list");
    this.selectionSongListRef = this.allSongsCache.slice(0, 8);
    if (this.selectionSongListRef.length === 0) {
      addedList.innerHTML = `<div class="m-card" style="text-align: center;">No songs uploaded yet.</div>`;
    } else {
      this.selectionSongListRef.forEach((song, idx) => {
        addedList.appendChild(
          renderSongRowElement({
            song,
            idx,
            songList: this.selectionSongListRef,
            app: this,
            selectionMode: this.selectionActive,
            selectedIds: this.selectedIds,
            onToggleSelect: (id, chk) => this.toggleSelectSong(id, chk, this.selectionSongListRef),
          })
        );
      });
    }

    const fGrid = container.querySelector("#home-folders-grid");
    if (folders.length === 0) {
      fGrid.innerHTML = `<div class="m-card" style="grid-column: 1 / -1;">No folders yet — create one to organize your tracks!</div>`;
    } else {
      folders.forEach((f) => {
        const card = document.createElement("div");
        card.className = "m-media-card";
        const cover = f.coverArtUrl || getCoverSrc(f.songs?.[0]) || "";
        card.innerHTML = `
          <div class="m-media-cover">${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(f.name)}" loading="lazy" />` : `<span>🗂</span>`}</div>
          <div class="m-media-body">
            <div class="m-media-title">${escapeHtml(f.name)}</div>
            <div class="m-media-meta">${f.songCount || 0} tracks &bull; ${formatTotalDuration(f.totalDuration)}</div>
          </div>
        `;
        card.addEventListener("click", () => this.navigateMusicRoute(`/music/folder/${encodeURIComponent(f.shareId)}`));
        fGrid.appendChild(card);
      });
    }

    const pGrid = container.querySelector("#home-playlists-grid");
    if (playlists.length === 0) {
      pGrid.innerHTML = `<div class="m-card" style="grid-column: 1 / -1;">No public playlists created yet.</div>`;
    } else {
      playlists.forEach((p) => {
        const card = document.createElement("div");
        card.className = "m-media-card";
        const cover = p.coverArtUrl || getCoverSrc(p.songs?.[0]) || "";
        card.innerHTML = `
          <div class="m-media-cover">${cover ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : `<span>📂</span>`}</div>
          <div class="m-media-body">
            <div class="m-media-title">${escapeHtml(p.name)}</div>
            <div class="m-media-meta">${p.songCount || p.songs?.length || 0} tracks &bull; ${formatTotalDuration(p.totalDuration)}</div>
          </div>
        `;
        card.addEventListener("click", () => this.navigateMusicRoute(`/music/playlist/${encodeURIComponent(p.shareId || p._id)}`));
        pGrid.appendChild(card);
      });
    }
  }

  // =========================================================================
  // ALL SONGS LIBRARY WITH COMBINED FILTERS, 9 SORTS, SELECTION & PAGINATION
  // =========================================================================

  _buildQueryParamsFromFilters() {
    const q = {
      search: this.filters.search,
      genre: this.filters.genre !== "All" ? this.filters.genre : "",
      artist: this.filters.artist !== "All" ? this.filters.artist : "",
      album: this.filters.album !== "All" ? this.filters.album : "",
      addedRange: this.filters.addedRange,
      downloadable: this.filters.downloadable ? "true" : "",
      favoritesOnly: this.filters.favoritesOnly ? "true" : "",
      minPlays: this.filters.minPlays,
      sort: this.filters.sort,
      page: this.pagination.page,
      limit: this.pagination.limit,
    };

    if (this.filters.durationPreset === "short") {
      q.maxDuration = 180;
    } else if (this.filters.durationPreset === "medium") {
      q.minDuration = 180;
      q.maxDuration = 360;
    } else if (this.filters.durationPreset === "long") {
      q.minDuration = 360;
      q.maxDuration = 1200;
    } else if (this.filters.durationPreset === "mix") {
      q.minDuration = 1200;
    }
    return q;
  }

  async renderSongsLibrary(container) {
    const res = await MusicApi.getSongs(this._buildQueryParamsFromFilters());
    const songs = res.songs || [];
    this.filteredSongs = songs;
    this.selectionSongListRef = songs;
    this.pagination = res.pagination || this.pagination;
    this.facets = {
      genres: res.genres || this.facets.genres,
      artists: res.artists || this.facets.artists,
      albums: res.albums || this.facets.albums,
    };
    if (res.likedSongIds) {
      this.playlists.setLikedIdsFromSongsResponse(res.likedSongIds);
    }

    const activeChipsHtml = this._renderActiveFilterTagsHtml();

    container.innerHTML = `
      <div class="m-section-head">
        <div>
          <h1>Music Library</h1>
          <p class="m-section-sub">${this.pagination.total || songs.length} tracks matching current filters</p>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="m-btn m-btn-accent" id="songs-play-all-btn">▶ Play All</button>
          <button type="button" class="m-btn" id="songs-shuffle-btn">🔀 Shuffle</button>
          <button type="button" class="m-btn m-btn-ghost" id="songs-select-mode-btn">${this.selectionActive ? "Done Selecting" : "☑ Select"}</button>
        </div>
      </div>

      <div class="m-chips-row" id="genre-quick-chips">
        <button type="button" class="m-chip ${this.filters.genre === "All" ? "active" : ""}" data-gchip="All">All Genres</button>
        ${this.facets.genres
          .map(
            (g) =>
              `<button type="button" class="m-chip ${this.filters.genre === g ? "active" : ""}" data-gchip="${escapeHtml(g)}">${escapeHtml(g)}</button>`
          )
          .join("")}
      </div>

      ${activeChipsHtml}

      <div class="m-list-toolbar">
        <div style="display: flex; align-items: center; gap: 8px;">
          <label for="inline-sort-select" style="font-size: 0.84rem; color: var(--m-text-muted); font-weight: 600;">Sort:</label>
          <select id="inline-sort-select" class="m-input" style="width: auto; padding: 6px 12px;">
            <option value="newest" ${this.filters.sort === "newest" ? "selected" : ""}>Newest First</option>
            <option value="recent_added" ${this.filters.sort === "recent_added" ? "selected" : ""}>Recently Added</option>
            <option value="oldest" ${this.filters.sort === "oldest" ? "selected" : ""}>Oldest First</option>
            <option value="most_played" ${this.filters.sort === "most_played" ? "selected" : ""}>Most Played</option>
            <option value="most_liked" ${this.filters.sort === "most_liked" ? "selected" : ""}>Most Liked</option>
            <option value="longest" ${this.filters.sort === "longest" ? "selected" : ""}>Longest Songs</option>
            <option value="shortest" ${this.filters.sort === "shortest" ? "selected" : ""}>Shortest Songs</option>
            <option value="az" ${this.filters.sort === "az" ? "selected" : ""}>Alphabetical A-Z</option>
            <option value="za" ${this.filters.sort === "za" ? "selected" : ""}>Alphabetical Z-A</option>
          </select>
        </div>
        <button type="button" class="m-link-btn" id="songs-select-visible-btn">Select Visible (${songs.length})</button>
      </div>

      <div id="songs-library-list" class="m-song-list"></div>
      <div id="songs-pagination-bar" style="display: flex; justify-content: center; gap: 10px; margin-top: 22px; align-items: center;"></div>
    `;

    container.querySelector("#songs-play-all-btn")?.addEventListener("click", () => {
      if (songs.length === 0) return;
      this.queue.setQueue(songs, 0, { shuffle: false });
      this.engine.load(songs[0], true);
    });
    container.querySelector("#songs-shuffle-btn")?.addEventListener("click", () => {
      if (songs.length === 0) return;
      this.queue.setQueue(songs, 0, { shuffle: true, shuffleAll: true });
      const first = this.queue.getCurrentSong();
      if (first) this.engine.load(first, true);
    });
    container.querySelector("#songs-select-mode-btn")?.addEventListener("click", () => {
      if (this.selectionActive) this.clearSelection();
      else {
        this.selectionActive = true;
        this._updateSelectionBar();
        this.loadRouteData();
      }
    });
    container.querySelector("#songs-select-visible-btn")?.addEventListener("click", () => {
      this.setSelectionFromList(songs);
    });
    container.querySelector("#inline-sort-select")?.addEventListener("change", (e) => {
      this.filters.sort = e.target.value;
      this.pagination.page = 1;
      this.loadRouteData();
    });
    container.querySelectorAll("[data-gchip]").forEach((chip) => {
      chip.addEventListener("click", () => {
        this.filters.genre = chip.dataset.gchip;
        this.pagination.page = 1;
        this.loadRouteData();
      });
    });
    container.querySelector("#clear-active-filters-inline")?.addEventListener("click", () => {
      this.resetAllFilters();
      this.loadRouteData();
    });

    const listEl = container.querySelector("#songs-library-list");
    if (songs.length === 0) {
      listEl.innerHTML = `<div class="m-card" style="text-align: center; padding: 40px;">No tracks match your search or filter criteria.</div>`;
    } else {
      songs.forEach((song, idx) => {
        listEl.appendChild(
          renderSongRowElement({
            song,
            idx,
            songList: songs,
            app: this,
            selectionMode: this.selectionActive,
            selectedIds: this.selectedIds,
            onToggleSelect: (id, chk) => this.toggleSelectSong(id, chk, songs),
          })
        );
      });
    }

    // Pagination controls
    const pagBar = container.querySelector("#songs-pagination-bar");
    if (this.pagination.totalPages > 1) {
      pagBar.innerHTML = `
        <button type="button" class="m-btn m-btn-sm" id="pag-prev" ${this.pagination.page <= 1 ? "disabled" : ""}>&larr; Prev</button>
        <span style="font-size: 0.85rem; color: var(--m-text-muted);">Page ${this.pagination.page} of ${this.pagination.totalPages}</span>
        <button type="button" class="m-btn m-btn-sm" id="pag-next" ${this.pagination.page >= this.pagination.totalPages ? "disabled" : ""}>Next &rarr;</button>
      `;
      pagBar.querySelector("#pag-prev")?.addEventListener("click", () => {
        this.pagination.page -= 1;
        this.loadRouteData();
      });
      pagBar.querySelector("#pag-next")?.addEventListener("click", () => {
        this.pagination.page += 1;
        this.loadRouteData();
      });
    }
  }

  async renderFavoritesView(container) {
    const res = await MusicApi.getFavorites();
    const favs = res.songs || [];
    this.selectionSongListRef = favs;

    container.innerHTML = `
      <div class="m-section-head">
        <div>
          <h1>Liked Songs</h1>
          <p class="m-section-sub">${favs.length} track(s) saved permanently to your identity</p>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="m-btn m-btn-accent" id="fav-play-all">▶ Play Favorites</button>
          <button type="button" class="m-btn" id="fav-shuffle-all">🔀 Shuffle</button>
          <button type="button" class="m-btn" id="fav-download-zip">⬇ Download ZIP</button>
          <button type="button" class="m-btn m-btn-ghost" id="fav-select-all">☑ Select All</button>
        </div>
      </div>
      <div id="fav-songs-list" class="m-song-list"></div>
    `;

    container.querySelector("#fav-play-all").addEventListener("click", () => {
      if (favs.length === 0) return;
      this.queue.setQueue(favs, 0, { shuffle: false });
      this.engine.load(favs[0], true);
    });
    container.querySelector("#fav-shuffle-all").addEventListener("click", () => {
      if (favs.length === 0) return;
      this.queue.setQueue(favs, 0, { shuffle: true, shuffleAll: true });
      const first = this.queue.getCurrentSong();
      if (first) this.engine.load(first, true);
    });
    container.querySelector("#fav-download-zip").addEventListener("click", (e) => {
      const downloadableIds = favs.filter((s) => s.allowDownload !== false).map((s) => s._id || s.id);
      if (downloadableIds.length === 0) {
        return this.playerUI.showToast("None of your favorites allow public download.", true);
      }
      downloadBulkTracks(downloadableIds, "liked-songs", e.currentTarget, this.playerUI);
    });
    container.querySelector("#fav-select-all").addEventListener("click", () => {
      this.setSelectionFromList(favs);
    });

    const listEl = container.querySelector("#fav-songs-list");
    if (favs.length === 0) {
      listEl.innerHTML = `<div class="m-card" style="text-align: center; padding: 38px;">Tap ❤️ on any track to save it to your Favorites.</div>`;
    } else {
      favs.forEach((song, idx) => {
        listEl.appendChild(
          renderSongRowElement({
            song,
            idx,
            songList: favs,
            app: this,
            selectionMode: this.selectionActive,
            selectedIds: this.selectedIds,
            onToggleSelect: (id, chk) => this.toggleSelectSong(id, chk, favs),
          })
        );
      });
    }
  }

  async renderRecentsView(container) {
    const recents = this.playlists.getRecents();
    this.selectionSongListRef = recents;

    container.innerHTML = `
      <div class="m-section-head">
        <div>
          <h1>Recently Played</h1>
          <p class="m-section-sub">Your listening history synced across sessions</p>
        </div>
        <button type="button" class="m-btn m-btn-accent" id="recents-play-all">▶ Play Recents</button>
      </div>
      <div id="recents-songs-list" class="m-song-list"></div>
    `;

    container.querySelector("#recents-play-all").addEventListener("click", () => {
      if (recents.length === 0) return;
      this.queue.setQueue(recents, 0);
      this.engine.load(recents[0], true);
    });

    const listEl = container.querySelector("#recents-songs-list");
    if (recents.length === 0) {
      listEl.innerHTML = `<div class="m-card" style="text-align: center; padding: 38px;">Tracks you listen to will appear here automatically.</div>`;
    } else {
      recents.forEach((song, idx) => {
        listEl.appendChild(
          renderSongRowElement({
            song,
            idx,
            songList: recents,
            app: this,
            selectionMode: this.selectionActive,
            selectedIds: this.selectedIds,
            onToggleSelect: (id, chk) => this.toggleSelectSong(id, chk, recents),
          })
        );
      });
    }
  }

  // =========================================================================
  // SEARCH POPOVER + SELECTION + FILTER STATE
  // =========================================================================

  async _renderSearchPopover() {
    const input = document.getElementById("m-search-input");
    const popover = document.getElementById("m-search-popover");
    if (!input || !popover) return;
    const q = input.value.trim();
    this._popoverIdx = -1;

    if (!q) {
      const recents = RecentSearchStore.getAll();
      if (recents.length === 0) {
        popover.style.display = "none";
        return;
      }
      popover.style.display = "block";
      popover.innerHTML = `
        <div style="display: flex; justify-content: space-between; padding: 4px 8px; font-size: 0.74rem; color: var(--m-text-muted);">
          <span>Recent Searches</span>
          <button type="button" class="m-link-btn" id="clear-recent-searches" style="font-size: 0.72rem;">Clear</button>
        </div>
        ${recents
          .map(
            (term) =>
              `<div class="m-search-suggest-item" data-recent-term="${escapeHtml(term)}">
                 <span>🕒</span>
                 <span style="flex: 1;">${escapeHtml(term)}</span>
               </div>`
          )
          .join("")}
      `;
      popover.querySelector("#clear-recent-searches")?.addEventListener("click", (e) => {
        e.stopPropagation();
        RecentSearchStore.clear();
        popover.style.display = "none";
      });
      popover.querySelectorAll("[data-recent-term]").forEach((el) => {
        el.addEventListener("click", () => {
          input.value = el.dataset.recentTerm;
          this.filters.search = el.dataset.recentTerm;
          popover.style.display = "none";
          this.navigateMusicRoute("/music/songs");
        });
      });
      return;
    }

    try {
      const res = await MusicApi.getSongs({ search: q, limit: 6 });
      const matches = res.songs || [];
      popover.style.display = "block";

      if (matches.length === 0) {
        popover.innerHTML = `<div style="padding: 12px; font-size: 0.85rem; color: var(--m-text-muted);">No instant matches for "${escapeHtml(q)}".</div>`;
        return;
      }

      popover.innerHTML = "";
      matches.forEach((song) => {
        const item = document.createElement("div");
        item.className = "m-search-suggest-item";
        item.innerHTML = `
          <span>🎵</span>
          <div style="flex: 1; min-width: 0;">
            <div style="font-weight: 600; font-size: 0.88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(song.title)}</div>
            <div style="font-size: 0.74rem; color: var(--m-text-muted);">${escapeHtml(song.artist || "Unknown")} &bull; ${formatTime(song.duration)}</div>
          </div>
          <button type="button" class="m-btn m-btn-sm btn-pop-queue" title="Add to Queue" style="padding: 3px 8px;">+</button>
        `;
        item.querySelector(".btn-pop-queue").addEventListener("click", (e) => {
          e.stopPropagation();
          this.queue.addToQueue(song);
          this.playerUI.showToast(`Added "${song.title}" to queue.`);
        });
        item.addEventListener("click", () => {
          RecentSearchStore.add(q);
          this.queue.setQueue(matches, matches.indexOf(song));
          this.engine.load(song, true);
          popover.style.display = "none";
        });
        popover.appendChild(item);
      });
    } catch (_e) {}
  }

  toggleSelectSong(songId, checked, songListRef = [], collectionContext = null) {
    if (songListRef.length > 0) this.selectionSongListRef = songListRef;
    if (collectionContext !== undefined) this.activeCollectionContext = collectionContext;

    if (checked) this.selectedIds.add(String(songId));
    else this.selectedIds.delete(String(songId));

    this.selectionActive = this.selectedIds.size > 0;
    const row = document.querySelector(`.m-song-row[data-song-id="${CSS.escape(String(songId))}"]`);
    row?.classList.toggle("selected", checked);
    this._updateSelectionBar();
  }

  setSelectionFromList(songList, collectionContext = null) {
    if (collectionContext) this.activeCollectionContext = collectionContext;
    this.selectionSongListRef = songList || [];
    this.selectionActive = true;
    this.selectionSongListRef.forEach((s) => this.selectedIds.add(String(s._id || s.id)));
    document.querySelectorAll(".m-song-row").forEach((r) => {
      const chk = r.querySelector(".m-select-checkbox");
      if (this.selectedIds.has(r.dataset.songId)) {
        r.classList.add("selected");
        if (chk) chk.checked = true;
      }
    });
    this._updateSelectionBar();
  }

  clearSelection() {
    this.selectedIds.clear();
    this.selectionActive = false;
    document.querySelectorAll(".m-song-row").forEach((r) => {
      r.classList.remove("selected");
      const chk = r.querySelector(".m-select-checkbox");
      if (chk) chk.checked = false;
    });
    this._updateSelectionBar();
  }

  getSelectedSongs() {
    const map = new Map();
    [...this.selectionSongListRef, ...this.filteredSongs, ...this.allSongsCache].forEach((s) => {
      if (s) map.set(String(s._id || s.id), s);
    });
    return Array.from(this.selectedIds)
      .map((id) => map.get(id))
      .filter(Boolean);
  }

  _updateSelectionBar() {
    const bar = document.getElementById("m-selection-bar");
    const countEl = document.getElementById("m-sel-count");
    const removeBtn = document.getElementById("m-sel-remove-collection-btn");
    if (!bar || !countEl) return;

    if (this.selectedIds.size === 0 && !this.selectionActive) {
      bar.style.display = "none";
      return;
    }

    bar.style.display = "flex";
    countEl.textContent = String(this.selectedIds.size);
    if (removeBtn) {
      removeBtn.style.display = this.activeCollectionContext?.isOwner ? "inline-flex" : "none";
    }
  }

  resetAllFilters() {
    this.filters = {
      search: "",
      genre: "All",
      artist: "All",
      album: "All",
      durationPreset: "",
      addedRange: "",
      downloadable: false,
      favoritesOnly: false,
      minPlays: "",
      sort: "newest",
    };
    const searchInput = document.getElementById("m-search-input");
    const searchClear = document.getElementById("m-search-clear");
    if (searchInput) searchInput.value = "";
    if (searchClear) searchClear.style.display = "none";
    this.pagination.page = 1;
  }

  _getActiveFilterCount() {
    let n = 0;
    if (this.filters.genre !== "All") n++;
    if (this.filters.artist !== "All") n++;
    if (this.filters.album !== "All") n++;
    if (this.filters.durationPreset) n++;
    if (this.filters.addedRange) n++;
    if (this.filters.downloadable) n++;
    if (this.filters.favoritesOnly) n++;
    if (this.filters.minPlays) n++;
    if (this.filters.sort !== "newest") n++;
    return n;
  }

  _updateFilterBadge() {
    const badge = document.getElementById("m-filter-badge");
    if (!badge) return;
    const count = this._getActiveFilterCount();
    badge.style.display = count > 0 ? "inline-block" : "none";
    badge.textContent = String(count);
  }

  _renderActiveFilterTagsHtml() {
    const count = this._getActiveFilterCount() + (this.filters.search ? 1 : 0);
    if (count === 0) return "";
    const parts = [];
    if (this.filters.search) parts.push(`Search: "${escapeHtml(this.filters.search)}"`);
    if (this.filters.genre !== "All") parts.push(`Genre: ${escapeHtml(this.filters.genre)}`);
    if (this.filters.artist !== "All") parts.push(`Artist: ${escapeHtml(this.filters.artist)}`);
    if (this.filters.album !== "All") parts.push(`Album: ${escapeHtml(this.filters.album)}`);
    if (this.filters.durationPreset) parts.push(`Length: ${escapeHtml(this.filters.durationPreset)}`);
    if (this.filters.addedRange) parts.push(`Added: ${escapeHtml(this.filters.addedRange)}`);
    if (this.filters.downloadable) parts.push("Downloadable Only");
    if (this.filters.favoritesOnly) parts.push("Favorites Only");
    if (this.filters.minPlays) parts.push(`${this.filters.minPlays}+ Plays`);

    return `
      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; font-size: 0.8rem;">
        ${parts.map((p) => `<span class="m-status-pill m-status-reviewing">${p}</span>`).join("")}
        <button type="button" class="m-link-btn" id="clear-active-filters-inline">Clear All Filters</button>
      </div>
    `;
  }

  _syncFiltersToModalUI() {
    const fillSelect = (elId, items, current, allLabel) => {
      const sel = document.getElementById(elId);
      if (!sel) return;
      sel.innerHTML = `<option value="All">${allLabel}</option>`;
      items.forEach((val) => {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = val;
        if (val === current) opt.selected = true;
        sel.appendChild(opt);
      });
    };

    fillSelect("f-genre", this.facets.genres, this.filters.genre, "All Genres");
    fillSelect("f-artist", this.facets.artists, this.filters.artist, "All Artists");
    fillSelect("f-album", this.facets.albums, this.filters.album, "All Albums");
    document.getElementById("f-sort").value = this.filters.sort;
    document.getElementById("f-added-range").value = this.filters.addedRange;
    document.getElementById("f-duration-preset").value = this.filters.durationPreset;
    document.getElementById("f-min-plays").value = this.filters.minPlays;
    document.getElementById("f-downloadable").checked = this.filters.downloadable;
    document.getElementById("f-favorites-only").checked = this.filters.favoritesOnly;
  }

  _readModalFiltersToState() {
    this.filters.sort = document.getElementById("f-sort").value;
    this.filters.genre = document.getElementById("f-genre").value;
    this.filters.artist = document.getElementById("f-artist").value;
    this.filters.album = document.getElementById("f-album").value;
    this.filters.addedRange = document.getElementById("f-added-range").value;
    this.filters.durationPreset = document.getElementById("f-duration-preset").value;
    this.filters.minPlays = document.getElementById("f-min-plays").value;
    this.filters.downloadable = document.getElementById("f-downloadable").checked;
    this.filters.favoritesOnly = document.getElementById("f-favorites-only").checked;
  }

  _highlightPlayingRow() {
    const curId = String(this.engine.currentSong?._id || this.engine.currentSong?.id || "");
    document.querySelectorAll(".m-song-row").forEach((row) => {
      row.classList.toggle("active", row.dataset.songId === curId);
    });
  }

  // =========================================================================
  // MODALS: TRACK SHEET, FOLDERS, PLAYLISTS, PICKER, IDENTITY SYNC
  // =========================================================================

  openDynamicModal(html) {
    const overlay = document.getElementById("m-dynamic-modal");
    const box = document.getElementById("m-dynamic-modal-content");
    if (!overlay || !box) return;
    box.innerHTML = html;
    overlay.style.display = "flex";
    box.querySelector(".dyn-close-btn")?.addEventListener("click", () => this.closeDynamicModal());
  }

  closeDynamicModal() {
    const overlay = document.getElementById("m-dynamic-modal");
    if (overlay) overlay.style.display = "none";
  }

  openTrackActionSheet(song, extra = {}) {
    const songId = String(song._id || song.id);
    const isFav = this.playlists.isFavorite(songId);
    const canDl = song.allowDownload !== false;

    this.openDynamicModal(`
      <div class="m-modal-header">
        <div style="min-width: 0;">
          <h3 style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(song.title)}</h3>
          <small style="color: var(--m-text-muted);">${escapeHtml(song.artist || "Unknown Artist")}</small>
        </div>
        <button type="button" class="m-icon-btn dyn-close-btn">&times;</button>
      </div>
      <div class="m-modal-body" style="display: flex; flex-direction: column; gap: 8px;">
        <button type="button" class="m-btn" id="act-play-next">⏭ Play Next</button>
        <button type="button" class="m-btn" id="act-add-queue">+ Add to Queue</button>
        <button type="button" class="m-btn" id="act-toggle-fav">${isFav ? "💔 Remove Favorite" : "❤️ Add to Favorites"}</button>
        <button type="button" class="m-btn" id="act-add-folder">🗂 Add to Folder...</button>
        <button type="button" class="m-btn" id="act-add-playlist">📂 Add to Playlist...</button>
        <button type="button" class="m-btn" id="act-download" ${!canDl ? "disabled" : ""}>
          ${canDl ? "⬇ Download Audio File" : "🔒 Download Disabled"}
        </button>
        ${
          extra.canRemoveFromCollection
            ? `<button type="button" class="m-btn m-btn-danger" id="act-remove-coll">✕ Remove from this Collection</button>`
            : ""
        }
      </div>
    `);

    document.getElementById("act-play-next")?.addEventListener("click", () => {
      this.queue.addNext(song);
      this.playerUI.showToast(`"${song.title}" will play next.`);
      this.closeDynamicModal();
    });
    document.getElementById("act-add-queue")?.addEventListener("click", () => {
      this.queue.addToQueue(song);
      this.playerUI.showToast(`Added "${song.title}" to queue.`);
      this.closeDynamicModal();
    });
    document.getElementById("act-toggle-fav")?.addEventListener("click", async () => {
      await this.playlists.toggleFavorite(song);
      this.closeDynamicModal();
      this.loadRouteData();
    });
    document.getElementById("act-add-folder")?.addEventListener("click", () => {
      this.openPickDestinationModal("folder", [songId]);
    });
    document.getElementById("act-add-playlist")?.addEventListener("click", () => {
      this.openPickDestinationModal("playlist", [songId]);
    });
    document.getElementById("act-download")?.addEventListener("click", (e) => {
      downloadSingleTrack(song, e.currentTarget, this.playerUI);
    });
    document.getElementById("act-remove-coll")?.addEventListener("click", async () => {
      this.closeDynamicModal();
      if (extra.onRemoveFromCollection) extra.onRemoveFromCollection(songId);
    });
  }

  openFolderModal(existing = null, onDone = null) {
    this.openDynamicModal(`
      <div class="m-modal-header">
        <h3>${existing ? "Edit Folder" : "Create New Folder"}</h3>
        <button type="button" class="m-icon-btn dyn-close-btn">&times;</button>
      </div>
      <form id="dyn-folder-form" class="m-modal-body">
        <div class="m-form-group">
          <label for="df-name">Folder Name *</label>
          <input type="text" id="df-name" class="m-input" value="${escapeHtml(existing?.name || "")}" placeholder="e.g. Late Night Coding" required maxlength="120" />
        </div>
        <div class="m-form-group">
          <label for="df-desc">Description</label>
          <textarea id="df-desc" class="m-input" rows="2" maxlength="1500">${escapeHtml(existing?.description || "")}</textarea>
        </div>
        <div class="m-form-group">
          <label for="df-vis">Visibility & Sharing</label>
          <select id="df-vis" class="m-input">
            <option value="public" ${existing?.visibility === "public" ? "selected" : ""}>Public (Listed & Shareable)</option>
            <option value="unlisted" ${existing?.visibility === "unlisted" ? "selected" : ""}>Unlisted (Anyone with link only)</option>
            <option value="private" ${existing?.visibility === "private" ? "selected" : ""}>Private (Only you on your identity)</option>
          </select>
        </div>
        <div class="m-modal-footer" style="padding: 12px 0 0; border-top: none;">
          <button type="button" class="m-btn m-btn-ghost dyn-close-btn">Cancel</button>
          <button type="submit" class="m-btn m-btn-accent">${existing ? "Save Folder" : "Create Folder"}</button>
        </div>
      </form>
    `);

    document.getElementById("dyn-folder-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("df-name").value.trim();
      const description = document.getElementById("df-desc").value.trim();
      const visibility = document.getElementById("df-vis").value;
      if (!name) return;

      try {
        if (existing) {
          await MusicApi.updateFolder(existing.shareId, { name, description, visibility });
          this.playerUI.showToast("Folder updated.");
        } else {
          const res = await MusicApi.createFolder({ name, description, visibility });
          this.playerUI.showToast("Folder created!");
          this.loadUserProfile();
          this.closeDynamicModal();
          this.navigateMusicRoute(`/music/folder/${encodeURIComponent(res.folder.shareId)}`);
          return;
        }
        this.closeDynamicModal();
        if (onDone) onDone();
        else this.loadRouteData();
      } catch (err) {
        this.playerUI.showToast(err.message || "Failed saving folder.", true);
      }
    });
  }

  openPlaylistModal(existing = null, onDone = null) {
    this.openDynamicModal(`
      <div class="m-modal-header">
        <h3>${existing ? "Edit Playlist" : "Create Personal Playlist"}</h3>
        <button type="button" class="m-icon-btn dyn-close-btn">&times;</button>
      </div>
      <form id="dyn-pl-form" class="m-modal-body">
        <div class="m-form-group">
          <label for="dp-name">Playlist Name *</label>
          <input type="text" id="dp-name" class="m-input" value="${escapeHtml(existing?.name || "")}" placeholder="e.g. Weekend Mix" required maxlength="200" />
        </div>
        <div class="m-form-group">
          <label for="dp-desc">Description</label>
          <textarea id="dp-desc" class="m-input" rows="2" maxlength="2000">${escapeHtml(existing?.description || "")}</textarea>
        </div>
        <div class="m-form-group">
          <label for="dp-vis">Visibility</label>
          <select id="dp-vis" class="m-input">
            <option value="public" ${existing?.visibility === "public" ? "selected" : ""}>Public (Listed & Shareable)</option>
            <option value="unlisted" ${existing?.visibility === "unlisted" ? "selected" : ""}>Unlisted (Link only)</option>
            <option value="private" ${existing?.visibility === "private" ? "selected" : ""}>Private (Only you)</option>
          </select>
        </div>
        <div class="m-modal-footer" style="padding: 12px 0 0; border-top: none;">
          <button type="button" class="m-btn m-btn-ghost dyn-close-btn">Cancel</button>
          <button type="submit" class="m-btn m-btn-accent">${existing ? "Save Playlist" : "Create Playlist"}</button>
        </div>
      </form>
    `);

    document.getElementById("dyn-pl-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("dp-name").value.trim();
      const description = document.getElementById("dp-desc").value.trim();
      const visibility = document.getElementById("dp-vis").value;
      if (!name) return;

      try {
        if (existing) {
          await MusicApi.updateVisitorPlaylist(existing.shareId || existing._id, {
            name,
            description,
            visibility,
          });
          this.playerUI.showToast("Playlist updated.");
        } else {
          const res = await MusicApi.createVisitorPlaylist({ name, description, visibility });
          this.playerUI.showToast("Playlist created!");
          this.loadUserProfile();
          this.closeDynamicModal();
          this.navigateMusicRoute(`/music/playlist/${encodeURIComponent(res.playlist.shareId)}`);
          return;
        }
        this.closeDynamicModal();
        if (onDone) onDone();
        else this.loadRouteData();
      } catch (err) {
        this.playerUI.showToast(err.message || "Failed saving playlist.", true);
      }
    });
  }

  async openPickDestinationModal(type, songIds) {
    if (!songIds || songIds.length === 0) return;
    const isFolder = type === "folder";
    this.openDynamicModal(`
      <div class="m-modal-header">
        <h3>Add ${songIds.length} track(s) to ${isFolder ? "Folder" : "Playlist"}</h3>
        <button type="button" class="m-icon-btn dyn-close-btn">&times;</button>
      </div>
      <div class="m-modal-body" id="pick-dest-body">
        <p style="color: var(--m-text-muted);">Loading your ${isFolder ? "folders" : "playlists"}...</p>
      </div>
    `);

    try {
      const data = isFolder
        ? await MusicApi.getFolders("mine")
        : await MusicApi.getPlaylists("mine");
      const items = isFolder ? data.folders || [] : data.playlists || [];
      const body = document.getElementById("pick-dest-body");
      if (!body) return;

      body.innerHTML = `
        <form id="quick-create-dest-form" style="display: flex; gap: 8px; margin-bottom: 14px;">
          <input type="text" id="quick-dest-name" class="m-input" placeholder="+ Create new ${type}..." required />
          <button type="submit" class="m-btn m-btn-accent">Create & Add</button>
        </form>
        <div id="existing-dest-list" style="display: flex; flex-direction: column; gap: 6px;"></div>
      `;

      body.querySelector("#quick-create-dest-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = body.querySelector("#quick-dest-name").value.trim();
        if (!name) return;
        if (isFolder) {
          await MusicApi.createFolder({ name, songIds, visibility: "public" });
        } else {
          await MusicApi.createVisitorPlaylist({ name, songIds, visibility: "public" });
        }
        this.playerUI.showToast(`Created "${name}" with ${songIds.length} track(s).`);
        this.loadUserProfile();
        this.clearSelection();
        this.closeDynamicModal();
      });

      const listEl = body.querySelector("#existing-dest-list");
      if (items.length === 0) {
        listEl.innerHTML = `<p style="color: var(--m-text-muted); font-size: 0.85rem;">No personal ${type}s yet. Create one above!</p>`;
      } else {
        items.forEach((it) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "m-btn";
          btn.style.justifyContent = "space-between";
          btn.innerHTML = `<span>${isFolder ? "🗂" : "📂"} ${escapeHtml(it.name)}</span><small style="color: var(--m-text-muted);">${it.songCount || 0} tracks</small>`;
          btn.addEventListener("click", async () => {
            if (isFolder) {
              await MusicApi.updateFolderSongs(it.shareId, { action: "add", songIds });
            } else {
              await MusicApi.updateVisitorPlaylistSongs(it.shareId || it._id, { action: "add", songIds });
            }
            this.playerUI.showToast(`Added tracks to "${it.name}".`);
            this.clearSelection();
            this.closeDynamicModal();
          });
          listEl.appendChild(btn);
        });
      }
    } catch (err) {
      document.getElementById("pick-dest-body").innerHTML = `<p style="color: var(--m-danger);">${escapeHtml(err.message)}</p>`;
    }
  }

  async openAddSongsToCollectionModal({ type, item, onSaved }) {
    const existingIds = new Set((item.songs || []).map((s) => String(s._id || s.id)));
    this.openDynamicModal(`
      <div class="m-modal-header">
        <h3>Add Songs to "${escapeHtml(item.name)}"</h3>
        <button type="button" class="m-icon-btn dyn-close-btn">&times;</button>
      </div>
      <div class="m-modal-body">
        <input type="text" id="picker-song-filter" class="m-input" placeholder="Filter songs..." style="margin-bottom: 10px;" />
        <div id="picker-songs-list" style="max-height: 320px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px;">
          <p style="color: var(--m-text-muted);">Loading library tracks...</p>
        </div>
      </div>
      <div class="m-modal-footer">
        <button type="button" class="m-btn m-btn-ghost dyn-close-btn">Cancel</button>
        <button type="button" class="m-btn m-btn-accent" id="picker-confirm-add">Add Selected</button>
      </div>
    `);

    const data = await MusicApi.getSongs({ limit: 100 });
    const songs = data.songs || [];
    const listEl = document.getElementById("picker-songs-list");
    const chosen = new Set();

    const renderPicker = (term = "") => {
      const q = term.trim().toLowerCase();
      const filtered = songs.filter(
        (s) =>
          !existingIds.has(String(s._id || s.id)) &&
          (!q || (s.title || "").toLowerCase().includes(q) || (s.artist || "").toLowerCase().includes(q))
      );
      if (filtered.length === 0) {
        listEl.innerHTML = `<p style="color: var(--m-text-muted);">No additional tracks found.</p>`;
        return;
      }
      listEl.innerHTML = "";
      filtered.forEach((s) => {
        const sid = String(s._id || s.id);
        const label = document.createElement("label");
        label.className = "m-check-label";
        label.style.padding = "6px 8px";
        label.style.borderRadius = "8px";
        label.style.border = "1px solid var(--m-border)";
        label.innerHTML = `
          <input type="checkbox" ${chosen.has(sid) ? "checked" : ""} />
          <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
            ${escapeHtml(s.title)} <small style="color: var(--m-text-muted);">— ${escapeHtml(s.artist || "Unknown")}</small>
          </span>
        `;
        label.querySelector("input").addEventListener("change", (e) => {
          if (e.target.checked) chosen.add(sid);
          else chosen.delete(sid);
        });
        listEl.appendChild(label);
      });
    };

    renderPicker("");
    document.getElementById("picker-song-filter").addEventListener("input", (e) => renderPicker(e.target.value));
    document.getElementById("picker-confirm-add").addEventListener("click", async () => {
      if (chosen.size === 0) return this.closeDynamicModal();
      const ids = Array.from(chosen);
      if (type === "folder") {
        await MusicApi.updateFolderSongs(item.shareId, { action: "add", songIds: ids });
      } else {
        await MusicApi.updateVisitorPlaylistSongs(item.shareId || item._id, { action: "add", songIds: ids });
      }
      this.playerUI.showToast(`Added ${ids.length} track(s).`);
      this.closeDynamicModal();
      if (onSaved) onSaved();
    });
  }

  openIdentityModal() {
    const token = MusicApi.getListenerToken();
    const listener = this.playlists.listener || {};
    this.openDynamicModal(`
      <div class="m-modal-header">
        <h3>Persistent Listener Identity</h3>
        <button type="button" class="m-icon-btn dyn-close-btn">&times;</button>
      </div>
      <div class="m-modal-body">
        <p style="font-size: 0.86rem; color: var(--m-text-muted); margin-top: 0;">
          Your Folders, Favorites, Playlists, and History are persisted on the server under your cryptographic identity token without requiring login.
        </p>

        <form id="id-rename-form" class="m-form-group">
          <label for="id-display-name">Display Name (shown on public folders you create)</label>
          <div style="display: flex; gap: 8px;">
            <input type="text" id="id-display-name" class="m-input" value="${escapeHtml(listener.displayName || "Music Listener")}" maxlength="80" />
            <button type="submit" class="m-btn">Save</button>
          </div>
        </form>

        <div class="m-form-group">
          <label>Your Backup Sync Key (Keep Private!)</label>
          <div style="display: flex; gap: 8px;">
            <input type="password" id="id-sync-key-view" class="m-input" value="${escapeHtml(token)}" readonly />
            <button type="button" id="id-copy-key-btn" class="m-btn m-btn-accent">Copy Key</button>
          </div>
        </div>

        <form id="id-restore-form" class="m-form-group" style="padding-top: 12px; border-top: 1px solid var(--m-border); margin-bottom: 0;">
          <label for="id-restore-input">Restore Another Device's Sync Key</label>
          <div style="display: flex; gap: 8px;">
            <input type="text" id="id-restore-input" class="m-input" placeholder="Paste sync key here..." />
            <button type="submit" class="m-btn">Restore</button>
          </div>
        </form>
      </div>
    `);

    document.getElementById("id-rename-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("id-display-name").value.trim();
      if (!name) return;
      await MusicApi.updatePreferences({ displayName: name });
      this.playerUI.showToast("Display name updated.");
      await this.loadUserProfile();
    });

    document.getElementById("id-copy-key-btn").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(token);
        this.playerUI.showToast("Sync key copied! Keep it private.");
      } catch (_e) {
        prompt("Copy your Sync Key:", token);
      }
    });

    document.getElementById("id-restore-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const key = document.getElementById("id-restore-input").value.trim();
      if (!key) return;
      try {
        await MusicApi.restoreIdentity(key);
        this.playerUI.showToast("Identity restored across library!");
        this.closeDynamicModal();
        await this.loadUserProfile();
        this.loadRouteData();
      } catch (err) {
        this.playerUI.showToast(err.message || "Invalid sync key.", true);
      }
    });
  }
}

let appInstance = null;

export function initMusicApp() {
  if (typeof window !== "undefined") {
    window.initMusicApp = initMusicApp;
  }
  if (!appInstance) {
    appInstance = new MusicPlatformApp();
    window.musicPlatformApp = appInstance;
    appInstance.init();
  } else {
    appInstance._bindDOMListeners();
    appInstance.loadUserProfile();
    appInstance.handleUrlRoute(window.location.pathname, false);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initMusicApp();
});
