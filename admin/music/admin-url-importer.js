// Admin URL Audio Importer UI Controller
import { MusicApi } from "/js/music/music-api.js";

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function fmtSize(bytes) {
  if (!bytes || bytes <= 0) return "Unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtSpeed(bps) {
  if (!bps || bps <= 0) return "";
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function fmtDuration(sec) {
  if (!sec || sec <= 0) return "";
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? "0" : ""}${r}`;
}

export class AdminUrlImporterController {
  constructor({ getToken, onSongImported, onWorkerSaved }) {
    this.getToken = getToken;
    this.onSongImported = onSongImported;
    this.onWorkerSaved = onWorkerSaved;
    this.stagedItems = [];
    this.activeBatchId = null;
    this.activeBatchSnapshot = null;
    this.recentBatches = [];
    this.sseAbortController = null;
    this.workerReady = false;
    this.initialized = false;
  }

  getSavedWorkerUrl() {
    try {
      return (localStorage.getItem("portfolio_music_worker_url") || "").trim();
    } catch (_e) {
      return "";
    }
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;

    const workerInput = document.getElementById("imp-worker-url");
    if (workerInput && !workerInput.value) {
      workerInput.value = this.getSavedWorkerUrl();
    }

    document.getElementById("imp-save-worker-btn")?.addEventListener("click", async () => {
      const val = (document.getElementById("imp-worker-url")?.value || "").trim().replace(/\/+$/, "");
      const token = this.getToken();
      if (!token) return;
      this._setProbeStatus("Saving YouTube Python Worker URL...", false);
      try {
        const res = await MusicApi.updateAdminMusicSettings(token, { youtubeWorkerUrl: val });
        try {
          if (res.settings?.youtubeWorkerUrl) {
            localStorage.setItem("portfolio_music_worker_url", res.settings.youtubeWorkerUrl);
          } else {
            localStorage.removeItem("portfolio_music_worker_url");
          }
        } catch (_e) {}
        if (this.onWorkerSaved) this.onWorkerSaved();
        await this.loadCapabilities(token);
        if (res.workerHealth?.connected) {
          this._setProbeStatus(`Saved Worker URL (${res.workerHealth.url}) & connected!`, false);
        } else if (!val) {
          this._setProbeStatus("Cleared saved Worker URL.", false);
        }
      } catch (err) {
        this._setProbeStatus(err.message || "Failed saving Worker URL.", true);
      }
    });

    document.getElementById("import-add-urls-btn")?.addEventListener("click", () => this.handleAddUrls());
    document.getElementById("import-clear-all-btn")?.addEventListener("click", () => this.clearStagedUrls());
    document.getElementById("import-revalidate-btn")?.addEventListener("click", () => this.revalidateStaged());
    document.getElementById("import-start-all-btn")?.addEventListener("click", () => this.startImportAll());

    document.getElementById("import-cancel-batch-btn")?.addEventListener("click", () => this.cancelActiveBatch());
    document.getElementById("import-resume-batch-btn")?.addEventListener("click", () => this.resumeActiveBatch());
    document.getElementById("import-batch-history-select")?.addEventListener("change", (e) => {
      const id = e.target.value;
      if (id) this.openBatchMonitor(id);
    });
    document.getElementById("imp-confirm-youtube-rights")?.addEventListener("change", (e) => {
      const checked = e.target.checked;
      this.stagedItems.forEach((item) => {
        if (item.requiresRightsConfirmation) item.rightsConfirmed = checked;
      });
      this.renderStagedList();
    });
  }

  async onTabShown() {
    this.init();
    const token = this.getToken();
    if (!token) return;

    try {
      const { settings } = await MusicApi.getAdminMusicSettings(token);
      if (settings) {
        const wInp = document.getElementById("imp-worker-url");
        if (wInp && settings.youtubeWorkerUrl && !wInp.value) {
          wInp.value = settings.youtubeWorkerUrl;
        }
      }
    } catch (_e) {}

    await Promise.all([this.loadCapabilities(token), this.loadRecentBatches(token)]);
  }

  async loadCapabilities(token) {
    const badgesEl = document.getElementById("import-capabilities-badges");
    if (!badgesEl) return;
    const workerOverride = (document.getElementById("imp-worker-url")?.value || this.getSavedWorkerUrl()).trim();
    try {
      const caps = await MusicApi.getImportCapabilities(token, workerOverride);
      this.workerReady = Boolean(caps.youtubeAdapterConfigured);
      if (caps.youtubeWorker?.connected && !workerOverride && document.getElementById("imp-worker-url")) {
        document.getElementById("imp-worker-url").placeholder = `Connected automatically (${caps.youtubeWorker.url})`;
      }
      badgesEl.innerHTML = `
        <span class="imp-cap-pill ${caps.ffmpegAvailable ? "ok" : "warn"}">
          ${caps.ffmpegAvailable ? "FFmpeg Ready" : "FFmpeg Unavailable"}
        </span>
        <span class="imp-cap-pill ${caps.ffprobeAvailable ? "ok" : "warn"}">
          ${caps.ffprobeAvailable ? "FFprobe Ready" : "FFprobe Unavailable"}
        </span>
        <span class="imp-cap-pill ${caps.youtubeAdapterConfigured ? "ok" : "warn"}" title="${escapeHtml(caps.youtubeEngine || "")}">
          ${caps.youtubeAdapterConfigured ? escapeHtml(caps.youtubeEngine || "YouTube Worker Ready") : "YouTube: Connect Worker URL"}
        </span>
        <span class="imp-cap-pill">Max ${Math.round((caps.maxFileSizeBytes || 0) / (1024 * 1024))} MB</span>
      `;
      if (caps.youtubeWorker && !caps.youtubeWorker.connected && caps.youtubeWorker.error && workerOverride) {
        this._setProbeStatus(`Worker health check notice (${caps.youtubeWorker.url}): ${caps.youtubeWorker.error}`, true);
      } else if (caps.youtubeWorker?.connected && workerOverride) {
        this._setProbeStatus("", false);
      }
      this.renderStagedList();
    } catch (err) {
      badgesEl.innerHTML = `<span class="imp-cap-pill warn">Capabilities check failed</span>`;
      if (workerOverride) this._setProbeStatus(err.message || "Failed checking Worker URL.", true);
    }
  }

  async loadRecentBatches(token) {
    try {
      const data = await MusicApi.listImportBatches(token, 10);
      this.recentBatches = data.batches || [];
      this._renderBatchSelector();

      if (!this.activeBatchId && this.recentBatches.length > 0) {
        // Auto-open most recent active or recoverable batch
        const candidate =
          this.recentBatches.find((b) => b.counts.active > 0 || b.recoverableCount > 0) ||
          this.recentBatches[0];
        if (candidate) {
          await this.openBatchMonitor(candidate.batchId);
        }
      }
    } catch (_err) {}
  }

  _renderBatchSelector() {
    const sel = document.getElementById("import-batch-history-select");
    if (!sel) return;
    sel.innerHTML = "";
    if (this.recentBatches.length === 0) {
      sel.style.display = "none";
      return;
    }
    sel.style.display = "inline-block";
    this.recentBatches.forEach((b) => {
      const opt = document.createElement("option");
      opt.value = b.batchId;
      const dateStr = b.createdAt ? new Date(b.createdAt).toLocaleString() : b.batchId;
      opt.textContent = `${dateStr} (${b.counts.completed}/${b.counts.total} done)`;
      if (b.batchId === this.activeBatchId) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  _setProbeStatus(msg = "", isError = false) {
    const box = document.getElementById("import-probe-status");
    if (!box) return;
    if (!msg) {
      box.style.display = "none";
      box.textContent = "";
      return;
    }
    box.style.display = "block";
    box.className = isError ? "status-box status-error" : "status-box";
    box.textContent = msg;
  }

  _clientSyntaxCheck(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        return { ok: false, reason: `Unsupported protocol ${u.protocol}` };
      }
      if (u.username || u.password) {
        return { ok: false, reason: "Embedded credentials are not allowed." };
      }
      return { ok: true };
    } catch (_e) {
      return { ok: false, reason: "Malformed URL syntax." };
    }
  }

  async handleAddUrls() {
    const textarea = document.getElementById("import-urls-textarea");
    if (!textarea) return;

    const lines = textarea.value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      this._setProbeStatus("Paste at least one HTTP/HTTPS audio URL (one per line).", true);
      return;
    }

    const defaultGenre = "General";
    const defaultVisibility = document.getElementById("imp-default-visibility")?.value || "public";
    const defaultAllowDl = document.getElementById("imp-default-allow-dl")?.checked !== false;
    const defaultRights = document.getElementById("imp-confirm-youtube-rights")?.checked === true;

    const existingSet = new Set(this.stagedItems.map((i) => i.rawUrl));
    const newlyAdded = [];

    for (const rawUrl of lines) {
      if (existingSet.has(rawUrl)) continue;
      existingSet.add(rawUrl);

      const syntax = this._clientSyntaxCheck(rawUrl);
      const item = {
        localId: Math.random().toString(36).slice(2, 10),
        rawUrl,
        cleanUrl: rawUrl,
        canonicalSourceId: "",
        sourceType: "url_import",
        probing: syntax.ok,
        valid: syntax.ok,
        errorCode: syntax.ok ? "" : "INVALID_URL",
        errorMessage: syntax.ok ? "" : syntax.reason,
        duplicateSong: null,
        requiresRightsConfirmation: false,
        rightsConfirmed: defaultRights,
        detectedFormat: "",
        detectedDuration: 0,
        detectedFileSize: 0,
        metadata: {
          title: "",
          artist: "Unknown Artist",
          album: "",
          genre: defaultGenre,
          tags: "",
          visibility: defaultVisibility,
          allowDownload: defaultAllowDl,
          artworkUrl: "",
        },
      };
      this.stagedItems.push(item);
      if (syntax.ok) newlyAdded.push(item);
    }

    textarea.value = "";
    this.renderStagedList();

    if (newlyAdded.length > 0) {
      await this._probeItems(newlyAdded);
    }
  }

  async revalidateStaged() {
    const items = this.stagedItems.filter((i) => this._clientSyntaxCheck(i.rawUrl).ok);
    if (items.length === 0) return;
    items.forEach((i) => {
      i.probing = true;
      i.errorMessage = "";
    });
    this.renderStagedList();
    await this._probeItems(items);
  }

  async _probeItems(itemsToProbe) {
    const token = this.getToken();
    if (!token || itemsToProbe.length === 0) return;

    const defaultVisibility = document.getElementById("imp-default-visibility")?.value || "public";
    const defaultAllowDl = document.getElementById("imp-default-allow-dl")?.checked !== false;
    const defaultRights = document.getElementById("imp-confirm-youtube-rights")?.checked === true;

    this._setProbeStatus(`Validating ${itemsToProbe.length} URL(s) & extracting metadata...`, false);
    try {
      const { results } = await MusicApi.probeImportUrls(
        token,
        itemsToProbe.map((i) => i.rawUrl)
      );

      const listResults = Array.isArray(results) ? results : [];
      if (listResults.length === itemsToProbe.length) {
        listResults.forEach((res, idx) => {
          const item = itemsToProbe[idx];
          if (!item) return;
          this._applyProbeResultToItem(item, res);
        });
      } else {
        // Expanded playlist / channel URL produced multiple items
        const placeholderIds = new Set(itemsToProbe.map((i) => i.localId));
        this.stagedItems = this.stagedItems.filter((i) => !placeholderIds.has(i.localId));
        const existingCanonical = new Set(
          this.stagedItems.map((i) => i.canonicalSourceId).filter(Boolean)
        );
        for (const res of listResults) {
          if (res.canonicalSourceId && existingCanonical.has(res.canonicalSourceId)) continue;
          if (res.canonicalSourceId) existingCanonical.add(res.canonicalSourceId);

          const item = {
            localId: Math.random().toString(36).slice(2, 10),
            rawUrl: res.cleanUrl || res.inputUrl,
            cleanUrl: res.cleanUrl || res.inputUrl,
            canonicalSourceId: res.canonicalSourceId || "",
            sourceType: res.sourceType || "url_import",
            probing: false,
            valid: false,
            errorCode: "",
            errorMessage: "",
            duplicateSong: null,
            requiresRightsConfirmation: false,
            rightsConfirmed: defaultRights,
            detectedFormat: "",
            detectedDuration: 0,
            detectedFileSize: 0,
            metadata: {
              title: "",
              artist: "Unknown Artist",
              album: "",
              genre: "General",
              tags: "",
              visibility: defaultVisibility,
              allowDownload: defaultAllowDl,
              artworkUrl: "",
            },
          };
          this._applyProbeResultToItem(item, res);
          this.stagedItems.push(item);
        }
      }

      this._setProbeStatus("", false);
    } catch (err) {
      itemsToProbe.forEach((i) => {
        i.probing = false;
      });
      this._setProbeStatus(err.message || "Validation probe failed.", true);
    }

    this.renderStagedList();
  }

  _applyProbeResultToItem(item, res) {
    item.probing = false;
    item.cleanUrl = res.cleanUrl || item.rawUrl;
    item.canonicalSourceId = res.canonicalSourceId || "";
    item.sourceType = res.sourceType || "url_import";
    item.valid = Boolean(res.valid);
    item.errorCode = res.errorCode || "";
    item.errorMessage = res.errorMessage || "";
    item.duplicateSong = res.duplicateSong || null;
    item.requiresRightsConfirmation = Boolean(res.requiresRightsConfirmation);
    item.youtubeAdapterConfigured = Boolean(res.youtubeAdapterConfigured || this.workerReady);

    if (res.metadata) {
      item.detectedFormat = res.metadata.format || "";
      item.detectedDuration = res.metadata.duration || 0;
      item.detectedFileSize = res.metadata.fileSize || 0;
      if ((!item.metadata.title || item.metadata.title === "watch") && res.metadata.title) {
        item.metadata.title = res.metadata.title;
      }
      if (item.metadata.artist === "Unknown Artist" && res.metadata.artist) item.metadata.artist = res.metadata.artist;
      if (!item.metadata.album && res.metadata.album) item.metadata.album = res.metadata.album;
      if (item.metadata.genre === "General" && res.metadata.genre) item.metadata.genre = res.metadata.genre;
      if (!item.metadata.tags && res.metadata.tags) item.metadata.tags = res.metadata.tags;
      if (!item.metadata.artworkUrl && res.metadata.artworkUrl) item.metadata.artworkUrl = res.metadata.artworkUrl;
    }

    if (item.duplicateSong) {
      item.valid = false;
      item.errorCode = "DUPLICATE_SONG";
      item.errorMessage = `Already in library: "${item.duplicateSong.title}" by ${item.duplicateSong.artist}`;
    }
  }

  clearStagedUrls() {
    this.stagedItems = [];
    this._setProbeStatus("", false);
    this.renderStagedList();
  }

  renderStagedList() {
    const section = document.getElementById("import-staging-section");
    const listEl = document.getElementById("import-staged-list");
    const countEl = document.getElementById("import-staged-count");
    const startBtn = document.getElementById("import-start-all-btn");

    if (!section || !listEl) return;

    if (this.stagedItems.length === 0) {
      section.style.display = "none";
      return;
    }

    section.style.display = "block";
    if (countEl) countEl.textContent = String(this.stagedItems.length);

    const readyCount = this.stagedItems.filter(
      (i) => i.valid && !i.probing && (!i.requiresRightsConfirmation || i.rightsConfirmed)
    ).length;
    if (startBtn) {
      startBtn.disabled = readyCount === 0;
      startBtn.textContent = readyCount > 0 ? `▶ Import All Valid (${readyCount})` : "▶ Import All Valid";
    }

    listEl.innerHTML = "";
    this.stagedItems.forEach((item) => {
      const card = document.createElement("div");
      card.className = `imp-job-card ${!item.valid && !item.probing ? "invalid" : ""}`;

      let badgeHtml = `<span class="imp-stage-badge imp-stage-queued">Ready</span>`;
      if (item.probing) {
        badgeHtml = `<span class="imp-stage-badge imp-stage-active">Validating...</span>`;
      } else if (!item.valid) {
        badgeHtml = `<span class="imp-stage-badge imp-stage-failed">${escapeHtml(item.errorCode || "Invalid")}</span>`;
      } else if (item.requiresRightsConfirmation && !item.rightsConfirmed) {
        badgeHtml = `<span class="imp-stage-badge imp-stage-cancelled">Rights Check Required</span>`;
      }

      const techBits = [
        item.sourceType === "youtube_authorized" ? "YouTube" : "Direct Audio",
        item.detectedFormat ? item.detectedFormat.toUpperCase() : "",
        item.detectedFileSize ? fmtSize(item.detectedFileSize) : "",
        item.detectedDuration ? fmtDuration(item.detectedDuration) : "",
      ]
        .filter(Boolean)
        .join(" • ");

      card.innerHTML = `
        <div class="imp-job-top">
          <div style="flex: 1; min-width: 0;">
            <div style="font-weight: 600; font-size: 0.92rem; margin-bottom: 2px;">${escapeHtml(item.metadata.title || item.cleanUrl)}</div>
            <div class="imp-job-url">${escapeHtml(item.cleanUrl)}</div>
            ${techBits ? `<div class="meta" style="font-size: 0.76rem; margin-top: 3px;">${escapeHtml(techBits)}</div>` : ""}
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            ${badgeHtml}
            <button type="button" class="btn-secondary btn-remove-staged" style="padding: 3px 9px; font-size: 0.78rem;">Remove</button>
          </div>
        </div>

        ${
          !item.valid && item.errorMessage
            ? `<div class="imp-error-msg">${escapeHtml(item.errorMessage)}</div>`
            : ""
        }

        ${
          item.requiresRightsConfirmation
            ? `
          <div class="imp-rights-box">
            <label style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer; margin: 0;">
              <input type="checkbox" class="imp-rights-chk" ${item.rightsConfirmed ? "checked" : ""} />
              <span>
                <strong>Authorized YouTube Ingestion:</strong> I confirm I own this content or hold explicit permission to download/import its audio.
                ${
                  !(item.youtubeAdapterConfigured || this.workerReady)
                    ? `<br><span class="meta">(Connect your deployed Vercel <code>music-download-server</code> URL above or run <code>python server.py</code> locally to download audio.)</span>`
                    : ""
                }
              </span>
            </label>
          </div>
        `
            : ""
        }

        <div class="form-grid-2">
          <div class="form-group" style="margin-bottom: 6px;">
            <label>Song Title:</label>
            <input type="text" class="form-input inp-title" value="${escapeHtml(item.metadata.title)}" placeholder="Auto-detected or custom title" />
          </div>
          <div class="form-group" style="margin-bottom: 6px;">
            <label>Artist:</label>
            <input type="text" class="form-input inp-artist" value="${escapeHtml(item.metadata.artist)}" />
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group" style="margin-bottom: 6px;">
            <label>Album:</label>
            <input type="text" class="form-input inp-album" value="${escapeHtml(item.metadata.album)}" />
          </div>
          <div class="form-group" style="margin-bottom: 6px;">
            <label>Genre:</label>
            <input type="text" class="form-input inp-genre" value="${escapeHtml(item.metadata.genre)}" />
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group" style="margin-bottom: 6px;">
            <label>Tags (comma separated):</label>
            <input type="text" class="form-input inp-tags" value="${escapeHtml(item.metadata.tags)}" placeholder="ambient, lofi, acoustic" />
          </div>
          <div class="form-group" style="margin-bottom: 6px;">
            <label>Visibility &amp; Download Permission:</label>
            <div style="display: flex; gap: 8px; align-items: center;">
              <select class="form-select inp-vis" style="flex: 1;">
                <option value="public" ${item.metadata.visibility === "public" ? "selected" : ""}>Public</option>
                <option value="private" ${item.metadata.visibility === "private" ? "selected" : ""}>Private</option>
              </select>
              <label style="display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 0.8rem; white-space: nowrap; cursor: pointer;">
                <input type="checkbox" class="inp-dl" ${item.metadata.allowDownload !== false ? "checked" : ""} />
                <span>Allow DL</span>
              </label>
            </div>
          </div>
        </div>
      `;

      card.querySelector(".btn-remove-staged")?.addEventListener("click", () => {
        this.stagedItems = this.stagedItems.filter((x) => x.localId !== item.localId);
        this.renderStagedList();
      });

      card.querySelector(".imp-rights-chk")?.addEventListener("change", (e) => {
        item.rightsConfirmed = e.target.checked;
        this.renderStagedList();
      });

      card.querySelector(".inp-title")?.addEventListener("input", (e) => { item.metadata.title = e.target.value; });
      card.querySelector(".inp-artist")?.addEventListener("input", (e) => { item.metadata.artist = e.target.value; });
      card.querySelector(".inp-album")?.addEventListener("input", (e) => { item.metadata.album = e.target.value; });
      card.querySelector(".inp-genre")?.addEventListener("input", (e) => { item.metadata.genre = e.target.value; });
      card.querySelector(".inp-tags")?.addEventListener("input", (e) => { item.metadata.tags = e.target.value; });
      card.querySelector(".inp-vis")?.addEventListener("change", (e) => { item.metadata.visibility = e.target.value; });
      card.querySelector(".inp-dl")?.addEventListener("change", (e) => { item.metadata.allowDownload = e.target.checked; });

      listEl.appendChild(card);
    });
  }

  async startImportAll() {
    const token = this.getToken();
    if (!token) return;

    const validItems = this.stagedItems.filter(
      (i) => i.valid && !i.probing && (!i.requiresRightsConfirmation || i.rightsConfirmed)
    );
    if (validItems.length === 0) {
      this._setProbeStatus("No valid/confirmed URLs ready to import.", true);
      return;
    }

    const conversionMode = document.getElementById("imp-default-conversion")?.value || "smart_auto";
    const targetBitrateKbps = Number(document.getElementById("imp-default-bitrate")?.value || 320);
    const concurrency = Number(document.getElementById("imp-default-concurrency")?.value || 2);

    this._setProbeStatus(`Launching batch import for ${validItems.length} track(s)...`, false);

    try {
      const workerUrl = (document.getElementById("imp-worker-url")?.value || this.getSavedWorkerUrl()).trim();
      const payload = {
        concurrency,
        workerUrl,
        defaults: {
          conversionMode,
          targetBitrateKbps,
          visibility: document.getElementById("imp-default-visibility")?.value || "public",
          allowDownload: document.getElementById("imp-default-allow-dl")?.checked !== false,
        },
        items: validItems.map((i) => ({
          url: i.cleanUrl,
          rightsConfirmed: Boolean(i.rightsConfirmed),
          conversionMode,
          targetBitrateKbps,
          metadata: i.metadata,
        })),
      };

      const snapshot = await MusicApi.startImportBatch(token, payload);
      // Remove launched items from staging while keeping invalid ones visible if any remain
      const launchedSet = new Set(validItems.map((v) => v.localId));
      this.stagedItems = this.stagedItems.filter((i) => !launchedSet.has(i.localId));
      this.renderStagedList();
      this._setProbeStatus("", false);

      await this.loadRecentBatches(token);
      await this.openBatchMonitor(snapshot.batchId, snapshot);
    } catch (err) {
      this._setProbeStatus(err.message || "Failed to start batch import.", true);
    }
  }

  async openBatchMonitor(batchId, initialSnapshot = null) {
    const token = this.getToken();
    if (!token || !batchId) return;

    if (this.sseAbortController) {
      this.sseAbortController.abort();
      this.sseAbortController = null;
    }

    this.activeBatchId = batchId;
    this._renderBatchSelector();

    if (initialSnapshot) {
      this.activeBatchSnapshot = initialSnapshot;
      this.renderBatchMonitor();
    } else {
      try {
        this.activeBatchSnapshot = await MusicApi.getImportBatch(token, batchId);
        this.renderBatchMonitor();
      } catch (_e) {}
    }

    if (this.activeBatchSnapshot?.isFinished) {
      this._setSseStatus("Complete", false);
      return;
    }

    this.sseAbortController = new AbortController();
    this._setSseStatus("Live Stream", true);

    MusicApi.subscribeImportBatchEvents(token, batchId, {
      signal: this.sseAbortController.signal,
      onEvent: (eventName, data) => {
        if (eventName === "snapshot" || eventName === "batch_complete") {
          this.activeBatchSnapshot = data;
          this.renderBatchMonitor();
          if (eventName === "batch_complete") {
            this._setSseStatus("Complete", false);
            if (data.counts?.completed > 0 && this.onSongImported) {
              this.onSongImported();
            }
            this.loadRecentBatches(token);
          }
        } else if (eventName === "job_update" && data?.job && this.activeBatchSnapshot) {
          this._applyJobUpdate(data.job);
          if (data.job.status === "completed" && this.onSongImported) {
            this.onSongImported();
          }
        }
      },
      onClose: () => {
        if (this.activeBatchSnapshot?.isFinished) {
          this._setSseStatus("Complete", false);
        } else if (this.activeBatchId === batchId) {
          this._setSseStatus("Refreshing...", false);
          setTimeout(() => {
            if (this.activeBatchId === batchId && !this.activeBatchSnapshot?.isFinished) {
              this.openBatchMonitor(batchId);
            }
          }, 1500);
        }
      },
      onError: () => {
        if (this.activeBatchSnapshot?.isFinished) {
          this._setSseStatus("Complete", false);
        } else {
          this._setSseStatus("Refreshing...", false);
          setTimeout(() => {
            if (this.activeBatchId === batchId && !this.activeBatchSnapshot?.isFinished) {
              this.openBatchMonitor(batchId);
            }
          }, 2000);
        }
      },
    });
  }

  _setSseStatus(text, isLive) {
    const el = document.getElementById("import-sse-status");
    if (!el) return;
    el.textContent = text;
    el.className = `imp-sse-pill ${isLive ? "live" : ""}`;
  }

  _applyJobUpdate(updatedJob) {
    if (!this.activeBatchSnapshot) return;
    const jobs = this.activeBatchSnapshot.jobs || [];
    const idx = jobs.findIndex((j) => String(j._id) === String(updatedJob._id));
    if (idx >= 0) jobs[idx] = updatedJob;
    else jobs.push(updatedJob);

    // Recompute summary counters & overall percentage accurately
    const counts = { total: jobs.length, queued: 0, active: 0, completed: 0, failed: 0, cancelled: 0 };
    let progressSum = 0;
    let recoverableCount = 0;

    for (const j of jobs) {
      if (j.status === "queued") counts.queued += 1;
      else if (j.status === "completed") { counts.completed += 1; progressSum += 100; }
      else if (j.status === "failed") { counts.failed += 1; if (j.recoverable !== false) recoverableCount += 1; }
      else if (j.status === "cancelled") { counts.cancelled += 1; recoverableCount += 1; }
      else {
        counts.active += 1;
        progressSum += typeof j.progressPercent === "number" ? j.progressPercent : 15;
      }
    }

    this.activeBatchSnapshot.counts = counts;
    this.activeBatchSnapshot.recoverableCount = recoverableCount;
    this.activeBatchSnapshot.isFinished = counts.queued === 0 && counts.active === 0;
    this.activeBatchSnapshot.overallPercent = counts.total > 0 ? Math.min(100, Math.round(progressSum / counts.total)) : 0;

    this.renderBatchMonitor();
  }

  renderBatchMonitor() {
    const section = document.getElementById("import-batches-section");
    const kpisEl = document.getElementById("import-batch-kpis");
    const barEl = document.getElementById("import-overall-bar");
    const jobsEl = document.getElementById("import-jobs-list");
    const cancelAllBtn = document.getElementById("import-cancel-batch-btn");
    const resumeBtn = document.getElementById("import-resume-batch-btn");

    const snap = this.activeBatchSnapshot;
    if (!section || !snap) return;

    section.style.display = "block";
    const c = snap.counts || {};

    if (kpisEl) {
      kpisEl.innerHTML = `
        <div class="imp-mini-stat"><strong>${c.total || 0}</strong><span>Total</span></div>
        <div class="imp-mini-stat"><strong style="color: #10b981;">${c.completed || 0}</strong><span>Completed</span></div>
        <div class="imp-mini-stat"><strong style="color: #3b82f6;">${c.active || 0}</strong><span>Running</span></div>
        <div class="imp-mini-stat"><strong>${c.queued || 0}</strong><span>Queued</span></div>
        <div class="imp-mini-stat"><strong style="color: #ef4444;">${c.failed || 0}</strong><span>Failed</span></div>
        <div class="imp-mini-stat"><strong>${snap.overallPercent || 0}%</strong><span>Overall</span></div>
      `;
    }

    if (barEl) barEl.style.width = `${snap.overallPercent || 0}%`;

    const hasRemaining = (c.queued || 0) + (c.active || 0) > 0;
    if (cancelAllBtn) cancelAllBtn.style.display = hasRemaining ? "inline-block" : "none";
    if (resumeBtn) resumeBtn.style.display = (snap.recoverableCount || 0) > 0 ? "inline-block" : "none";

    if (!jobsEl) return;
    jobsEl.innerHTML = "";

    (snap.jobs || []).forEach((job) => {
      const card = document.createElement("div");
      card.className = `imp-job-card ${job.status === "completed" ? "completed" : job.status === "failed" ? "invalid" : ""}`;

      const isActive = ["metadata", "downloading", "converting", "uploading", "registering"].includes(job.status);
      const isQueuedOrActive = isActive || job.status === "queued";
      const canRetry = (job.status === "failed" && job.recoverable !== false) || job.status === "cancelled";

      let stageClass = "imp-stage-queued";
      if (isActive) stageClass = "imp-stage-active";
      else if (job.status === "completed") stageClass = "imp-stage-completed";
      else if (job.status === "failed") stageClass = "imp-stage-failed";
      else if (job.status === "cancelled") stageClass = "imp-stage-cancelled";

      const statsParts = [];
      if (job.status === "downloading") {
        if (job.totalBytes > 0) {
          statsParts.push(`${fmtSize(job.downloadedBytes)} / ${fmtSize(job.totalBytes)}`);
        } else if (job.downloadedBytes > 0) {
          statsParts.push(`${fmtSize(job.downloadedBytes)} downloaded`);
        }
        if (job.downloadSpeedBps > 0) statsParts.push(fmtSpeed(job.downloadSpeedBps));
      } else if (job.status === "uploading") {
        statsParts.push(`${fmtSize(job.uploadedBytes)} / ${fmtSize(job.uploadTotalBytes || job.finalFileSize)}`);
      }
      if (job.finalFormat || job.detectedFormat) {
        const fmt = (job.finalFormat || job.detectedFormat).toUpperCase();
        const kbps = job.finalBitrateKbps || job.detectedBitrateKbps;
        statsParts.push(kbps ? `${fmt} ${kbps} kbps` : fmt);
      }
      if (job.detectedDuration > 0) statsParts.push(fmtDuration(job.detectedDuration));
      if (job.finalFileSize > 0 && job.status === "completed") statsParts.push(fmtSize(job.finalFileSize));
      if (job.wasConverted) statsParts.push("FFmpeg Converted");

      const pctKnown = typeof job.progressPercent === "number" && Number.isFinite(job.progressPercent);
      const barInnerHtml = pctKnown
        ? `<div class="upload-progress-inner" style="width: ${job.progressPercent}%;"></div>`
        : isActive
          ? `<div class="upload-progress-indeterminate"></div>`
          : `<div class="upload-progress-inner" style="width: 0%;"></div>`;

      card.innerHTML = `
        <div class="imp-job-top">
          <div style="flex: 1; min-width: 0;">
            <div style="font-weight: 600; font-size: 0.94rem;">
              ${escapeHtml(job.metadata?.title || job.url)}
              ${job.metadata?.artist && job.metadata.artist !== "Unknown Artist" ? `<span class="meta"> &mdash; ${escapeHtml(job.metadata.artist)}</span>` : ""}
            </div>
            <div class="imp-job-url">${escapeHtml(job.url)}</div>
          </div>
          <span class="imp-stage-badge ${stageClass}">
            ${escapeHtml(job.stageLabel || job.status)}
            ${pctKnown && isActive ? ` (${job.progressPercent}%)` : ""}
          </span>
        </div>

        ${
          isQueuedOrActive || job.status === "completed"
            ? `<div class="upload-progress-outer">${barInnerHtml}</div>`
            : ""
        }

        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 0.8rem;">
          <span class="meta">${escapeHtml(statsParts.join(" • ") || (job.status === "queued" ? "Waiting for worker slot..." : ""))}</span>
          <div style="display: flex; gap: 8px;">
            ${isQueuedOrActive ? `<button type="button" class="btn-danger btn-cancel-job" style="padding: 3px 10px; font-size: 0.78rem;">Cancel</button>` : ""}
            ${canRetry ? `<button type="button" class="btn btn-retry-job" style="padding: 3px 10px; font-size: 0.78rem;">↻ Retry</button>` : ""}
          </div>
        </div>

        ${
          job.status === "failed" && job.errorMessage
            ? `<div class="imp-error-msg"><strong>${escapeHtml(job.errorCode || "Error")}:</strong> ${escapeHtml(job.errorMessage)}</div>`
            : ""
        }
      `;

      card.querySelector(".btn-cancel-job")?.addEventListener("click", () => this.cancelSingleJob(job._id));
      card.querySelector(".btn-retry-job")?.addEventListener("click", () => this.retrySingleJob(job._id));

      jobsEl.appendChild(card);
    });
  }

  async cancelSingleJob(jobId) {
    const token = this.getToken();
    if (!token) return;
    try {
      const { job } = await MusicApi.cancelImportJob(token, jobId);
      if (job) this._applyJobUpdate(job);
    } catch (err) {
      alert(err.message || "Failed to cancel job.");
    }
  }

  async retrySingleJob(jobId) {
    const token = this.getToken();
    if (!token) return;
    try {
      const { job } = await MusicApi.retryImportJob(token, jobId);
      if (job) {
        this._applyJobUpdate(job);
        await this.openBatchMonitor(job.batchId);
      }
    } catch (err) {
      alert(err.message || "Failed to retry job.");
    }
  }

  async cancelActiveBatch() {
    const token = this.getToken();
    if (!token || !this.activeBatchId) return;
    try {
      const snap = await MusicApi.cancelImportBatch(token, this.activeBatchId);
      if (snap) {
        this.activeBatchSnapshot = snap;
        this.renderBatchMonitor();
      }
    } catch (err) {
      alert(err.message || "Failed cancelling remaining batch.");
    }
  }

  async resumeActiveBatch() {
    const token = this.getToken();
    if (!token || !this.activeBatchId) return;
    try {
      const snap = await MusicApi.resumeImportBatch(token, this.activeBatchId);
      if (snap) {
        await this.openBatchMonitor(this.activeBatchId, snap);
      }
    } catch (err) {
      alert(err.message || "Failed resuming batch.");
    }
  }
}
