// Frontend Access-Control Gate, Countdown Timer, Heartbeat & Expiration Handler
import { MusicApi } from "/js/music/music-api.js";

const EXPIRED_EXACT_MESSAGE =
  "Your music access session has expired. Refresh the page and enter the access code again to request access.";

function formatCountdown(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export class MusicAccessController {
  constructor({ onSessionExpired } = {}) {
    this.onSessionExpired = onSessionExpired || null;
    this.session = null;
    this.expiresAtMs = 0;
    this.clockOffsetMs = 0;
    this.countdownInterval = null;
    this.heartbeatInterval = null;
    this.isExpired = false;
    this._boundEvents = false;
    this._gateEl = null;
  }

  _bindGlobalRevocation() {
    if (this._boundEvents) return;
    this._boundEvents = true;

    window.addEventListener("music-access-revoked", (ev) => {
      if (this.isExpired) return;
      const reason = ev?.detail?.code || "SESSION_EXPIRED";
      if (reason === "SESSION_EXPIRED" || reason === "ADMIN_TERMINATED") {
        this.handleExpiration(ev?.detail?.message);
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.session && !this.isExpired) {
        this._tickCountdown();
        this._sendHeartbeat();
      }
    });
  }

  _ensureGateOverlay() {
    if (this._gateEl && document.body.contains(this._gateEl)) return this._gateEl;
    let el = document.getElementById("music-access-gate-screen");
    if (!el) {
      el = document.createElement("div");
      el.id = "music-access-gate-screen";
      el.className = "m-access-gate-overlay";
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-modal", "true");
      el.style.display = "none";
      document.body.appendChild(el);
    }
    this._gateEl = el;
    return el;
  }

  _hideGateOverlay() {
    const el = this._ensureGateOverlay();
    el.style.display = "none";
    document.documentElement.classList.remove("music-access-pending");
    document.body.classList.remove("music-access-locked");
  }

  _purgeVisibleMusicDom() {
    try {
      ["m-view-container", "songs-container"].forEach((id) => {
        const node = document.getElementById(id);
        if (node) node.innerHTML = "";
      });
    } catch (_e) {}
  }

  _showGateScreen({ icon = "🔒", title, message, tone = "default", primaryLabel, onPrimary, secondaryLabel, onSecondary }) {
    const el = this._ensureGateOverlay();
    document.documentElement.classList.add("music-access-pending");
    document.body.classList.add("music-access-locked");
    this._purgeVisibleMusicDom();
    el.style.display = "flex";
    el.innerHTML = `
      <div class="m-access-gate-card m-access-tone-${tone}">
        <div class="m-access-gate-icon" aria-hidden="true">${icon}</div>
        <h2 class="m-access-gate-title">${this._esc(title)}</h2>
        <p class="m-access-gate-msg">${this._esc(message)}</p>
        <div class="m-access-gate-actions">
          ${primaryLabel ? `<button type="button" id="m-access-primary-btn" class="m-btn m-btn-primary">${this._esc(primaryLabel)}</button>` : ""}
          ${secondaryLabel ? `<button type="button" id="m-access-secondary-btn" class="m-btn m-btn-ghost">${this._esc(secondaryLabel)}</button>` : ""}
          <a href="/" class="m-btn m-btn-ghost" data-no-spa="true">&larr; Back to Portfolio</a>
        </div>
      </div>
    `;
    const pBtn = document.getElementById("m-access-primary-btn");
    const sBtn = document.getElementById("m-access-secondary-btn");
    if (pBtn && typeof onPrimary === "function") pBtn.addEventListener("click", onPrimary);
    if (sBtn && typeof onSecondary === "function") sBtn.addEventListener("click", onSecondary);
  }

  _esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  _stopAudioImmediately() {
    try {
      const shared = window.sharedAudioPlayer;
      if (shared?.engine) {
        shared.engine.pause();
        if (typeof shared.engine.cancelSleepTimer === "function") {
          shared.engine.cancelSleepTimer();
        }
        if (shared.engine.audio) {
          shared.engine.audio.pause();
          shared.engine.audio.removeAttribute("src");
          shared.engine.audio.load();
        }
      }
      document.querySelectorAll("audio").forEach((a) => {
        a.pause();
        a.removeAttribute("src");
        a.load();
      });
    } catch (_e) {}
  }

  _startTimers(session) {
    this.isExpired = false;
    this.session = session;
    const serverNowMs = session.serverNow ? new Date(session.serverNow).getTime() : Date.now();
    this.clockOffsetMs = serverNowMs - Date.now();
    this.expiresAtMs = new Date(session.expiresAt).getTime();

    this._stopTimers();
    this._tickCountdown();
    this.countdownInterval = setInterval(() => this._tickCountdown(), 1000);
    this.heartbeatInterval = setInterval(() => this._sendHeartbeat(), 25000);
  }

  _stopTimers() {
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  _getRemainingSeconds() {
    if (!this.expiresAtMs) return 0;
    const nowServerApprox = Date.now() + this.clockOffsetMs;
    return Math.max(0, Math.ceil((this.expiresAtMs - nowServerApprox) / 1000));
  }

  _tickCountdown() {
    if (!this.session || this.isExpired) return;
    const remSec = this._getRemainingSeconds();
    let pill = document.getElementById("music-access-timer-pill");
    let textEl = document.getElementById("music-access-timer-text");
    let signOffBtn = document.getElementById("music-sign-off-btn");

    const host =
      document.querySelector(".m-topbar-actions") ||
      document.querySelector(".music-header-top") ||
      document.querySelector(".m-topbar");

    if (!pill && host) {
      pill = document.createElement("div");
      pill.id = "music-access-timer-pill";
      pill.className = "m-access-timer-pill";
      pill.setAttribute("aria-live", "off");
      pill.innerHTML = `<span class="m-access-timer-dot" aria-hidden="true"></span><span id="music-access-timer-text"></span>`;
      host.prepend(pill);
      textEl = document.getElementById("music-access-timer-text");
    }

    if (!signOffBtn && host) {
      signOffBtn = document.createElement("button");
      signOffBtn.type = "button";
      signOffBtn.id = "music-sign-off-btn";
      signOffBtn.className = "m-access-signoff-btn";
      signOffBtn.title = "Sign off and end listening session";
      signOffBtn.setAttribute("aria-label", "Sign off and terminate session");
      signOffBtn.textContent = "Sign Off";
      if (pill && pill.parentElement === host) {
        pill.insertAdjacentElement("afterend", signOffBtn);
      } else {
        host.prepend(signOffBtn);
      }
    }

    if (signOffBtn) {
      signOffBtn.style.display = "inline-flex";
      if (!signOffBtn.dataset.bound) {
        signOffBtn.dataset.bound = "1";
        signOffBtn.addEventListener("click", () => this.signOff());
      }
    }

    if (pill && textEl) {
      pill.style.display = "inline-flex";
      textEl.textContent = `Access expires in ${formatCountdown(remSec)}`;
      pill.classList.toggle("warning", remSec > 0 && remSec < 300);
    }

    if (remSec <= 0) {
      this.handleExpiration(EXPIRED_EXACT_MESSAGE);
    }
  }

  async _sendHeartbeat() {
    if (!this.session || this.isExpired) return;
    try {
      const res = await MusicApi.heartbeatMusicAccess();
      if (res?.session) {
        const serverNowMs = res.session.serverNow ? new Date(res.session.serverNow).getTime() : Date.now();
        this.clockOffsetMs = serverNowMs - Date.now();
        this.expiresAtMs = new Date(res.session.expiresAt).getTime();
      }
    } catch (err) {
      if (err?.status === 401) {
        this.handleExpiration(err.message || EXPIRED_EXACT_MESSAGE);
      }
    }
  }

  handleExpiration(customMessage = EXPIRED_EXACT_MESSAGE) {
    if (this.isExpired) return;
    this.isExpired = true;
    this._stopTimers();
    this._stopAudioImmediately();
    MusicApi.releaseMusicAccess().catch(() => {});
    MusicApi.clearAccessToken();

    const pill = document.getElementById("music-access-timer-pill");
    if (pill) pill.style.display = "none";
    const signOffBtn = document.getElementById("music-sign-off-btn");
    if (signOffBtn) signOffBtn.style.display = "none";

    if (typeof this.onSessionExpired === "function") {
      try {
        this.onSessionExpired();
      } catch (_e) {}
    }

    this._showGateScreen({
      icon: "⏳",
      title: "Session Expired",
      message: customMessage || EXPIRED_EXACT_MESSAGE,
      tone: "warning",
      primaryLabel: "Refresh Page",
      onPrimary: () => window.location.reload(),
    });
  }

  async signOff() {
    if (this.isExpired) return;
    this.isExpired = true;
    this._stopTimers();
    this._stopAudioImmediately();

    const pill = document.getElementById("music-access-timer-pill");
    if (pill) pill.style.display = "none";
    const signOffBtn = document.getElementById("music-sign-off-btn");
    if (signOffBtn) signOffBtn.style.display = "none";

    try {
      await MusicApi.releaseMusicAccess();
    } catch (_e) {}
    MusicApi.clearAccessToken();
    this.session = null;
    this.expiresAtMs = 0;

    if (typeof this.onSessionExpired === "function") {
      try {
        this.onSessionExpired();
      } catch (_e) {}
    }

    this._showGateScreen({
      icon: "👋",
      title: "Signed Off",
      message: "Your music access session has been terminated and your slot has been released.",
      tone: "default",
      primaryLabel: "Refresh Page",
      onPrimary: () => window.location.reload(),
    });
  }

  async _promptAndVerify(resolveAccess) {
    const entered = window.prompt("Enter the access code to enter Music Player:");
    if (entered === null || !entered.trim()) {
      this._showGateScreen({
        icon: "🔐",
        title: "Access Code Required",
        message: "This music platform is protected. Enter the access code to request a listening session.",
        tone: "default",
        primaryLabel: "Enter Access Code",
        onPrimary: () => this._promptAndVerify(resolveAccess),
      });
      return;
    }

    try {
      const result = await MusicApi.verifyMusicAccessCode(entered.trim());
      if (result?.authorized && result?.session) {
        this._hideGateOverlay();
        this._startTimers(result.session);
        resolveAccess(true);
      } else if (result?.accessControlEnabled === false) {
        this._hideGateOverlay();
        resolveAccess(true);
      } else {
        this._showGateScreen({
          icon: "🚫",
          title: "Access Denied",
          message: result?.message || "Unable to grant access.",
          tone: "danger",
          primaryLabel: "Try Again",
          onPrimary: () => this._promptAndVerify(resolveAccess),
        });
      }
    } catch (err) {
      if (err?.code === "ACCESS_SLOTS_FULL" || err?.status === 403) {
        this._showGateScreen({
          icon: "🚫",
          title: "Site down",
          message: "Site down. Please try again later.",
          tone: "danger",
          primaryLabel: "Retry",
          onPrimary: () => this._promptAndVerify(resolveAccess),
          secondaryLabel: "Refresh Page",
          onSecondary: () => window.location.reload(),
        });
      } else if (err?.code === "INVALID_ACCESS_CODE" || err?.status === 401) {
        this._showGateScreen({
          icon: "❌",
          title: "Incorrect Access Code",
          message: err.message || "Incorrect access code. Please verify and try again.",
          tone: "danger",
          primaryLabel: "Try Again",
          onPrimary: () => this._promptAndVerify(resolveAccess),
        });
      } else if (err?.status === 429) {
        this._showGateScreen({
          icon: "🛡️",
          title: "Too Many Attempts",
          message: err.message || "Too many incorrect attempts. Please wait and try again later.",
          tone: "danger",
          primaryLabel: "Refresh Page",
          onPrimary: () => window.location.reload(),
        });
      } else {
        this._showGateScreen({
          icon: "⚠️",
          title: "Server Error",
          message: err?.message || "Unable to reach the music access server. Please retry.",
          tone: "danger",
          primaryLabel: "Retry",
          onPrimary: () => this._promptAndVerify(resolveAccess),
        });
      }
    }
  }

  async ensureAccess() {
    this._bindGlobalRevocation();

    let status;
    try {
      status = await MusicApi.getMusicAccessStatus();
    } catch (err) {
      return new Promise((resolve) => {
        this._showGateScreen({
          icon: "⚠️",
          title: "Server Error",
          message: err?.message || "Unable to connect to the music server. Please try again.",
          tone: "danger",
          primaryLabel: "Retry",
          onPrimary: async () => {
            const ok = await this.ensureAccess();
            resolve(ok);
          },
        });
      });
    }

    if (status.accessControlEnabled === false) {
      this._hideGateOverlay();
      const pill = document.getElementById("music-access-timer-pill");
      if (pill) pill.style.display = "none";
      const signOffBtn = document.getElementById("music-sign-off-btn");
      if (signOffBtn) signOffBtn.style.display = "none";
      return true;
    }

    if (status.authorized && status.session) {
      this._hideGateOverlay();
      this._startTimers(status.session);
      return true;
    }

    if (status.slotsAvailable !== undefined && status.slotsAvailable <= 0) {
      // Still allow prompt if this browser might have an existing slot, or show full if verify fails
    }

    return new Promise((resolve) => {
      this._promptAndVerify(resolve);
    });
  }
}
