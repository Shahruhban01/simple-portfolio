// Audio Engine for Ruhban Abdullah Music Platform
// Single shared HTML5 Audio engine with HTTP Range streaming, MediaSession lock-screen API,
// absolute-timestamp Sleep Timer (survives tab backgrounding), and anti-inflation Analytics Session tracking.

function genUuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export class AudioEngine {
  constructor() {
    this.audio = new Audio();
    this.audio.preload = "metadata";
    this.audio.crossOrigin = "anonymous";

    this.currentSong = null;
    this.isPlaying = false;
    this.isLoading = false;
    this.isStalled = false;
    this.isMuted = false;
    this.volume = 0.85;
    this.playbackRate = 1.0;
    this.duration = 0;
    this.currentTime = 0;

    // Sleep timer state
    this.sleepExpiresAt = 0; // epoch ms
    this.sleepAfterTrack = false;
    this._sleepTicker = null;

    // Validated play analytics state
    this._activeSessionKey = null;
    this._activeSessionSongId = null;
    this._sessionStartSent = false;
    this._hbSeq = 0;
    this._pendingListenSec = 0;
    this._lastListenTickMs = 0;
    this._lastHeartbeatFlushMs = 0;

    this.listeners = new Map();

    this._loadPreferences();
    this._restoreSleepTimer();
    this._attachMediaEvents();
    this._attachLifecycleListeners();
    this._setupMediaSession();
  }

  _setupMediaSession() {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler("play", () => this.play());
      navigator.mediaSession.setActionHandler("pause", () => this.pause());
      navigator.mediaSession.setActionHandler("previoustrack", () => this._emit("previoustrack"));
      navigator.mediaSession.setActionHandler("nexttrack", () => this._emit("nexttrack"));
      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (details.seekTime !== undefined) this.seek(details.seekTime);
      });
      navigator.mediaSession.setActionHandler("seekbackward", (details) => {
        this.seekRelative(-(details.seekOffset || 10));
      });
      navigator.mediaSession.setActionHandler("seekforward", (details) => {
        this.seekRelative(details.seekOffset || 10);
      });
      navigator.mediaSession.setActionHandler("stop", () => {
        this.pause();
        this.seek(0);
      });
    } catch (_e) {}
  }

  _updateMediaSessionMetadata(song) {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !song) return;
    try {
      const coverUrl =
        song.coverArtUrl ||
        (song.coverArtKey && window.MusicApi ? window.MusicApi.getCoverUrl(song._id || song.id) : "");
      const artwork = coverUrl
        ? [
            { src: coverUrl, sizes: "96x96", type: "image/jpeg" },
            { src: coverUrl, sizes: "192x192", type: "image/jpeg" },
            { src: coverUrl, sizes: "512x512", type: "image/jpeg" },
          ]
        : [
            { src: "/favicon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/favicon-512.png", sizes: "512x512", type: "image/png" },
          ];

      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title || "Personal Track",
        artist: song.artist || "Ruhban Abdullah",
        album: song.album || "Ruhban Audio",
        artwork,
      });
    } catch (_e) {}
  }

  _updateMediaSessionPlaybackState(state) {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch (_e) {}
  }

  _updateMediaSessionPositionState() {
    if (
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator) ||
      !("setPositionState" in navigator.mediaSession)
    ) {
      return;
    }
    try {
      if (this.duration > 0 && !Number.isNaN(this.currentTime) && Number.isFinite(this.duration)) {
        navigator.mediaSession.setPositionState({
          duration: Math.max(0, this.duration),
          playbackRate: this.playbackRate || 1.0,
          position: Math.max(0, Math.min(this.duration, this.currentTime)),
        });
      }
    } catch (_e) {}
  }

  _loadPreferences() {
    try {
      const savedVol = localStorage.getItem("portfolio_music_vol");
      if (savedVol !== null) this.volume = Math.max(0, Math.min(1, parseFloat(savedVol)));
      const savedMute = localStorage.getItem("portfolio_music_mute");
      if (savedMute !== null) this.isMuted = savedMute === "true";
      const savedRate = localStorage.getItem("portfolio_music_rate");
      if (savedRate !== null) this.playbackRate = parseFloat(savedRate) || 1.0;
    } catch (_e) {}
    this.audio.volume = this.volume;
    this.audio.muted = this.isMuted;
    this.audio.playbackRate = this.playbackRate;
  }

  applyServerPreferences(prefs) {
    if (!prefs || typeof prefs !== "object") return;
    if (typeof prefs.volume === "number") this.setVolume(prefs.volume, false);
    if (typeof prefs.isMuted === "boolean") {
      this.isMuted = prefs.isMuted;
      this.audio.muted = this.isMuted;
    }
    if (typeof prefs.playbackRate === "number") this.setPlaybackRate(prefs.playbackRate, false);
  }

  _savePreferences(syncServer = false) {
    try {
      localStorage.setItem("portfolio_music_vol", String(this.volume));
      localStorage.setItem("portfolio_music_mute", String(this.isMuted));
      localStorage.setItem("portfolio_music_rate", String(this.playbackRate));
    } catch (_e) {}

    if (syncServer && window.MusicApi && window.MusicApi.getListenerToken()) {
      clearTimeout(this._prefSyncTimer);
      this._prefSyncTimer = setTimeout(() => {
        window.MusicApi.updatePreferences({
          volume: this.volume,
          isMuted: this.isMuted,
          playbackRate: this.playbackRate,
        }).catch(() => {});
      }, 600);
    }
  }

  // =========================================================================
  // ABSOLUTE-TIMESTAMP SLEEP TIMER
  // =========================================================================

  setSleepTimerMinutes(minutes) {
    const mins = Math.max(0.1, Number(minutes) || 0);
    if (!mins) return this.cancelSleepTimer();
    this.sleepAfterTrack = false;
    this.sleepExpiresAt = Date.now() + Math.round(mins * 60 * 1000);
    this._persistSleepTimer();
    this._startSleepWatcher();
    this._emitSleepState();
  }

  setSleepAfterCurrentTrack(enabled = true) {
    if (!enabled) return this.cancelSleepTimer();
    this.sleepExpiresAt = 0;
    this.sleepAfterTrack = true;
    this._persistSleepTimer();
    this._stopSleepWatcher();
    this._emitSleepState();
  }

  cancelSleepTimer() {
    this.sleepExpiresAt = 0;
    this.sleepAfterTrack = false;
    this._persistSleepTimer();
    this._stopSleepWatcher();
    this._emitSleepState();
  }

  getSleepState() {
    const remainingMs = this.sleepExpiresAt > 0 ? Math.max(0, this.sleepExpiresAt - Date.now()) : 0;
    return {
      active: Boolean(this.sleepAfterTrack || remainingMs > 0),
      afterTrack: this.sleepAfterTrack,
      expiresAt: this.sleepExpiresAt,
      remainingSeconds: Math.ceil(remainingMs / 1000),
    };
  }

  _persistSleepTimer() {
    try {
      if (this.sleepExpiresAt > 0) {
        localStorage.setItem("portfolio_music_sleep_until", String(this.sleepExpiresAt));
        localStorage.removeItem("portfolio_music_sleep_after_track");
      } else if (this.sleepAfterTrack) {
        localStorage.setItem("portfolio_music_sleep_after_track", "true");
        localStorage.removeItem("portfolio_music_sleep_until");
      } else {
        localStorage.removeItem("portfolio_music_sleep_until");
        localStorage.removeItem("portfolio_music_sleep_after_track");
      }
    } catch (_e) {}
  }

  _restoreSleepTimer() {
    try {
      const until = Number(localStorage.getItem("portfolio_music_sleep_until") || 0);
      if (until > Date.now()) {
        this.sleepExpiresAt = until;
        this._startSleepWatcher();
      } else if (until > 0) {
        localStorage.removeItem("portfolio_music_sleep_until");
      }
    } catch (_e) {}
  }

  _startSleepWatcher() {
    this._stopSleepWatcher();
    this._sleepTicker = setInterval(() => {
      this._checkSleepExpiration();
    }, 1000);
  }

  _stopSleepWatcher() {
    if (this._sleepTicker) {
      clearInterval(this._sleepTicker);
      this._sleepTicker = null;
    }
  }

  _checkSleepExpiration() {
    if (this.sleepExpiresAt <= 0) return false;
    if (Date.now() >= this.sleepExpiresAt) {
      this.pause();
      this.cancelSleepTimer();
      this._emit("sleepexpired", { reason: "timer" });
      return true;
    }
    this._emitSleepState();
    return false;
  }

  _emitSleepState() {
    this._emit("sleeptimer", this.getSleepState());
  }

  _attachLifecycleListeners() {
    if (typeof document === "undefined") return;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        // Reconcile absolute sleep timer immediately upon waking from OS/tab sleep
        this._checkSleepExpiration();
        if (this.isPlaying) {
          this._lastListenTickMs = Date.now();
        }
      } else {
        this._flushAnalyticsHeartbeat();
      }
    });

    window.addEventListener("pagehide", () => {
      this._flushAnalyticsHeartbeat();
    });
  }

  // =========================================================================
  // VALIDATED ANALYTICS HEARTBEAT ENGINE
  // =========================================================================

  _resetAnalyticsSession() {
    this._activeSessionKey = null;
    this._activeSessionSongId = null;
    this._sessionStartSent = false;
    this._hbSeq = 0;
    this._pendingListenSec = 0;
    this._lastListenTickMs = 0;
    this._lastHeartbeatFlushMs = 0;
  }

  async _ensureSessionStarted() {
    if (!this.currentSong || !window.MusicApi) return;
    const songId = this.currentSong._id || this.currentSong.id;
    if (!songId) return;

    if (!this._activeSessionKey || this._activeSessionSongId !== songId) {
      this._activeSessionKey = genUuid();
      this._activeSessionSongId = songId;
      this._sessionStartSent = false;
      this._hbSeq = 0;
      this._pendingListenSec = 0;
      this._lastHeartbeatFlushMs = Date.now();
    }

    if (this._sessionStartSent) return;
    this._sessionStartSent = true;
    this._lastListenTickMs = Date.now();

    try {
      await window.MusicApi.startPlaySession({
        songId,
        clientSessionKey: this._activeSessionKey,
        playbackRate: this.playbackRate,
      });
    } catch (_e) {}
  }

  _accumulateListeningTime() {
    if (!this.isPlaying || this.audio.paused || this.isLoading || !this._sessionStartSent) {
      this._lastListenTickMs = Date.now();
      return;
    }

    const now = Date.now();
    if (this._lastListenTickMs > 0) {
      const elapsedSec = (now - this._lastListenTickMs) / 1000;
      // Ignore unrealistic spikes (e.g., PC sleep) and scale by active playback rate
      if (elapsedSec > 0 && elapsedSec < 6) {
        this._pendingListenSec += elapsedSec * (this.playbackRate || 1);
      }
    }
    this._lastListenTickMs = now;

    if (now - this._lastHeartbeatFlushMs >= 15000 && this._pendingListenSec >= 1) {
      this._flushAnalyticsHeartbeat();
    }
  }

  _flushAnalyticsHeartbeat() {
    if (
      !this._sessionStartSent ||
      !this._activeSessionKey ||
      !window.MusicApi ||
      this._pendingListenSec < 0.5
    ) {
      return;
    }
    const delta = Math.round(this._pendingListenSec * 100) / 100;
    this._pendingListenSec = 0;
    this._lastHeartbeatFlushMs = Date.now();
    this._hbSeq += 1;

    window.MusicApi.sendPlayHeartbeat({
      clientSessionKey: this._activeSessionKey,
      deltaSeconds: delta,
      playbackRate: this.playbackRate,
      seq: this._hbSeq,
    }).catch(() => {});
  }

  // =========================================================================
  // HTML5 AUDIO EVENTS
  // =========================================================================

  _attachMediaEvents() {
    this.audio.addEventListener("loadstart", () => {
      this.isLoading = true;
      this.isStalled = false;
      this._emit("loadstart");
      this._emit("loadingstate", { isLoading: true, isStalled: false });
    });

    this.audio.addEventListener("loadedmetadata", () => {
      this.duration = this.audio.duration || (this.currentSong?.duration || 0);
      this.isLoading = false;
      this.isStalled = false;
      this._updateMediaSessionPositionState();
      this._emit("loadedmetadata", {
        duration: this.duration,
        currentTime: this.audio.currentTime,
      });
      this._emit("loadingstate", { isLoading: false, isStalled: false });
    });

    this.audio.addEventListener("canplay", () => {
      this.isLoading = false;
      this.isStalled = false;
      this._emit("canplay");
      this._emit("loadingstate", { isLoading: false, isStalled: false });
    });

    this.audio.addEventListener("playing", () => {
      this.isLoading = false;
      this.isStalled = false;
      this._lastListenTickMs = Date.now();
      this._ensureSessionStarted();
      this._emit("loadingstate", { isLoading: false, isStalled: false });
    });

    this.audio.addEventListener("play", () => {
      this.isPlaying = true;
      this._lastListenTickMs = Date.now();
      this._ensureSessionStarted();
      this._updateMediaSessionPlaybackState("playing");
      this._updateMediaSessionPositionState();
      this._emit("play", this.currentSong);
    });

    this.audio.addEventListener("pause", () => {
      this._accumulateListeningTime();
      this._flushAnalyticsHeartbeat();
      this.isPlaying = false;
      this._updateMediaSessionPlaybackState("paused");
      this._emit("pause", this.currentSong);
    });

    this.audio.addEventListener("seeked", () => {
      this._lastListenTickMs = Date.now();
      this._updateMediaSessionPositionState();
      this._emit("seeked", { currentTime: this.audio.currentTime });
    });

    this.audio.addEventListener("timeupdate", () => {
      this.currentTime = this.audio.currentTime;
      if (!this.duration && this.audio.duration) {
        this.duration = this.audio.duration;
      }
      this._accumulateListeningTime();
      this._checkSleepExpiration();

      const progress = this.duration > 0 ? (this.currentTime / this.duration) * 100 : 0;
      this._emit("timeupdate", {
        currentTime: this.currentTime,
        duration: this.duration,
        progress,
      });
    });

    this.audio.addEventListener("progress", () => {
      let bufferedPercent = 0;
      if (this.audio.buffered && this.audio.buffered.length > 0 && this.duration > 0) {
        try {
          const end = this.audio.buffered.end(this.audio.buffered.length - 1);
          bufferedPercent = Math.min(100, (end / this.duration) * 100);
        } catch (_e) {}
      }
      this._emit("buffered", { bufferedPercent });
    });

    this.audio.addEventListener("ended", () => {
      this._accumulateListeningTime();
      this._flushAnalyticsHeartbeat();
      this.isPlaying = false;

      if (this.sleepAfterTrack) {
        this.cancelSleepTimer();
        this._emit("sleepexpired", { reason: "after_track" });
        this._emit("ended", { song: this.currentSong, stoppedBySleepTimer: true });
        return;
      }

      this._emit("ended", { song: this.currentSong, stoppedBySleepTimer: false });
    });

    this.audio.addEventListener("waiting", () => {
      this.isLoading = true;
      this._emit("waiting");
      this._emit("loadingstate", { isLoading: true, isStalled: false });
    });

    this.audio.addEventListener("stalled", () => {
      this.isStalled = true;
      this._emit("loadingstate", { isLoading: this.isLoading, isStalled: true });
    });

    this.audio.addEventListener("error", (e) => {
      this.isLoading = false;
      this.isStalled = false;
      this.isPlaying = false;
      this._flushAnalyticsHeartbeat();
      let msg = "Playback encountered a network or media error.";
      if (this.audio.error) {
        switch (this.audio.error.code) {
          case MediaError.MEDIA_ERR_ABORTED:
            msg = "Playback was aborted.";
            break;
          case MediaError.MEDIA_ERR_NETWORK:
            msg = "Network interruption while streaming audio. Tap Play to resume.";
            break;
          case MediaError.MEDIA_ERR_DECODE:
            msg = "Audio stream decoding error.";
            break;
          case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
            msg = "Audio source unavailable or format not supported.";
            break;
          default:
            msg = this.audio.error.message || msg;
        }
      }
      this._emit("loadingstate", { isLoading: false, isStalled: false });
      this._emit("error", { error: e, message: msg });
    });

    this.audio.addEventListener("volumechange", () => {
      this.volume = this.audio.volume;
      this.isMuted = this.audio.muted;
      this._savePreferences(true);
      this._emit("volumechange", {
        volume: this.volume,
        isMuted: this.isMuted,
      });
    });

    this.audio.addEventListener("ratechange", () => {
      this.playbackRate = this.audio.playbackRate;
      this._updateMediaSessionPositionState();
      this._savePreferences(true);
      this._emit("ratechange", { playbackRate: this.playbackRate });
    });
  }

  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
    return () => this.off(event, callback);
  }

  off(event, callback) {
    const arr = this.listeners.get(event);
    if (!arr) return;
    this.listeners.set(
      event,
      arr.filter((cb) => cb !== callback)
    );
  }

  _emit(event, data) {
    const arr = this.listeners.get(event);
    if (!arr) return;
    for (const cb of arr) {
      try {
        cb(data);
      } catch (err) {
        console.error(`AudioEngine listener error on "${event}":`, err);
      }
    }
  }

  async load(song, autoplay = true, startTime = 0, token = null) {
    if (!song) return;

    const prevId = this.currentSong?._id || this.currentSong?.id;
    const nextId = song._id || song.id;

    if (prevId && prevId !== nextId) {
      this._flushAnalyticsHeartbeat();
      this._resetAnalyticsSession();
    }

    this.currentSong = song;
    this.duration = song.duration || 0;
    this.currentTime = startTime || 0;

    const streamUrl = window.MusicApi
      ? window.MusicApi.getStreamUrl(nextId, token)
      : `/api/music/stream/${nextId}`;

    if (this.audio.src !== streamUrl) {
      this.isLoading = true;
      this.audio.src = streamUrl;
      this.audio.load();
    }

    if (startTime > 0) {
      this.seek(startTime);
    }

    this._emit("trackloaded", song);
    this._updateMediaSessionMetadata(song);

    if (autoplay) {
      return this.play();
    }
    return Promise.resolve();
  }

  async play() {
    if (!this.audio.src) return false;
    try {
      this.isLoading = true;
      this._emit("loadingstate", { isLoading: true, isStalled: false });
      const playPromise = this.audio.play();
      if (playPromise !== undefined) {
        await playPromise;
      }
      this.isPlaying = true;
      this.isLoading = false;
      this._emit("loadingstate", { isLoading: false, isStalled: false });
      return true;
    } catch (err) {
      this.isPlaying = false;
      this.isLoading = false;
      this._emit("loadingstate", { isLoading: false, isStalled: false });
      if (err.name === "NotAllowedError") {
        this._emit("autoplayblocked", { message: "Tap Play to start listening." });
      } else {
        this._emit("error", { error: err, message: err.message || "Could not start playback." });
      }
      return false;
    }
  }

  pause() {
    if (this.audio) {
      this.audio.pause();
      this.isPlaying = false;
    }
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  seek(seconds) {
    if (!this.audio) return;
    const target = Math.max(0, Math.min(this.duration || Infinity, seconds));
    this.audio.currentTime = target;
    this.currentTime = target;
  }

  seekRelative(deltaSeconds) {
    this.seek(this.currentTime + deltaSeconds);
  }

  setVolume(level, save = true) {
    const vol = Math.max(0, Math.min(1, level));
    this.volume = vol;
    this.audio.volume = vol;
    if (vol > 0 && this.isMuted) {
      this.isMuted = false;
      this.audio.muted = false;
    }
    if (save) this._savePreferences(true);
  }

  toggleMute() {
    this.isMuted = !this.isMuted;
    this.audio.muted = this.isMuted;
    this._savePreferences(true);
  }

  setPlaybackRate(rate, save = true) {
    const validRate = Math.max(0.5, Math.min(2.5, parseFloat(rate) || 1.0));
    this.playbackRate = validRate;
    this.audio.playbackRate = validRate;
    if (save) this._savePreferences(true);
  }

  destroy() {
    this._flushAnalyticsHeartbeat();
    this._stopSleepWatcher();
    this.pause();
    this.audio.src = "";
    this.audio.load();
    this.listeners.clear();
  }
}

if (typeof window !== "undefined") {
  window.AudioEngine = AudioEngine;
}
