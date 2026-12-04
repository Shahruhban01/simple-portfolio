// Full-Featured Persistent Player UI for Ruhban Abdullah Music Platform
// Features: Floating mini-player, full-screen expanded sheet, absolute-timestamp Sleep Timer,
// touch & mouse drag-and-drop Queue reorder, Download track, Buffering states, Keyboard shortcuts & Privacy Blank Screen Modes.

export function formatTime(seconds) {
  if (!seconds || Number.isNaN(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const m = Math.floor(s / 60);
  const remSec = s % 60;
  const padSec = remSec < 10 ? `0${remSec}` : `${remSec}`;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const remMin = m % 60;
    const padMin = remMin < 10 ? `0${remMin}` : `${remMin}`;
    return `${h}:${padMin}:${padSec}`;
  }
  return `${m}:${padSec}`;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export class PlayerUI {
  constructor({ engine, queue, playlists }) {
    this.engine = engine;
    this.queue = queue;
    this.playlists = playlists;

    this.isExpanded = false;
    this.isQueueOpen = false;
    this.isScrubbing = false;
    this.privacyMode = null; // null | "emergency_stop" | "visual_blank"
    this._savedDocTitle = document.title;

    this._createDOM();
    this._bindEngineEvents();
    this._bindQueueEvents();
    this._bindUIEvents();
    this._bindKeyboardShortcuts();
    this._restoreLastPlayedState();
  }

  _createDOM() {
    // Remove stale instances if re-initialized
    ["portfolio-music-player", "portfolio-expanded-player", "portfolio-queue-panel", "portfolio-sleep-modal", "portfolio-privacy-overlay"].forEach((id) => {
      const existing = document.getElementById(id);
      if (existing) existing.remove();
    });

    // 1. Floating Bottom Player Bar
    const bottomPlayer = document.createElement("div");
    bottomPlayer.id = "portfolio-music-player";
    bottomPlayer.className = "music-player-bar";
    bottomPlayer.setAttribute("role", "region");
    bottomPlayer.setAttribute("aria-label", "Persistent Music Player");
    bottomPlayer.innerHTML = `
      <div class="player-scrubber-hit" id="player-scrubber-wrapper" title="Seek audio (drag or click)">
        <div class="player-scrubber-wrapper">
          <div class="player-buffered-bar" id="player-buffered-bar"></div>
          <div class="player-progress-bar" id="player-progress-bar"></div>
          <div class="player-scrubber-handle" id="player-scrubber-handle"></div>
        </div>
      </div>

      <div class="player-bar-content">
        <div class="player-track-info" id="player-track-info" title="Open Full Player">
          <div class="player-thumb-wrapper">
            <img id="player-thumb" class="player-thumb" src="" alt="Track Artwork" />
            <div id="player-thumb-placeholder" class="player-thumb-placeholder">🎵</div>
          </div>
          <div class="player-track-meta">
            <div class="player-track-title" id="player-title">No track selected</div>
            <div class="player-track-artist" id="player-artist">Select a song to play</div>
            <div class="player-loading-pill" id="player-loading-pill">Buffering audio...</div>
          </div>
          <button type="button" class="player-fav-btn" id="player-fav-btn" title="Like / Favorite" aria-label="Favorite Track">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
            </svg>
          </button>
        </div>

        <div class="player-center-controls">
          <div class="player-buttons-row">
            <button type="button" class="player-ctrl-btn" id="ctrl-shuffle" title="Shuffle (S)" aria-label="Shuffle">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line>
                <polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line>
                <line x1="4" y1="4" x2="9" y2="9"></line>
              </svg>
            </button>
            <button type="button" class="player-ctrl-btn" id="ctrl-prev" title="Previous Track (P)" aria-label="Previous Track">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor">
                <polygon points="19 20 9 12 19 4 19 20"></polygon>
                <line x1="5" y1="19" x2="5" y2="5" stroke="currentColor" stroke-width="3"></line>
              </svg>
            </button>
            <button type="button" class="player-ctrl-btn btn-play-main" id="ctrl-play" title="Play / Pause (Space)" aria-label="Play or Pause">
              <svg id="icon-play" viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>
              <svg id="icon-pause" viewBox="0 0 24 24" width="21" height="21" fill="currentColor" style="display: none;"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
            </button>
            <button type="button" class="player-ctrl-btn" id="ctrl-next" title="Next Track (N)" aria-label="Next Track">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor">
                <polygon points="5 4 15 12 5 20 5 4"></polygon>
                <line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="3"></line>
              </svg>
            </button>
            <button type="button" class="player-ctrl-btn" id="ctrl-repeat" title="Repeat Mode (R)" aria-label="Cycle Repeat Mode">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
                <polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
              </svg>
              <span id="repeat-badge" class="repeat-badge" style="display: none;">1</span>
            </button>
          </div>
          <div class="player-time-display">
            <span id="time-current">0:00</span>
            <span>/</span>
            <span id="time-total">0:00</span>
          </div>
        </div>

        <div class="player-right-controls">
          <button type="button" class="player-pill-btn" id="ctrl-sleep-btn" title="Sleep Timer" aria-label="Sleep Timer">
            <span>⏱</span><span id="ctrl-sleep-label">Sleep</span>
          </button>
          <button type="button" class="player-pill-btn" id="ctrl-speed-btn" title="Playback Speed" aria-label="Playback Speed">1.0x</button>
          <button type="button" class="player-icon-btn" id="ctrl-download-btn" title="Download Current Track" aria-label="Download Current Track">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
          </button>

          <div class="player-volume-wrapper">
            <button type="button" class="player-icon-btn" id="ctrl-volume-icon" title="Mute / Unmute (M)" aria-label="Mute or Unmute">
              <svg id="icon-vol-high" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon>
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
              </svg>
              <svg id="icon-vol-mute" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" style="display: none;">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon>
                <line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>
              </svg>
            </button>
            <input type="range" class="player-volume-slider" id="ctrl-volume-slider" min="0" max="1" step="0.01" value="0.85" aria-label="Volume Slider" />
          </div>

          <button type="button" class="player-icon-btn" id="ctrl-queue-toggle" title="Open Queue (Q)" aria-label="Playback Queue">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line>
              <line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line>
              <line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>
            </svg>
            <span id="queue-badge" class="queue-badge" style="display: none;">0</span>
          </button>

          <button type="button" class="player-icon-btn" id="ctrl-expand-toggle" title="Expand Player" aria-label="Expand Full Player">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline>
              <line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
          </button>
        </div>
      </div>
    `;

    // 2. Expanded Fullscreen Player
    const modalPlayer = document.createElement("div");
    modalPlayer.id = "portfolio-expanded-player";
    modalPlayer.className = "music-expanded-player";
    modalPlayer.style.display = "none";
    modalPlayer.setAttribute("role", "dialog");
    modalPlayer.setAttribute("aria-modal", "true");
    modalPlayer.setAttribute("aria-label", "Expanded Audio Player");
    modalPlayer.innerHTML = `
      <div class="expanded-player-header">
        <button type="button" class="btn-close-expanded" id="btn-close-expanded" title="Minimize Player" aria-label="Minimize Player">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <span class="expanded-player-heading" id="expanded-status-heading">Now Playing</span>
        <div class="expanded-header-actions">
          <button type="button" class="btn-queue-expanded" id="btn-expanded-stealth" title="Visual Blank Screen (Keep Audio Playing)" aria-label="Visual Blank Screen Mode">👁‍🗨 Blank</button>
          <button type="button" class="btn-queue-expanded" id="btn-queue-expanded-toggle" title="Open Queue" aria-label="Open Queue">Queue ☰</button>
        </div>
      </div>

      <div class="expanded-player-body">
        <div class="expanded-artwork-container">
          <img id="expanded-thumb" class="expanded-thumb" src="" alt="Album Cover" />
          <div id="expanded-thumb-placeholder" class="expanded-thumb-placeholder">🎵</div>
        </div>

        <div class="expanded-meta-container">
          <h2 id="expanded-title" class="expanded-title">No track selected</h2>
          <p id="expanded-artist" class="expanded-artist">Select a song to play</p>
          <p id="expanded-album" class="expanded-album"></p>
          <div class="expanded-badges-row">
            <span id="expanded-genre-tag" class="expanded-genre-tag"></span>
            <span id="expanded-stats-tag" class="expanded-genre-tag"></span>
          </div>
        </div>

        <div class="expanded-scrubber-box">
          <div class="player-scrubber-hit" id="expanded-scrubber-wrapper">
            <div class="player-scrubber-wrapper expanded-scrubber">
              <div class="player-buffered-bar" id="expanded-buffered-bar"></div>
              <div class="player-progress-bar" id="expanded-progress-bar"></div>
              <div class="player-scrubber-handle" id="expanded-scrubber-handle"></div>
            </div>
          </div>
          <div class="expanded-times-row">
            <span id="expanded-time-current">0:00</span>
            <span id="expanded-time-total">0:00</span>
          </div>
        </div>

        <div class="expanded-controls-row">
          <button type="button" class="player-ctrl-btn" id="expanded-ctrl-shuffle" title="Shuffle" aria-label="Shuffle">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line>
              <polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line>
              <line x1="4" y1="4" x2="9" y2="9"></line>
            </svg>
          </button>
          <button type="button" class="player-ctrl-btn" id="expanded-ctrl-prev" title="Previous" aria-label="Previous Track">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor">
              <polygon points="19 20 9 12 19 4 19 20"></polygon>
              <line x1="5" y1="19" x2="5" y2="5" stroke="currentColor" stroke-width="3"></line>
            </svg>
          </button>
          <button type="button" class="player-ctrl-btn btn-play-large" id="expanded-ctrl-play" title="Play / Pause" aria-label="Play or Pause">
            <svg id="expanded-icon-play" viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>
            <svg id="expanded-icon-pause" viewBox="0 0 24 24" width="28" height="28" fill="currentColor" style="display: none;"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
          </button>
          <button type="button" class="player-ctrl-btn" id="expanded-ctrl-next" title="Next" aria-label="Next Track">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor">
              <polygon points="5 4 15 12 5 20 5 4"></polygon>
              <line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="3"></line>
            </svg>
          </button>
          <button type="button" class="player-ctrl-btn" id="expanded-ctrl-repeat" title="Repeat" aria-label="Repeat Mode">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
              <polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
            </svg>
            <span id="expanded-repeat-badge" class="repeat-badge" style="display: none;">1</span>
          </button>
        </div>

        <div class="expanded-secondary-row">
          <button type="button" class="player-pill-btn" id="expanded-fav-btn" aria-label="Favorite Track">
            ❤️ <span id="expanded-fav-label">Like</span>
          </button>
          <button type="button" class="player-pill-btn" id="expanded-speed-btn" aria-label="Playback Speed">1.0x</button>
          <button type="button" class="player-pill-btn" id="expanded-sleep-btn" aria-label="Sleep Timer">
            ⏱ <span id="expanded-sleep-label">Sleep Timer</span>
          </button>
          <button type="button" class="player-pill-btn" id="expanded-download-btn" aria-label="Download Track">
            ⬇ Download
          </button>
          <button type="button" class="player-pill-btn" id="expanded-panic-btn" title="Emergency Hide & Stop Playback" aria-label="Emergency Hide and Stop" style="border-color: var(--mp-danger); color: var(--mp-danger);">
            🛡 Hide+Stop
          </button>
        </div>
      </div>
    `;

    // 3. Queue Drawer
    const queuePanel = document.createElement("div");
    queuePanel.id = "portfolio-queue-panel";
    queuePanel.className = "music-queue-panel";
    queuePanel.style.display = "none";
    queuePanel.setAttribute("role", "dialog");
    queuePanel.setAttribute("aria-label", "Playback Queue");
    queuePanel.innerHTML = `
      <div class="queue-panel-header">
        <h3>Playback Queue <span id="queue-panel-count" style="font-size: 0.78rem; color: var(--mp-muted); font-weight: 500;"></span></h3>
        <div style="display: flex; gap: 6px; align-items: center;">
          <button type="button" class="player-pill-btn" id="queue-shuffle-btn" title="Shuffle Queue">🔀 Shuffle</button>
          <button type="button" class="player-pill-btn" id="queue-clear-btn">Clear</button>
          <button type="button" class="btn-queue-action" id="queue-close-btn" aria-label="Close Queue" style="font-size: 1.4rem;">&times;</button>
        </div>
      </div>
      <div class="queue-panel-list" id="queue-panel-items"></div>
    `;

    // 4. Sleep Timer Modal / Sheet
    const sleepModal = document.createElement("div");
    sleepModal.id = "portfolio-sleep-modal";
    sleepModal.className = "mp-modal-overlay";
    sleepModal.setAttribute("role", "dialog");
    sleepModal.setAttribute("aria-modal", "true");
    sleepModal.setAttribute("aria-label", "Sleep Timer Settings");
    sleepModal.innerHTML = `
      <div class="mp-sheet-card">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
          <h3 style="margin: 0; font-size: 1.05rem;">⏱ Sleep Timer</h3>
          <button type="button" class="btn-queue-action" id="sleep-modal-close" aria-label="Close Sleep Timer" style="font-size: 1.4rem;">&times;</button>
        </div>
        <p id="sleep-active-status" style="font-size: 0.84rem; color: var(--mp-muted); margin: 0 0 8px;">
          Pause playback automatically when timer expires (accurate even if tab sleeps).
        </p>
        <div class="sleep-presets-grid">
          <button type="button" class="sleep-preset-btn" data-sleep-mins="5">5 min</button>
          <button type="button" class="sleep-preset-btn" data-sleep-mins="10">10 min</button>
          <button type="button" class="sleep-preset-btn" data-sleep-mins="15">15 min</button>
          <button type="button" class="sleep-preset-btn" data-sleep-mins="30">30 min</button>
          <button type="button" class="sleep-preset-btn" data-sleep-mins="45">45 min</button>
          <button type="button" class="sleep-preset-btn" data-sleep-mins="60">60 min</button>
        </div>
        <button type="button" class="sleep-preset-btn" id="sleep-after-track-btn" style="width: 100%; margin-bottom: 10px;">
          🎵 Stop after current song finishes
        </button>
        <form id="sleep-custom-form" class="sleep-custom-row">
          <input type="number" id="sleep-custom-minutes" class="sleep-custom-input" min="1" max="360" placeholder="Custom minutes..." aria-label="Custom minutes" />
          <button type="submit" class="player-pill-btn active" style="padding: 8px 16px;">Set</button>
        </form>
        <div id="sleep-cancel-row" style="display: none; margin-top: 12px;">
          <button type="button" id="sleep-cancel-btn" class="sleep-preset-btn" style="width: 100%; border-color: var(--mp-danger); color: var(--mp-danger);">
            Cancel Active Sleep Timer
          </button>
        </div>
      </div>
    `;

    // 5. Privacy Blank Screen Overlay (Modes A & B)
    const privacyOverlay = document.createElement("div");
    privacyOverlay.id = "portfolio-privacy-overlay";
    privacyOverlay.className = "portfolio-privacy-overlay";
    privacyOverlay.setAttribute("role", "dialog");
    privacyOverlay.setAttribute("aria-modal", "true");
    privacyOverlay.setAttribute("aria-label", "Privacy Blank Screen");
    privacyOverlay.innerHTML = `
      <button type="button" id="privacy-restore-btn" class="privacy-restore-btn" aria-label="Restore Interface">
        Restore View
      </button>
    `;

    document.body.appendChild(bottomPlayer);
    document.body.appendChild(modalPlayer);
    document.body.appendChild(queuePanel);
    document.body.appendChild(sleepModal);
    document.body.appendChild(privacyOverlay);

    this.elements = {
      bottomPlayer,
      modalPlayer,
      queuePanel,
      sleepModal,
      privacyOverlay,
      privacyRestoreBtn: document.getElementById("privacy-restore-btn"),
      thumb: document.getElementById("player-thumb"),
      thumbPlaceholder: document.getElementById("player-thumb-placeholder"),
      title: document.getElementById("player-title"),
      artist: document.getElementById("player-artist"),
      loadingPill: document.getElementById("player-loading-pill"),
      playBtn: document.getElementById("ctrl-play"),
      playIcon: document.getElementById("icon-play"),
      pauseIcon: document.getElementById("icon-pause"),
      prevBtn: document.getElementById("ctrl-prev"),
      nextBtn: document.getElementById("ctrl-next"),
      shuffleBtn: document.getElementById("ctrl-shuffle"),
      repeatBtn: document.getElementById("ctrl-repeat"),
      repeatBadge: document.getElementById("repeat-badge"),
      speedBtn: document.getElementById("ctrl-speed-btn"),
      sleepBtn: document.getElementById("ctrl-sleep-btn"),
      sleepLabel: document.getElementById("ctrl-sleep-label"),
      downloadBtn: document.getElementById("ctrl-download-btn"),
      favBtn: document.getElementById("player-fav-btn"),
      timeCurrent: document.getElementById("time-current"),
      timeTotal: document.getElementById("time-total"),
      progressBar: document.getElementById("player-progress-bar"),
      bufferedBar: document.getElementById("player-buffered-bar"),
      scrubberHandle: document.getElementById("player-scrubber-handle"),
      scrubberWrapper: document.getElementById("player-scrubber-wrapper"),
      volumeIcon: document.getElementById("ctrl-volume-icon"),
      volHighIcon: document.getElementById("icon-vol-high"),
      volMuteIcon: document.getElementById("icon-vol-mute"),
      volumeSlider: document.getElementById("ctrl-volume-slider"),
      queueToggle: document.getElementById("ctrl-queue-toggle"),
      queueBadge: document.getElementById("queue-badge"),
      expandToggle: document.getElementById("ctrl-expand-toggle"),
      trackInfo: document.getElementById("player-track-info"),
      // Expanded
      expandedStatusHeading: document.getElementById("expanded-status-heading"),
      expandedThumb: document.getElementById("expanded-thumb"),
      expandedThumbPlaceholder: document.getElementById("expanded-thumb-placeholder"),
      expandedTitle: document.getElementById("expanded-title"),
      expandedArtist: document.getElementById("expanded-artist"),
      expandedAlbum: document.getElementById("expanded-album"),
      expandedGenre: document.getElementById("expanded-genre-tag"),
      expandedStatsTag: document.getElementById("expanded-stats-tag"),
      expandedTimeCurrent: document.getElementById("expanded-time-current"),
      expandedTimeTotal: document.getElementById("expanded-time-total"),
      expandedProgressBar: document.getElementById("expanded-progress-bar"),
      expandedBufferedBar: document.getElementById("expanded-buffered-bar"),
      expandedScrubberHandle: document.getElementById("expanded-scrubber-handle"),
      expandedScrubberWrapper: document.getElementById("expanded-scrubber-wrapper"),
      expandedPlayBtn: document.getElementById("expanded-ctrl-play"),
      expandedPlayIcon: document.getElementById("expanded-icon-play"),
      expandedPauseIcon: document.getElementById("expanded-icon-pause"),
      expandedPrevBtn: document.getElementById("expanded-ctrl-prev"),
      expandedNextBtn: document.getElementById("expanded-ctrl-next"),
      expandedShuffleBtn: document.getElementById("expanded-ctrl-shuffle"),
      expandedRepeatBtn: document.getElementById("expanded-ctrl-repeat"),
      expandedRepeatBadge: document.getElementById("expanded-repeat-badge"),
      expandedSpeedBtn: document.getElementById("expanded-speed-btn"),
      expandedFavBtn: document.getElementById("expanded-fav-btn"),
      expandedFavLabel: document.getElementById("expanded-fav-label"),
      expandedSleepBtn: document.getElementById("expanded-sleep-btn"),
      expandedSleepLabel: document.getElementById("expanded-sleep-label"),
      expandedDownloadBtn: document.getElementById("expanded-download-btn"),
      expandedPanicBtn: document.getElementById("expanded-panic-btn"),
      expandedStealthBtn: document.getElementById("btn-expanded-stealth"),
      closeExpandedBtn: document.getElementById("btn-close-expanded"),
      expandedQueueToggle: document.getElementById("btn-queue-expanded-toggle"),
      // Queue panel
      queueItems: document.getElementById("queue-panel-items"),
      queuePanelCount: document.getElementById("queue-panel-count"),
      queueShuffleBtn: document.getElementById("queue-shuffle-btn"),
      queueClearBtn: document.getElementById("queue-clear-btn"),
      queueCloseBtn: document.getElementById("queue-close-btn"),
      // Sleep modal
      sleepStatusText: document.getElementById("sleep-active-status"),
      sleepAfterTrackBtn: document.getElementById("sleep-after-track-btn"),
      sleepCustomForm: document.getElementById("sleep-custom-form"),
      sleepCustomInput: document.getElementById("sleep-custom-minutes"),
      sleepCancelRow: document.getElementById("sleep-cancel-row"),
      sleepCancelBtn: document.getElementById("sleep-cancel-btn"),
      sleepModalClose: document.getElementById("sleep-modal-close"),
    };
  }

  // =========================================================================
  // PRIVACY MODES (MODE A: EMERGENCY HIDE + STOP | MODE B: VISUAL BLANK ONLY)
  // =========================================================================

  activatePrivacyMode(mode) {
    if (this.privacyMode === mode) return;
    if (!this.privacyMode) {
      this._savedDocTitle = document.title;
    }
    this.privacyMode = mode;

    if (mode === "emergency_stop") {
      // Immediately pause audio, preserve queue & exact playback position
      this.engine.pause();
      document.title = "Blank Page";
      this.elements.privacyRestoreBtn.textContent = "Restore View";
      this.elements.privacyRestoreBtn.setAttribute(
        "aria-label",
        "Restore hidden music interface (playback remains paused)"
      );
    } else {
      // Visual blank mode: keep audio running uninterrupted!
      document.title = "Audio Focus";
      this.elements.privacyRestoreBtn.textContent = "Show Screen";
      this.elements.privacyRestoreBtn.setAttribute(
        "aria-label",
        "Show music interface while continuing playback"
      );
    }

    document.body.classList.add("privacy-veil-active");
    this.elements.privacyOverlay.classList.add("active");
    this.elements.privacyRestoreBtn.focus();
  }

  restorePrivacyMode() {
    if (!this.privacyMode) return;
    const prevMode = this.privacyMode;
    this.privacyMode = null;

    document.body.classList.remove("privacy-veil-active");
    this.elements.privacyOverlay.classList.remove("active");
    if (this._savedDocTitle) {
      document.title = this._savedDocTitle;
    }

    // Notice: emergency_stop explicitly keeps playback paused so user must press Play intentionally;
    // visual_blank kept audio running so restoring never restarts or interrupts the playing track!
    if (prevMode === "emergency_stop") {
      this._updatePlayButtonState(false);
    }
  }

  // =========================================================================
  // DOWNLOAD HELPER FOR CURRENT SONG
  // =========================================================================

  async downloadSongWithState(song, btnEl = null) {
    if (!song || !window.MusicApi) return;
    if (song.allowDownload === false) {
      this.showToast("Downloads are disabled for this track.", true);
      return;
    }

    const originalHtml = btnEl ? btnEl.innerHTML : "";
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = "Preparing...";
    }

    try {
      const prep = await window.MusicApi.prepareSingleDownload(song._id || song.id);
      const absUrl = window.MusicApi.getDownloadAbsoluteUrl(prep.downloadUrl);
      const a = document.createElement("a");
      a.href = absUrl;
      a.setAttribute("download", prep.filename || "");
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 1500);
      this.showToast(`Downloading: ${prep.filename}`);
    } catch (err) {
      this.showToast(err.message || "Download failed.", true);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = originalHtml;
      }
    }
  }

  _bindEngineEvents() {
    this.engine.on("play", (song) => {
      this._updatePlayButtonState(true);
      if (song) {
        this.playlists.addRecent(song);
      }
    });

    this.engine.on("pause", () => {
      this._updatePlayButtonState(false);
    });

    this.engine.on("loadingstate", ({ isLoading, isStalled }) => {
      this.elements.playBtn.classList.toggle("is-buffering", Boolean(isLoading));
      this.elements.expandedPlayBtn.classList.toggle("is-buffering", Boolean(isLoading));
      if (this.elements.loadingPill) {
        this.elements.loadingPill.classList.toggle("active", Boolean(isLoading || isStalled));
        this.elements.loadingPill.textContent = isStalled
          ? "Network stalled, buffering..."
          : "Loading audio...";
      }
      if (this.elements.expandedStatusHeading) {
        this.elements.expandedStatusHeading.textContent = isStalled
          ? "Reconnecting..."
          : isLoading
            ? "Buffering..."
            : "Now Playing";
      }
    });

    this.engine.on("trackloaded", (song) => {
      this._renderTrackInfo(song);
      this._renderQueueList();
    });

    this.engine.on("timeupdate", ({ currentTime, duration, progress }) => {
      if (!this.isScrubbing) {
        this.elements.timeCurrent.textContent = formatTime(currentTime);
        this.elements.expandedTimeCurrent.textContent = formatTime(currentTime);
        this.elements.progressBar.style.width = `${progress}%`;
        this.elements.scrubberHandle.style.left = `${progress}%`;
        this.elements.expandedProgressBar.style.width = `${progress}%`;
        if (this.elements.expandedScrubberHandle) {
          this.elements.expandedScrubberHandle.style.left = `${progress}%`;
        }
        this._savePlaybackPosition(currentTime);
      }
    });

    this.engine.on("loadedmetadata", ({ duration }) => {
      this.elements.timeTotal.textContent = formatTime(duration);
      this.elements.expandedTimeTotal.textContent = formatTime(duration);
    });

    this.engine.on("buffered", ({ bufferedPercent }) => {
      this.elements.bufferedBar.style.width = `${bufferedPercent}%`;
      this.elements.expandedBufferedBar.style.width = `${bufferedPercent}%`;
    });

    this.engine.on("ended", (info) => {
      if (info && info.stoppedBySleepTimer) {
        this._updatePlayButtonState(false);
        return;
      }
      const nextSong = this.queue.next();
      if (nextSong) {
        this.engine.load(nextSong, true);
      } else {
        this._updatePlayButtonState(false);
      }
    });

    this.engine.on("volumechange", ({ volume, isMuted }) => {
      this.elements.volumeSlider.value = volume;
      const muted = isMuted || volume === 0;
      this.elements.volHighIcon.style.display = muted ? "none" : "inline";
      this.elements.volMuteIcon.style.display = muted ? "inline" : "none";
    });

    this.engine.on("ratechange", ({ playbackRate }) => {
      const text = `${playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}x`;
      this.elements.speedBtn.textContent = text;
      this.elements.expandedSpeedBtn.textContent = text;
    });

    this.engine.on("sleeptimer", (state) => {
      this._renderSleepState(state);
    });

    this.engine.on("sleepexpired", ({ reason }) => {
      this._renderSleepState(this.engine.getSleepState());
      this.showToast(
        reason === "after_track"
          ? "Sleep timer ended after track completion."
          : "Sleep timer expired — playback paused."
      );
    });

    this.engine.on("error", ({ message }) => {
      this.showToast(message, true);
    });

    this.engine.on("autoplayblocked", ({ message }) => {
      this.showToast(message, false);
    });
  }

  _renderSleepState(state) {
    if (!state) return;
    const { active, afterTrack, remainingSeconds } = state;

    this.elements.sleepBtn.classList.toggle("active", active);
    this.elements.expandedSleepBtn.classList.toggle("active", active);
    this.elements.sleepCancelRow.style.display = active ? "block" : "none";
    this.elements.sleepAfterTrackBtn.classList.toggle("active", afterTrack);

    if (afterTrack) {
      this.elements.sleepLabel.textContent = "1 Song";
      this.elements.expandedSleepLabel.textContent = "After Song";
      this.elements.sleepStatusText.textContent = "Playback will pause automatically after the current song ends.";
    } else if (active && remainingSeconds > 0) {
      const formatted = formatTime(remainingSeconds);
      this.elements.sleepLabel.textContent = formatted;
      this.elements.expandedSleepLabel.textContent = `Sleep ${formatted}`;
      this.elements.sleepStatusText.textContent = `Time remaining: ${formatted} until playback pauses.`;
    } else {
      this.elements.sleepLabel.textContent = "Sleep";
      this.elements.expandedSleepLabel.textContent = "Sleep Timer";
      this.elements.sleepStatusText.textContent =
        "Pause playback automatically when timer expires (accurate even if tab sleeps).";
    }
  }

  showToast(message, isError = false) {
    let toast = document.getElementById("music-player-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "music-player-toast";
      toast.style.cssText = `
        position: fixed;
        bottom: calc(96px + env(safe-area-inset-bottom, 0px));
        left: 50%;
        transform: translateX(-50%);
        background: rgba(15, 23, 42, 0.96);
        color: #fff;
        padding: 9px 18px;
        border-radius: 999px;
        font-size: 0.85rem;
        font-weight: 500;
        z-index: 10090;
        max-width: min(92vw, 440px);
        text-align: center;
        box-shadow: 0 8px 24px rgba(0,0,0,0.35);
        border: 1px solid rgba(255,255,255,0.12);
        pointer-events: none;
        transition: opacity 0.25s ease;
      `;
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.borderColor = isError ? "#f43f5e" : "rgba(56, 189, 248, 0.45)";
    toast.style.color = isError ? "#fecdd3" : "#f8fafc";
    toast.style.opacity = "1";
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      toast.style.opacity = "0";
    }, 3600);
  }

  _bindQueueEvents() {
    this.queue.on("queuechanged", ({ currentSong }) => {
      this._updateQueueBadge();
      this._renderQueueList();
      if (
        currentSong &&
        (!this.engine.currentSong ||
          (this.engine.currentSong._id || this.engine.currentSong.id) !==
            (currentSong._id || currentSong.id))
      ) {
        this._renderTrackInfo(currentSong);
      }
    });

    this.queue.on("currentsongchanged", (song) => {
      if (song) {
        this.engine.load(song, true);
      }
    });

    this.queue.on("shufflechanged", (isShuffle) => {
      this.elements.shuffleBtn.classList.toggle("active", isShuffle);
      this.elements.expandedShuffleBtn.classList.toggle("active", isShuffle);
    });

    this.queue.on("repeatchanged", (mode) => {
      this._updateRepeatUI(mode);
    });

    this.playlists.on("favoriteschanged", ({ songId, isFavorite, likeCount }) => {
      const current = this.engine.currentSong || this.queue.getCurrentSong();
      if (current && (!songId || (current._id || current.id) === songId)) {
        const curId = current._id || current.id;
        this._updateFavoriteUI(
          typeof isFavorite === "boolean" ? isFavorite : this.playlists.isFavorite(curId),
          typeof likeCount === "number" ? likeCount : current.likeCount
        );
      }
    });
  }

  _bindUIEvents() {
    const handleTogglePlay = () => {
      if (!this.engine.currentSong) {
        const first = this.queue.getCurrentSong() || this.queue.queue[0];
        if (first) this.engine.load(first, true);
      } else {
        this.engine.togglePlay();
      }
    };
    this.elements.playBtn.addEventListener("click", handleTogglePlay);
    this.elements.expandedPlayBtn.addEventListener("click", handleTogglePlay);

    const handlePrev = () => {
      if (this.engine.currentTime > 3) {
        this.engine.seek(0);
      } else {
        const prev = this.queue.previous();
        if (prev) this.engine.load(prev, true);
      }
    };
    const handleNext = () => {
      const next = this.queue.next();
      if (next) this.engine.load(next, true);
    };

    this.elements.prevBtn.addEventListener("click", handlePrev);
    this.elements.expandedPrevBtn.addEventListener("click", handlePrev);
    this.elements.nextBtn.addEventListener("click", handleNext);
    this.elements.expandedNextBtn.addEventListener("click", handleNext);
    this.engine.on("previoustrack", handlePrev);
    this.engine.on("nexttrack", handleNext);

    const handleShuffle = () => this.queue.toggleShuffle();
    this.elements.shuffleBtn.addEventListener("click", handleShuffle);
    this.elements.expandedShuffleBtn.addEventListener("click", handleShuffle);
    this.elements.queueShuffleBtn.addEventListener("click", handleShuffle);

    const handleRepeat = () => this.queue.cycleRepeat();
    this.elements.repeatBtn.addEventListener("click", handleRepeat);
    this.elements.expandedRepeatBtn.addEventListener("click", handleRepeat);

    const speeds = [1.0, 1.25, 1.5, 2.0, 0.75];
    const handleSpeed = () => {
      const curr = this.engine.playbackRate;
      let nextIdx = speeds.findIndex((s) => Math.abs(s - curr) < 0.05) + 1;
      if (nextIdx >= speeds.length) nextIdx = 0;
      this.engine.setPlaybackRate(speeds[nextIdx]);
    };
    this.elements.speedBtn.addEventListener("click", handleSpeed);
    this.elements.expandedSpeedBtn.addEventListener("click", handleSpeed);

    this.elements.volumeSlider.addEventListener("input", (e) => {
      this.engine.setVolume(parseFloat(e.target.value));
    });
    this.elements.volumeIcon.addEventListener("click", () => {
      this.engine.toggleMute();
    });

    const handleFavorite = async () => {
      const current = this.engine.currentSong || this.queue.getCurrentSong();
      if (current) {
        try {
          await this.playlists.toggleFavorite(current);
        } catch (err) {
          this.showToast(err.message || "Could not update favorite", true);
        }
      }
    };
    this.elements.favBtn.addEventListener("click", handleFavorite);
    this.elements.expandedFavBtn.addEventListener("click", handleFavorite);

    // Download active track
    this.elements.downloadBtn.addEventListener("click", () => {
      const current = this.engine.currentSong || this.queue.getCurrentSong();
      this.downloadSongWithState(current, null);
    });
    this.elements.expandedDownloadBtn.addEventListener("click", () => {
      const current = this.engine.currentSong || this.queue.getCurrentSong();
      this.downloadSongWithState(current, this.elements.expandedDownloadBtn);
    });

    // Privacy Triggers inside Expanded Player
    this.elements.expandedPanicBtn.addEventListener("click", () => {
      this.activatePrivacyMode("emergency_stop");
    });
    this.elements.expandedStealthBtn.addEventListener("click", () => {
      this.activatePrivacyMode("visual_blank");
    });
    this.elements.privacyRestoreBtn.addEventListener("click", () => {
      this.restorePrivacyMode();
    });

    // Sleep Timer Controls
    const openSleepModal = () => {
      this._renderSleepState(this.engine.getSleepState());
      this.elements.sleepModal.classList.add("open");
    };
    const closeSleepModal = () => {
      this.elements.sleepModal.classList.remove("open");
    };
    this.elements.sleepBtn.addEventListener("click", openSleepModal);
    this.elements.expandedSleepBtn.addEventListener("click", openSleepModal);
    this.elements.sleepModalClose.addEventListener("click", closeSleepModal);
    this.elements.sleepModal.addEventListener("click", (e) => {
      if (e.target === this.elements.sleepModal) closeSleepModal();
    });

    this.elements.sleepModal.querySelectorAll("[data-sleep-mins]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mins = parseInt(btn.dataset.sleepMins, 10);
        this.engine.setSleepTimerMinutes(mins);
        closeSleepModal();
        this.showToast(`Sleep timer set for ${mins} minutes.`);
      });
    });

    this.elements.sleepAfterTrackBtn.addEventListener("click", () => {
      this.engine.setSleepAfterCurrentTrack(true);
      closeSleepModal();
      this.showToast("Playback will stop after this song.");
    });

    this.elements.sleepCustomForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const mins = parseFloat(this.elements.sleepCustomInput.value);
      if (!mins || mins < 1 || mins > 360) {
        this.showToast("Enter a duration between 1 and 360 minutes.", true);
        return;
      }
      this.engine.setSleepTimerMinutes(mins);
      this.elements.sleepCustomInput.value = "";
      closeSleepModal();
      this.showToast(`Sleep timer set for ${mins} minutes.`);
    });

    this.elements.sleepCancelBtn.addEventListener("click", () => {
      this.engine.cancelSleepTimer();
      closeSleepModal();
      this.showToast("Sleep timer cancelled.");
    });

    // Queue Drawer Controls
    this.elements.queueToggle.addEventListener("click", () => this.toggleQueuePanel());
    this.elements.expandedQueueToggle.addEventListener("click", () => this.toggleQueuePanel());
    this.elements.queueCloseBtn.addEventListener("click", () => this.toggleQueuePanel(false));
    this.elements.queueClearBtn.addEventListener("click", () => this.queue.clear(true));

    // Fullscreen / Expanded Sheet Toggle
    this.elements.expandToggle.addEventListener("click", () => this.toggleExpandedPlayer(true));
    this.elements.trackInfo.addEventListener("click", (e) => {
      if (e.target.closest("#player-fav-btn")) return;
      this.toggleExpandedPlayer(true);
    });
    this.elements.closeExpandedBtn.addEventListener("click", () => this.toggleExpandedPlayer(false));

    // Swipe-down gesture to dismiss expanded player on mobile
    let touchStartY = 0;
    let touchStartX = 0;
    this.elements.modalPlayer.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches && e.touches[0]) {
          touchStartY = e.touches[0].clientY;
          touchStartX = e.touches[0].clientX;
        }
      },
      { passive: true }
    );

    this.elements.modalPlayer.addEventListener(
      "touchend",
      (e) => {
        if (e.changedTouches && e.changedTouches[0]) {
          const deltaY = e.changedTouches[0].clientY - touchStartY;
          const deltaX = Math.abs(e.changedTouches[0].clientX - touchStartX);
          if (deltaY > 75 && deltaX < 80) {
            this.toggleExpandedPlayer(false);
          }
        }
      },
      { passive: true }
    );

    // Interactive Scrubbers
    this._setupScrubber(this.elements.scrubberWrapper);
    this._setupScrubber(this.elements.expandedScrubberWrapper);
  }

  _setupScrubber(wrapper) {
    if (!wrapper) return;

    const onSeek = (clientX) => {
      const rect = wrapper.getBoundingClientRect();
      if (!rect.width) return 0;
      const clickX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const percent = clickX / rect.width;
      const targetTime = percent * (this.engine.duration || 0);

      this.elements.progressBar.style.width = `${percent * 100}%`;
      this.elements.scrubberHandle.style.left = `${percent * 100}%`;
      this.elements.expandedProgressBar.style.width = `${percent * 100}%`;
      if (this.elements.expandedScrubberHandle) {
        this.elements.expandedScrubberHandle.style.left = `${percent * 100}%`;
      }
      this.elements.timeCurrent.textContent = formatTime(targetTime);
      this.elements.expandedTimeCurrent.textContent = formatTime(targetTime);
      return targetTime;
    };

    wrapper.addEventListener("mousedown", (e) => {
      this.isScrubbing = true;
      onSeek(e.clientX);
      const onMouseMove = (moveEvt) => {
        if (this.isScrubbing) onSeek(moveEvt.clientX);
      };
      const onMouseUp = (upEvt) => {
        if (this.isScrubbing) {
          const finalTime = onSeek(upEvt.clientX);
          this.engine.seek(finalTime);
          this.isScrubbing = false;
        }
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    });

    wrapper.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length > 0) {
          this.isScrubbing = true;
          onSeek(e.touches[0].clientX);
        }
      },
      { passive: true }
    );
    wrapper.addEventListener(
      "touchmove",
      (e) => {
        if (this.isScrubbing && e.touches.length > 0) onSeek(e.touches[0].clientX);
      },
      { passive: true }
    );
    wrapper.addEventListener("touchend", (e) => {
      if (this.isScrubbing && e.changedTouches.length > 0) {
        const finalTime = onSeek(e.changedTouches[0].clientX);
        this.engine.seek(finalTime);
        this.isScrubbing = false;
      }
    });
  }

  _bindKeyboardShortcuts() {
    window.addEventListener("keydown", (e) => {
      if (this.privacyMode) return; // Don't steal keys while hidden screen modal is active

      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        document.activeElement?.isContentEditable
      ) {
        return;
      }

      const isHireGameActive =
        document.getElementById("game-overlay") &&
        !document.getElementById("game-overlay").hasAttribute("hidden");
      const isApocalypseActive = document.body.classList.contains("ats-apocalypse-active");
      const isPaletteActive =
        document.getElementById("palette-overlay") &&
        !document.getElementById("palette-overlay").hasAttribute("hidden");
      const isTerminalActive =
        document.getElementById("terminal-overlay") &&
        !document.getElementById("terminal-overlay").hasAttribute("hidden");
      if (isHireGameActive || isApocalypseActive || isPaletteActive || isTerminalActive) return;

      switch (e.code) {
        case "Space":
          e.preventDefault();
          if (this.engine.currentSong) this.engine.togglePlay();
          else {
            const first = this.queue.getCurrentSong() || this.queue.queue[0];
            if (first) this.engine.load(first, true);
          }
          break;
        case "ArrowLeft":
          e.preventDefault();
          this.engine.seekRelative(-5);
          break;
        case "ArrowRight":
          e.preventDefault();
          this.engine.seekRelative(5);
          break;
        case "ArrowUp":
          e.preventDefault();
          this.engine.setVolume(this.engine.volume + 0.05);
          break;
        case "ArrowDown":
          e.preventDefault();
          this.engine.setVolume(this.engine.volume - 0.05);
          break;
        case "KeyN":
          e.preventDefault();
          {
            const next = this.queue.next();
            if (next) this.engine.load(next, true);
          }
          break;
        case "KeyP":
          e.preventDefault();
          if (this.engine.currentTime > 3) this.engine.seek(0);
          else {
            const prev = this.queue.previous();
            if (prev) this.engine.load(prev, true);
          }
          break;
        case "KeyM":
          this.engine.toggleMute();
          break;
        case "KeyS":
          this.queue.toggleShuffle();
          break;
        case "KeyR":
          this.queue.cycleRepeat();
          break;
        case "KeyQ":
          this.toggleQueuePanel();
          break;
        case "Escape":
          this.elements.sleepModal.classList.remove("open");
          if (this.isQueueOpen) this.toggleQueuePanel(false);
          else if (this.isExpanded) this.toggleExpandedPlayer(false);
          break;
      }
    });
  }

  _updatePlayButtonState(isPlaying) {
    this.elements.playIcon.style.display = isPlaying ? "none" : "inline";
    this.elements.pauseIcon.style.display = isPlaying ? "inline" : "none";
    this.elements.expandedPlayIcon.style.display = isPlaying ? "none" : "inline";
    this.elements.expandedPauseIcon.style.display = isPlaying ? "inline" : "none";
  }

  _updateRepeatUI(mode) {
    const isRepeat = mode !== "off";
    this.elements.repeatBtn.classList.toggle("active", isRepeat);
    this.elements.expandedRepeatBtn.classList.toggle("active", isRepeat);
    const badgeDisp = mode === "one" ? "flex" : "none";
    this.elements.repeatBadge.style.display = badgeDisp;
    this.elements.expandedRepeatBadge.style.display = badgeDisp;
  }

  _updateFavoriteUI(isFavorite, likeCount = null) {
    this.elements.favBtn.classList.toggle("active", isFavorite);
    this.elements.expandedFavBtn.classList.toggle("active", isFavorite);
    this.elements.expandedFavLabel.textContent =
      typeof likeCount === "number" ? `${likeCount}` : isFavorite ? "Liked" : "Like";
  }

  _updateQueueBadge() {
    const count = this.queue.queue.length;
    this.elements.queueBadge.style.display = count > 0 ? "inline" : "none";
    this.elements.queueBadge.textContent = String(count);
    if (this.elements.queuePanelCount) {
      this.elements.queuePanelCount.textContent = count > 0 ? `(${count})` : "";
    }
  }

  _renderTrackInfo(song) {
    if (!song) return;

    this.elements.bottomPlayer.classList.add("visible");
    document.body.classList.add("has-music-player");

    const title = song.title || "Untitled Track";
    const artist = song.artist || "Unknown Artist";
    const album = song.album || "";
    const genre = song.genre || "";
    const songId = song._id || song.id;

    this.elements.title.textContent = title;
    this.elements.artist.textContent = artist;
    this.elements.expandedTitle.textContent = title;
    this.elements.expandedArtist.textContent = artist;
    this.elements.expandedAlbum.textContent = album ? `Album: ${album}` : "";
    this.elements.expandedGenre.textContent = genre || "Track";
    this.elements.expandedStatsTag.textContent = `${song.playCount || 0} plays • ${song.likeCount || 0} likes`;

    const canDownload = song.allowDownload !== false;
    this.elements.downloadBtn.style.opacity = canDownload ? "1" : "0.38";
    this.elements.downloadBtn.title = canDownload
      ? "Download Current Track"
      : "Download disabled by admin";
    this.elements.expandedDownloadBtn.disabled = !canDownload;
    this.elements.expandedDownloadBtn.style.opacity = canDownload ? "1" : "0.45";

    const coverUrl = song.coverArtKey && window.MusicApi
      ? window.MusicApi.getCoverUrl(songId)
      : song.coverArtUrl || "";

    if (coverUrl && !coverUrl.includes("undefined")) {
      this.elements.thumb.src = coverUrl;
      this.elements.thumb.style.display = "block";
      this.elements.thumbPlaceholder.style.display = "none";

      this.elements.expandedThumb.src = coverUrl;
      this.elements.expandedThumb.style.display = "block";
      this.elements.expandedThumbPlaceholder.style.display = "none";
    } else {
      this.elements.thumb.style.display = "none";
      this.elements.thumbPlaceholder.style.display = "flex";
      this.elements.expandedThumb.style.display = "none";
      this.elements.expandedThumbPlaceholder.style.display = "flex";
    }

    const totalSec = song.duration || this.engine.duration || 0;
    this.elements.timeTotal.textContent = formatTime(totalSec);
    this.elements.expandedTimeTotal.textContent = formatTime(totalSec);

    this._updateFavoriteUI(this.playlists.isFavorite(songId), song.likeCount);
  }

  _renderQueueList() {
    if (!this.elements.queueItems) return;
    const { queue, currentIndex } = this.queue;

    if (queue.length === 0) {
      this.elements.queueItems.innerHTML = `<p style="padding: 24px; text-align: center; color: var(--mp-muted);">Queue is empty. Click any track or add songs to build your up-next list.</p>`;
      return;
    }

    this.elements.queueItems.innerHTML = "";
    queue.forEach((song, idx) => {
      const isCurrent = idx === currentIndex;
      const item = document.createElement("div");
      item.className = `queue-item ${isCurrent ? "current" : ""}`;
      item.dataset.idx = String(idx);
      item.innerHTML = `
        <span class="queue-drag-handle" title="Drag to reorder" aria-label="Drag handle">⋮⋮</span>
        <div class="queue-item-info">
          <div class="queue-item-title">${isCurrent ? "▶ " : ""}${escapeHtml(song.title || "Untitled")}</div>
          <div class="queue-item-artist">${escapeHtml(song.artist || "Unknown")} • ${formatTime(song.duration)}</div>
        </div>
        <div class="queue-item-actions">
          <button type="button" class="btn-queue-action btn-q-up" title="Move Up" aria-label="Move Up" ${idx === 0 ? "disabled" : ""}>▲</button>
          <button type="button" class="btn-queue-action btn-q-down" title="Move Down" aria-label="Move Down" ${idx === queue.length - 1 ? "disabled" : ""}>▼</button>
          <button type="button" class="btn-queue-action btn-q-remove" title="Remove" aria-label="Remove from Queue">&times;</button>
        </div>
      `;

      item.querySelector(".queue-item-info").addEventListener("click", () => {
        this.queue.jumpTo(idx);
      });
      item.querySelector(".btn-q-up").addEventListener("click", (e) => {
        e.stopPropagation();
        if (idx > 0) this.queue.move(idx, idx - 1);
      });
      item.querySelector(".btn-q-down").addEventListener("click", (e) => {
        e.stopPropagation();
        if (idx < queue.length - 1) this.queue.move(idx, idx + 1);
      });
      item.querySelector(".btn-q-remove").addEventListener("click", (e) => {
        e.stopPropagation();
        this.queue.removeAt(idx);
      });

      // Touch & Pointer Drag-and-Drop Reorder on Queue Handle
      const handle = item.querySelector(".queue-drag-handle");
      this._bindQueueDragHandle(handle, item, idx);

      this.elements.queueItems.appendChild(item);
    });
  }

  _bindQueueDragHandle(handle, rowEl, fromIndex) {
    if (!handle) return;
    handle.addEventListener("pointerdown", (startEvt) => {
      startEvt.preventDefault();
      rowEl.classList.add("dragging");
      let currentTargetIdx = fromIndex;

      const onPointerMove = (moveEvt) => {
        const rows = Array.from(this.elements.queueItems.querySelectorAll(".queue-item"));
        for (let i = 0; i < rows.length; i++) {
          const rect = rows[i].getBoundingClientRect();
          if (moveEvt.clientY >= rect.top && moveEvt.clientY <= rect.bottom) {
            currentTargetIdx = i;
            break;
          }
        }
      };

      const onPointerUp = () => {
        rowEl.classList.remove("dragging");
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        if (currentTargetIdx !== fromIndex) {
          this.queue.move(fromIndex, currentTargetIdx);
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
    });
  }

  toggleExpandedPlayer(force) {
    this.isExpanded = typeof force === "boolean" ? force : !this.isExpanded;
    this.elements.modalPlayer.style.display = this.isExpanded ? "flex" : "none";
    document.body.style.overflow = this.isExpanded ? "hidden" : "";
  }

  toggleQueuePanel(force) {
    this.isQueueOpen = typeof force === "boolean" ? force : !this.isQueueOpen;
    this.elements.queuePanel.style.display = this.isQueueOpen ? "flex" : "none";
    if (this.isQueueOpen) this._renderQueueList();
  }

  _savePlaybackPosition(currentTime) {
    try {
      const now = Date.now();
      if (this._lastPosSave && now - this._lastPosSave < 2000) return;
      this._lastPosSave = now;
      if (this.engine.currentSong) {
        const state = {
          songId: this.engine.currentSong._id || this.engine.currentSong.id,
          currentTime,
          isPlaying: this.engine.isPlaying,
        };
        localStorage.setItem("portfolio_music_last_pos", JSON.stringify(state));
      }
    } catch (_e) {}
  }

  _restoreLastPlayedState() {
    try {
      const raw = localStorage.getItem("portfolio_music_last_pos");
      if (raw) {
        const parsed = JSON.parse(raw);
        const current = this.queue.getCurrentSong();
        if (current && (current._id || current.id) === parsed.songId) {
          this.engine.load(current, false, parsed.currentTime);
          this._renderTrackInfo(current);
        } else if (current) {
          this.engine.load(current, false, 0);
          this._renderTrackInfo(current);
        }
      } else {
        const current = this.queue.getCurrentSong();
        if (current) {
          this.engine.load(current, false, 0);
          this._renderTrackInfo(current);
        }
      }
    } catch (_e) {}

    this._updateRepeatUI(this.queue.repeatMode);
    this.elements.shuffleBtn.classList.toggle("active", this.queue.isShuffle);
    this.elements.expandedShuffleBtn.classList.toggle("active", this.queue.isShuffle);
    this.elements.volumeSlider.value = this.engine.volume;
    const rate = this.engine.playbackRate;
    const rateText = `${rate.toFixed(rate % 1 === 0 ? 1 : 2)}x`;
    this.elements.speedBtn.textContent = rateText;
    this.elements.expandedSpeedBtn.textContent = rateText;
    this._updateQueueBadge();
    this._renderSleepState(this.engine.getSleepState());
  }
}

if (typeof window !== "undefined") {
  window.PlayerUI = PlayerUI;
}
