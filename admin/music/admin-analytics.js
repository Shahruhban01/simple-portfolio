// Admin Analytics Charts, Ranking Tables, Individual Song Inspector & Song Requests Manager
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

function fmtTime(sec) {
  const s = Math.round(Number(sec) || 0);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
  return `${m}m ${rem}s`;
}

function fmtDate(d) {
  if (!d) return "";
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(d));
  } catch (_e) {
    return String(d);
  }
}

export async function loadAdminAnalyticsDashboard(adminToken, onInspectSong) {
  const container = document.getElementById("admin-analytics-container");
  if (!container) return;

  const range = document.getElementById("an-range")?.value || "30d";
  const granularity = document.getElementById("an-granularity")?.value || "day";
  const startDate = document.getElementById("an-start-date")?.value || "";
  const endDate = document.getElementById("an-end-date")?.value || "";

  container.innerHTML = `<p class="meta" style="padding: 24px; text-align: center;">Aggregating real database listening telemetry...</p>`;

  try {
    const params = { range, granularity };
    if (range === "custom" && startDate) params.startDate = startDate;
    if (range === "custom" && endDate) params.endDate = endDate;

    const data = await MusicApi.getAdminAnalyticsOverview(adminToken, params);
    const s = data.summary || {};
    const r = data.rankings || {};
    const trends = data.trends || [];

    container.innerHTML = `
      <!-- KPI Summary Grid -->
      <div class="an-kpi-grid">
        <div class="metric-card"><div class="metric-num">${(s.playEvents || 0).toLocaleString()}</div><div class="metric-label">Play Events</div></div>
        <div class="metric-card"><div class="metric-num">${(s.uniqueListeners || 0).toLocaleString()}</div><div class="metric-label">Unique Listeners</div></div>
        <div class="metric-card"><div class="metric-num">${(s.qualifiedPlays || 0).toLocaleString()}</div><div class="metric-label">Qualified Plays</div></div>
        <div class="metric-card"><div class="metric-num">${(s.fullPlays || 0).toLocaleString()}</div><div class="metric-label">Full Plays</div></div>
        <div class="metric-card"><div class="metric-num">${(s.partialPlays || 0).toLocaleString()}</div><div class="metric-label">Partial Plays</div></div>
        <div class="metric-card"><div class="metric-num">${s.totalListenHours || 0}h</div><div class="metric-label">Listening Hours</div></div>
        <div class="metric-card"><div class="metric-num">${fmtTime(s.avgListenSeconds)}</div><div class="metric-label">Avg Listen Duration</div></div>
        <div class="metric-card"><div class="metric-num">${s.completionRate || 0}%</div><div class="metric-label">Completion Rate</div></div>
        <div class="metric-card"><div class="metric-num">${(s.likes || 0).toLocaleString()}</div><div class="metric-label">Likes</div></div>
        <div class="metric-card"><div class="metric-num">${(s.downloads || 0).toLocaleString()}</div><div class="metric-label">Downloads</div></div>
        <div class="metric-card"><div class="metric-num">${(s.playlistAdditions || 0).toLocaleString()}</div><div class="metric-label">Playlist Adds</div></div>
        <div class="metric-card"><div class="metric-num">${(s.folderAdditions || 0).toLocaleString()}</div><div class="metric-label">Folder Adds</div></div>
      </div>

      <!-- Listening Trends Chart -->
      <div class="admin-record" style="margin: 20px 0;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
          <h3 style="margin: 0;">Listening Trends Over Time (${escapeHtml(granularity)})</h3>
          <div style="font-size: 0.78rem; display: flex; gap: 12px;" class="meta">
            <span><span style="color: #38bdf8;">■</span> Play Events</span>
            <span><span style="color: #10b981;">■</span> Qualified Plays</span>
            <span><span style="color: #f59e0b;">■</span> Full Plays</span>
          </div>
        </div>
        <div id="an-trend-chart-wrap">${renderBarChartHtml(trends)}</div>
      </div>

      <!-- Rankings Columns -->
      <div class="an-rankings-grid">
        ${renderSongRankingCard("🔥 Most Played Songs", r.mostPlayedSongs, (song) => `${song.playCount || 0} plays • ${song.qualifiedPlayCount || 0} qualified`)}
        ${renderSongRankingCard("🎯 Most Engaged Songs", r.mostEngagedSongs, (song) => `${song.completionRate || 0}% full • avg ${fmtTime(song.avgListenSeconds)}`)}
        ${renderSongRankingCard("❤️ Most Liked Songs", r.mostLikedSongs, (song) => `${song.likeCount || 0} unique likes • ${song.playCount || 0} plays`)}
        ${renderSongRankingCard("⬇ Most Downloaded Songs", r.mostDownloadedSongs, (song) => `${song.downloadCount || 0} downloads`)}
        ${renderSongRankingCard("📂 Most Added to Collections", r.mostPlaylistedSongs, (song) => `${song.playlistAddCount || 0} playlists • ${song.folderAddCount || 0} folders`)}
        ${renderCollectionRankingCard("🗂 Popular Folders & Playlists", r.popularFolders, r.popularPlaylists)}
      </div>
    `;

    container.querySelectorAll("[data-inspect-song]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (onInspectSong) onInspectSong(btn.dataset.inspectSong);
      });
    });
  } catch (err) {
    container.innerHTML = `<p style="color: #ef4444; padding: 20px;">Analytics error: ${escapeHtml(err.message)}</p>`;
  }
}

function renderBarChartHtml(trends) {
  if (!trends || trends.length === 0) {
    return `<p class="meta" style="text-align: center; padding: 28px 10px;">No playback sessions recorded in the selected date range yet.</p>`;
  }

  const maxVal = Math.max(
    1,
    ...trends.map((t) => Math.max(t.playEvents || 0, t.qualifiedPlays || 0, t.fullPlays || 0))
  );

  const visible = trends.slice(-24);
  return `
    <div class="an-chart-bars" role="img" aria-label="Listening trends bar chart">
      ${visible
        .map((t) => {
          const hPlay = Math.max(3, Math.round(((t.playEvents || 0) / maxVal) * 100));
          const hQual = Math.max(2, Math.round(((t.qualifiedPlays || 0) / maxVal) * 100));
          const hFull = Math.max(2, Math.round(((t.fullPlays || 0) / maxVal) * 100));
          return `
            <div class="an-bar-group" title="${escapeHtml(t.period)}: ${t.playEvents} plays, ${t.qualifiedPlays} qualified, ${t.fullPlays} full, ${fmtTime(t.listenSeconds)} listened">
              <div class="an-bars-pair">
                <div class="an-bar an-bar-play" style="height: ${hPlay}%;"></div>
                <div class="an-bar an-bar-qual" style="height: ${hQual}%;"></div>
                <div class="an-bar an-bar-full" style="height: ${hFull}%;"></div>
              </div>
              <div class="an-bar-label">${escapeHtml(t.period.slice(-5))}</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSongRankingCard(title, list, metricFormatter) {
  const rows = Array.isArray(list) ? list : [];
  return `
    <div class="admin-record">
      <h4 style="margin-bottom: 10px;">${title}</h4>
      ${
        rows.length === 0
          ? `<p class="meta" style="margin: 0;">No data yet.</p>`
          : `<ul class="an-rank-list">
              ${rows
                .map(
                  (s, idx) => `
                  <li class="an-rank-item">
                    <span class="an-rank-num">${idx + 1}.</span>
                    <div class="an-rank-main">
                      <div class="an-rank-title">${escapeHtml(s.title)}</div>
                      <div class="meta" style="font-size: 0.76rem;">${escapeHtml(s.artist || "Unknown")} &bull; ${metricFormatter(s)}</div>
                    </div>
                    <button type="button" class="btn-secondary" data-inspect-song="${escapeHtml(s._id)}" style="padding: 2px 8px; font-size: 0.75rem;">Inspect</button>
                  </li>
                `
                )
                .join("")}
            </ul>`
      }
    </div>
  `;
}

function renderCollectionRankingCard(title, folders = [], playlists = []) {
  const combined = [
    ...(folders || []).map((f) => ({ kind: "Folder", name: f.name, count: f.songCount || 0, plays: f.playCount || 0 })),
    ...(playlists || []).map((p) => ({ kind: "Playlist", name: p.name, count: p.songCount || 0, plays: p.playCount || 0 })),
  ].sort((a, b) => b.plays - a.plays || b.count - a.count);

  return `
    <div class="admin-record">
      <h4 style="margin-bottom: 10px;">${title}</h4>
      ${
        combined.length === 0
          ? `<p class="meta" style="margin: 0;">No folders or playlists yet.</p>`
          : `<ul class="an-rank-list">
              ${combined
                .slice(0, 10)
                .map(
                  (c, idx) => `
                  <li class="an-rank-item">
                    <span class="an-rank-num">${idx + 1}.</span>
                    <div class="an-rank-main">
                      <div class="an-rank-title">${escapeHtml(c.name)}</div>
                      <div class="meta" style="font-size: 0.76rem;">${c.kind} &bull; ${c.count} songs &bull; ${c.plays} plays</div>
                    </div>
                  </li>
                `
                )
                .join("")}
            </ul>`
      }
    </div>
  `;
}

export async function openIndividualSongAnalyticsModal(adminToken, songId) {
  const modal = document.getElementById("song-analytics-modal");
  const titleEl = document.getElementById("sa-modal-title");
  const bodyEl = document.getElementById("sa-modal-body");
  if (!modal || !bodyEl) return;

  modal.style.display = "flex";
  bodyEl.innerHTML = `<p class="meta">Loading detailed song performance...</p>`;

  try {
    const data = await MusicApi.getAdminSongAnalytics(adminToken, songId, { range: "30d" });
    const song = data.song || {};
    const lt = data.lifetime || {};
    const daily = data.dailyTrend || [];

    titleEl.textContent = `Analytics: ${song.title || "Track"}`;
    bodyEl.innerHTML = `
      <p class="meta" style="margin-bottom: 14px;">
        Artist: <strong>${escapeHtml(song.artist || "Unknown")}</strong> &bull;
        Duration: <strong>${fmtTime(song.duration)}</strong> &bull;
        In ${lt.inPlaylistsCount || 0} playlist(s) &amp; ${lt.inFoldersCount || 0} folder(s)
      </p>

      <div class="an-kpi-grid" style="grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); margin-bottom: 16px;">
        <div class="metric-card"><div class="metric-num">${lt.playEvents || 0}</div><div class="metric-label">Plays</div></div>
        <div class="metric-card"><div class="metric-num">${lt.uniqueListeners || 0}</div><div class="metric-label">Listeners</div></div>
        <div class="metric-card"><div class="metric-num">${lt.qualifiedPlays || 0}</div><div class="metric-label">Qualified</div></div>
        <div class="metric-card"><div class="metric-num">${lt.fullPlays || 0}</div><div class="metric-label">Full Plays</div></div>
        <div class="metric-card"><div class="metric-num">${lt.partialPlays || 0}</div><div class="metric-label">Partial</div></div>
        <div class="metric-card"><div class="metric-num">${lt.completionRate || 0}%</div><div class="metric-label">Completion</div></div>
        <div class="metric-card"><div class="metric-num">${fmtTime(lt.totalListenSeconds)}</div><div class="metric-label">Total Time</div></div>
        <div class="metric-card"><div class="metric-num">${fmtTime(lt.avgListenSeconds)}</div><div class="metric-label">Avg Time</div></div>
        <div class="metric-card"><div class="metric-num">${lt.likes || 0}</div><div class="metric-label">Likes</div></div>
        <div class="metric-card"><div class="metric-num">${lt.downloads || 0}</div><div class="metric-label">Downloads</div></div>
      </div>

      <h4 style="margin-bottom: 8px;">Daily Activity (Last 30 Days)</h4>
      ${
        daily.length === 0
          ? `<p class="meta">No recent daily telemetry recorded yet.</p>`
          : `<div style="max-height: 200px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; padding: 8px;">
              ${daily
                .map(
                  (d) => `<div style="display: flex; justify-content: space-between; font-size: 0.8rem; padding: 4px 0; border-bottom: 1px solid var(--border);">
                    <strong>${escapeHtml(d.date)}</strong>
                    <span>${d.playEvents || 0} plays • ${d.qualifiedPlays || 0} qual • ${d.fullPlays || 0} full • ${fmtTime(d.listenSeconds)}</span>
                  </div>`
                )
                .join("")}
            </div>`
      }
    `;
  } catch (err) {
    bodyEl.innerHTML = `<p style="color: #ef4444;">Failed to load analytics: ${escapeHtml(err.message)}</p>`;
  }
}

export async function loadAdminSongRequests(adminToken) {
  const listEl = document.getElementById("admin-requests-list");
  if (!listEl) return;

  const search = document.getElementById("req-admin-search")?.value.trim() || "";
  const status = document.getElementById("req-admin-status")?.value || "all";
  const sort = document.getElementById("req-admin-sort")?.value || "newest";

  listEl.innerHTML = `<p class="meta" style="padding: 20px;">Loading song requests...</p>`;

  try {
    const data = await MusicApi.getAdminRequests(adminToken, { search, status, sort, limit: 80 });
    const list = data.requests || [];

    if (list.length === 0) {
      listEl.innerHTML = `<div class="admin-record"><p class="meta" style="margin: 0; text-align: center;">No matching song requests found.</p></div>`;
      return;
    }

    listEl.innerHTML = "";
    list.forEach((req) => {
      const card = document.createElement("div");
      card.className = "admin-record";
      card.style.marginBottom = "12px";
      card.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 8px;">
          <div>
            <strong style="font-size: 1rem;">${escapeHtml(req.songName)}</strong>
            <span class="meta"> &mdash; ${escapeHtml(req.artistName)}${req.albumName ? ` (${escapeHtml(req.albumName)})` : ""}</span>
            <div class="meta" style="font-size: 0.78rem; margin-top: 2px;">
              👍 ${req.upvoteCount || 1} vote(s) &bull; Submitted ${fmtDate(req.createdAt)}
            </div>
            ${req.message ? `<p style="margin: 6px 0 0; font-size: 0.86rem; background: var(--bg-code); padding: 6px 10px; border-radius: 4px;">"${escapeHtml(req.message)}"</p>` : ""}
          </div>
          <div style="display: flex; gap: 6px; align-items: center;">
            <select class="form-select req-status-sel" style="width: auto; padding: 4px 10px; font-size: 0.82rem;">
              <option value="pending" ${req.status === "pending" ? "selected" : ""}>Pending</option>
              <option value="reviewing" ${req.status === "reviewing" ? "selected" : ""}>Reviewing</option>
              <option value="accepted" ${req.status === "accepted" ? "selected" : ""}>Accepted</option>
              <option value="added" ${req.status === "added" ? "selected" : ""}>Added</option>
              <option value="rejected" ${req.status === "rejected" ? "selected" : ""}>Rejected</option>
            </select>
            <button type="button" class="btn-danger req-del-btn" style="padding: 4px 10px; font-size: 0.8rem;">Delete</button>
          </div>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 8px;">
          <input type="text" class="form-input req-notes-inp" value="${escapeHtml(req.adminNotes || "")}" placeholder="Internal admin notes (never visible publicly)..." style="flex: 1; min-width: 200px; font-size: 0.84rem;" />
          <button type="button" class="btn req-save-btn" style="padding: 6px 12px; font-size: 0.82rem;">Save Note &amp; Status</button>
        </div>
      `;

      const saveHandler = async () => {
        const nextStatus = card.querySelector(".req-status-sel").value;
        const nextNotes = card.querySelector(".req-notes-inp").value.trim();
        try {
          await MusicApi.updateAdminRequest(adminToken, req._id, {
            status: nextStatus,
            adminNotes: nextNotes,
          });
          card.querySelector(".req-save-btn").textContent = "Saved ✓";
          setTimeout(() => {
            const btn = card.querySelector(".req-save-btn");
            if (btn) btn.textContent = "Save Note & Status";
          }, 1500);
        } catch (err) {
          alert("Failed updating request: " + err.message);
        }
      };

      card.querySelector(".req-status-sel").addEventListener("change", saveHandler);
      card.querySelector(".req-save-btn").addEventListener("click", saveHandler);
      card.querySelector(".req-del-btn").addEventListener("click", async () => {
        if (!confirm(`Delete song request "${req.songName}"?`)) return;
        try {
          await MusicApi.deleteAdminRequest(adminToken, req._id);
          loadAdminSongRequests(adminToken);
        } catch (err) {
          alert("Failed deleting request: " + err.message);
        }
      });

      listEl.appendChild(card);
    });
  } catch (err) {
    listEl.innerHTML = `<p style="color: #ef4444; padding: 20px;">Failed to load requests: ${escapeHtml(err.message)}</p>`;
  }
}
