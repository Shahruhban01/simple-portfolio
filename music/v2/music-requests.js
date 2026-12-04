// Public Song Request Submission & Request Board for Ruhban Audio
import { MusicApi } from "/js/music/music-api.js";
import { escapeHtml, formatDateShort } from "/music/v2/music-ui-helpers.js";

export function renderSongRequestsView(container, app) {
  let activeStatus = "all";
  let activeSort = "newest";

  container.innerHTML = `
    <div class="m-section-head">
      <div>
        <h1>Song Requests</h1>
        <p class="m-section-sub">Suggest tracks or full mixes you want added to the library, or upvote existing requests</p>
      </div>
    </div>

    <div class="m-requests-layout">
      <!-- Submit Request Form -->
      <div class="m-card">
        <h3 style="margin: 0 0 12px;">Request a Song</h3>
        <form id="song-request-form" novalidate>
          <!-- Honeypot field hidden from human visitors -->
          <div style="position: absolute; left: -9999px; opacity: 0; height: 0; overflow: hidden;" aria-hidden="true">
            <label for="req-website">Website</label>
            <input type="text" id="req-website" name="website" tabindex="-1" autocomplete="off" />
          </div>

          <div class="m-form-group">
            <label for="req-song-name">Song Title *</label>
            <input type="text" id="req-song-name" class="m-input" placeholder="e.g. Kun Faya Kun" required maxlength="200" />
          </div>

          <div class="m-form-group">
            <label for="req-artist-name">Artist / Composer *</label>
            <input type="text" id="req-artist-name" class="m-input" placeholder="e.g. A.R. Rahman, Mohit Chauhan" required maxlength="200" />
          </div>

          <div class="m-form-group">
            <label for="req-album-name">Album (optional)</label>
            <input type="text" id="req-album-name" class="m-input" placeholder="e.g. Rockstar" maxlength="200" />
          </div>

          <div class="m-form-group">
            <label for="req-message">Notes / Version (optional)</label>
            <textarea id="req-message" class="m-input" rows="3" placeholder="Slowed + Reverb, FLAC preferred, Acoustic, etc." maxlength="1000"></textarea>
          </div>

          <div id="req-form-feedback" style="display: none; margin-bottom: 12px; font-size: 0.86rem; padding: 10px 12px; border-radius: 8px;"></div>

          <button type="submit" id="req-submit-btn" class="m-btn m-btn-accent" style="width: 100%;">
            Submit Song Request
          </button>
        </form>
      </div>

      <!-- Public Request Board -->
      <div>
        <div class="m-list-toolbar" style="margin-bottom: 12px;">
          <div class="m-chips-row" style="margin-bottom: 0;">
            <button type="button" class="m-chip active" data-rstatus="all">All</button>
            <button type="button" class="m-chip" data-rstatus="pending">Pending</button>
            <button type="button" class="m-chip" data-rstatus="reviewing">Reviewing</button>
            <button type="button" class="m-chip" data-rstatus="accepted">Accepted</button>
            <button type="button" class="m-chip" data-rstatus="added">Added ✓</button>
          </div>
          <select id="req-sort-select" class="m-input" style="width: auto; padding: 6px 12px;">
            <option value="newest">Newest First</option>
            <option value="top">Most Upvoted</option>
          </select>
        </div>

        <div id="req-board-list">
          <div class="m-card" style="text-align: center; color: var(--m-text-muted);">Loading requests...</div>
        </div>
      </div>
    </div>
  `;

  const form = container.querySelector("#song-request-form");
  const feedback = container.querySelector("#req-form-feedback");
  const submitBtn = container.querySelector("#req-submit-btn");
  const boardList = container.querySelector("#req-board-list");

  function showFeedback(html, isError = false) {
    feedback.style.display = "block";
    feedback.style.background = isError ? "var(--m-danger-soft)" : "var(--m-success-soft)";
    feedback.style.color = isError ? "var(--m-danger)" : "var(--m-success)";
    feedback.innerHTML = html;
  }

  async function loadBoard() {
    try {
      const data = await MusicApi.getSongRequests({
        status: activeStatus,
        sort: activeSort,
        limit: 40,
      });
      const list = data.requests || [];
      if (list.length === 0) {
        boardList.innerHTML = `<div class="m-card" style="text-align: center; padding: 30px; color: var(--m-text-muted);">No song requests in this category yet. Be the first!</div>`;
        return;
      }

      boardList.innerHTML = "";
      list.forEach((reqItem) => {
        const card = document.createElement("div");
        card.className = "m-req-card";
        card.innerHTML = `
          <div style="min-width: 0; flex: 1;">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 3px;">
              <strong style="font-size: 0.96rem;">${escapeHtml(reqItem.songName)}</strong>
              <span class="m-status-pill m-status-${escapeHtml(reqItem.status)}">${escapeHtml(reqItem.status)}</span>
            </div>
            <div class="m-media-meta">
              ${escapeHtml(reqItem.artistName)}
              ${reqItem.albumName ? ` &bull; ${escapeHtml(reqItem.albumName)}` : ""}
              &bull; Requested ${formatDateShort(reqItem.createdAt)}
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
            ${
              reqItem.linkedSongId
                ? `<button type="button" class="m-btn m-btn-sm m-btn-accent btn-play-linked" data-song="${escapeHtml(reqItem.linkedSongId)}">▶ Play</button>`
                : ""
            }
            <button type="button" class="m-btn m-btn-sm ${reqItem.hasUpvoted ? "m-btn-accent" : ""} btn-req-upvote" ${reqItem.hasUpvoted ? "disabled" : ""}>
              👍 <span>${reqItem.upvoteCount || 1}</span>
            </button>
          </div>
        `;

        card.querySelector(".btn-play-linked")?.addEventListener("click", async () => {
          try {
            const res = await MusicApi.getSong(reqItem.linkedSongId);
            if (res.song) {
              app.queue.setQueue([res.song], 0);
              app.engine.load(res.song, true);
            }
          } catch (_e) {}
        });

        card.querySelector(".btn-req-upvote").addEventListener("click", async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const res = await MusicApi.upvoteSongRequest(reqItem._id);
            btn.classList.add("m-btn-accent");
            btn.querySelector("span").textContent = String(res.upvoteCount);
            app.playerUI?.showToast("Upvoted request!");
          } catch (err) {
            btn.disabled = false;
            app.playerUI?.showToast(err.message || "Could not upvote", true);
          }
        });

        boardList.appendChild(card);
      });
    } catch (err) {
      boardList.innerHTML = `<div class="m-card" style="color: var(--m-danger);">Failed to load request board: ${escapeHtml(err.message)}</div>`;
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const songName = container.querySelector("#req-song-name").value.trim();
    const artistName = container.querySelector("#req-artist-name").value.trim();
    const albumName = container.querySelector("#req-album-name").value.trim();
    const message = container.querySelector("#req-message").value.trim();
    const website = container.querySelector("#req-website").value;

    if (songName.length < 2 || artistName.length < 2) {
      showFeedback("Please provide both Song Title and Artist Name (at least 2 characters).", true);
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting...";
    feedback.style.display = "none";

    try {
      const res = await MusicApi.submitSongRequest({
        songName,
        artistName,
        albumName,
        message,
        website,
      });
      showFeedback(escapeHtml(res.message || "Request submitted!"));
      form.reset();
      loadBoard();
    } catch (err) {
      if (err.status === 409 && err.data?.duplicateType === "already_in_library" && err.data.existingSongId) {
        showFeedback(
          `${escapeHtml(err.message)} <button type="button" class="m-link-btn" id="play-dup-song-btn">Play Now ▶</button>`,
          false
        );
        container.querySelector("#play-dup-song-btn")?.addEventListener("click", async () => {
          const s = await MusicApi.getSong(err.data.existingSongId);
          if (s.song) {
            app.queue.setQueue([s.song], 0);
            app.engine.load(s.song, true);
          }
        });
      } else if (err.status === 409 && err.data?.duplicateType === "already_requested" && err.data.existingRequestId) {
        showFeedback(
          `${escapeHtml(err.message)} <button type="button" class="m-link-btn" id="upvote-dup-btn">👍 Upvote (${err.data.upvoteCount || 1})</button>`,
          true
        );
        container.querySelector("#upvote-dup-btn")?.addEventListener("click", async () => {
          const voteRes = await MusicApi.upvoteSongRequest(err.data.existingRequestId);
          showFeedback(`Upvoted! Total votes: ${voteRes.upvoteCount}`);
          loadBoard();
        });
      } else {
        showFeedback(escapeHtml(err.message || "Request could not be submitted."), true);
      }
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit Song Request";
    }
  });

  container.querySelectorAll("[data-rstatus]").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll("[data-rstatus]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeStatus = btn.dataset.rstatus;
      loadBoard();
    });
  });

  container.querySelector("#req-sort-select").addEventListener("change", (e) => {
    activeSort = e.target.value;
    loadBoard();
  });

  loadBoard();
}
