// Music API Client for Ruhban Abdullah Portfolio & Streaming Platform
// Connects to local dev backend or production API with Cloudflare R2 Multipart Streaming & Cryptographic Visitor Identity

const API_BASE_URL = (
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1" ||
  window.location.protocol === "file:" ||
  (window.location.port !== "" && window.location.port !== "80" && window.location.port !== "443")
)
  ? "http://localhost:4000"
  : "https://api.developerruhban.online";

const LISTENER_TOKEN_KEY = "portfolio_music_listener_token";
const ACCESS_TOKEN_KEY = "portfolio_music_access_token";
const BROWSER_ID_KEY = "portfolio_music_browser_id";

function getStoredListenerToken() {
  try {
    return localStorage.getItem(LISTENER_TOKEN_KEY) || "";
  } catch (_e) {
    return "";
  }
}

function saveListenerToken(token) {
  if (!token || typeof token !== "string") return;
  try {
    localStorage.setItem(LISTENER_TOKEN_KEY, token.trim());
  } catch (_e) {}
}

function getStoredAccessToken() {
  try {
    return localStorage.getItem(ACCESS_TOKEN_KEY) || "";
  } catch (_e) {
    return "";
  }
}

function saveAccessToken(token) {
  if (!token || typeof token !== "string") return;
  try {
    localStorage.setItem(ACCESS_TOKEN_KEY, token.trim());
  } catch (_e) {}
}

function clearAccessToken() {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
  } catch (_e) {}
}

function getOrCreateBrowserInstanceId() {
  try {
    let bid = localStorage.getItem(BROWSER_ID_KEY);
    if (!bid) {
      const rand =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
      bid = `br_${rand}`;
      localStorage.setItem(BROWSER_ID_KEY, bid);
    }
    return bid;
  } catch (_e) {
    return "";
  }
}

async function apiFetch(path, options = {}) {
  const url = path.startsWith("http") ? path : `${API_BASE_URL}${path}`;
  const headers = new Headers(options.headers || {});
  const listenerToken = getStoredListenerToken();
  if (listenerToken && !headers.has("X-Listener-Token")) {
    headers.set("X-Listener-Token", listenerToken);
  }
  const accessToken = getStoredAccessToken();
  if (accessToken && !headers.has("X-Music-Access-Token")) {
    headers.set("X-Music-Access-Token", accessToken);
  }
  const browserId = getOrCreateBrowserInstanceId();
  if (browserId && !headers.has("X-Music-Browser-Id")) {
    headers.set("X-Music-Browser-Id", browserId);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: "include",
  });

  const newToken = res.headers.get("X-New-Listener-Token");
  if (newToken) {
    saveListenerToken(newToken);
  }

  return res;
}

async function parseJsonOrThrow(res, fallbackMsg = "Request failed") {
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: `HTTP ${res.status}` }));
    if (
      res.status === 401 &&
      (err.code === "SESSION_EXPIRED" || err.code === "ADMIN_TERMINATED" || err.code === "ACCESS_REQUIRED")
    ) {
      clearAccessToken();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("music-access-revoked", { detail: err }));
      }
    }
    const error = new Error(err.message || fallbackMsg);
    error.status = res.status;
    error.code = err.code;
    error.data = err;
    throw error;
  }
  const data = await res.json();
  if (data && data.listenerToken) {
    saveListenerToken(data.listenerToken);
  }
  return data;
}

export const MusicApi = {
  baseUrl: API_BASE_URL,

  getListenerToken: getStoredListenerToken,
  setListenerToken: saveListenerToken,
  getAccessToken: getStoredAccessToken,
  setAccessToken: saveAccessToken,
  clearAccessToken,
  getBrowserInstanceId: getOrCreateBrowserInstanceId,

  getStreamUrl(songId, token = null) {
    if (!songId) return "";
    const url = new URL(`${API_BASE_URL}/api/music/stream/${encodeURIComponent(songId)}`);
    const accessToken = getStoredAccessToken();
    if (accessToken) {
      url.searchParams.set("access", accessToken);
    }
    if (token) {
      url.searchParams.set("token", token);
    }
    return url.toString();
  },

  getCoverUrl(songId) {
    if (!songId) return "";
    const url = new URL(`${API_BASE_URL}/api/music/cover/${encodeURIComponent(songId)}`);
    const accessToken = getStoredAccessToken();
    if (accessToken) {
      url.searchParams.set("access", accessToken);
    }
    return url.toString();
  },

  getDownloadAbsoluteUrl(relativeOrAbsPath) {
    if (!relativeOrAbsPath) return "";
    const abs =
      relativeOrAbsPath.startsWith("http://") || relativeOrAbsPath.startsWith("https://")
        ? relativeOrAbsPath
        : `${API_BASE_URL}${relativeOrAbsPath.startsWith("/") ? "" : "/"}${relativeOrAbsPath}`;
    const accessToken = getStoredAccessToken();
    if (accessToken && abs.startsWith(API_BASE_URL)) {
      const url = new URL(abs);
      if (!url.searchParams.has("access")) {
        url.searchParams.set("access", accessToken);
      }
      return url.toString();
    }
    return abs;
  },

  // =========================================================================
  // MUSIC PLATFORM ACCESS CONTROL
  // =========================================================================

  async getMusicAccessStatus() {
    const res = await apiFetch("/api/music/access/status");
    const data = await parseJsonOrThrow(res, "Failed to verify access status");
    if (data.accessToken) saveAccessToken(data.accessToken);
    return data;
  },

  async verifyMusicAccessCode(code) {
    const browserInstanceId = getOrCreateBrowserInstanceId();
    const res = await apiFetch("/api/music/access/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, browserInstanceId }),
    });
    const data = await parseJsonOrThrow(res, "Access verification failed");
    if (data.accessToken) saveAccessToken(data.accessToken);
    return data;
  },

  async heartbeatMusicAccess() {
    const res = await apiFetch("/api/music/access/heartbeat", {
      method: "POST",
    });
    return parseJsonOrThrow(res, "Access heartbeat failed");
  },

  async releaseMusicAccess() {
    const res = await apiFetch("/api/music/access/release", {
      method: "POST",
    });
    clearAccessToken();
    return res.ok;
  },

  // =========================================================================
  // IDENTITY & PERSONALIZATION
  // =========================================================================

  async ensureSession(displayName = "") {
    const res = await apiFetch("/api/music/identity/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(displayName ? { displayName } : {}),
    });
    return parseJsonOrThrow(res, "Failed to initialize session");
  },

  async restoreIdentity(syncKey) {
    const res = await apiFetch("/api/music/identity/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ syncKey }),
    });
    const data = await parseJsonOrThrow(res, "Invalid sync key");
    if (data.listenerToken) saveListenerToken(data.listenerToken);
    return data;
  },

  async getMe() {
    const res = await apiFetch("/api/music/identity/me");
    return parseJsonOrThrow(res, "Failed to load user profile");
  },

  async updatePreferences(prefs) {
    const res = await apiFetch("/api/music/identity/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(prefs),
    });
    return parseJsonOrThrow(res, "Failed to save preferences");
  },

  async syncQueue({ songIds, currentIndex, currentTime }) {
    try {
      await apiFetch("/api/music/identity/queue", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songIds, currentIndex, currentTime }),
      });
    } catch (_e) {}
  },

  // =========================================================================
  // PUBLIC LIBRARY, SEARCH, FILTER, ARTISTS & ALBUMS
  // =========================================================================

  async getSongs(params = {}) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== "") {
        qs.append(k, String(v));
      }
    });
    const res = await apiFetch(`/api/music/songs${qs.toString() ? `?${qs.toString()}` : ""}`);
    return parseJsonOrThrow(res, "Failed to load songs");
  },

  async getSong(songId, token = null) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await apiFetch(`/api/music/songs/${encodeURIComponent(songId)}`, { headers });
    return parseJsonOrThrow(res, "Failed to load song");
  },

  async getGenres() {
    const res = await apiFetch("/api/music/genres");
    if (!res.ok) return { genres: [] };
    return res.json();
  },

  async getArtists() {
    const res = await apiFetch("/api/music/artists");
    return parseJsonOrThrow(res, "Failed to load artists");
  },

  async getAlbums() {
    const res = await apiFetch("/api/music/albums");
    return parseJsonOrThrow(res, "Failed to load albums");
  },

  async getHighlights() {
    const res = await apiFetch("/api/music/stats/highlights");
    return parseJsonOrThrow(res, "Failed to load highlights");
  },

  // =========================================================================
  // FAVORITES / UNIQUE LIKES
  // =========================================================================

  async getFavorites() {
    const res = await apiFetch("/api/music/favorites");
    return parseJsonOrThrow(res, "Failed to load liked songs");
  },

  async likeSong(songId) {
    const res = await apiFetch(`/api/music/favorites/${encodeURIComponent(songId)}`, {
      method: "POST",
    });
    return parseJsonOrThrow(res, "Failed to like song");
  },

  async unlikeSong(songId) {
    const res = await apiFetch(`/api/music/favorites/${encodeURIComponent(songId)}`, {
      method: "DELETE",
    });
    return parseJsonOrThrow(res, "Failed to remove favorite");
  },

  async bulkFavorites(songIds, action = "add") {
    const res = await apiFetch("/api/music/favorites/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ songIds, action }),
    });
    return parseJsonOrThrow(res, "Failed to update favorites");
  },

  // =========================================================================
  // PERSONALIZED FOLDERS & PLAYLISTS
  // =========================================================================

  async getFolders(scope = "all") {
    const res = await apiFetch(`/api/music/folders?scope=${encodeURIComponent(scope)}`);
    return parseJsonOrThrow(res, "Failed to load folders");
  },

  async getFolder(identifier) {
    const res = await apiFetch(`/api/music/folders/${encodeURIComponent(identifier)}`);
    return parseJsonOrThrow(res, "Failed to load folder");
  },

  async createFolder(folderData) {
    const res = await apiFetch("/api/music/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(folderData),
    });
    return parseJsonOrThrow(res, "Failed to create folder");
  },

  async updateFolder(identifier, updates) {
    const res = await apiFetch(`/api/music/folders/${encodeURIComponent(identifier)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    return parseJsonOrThrow(res, "Failed to update folder");
  },

  async updateFolderSongs(identifier, { action = "add", songIds = [] }) {
    const res = await apiFetch(`/api/music/folders/${encodeURIComponent(identifier)}/songs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, songIds }),
    });
    return parseJsonOrThrow(res, "Failed to update folder tracks");
  },

  async recordFolderPlay(identifier) {
    try {
      await apiFetch(`/api/music/folders/${encodeURIComponent(identifier)}/play`, {
        method: "POST",
      });
    } catch (_e) {}
  },

  async deleteFolder(identifier) {
    const res = await apiFetch(`/api/music/folders/${encodeURIComponent(identifier)}`, {
      method: "DELETE",
    });
    return parseJsonOrThrow(res, "Failed to delete folder");
  },

  async getPlaylists(scope = "all") {
    const res = await apiFetch(`/api/music/playlists?scope=${encodeURIComponent(scope)}`);
    return parseJsonOrThrow(res, "Failed to load playlists");
  },

  async getPlaylist(identifier) {
    const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(identifier)}`);
    return parseJsonOrThrow(res, "Failed to load playlist");
  },

  async createVisitorPlaylist(playlistData) {
    const res = await apiFetch("/api/music/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(playlistData),
    });
    return parseJsonOrThrow(res, "Failed to create playlist");
  },

  async updateVisitorPlaylist(identifier, updates) {
    const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(identifier)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    return parseJsonOrThrow(res, "Failed to update playlist");
  },

  async updateVisitorPlaylistSongs(identifier, { action = "add", songIds = [] }) {
    const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(identifier)}/songs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, songIds }),
    });
    return parseJsonOrThrow(res, "Failed to update playlist songs");
  },

  async recordPlaylistPlay(identifier) {
    try {
      await apiFetch(`/api/music/playlists/${encodeURIComponent(identifier)}/play`, {
        method: "POST",
      });
    } catch (_e) {}
  },

  async deleteVisitorPlaylist(identifier) {
    const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(identifier)}`, {
      method: "DELETE",
    });
    return parseJsonOrThrow(res, "Failed to delete playlist");
  },

  // =========================================================================
  // DOWNLOADS (SINGLE & SERVER STREAMING ZIP)
  // =========================================================================

  async prepareSingleDownload(songId) {
    const res = await apiFetch(`/api/music/downloads/single/${encodeURIComponent(songId)}/prepare`, {
      method: "POST",
    });
    return parseJsonOrThrow(res, "Download not permitted or failed");
  },

  async prepareBulkDownload(songIds, archiveName = "music-selection") {
    const res = await apiFetch("/api/music/downloads/bulk/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ songIds, archiveName }),
    });
    return parseJsonOrThrow(res, "Bulk download failed");
  },

  // =========================================================================
  // ANALYTICS SESSIONS & PUBLIC SONG REQUESTS
  // =========================================================================

  async startPlaySession({ songId, clientSessionKey, playbackRate = 1.0 }) {
    const res = await apiFetch("/api/music/analytics/session/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ songId, clientSessionKey, playbackRate }),
    });
    return res.json().catch(() => ({}));
  },

  async sendPlayHeartbeat({ clientSessionKey, deltaSeconds, playbackRate, seq }) {
    const res = await apiFetch("/api/music/analytics/session/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientSessionKey, deltaSeconds, playbackRate, seq }),
      keepalive: true,
    });
    return res.json().catch(() => ({}));
  },

  async recordPlay(songId) {
    try {
      await apiFetch(`/api/music/songs/${encodeURIComponent(songId)}/play`, {
        method: "POST",
      });
    } catch (_e) {}
  },

  async submitSongRequest(payload) {
    const res = await apiFetch("/api/music/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow(res, "Failed to submit song request");
  },

  async getSongRequests(params = {}) {
    const qs = new URLSearchParams(params);
    const res = await apiFetch(`/api/music/requests${qs.toString() ? `?${qs.toString()}` : ""}`);
    return parseJsonOrThrow(res, "Failed to load song requests");
  },

  async upvoteSongRequest(requestId) {
    const res = await apiFetch(`/api/music/requests/${encodeURIComponent(requestId)}/upvote`, {
      method: "POST",
    });
    return parseJsonOrThrow(res, "Failed to upvote request");
  },

  // =========================================================================
  // ADMIN API & DIRECT R2 MULTIPART STREAMING
  // =========================================================================

  async getAdminOverview(token) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load overview");
  },

  async getAdminSongs(token, params = {}) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== "") qs.append(k, String(v));
    });
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/songs${qs.toString() ? `?${qs.toString()}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return parseJsonOrThrow(res, "Failed to load admin songs");
  },

  async initUpload(token, { filename, fileSize, mimeType, isCover = false }) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/upload/init`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ filename, fileSize, mimeType, isCover }),
    });
    return parseJsonOrThrow(res, "Failed to initiate R2 upload");
  },

  uploadChunk({ url, blob, contentType = "application/octet-stream", token, onProgress, abortSignal }) {
    return new Promise((resolve, reject) => {
      if (!url) return reject(new Error("Upload URL is required."));

      const targetUrl =
        url.startsWith("http://") || url.startsWith("https://")
          ? url
          : `${this.baseUrl}${url.startsWith("/") ? "" : "/"}${url}`;

      const xhr = new XMLHttpRequest();
      xhr.open("PUT", targetUrl);

      const isBackendApi = targetUrl.includes("/api/admin/") || targetUrl.startsWith(this.baseUrl);
      if (isBackendApi && token) {
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      }

      if (contentType && !targetUrl.includes("r2.cloudflarestorage.com")) {
        xhr.setRequestHeader("Content-Type", contentType);
      }

      if (abortSignal) {
        abortSignal.addEventListener("abort", () => {
          xhr.abort();
          reject(new DOMException("Upload aborted by user", "AbortError"));
        });
      }

      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) onProgress(evt.loaded, evt.total);
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let etag = xhr.getResponseHeader("ETag") || xhr.getResponseHeader("etag");
          if (!etag) {
            try {
              const parsed = JSON.parse(xhr.responseText);
              etag = parsed.ETag || parsed.etag;
            } catch (_e) {}
          }
          resolve({ etag, status: xhr.status });
        } else {
          let errMsg = `Chunk upload failed with status ${xhr.status}`;
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (parsed.message) errMsg += `: ${parsed.message}`;
          } catch (_e) {}
          reject(new Error(errMsg));
        }
      };

      xhr.onerror = () => {
        reject(new Error(`Network error during chunk upload to ${targetUrl.slice(0, 80)}...`));
      };

      xhr.send(blob);
    });
  },

  async completeUpload(token, completeData) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/upload/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(completeData),
    });
    return parseJsonOrThrow(res, "Failed to complete R2 upload");
  },

  async abortUpload(token, { uploadId, storageKey }) {
    try {
      await fetch(`${API_BASE_URL}/api/admin/music/upload/abort`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ uploadId, storageKey }),
      });
    } catch (_e) {}
  },

  async updateSong(token, songId, updateData) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/songs/${encodeURIComponent(songId)}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(updateData),
    });
    return parseJsonOrThrow(res, "Failed to update song");
  },

  async deleteSong(token, songId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/songs/${encodeURIComponent(songId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to delete song");
  },

  async getAdminPlaylists(token) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/playlists`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load playlists");
  },

  async createPlaylist(token, playlistData) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/playlists`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(playlistData),
    });
    return parseJsonOrThrow(res, "Failed to create playlist");
  },

  async updatePlaylist(token, playlistId, updateData) {
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/playlists/${encodeURIComponent(playlistId)}`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updateData),
      }
    );
    return parseJsonOrThrow(res, "Failed to update playlist");
  },

  async deletePlaylist(token, playlistId) {
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/playlists/${encodeURIComponent(playlistId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return parseJsonOrThrow(res, "Failed to delete playlist");
  },

  async getStorageStats(token) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/storage`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load storage statistics");
  },

  async cleanupStorage(token) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/storage/cleanup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to cleanup storage");
  },

  async getAdminAnalyticsOverview(token, params = {}) {
    const qs = new URLSearchParams(params);
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/analytics/overview${qs.toString() ? `?${qs.toString()}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return parseJsonOrThrow(res, "Failed to load music analytics");
  },

  async getAdminSongAnalytics(token, songId, params = {}) {
    const qs = new URLSearchParams(params);
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/analytics/songs/${encodeURIComponent(songId)}${qs.toString() ? `?${qs.toString()}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return parseJsonOrThrow(res, "Failed to load song analytics");
  },

  async getAdminRequests(token, params = {}) {
    const qs = new URLSearchParams(params);
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/requests${qs.toString() ? `?${qs.toString()}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return parseJsonOrThrow(res, "Failed to load song requests");
  },

  async updateAdminRequest(token, reqId, updates) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/requests/${encodeURIComponent(reqId)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(updates),
    });
    return parseJsonOrThrow(res, "Failed to update request");
  },

  async deleteAdminRequest(token, reqId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/requests/${encodeURIComponent(reqId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to delete request");
  },

  // =========================================================================
  // ADMIN URL AUDIO IMPORTER & REAL-TIME SSE PROGRESS
  // =========================================================================

  async getImportCapabilities(token, workerUrl = "") {
    const qs = workerUrl ? `?workerUrl=${encodeURIComponent(workerUrl)}` : "";
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/capabilities${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load importer capabilities");
  },

  async probeImportUrls(token, urls) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/probe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ urls }),
    });
    return parseJsonOrThrow(res, "Failed to validate URLs");
  },

  async startImportBatch(token, payload) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/batches`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow(res, "Failed to start URL import batch");
  },

  async listImportBatches(token, limit = 8) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/batches?limit=${encodeURIComponent(limit)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load import history");
  },

  async getImportBatch(token, batchId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/batches/${encodeURIComponent(batchId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to fetch batch status");
  },

  async subscribeImportBatchEvents(token, batchId, { onEvent, onClose, onError, signal } = {}) {
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/admin/music/imports/batches/${encodeURIComponent(batchId)}/events`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "text/event-stream",
          },
          signal,
        }
      );

      if (!res.ok || !res.body) {
        throw new Error(`SSE stream failed with HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";

        for (const frame of frames) {
          let eventName = "message";
          const dataLines = [];
          for (const rawLine of frame.split(/\r?\n/)) {
            if (!rawLine || rawLine.startsWith(":")) continue;
            if (rawLine.startsWith("event:")) {
              eventName = rawLine.slice(6).trim();
            } else if (rawLine.startsWith("data:")) {
              dataLines.push(rawLine.slice(5).trim());
            }
          }
          if (dataLines.length > 0 && onEvent) {
            try {
              onEvent(eventName, JSON.parse(dataLines.join("\n")));
            } catch (_parseErr) {}
          }
        }
      }

      if (onClose) onClose();
    } catch (err) {
      if (err?.name !== "AbortError" && onError) {
        onError(err);
      }
    }
  },

  async cancelImportBatch(token, batchId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/batches/${encodeURIComponent(batchId)}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to cancel remaining batch jobs");
  },

  async resumeImportBatch(token, batchId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/batches/${encodeURIComponent(batchId)}/resume`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to resume batch");
  },

  async cancelImportJob(token, jobId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to cancel job");
  },

  async retryImportJob(token, jobId) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/jobs/${encodeURIComponent(jobId)}/retry`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to retry job");
  },

  async updateImportJob(token, jobId, updates) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/imports/jobs/${encodeURIComponent(jobId)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(updates),
    });
    return parseJsonOrThrow(res, "Failed to update import job metadata");
  },

  async getAdminMusicSettings(token) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load admin settings");
  },

  async updateAdminMusicSettings(token, settings) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/settings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(settings),
    });
    return parseJsonOrThrow(res, "Failed to save admin settings");
  },

  async getAdminAccessSessions(token) {
    const res = await fetch(`${API_BASE_URL}/api/admin/music/access/sessions`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseJsonOrThrow(res, "Failed to load active listener sessions");
  },

  async extendAdminAccessSession(token, sessionId, additionalMinutes = 15) {
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/access/sessions/${encodeURIComponent(sessionId)}/extend`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ additionalMinutes }),
      }
    );
    return parseJsonOrThrow(res, "Failed to extend listener session");
  },

  async terminateAdminAccessSession(token, sessionId) {
    const res = await fetch(
      `${API_BASE_URL}/api/admin/music/access/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return parseJsonOrThrow(res, "Failed to terminate listener session");
  },
};

if (typeof window !== "undefined") {
  window.MusicApi = MusicApi;
}
