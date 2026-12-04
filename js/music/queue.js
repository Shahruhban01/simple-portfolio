// Queue Manager for Ruhban Abdullah Music Platform
// Manages queue sequencing, bulk additions, drag reorder, shuffle, repeat, and local + server persistence

export class QueueManager {
  constructor() {
    this.queue = [];
    this.originalQueue = [];
    this.currentIndex = -1;
    this.isShuffle = false;
    this.repeatMode = "off"; // "off" | "all" | "one"

    this.listeners = new Map();
    this.restore();
  }

  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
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
        console.error(`QueueManager error on "${event}":`, err);
      }
    }
  }

  getCurrentSong() {
    if (this.currentIndex >= 0 && this.currentIndex < this.queue.length) {
      return this.queue[this.currentIndex];
    }
    return null;
  }

  getUpcomingSongs() {
    if (this.currentIndex < 0) return [...this.queue];
    return this.queue.slice(this.currentIndex + 1);
  }

  setQueue(songs, startIndex = 0, options = {}) {
    this.queue = Array.isArray(songs) ? [...songs] : [];
    this.originalQueue = [...this.queue];
    this.currentIndex =
      this.queue.length > 0 ? Math.max(0, Math.min(this.queue.length - 1, startIndex)) : -1;

    if (options.shuffle !== undefined) {
      this.isShuffle = Boolean(options.shuffle);
      this._emit("shufflechanged", this.isShuffle);
    }

    if (this.isShuffle && this.queue.length > 1) {
      this._applyShuffle(options.shuffleAll === true);
    }

    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  addNext(song) {
    if (!song) return;
    if (this.currentIndex >= 0 && this.currentIndex < this.queue.length) {
      this.queue.splice(this.currentIndex + 1, 0, song);
      this.originalQueue.push(song);
    } else {
      this.queue.push(song);
      this.originalQueue.push(song);
      this.currentIndex = 0;
    }
    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  addManyNext(songs) {
    if (!Array.isArray(songs) || songs.length === 0) return;
    if (this.currentIndex >= 0 && this.currentIndex < this.queue.length) {
      this.queue.splice(this.currentIndex + 1, 0, ...songs);
      this.originalQueue.push(...songs);
    } else {
      this.queue.push(...songs);
      this.originalQueue.push(...songs);
      this.currentIndex = 0;
    }
    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  addToQueue(song) {
    if (!song) return;
    this.queue.push(song);
    this.originalQueue.push(song);
    if (this.currentIndex === -1) this.currentIndex = 0;
    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  addManyToQueue(songs) {
    if (!Array.isArray(songs) || songs.length === 0) return;
    this.queue.push(...songs);
    this.originalQueue.push(...songs);
    if (this.currentIndex === -1 && this.queue.length > 0) this.currentIndex = 0;
    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  removeAt(index) {
    if (index < 0 || index >= this.queue.length) return;
    const isCurrent = index === this.currentIndex;

    this.queue.splice(index, 1);

    if (this.queue.length === 0) {
      this.currentIndex = -1;
    } else if (index < this.currentIndex) {
      this.currentIndex -= 1;
    } else if (isCurrent && this.currentIndex >= this.queue.length) {
      this.currentIndex = this.queue.length - 1;
    }

    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });

    if (isCurrent) {
      this._emit("currentsongchanged", this.getCurrentSong());
    }
  }

  move(fromIndex, toIndex) {
    if (
      fromIndex < 0 ||
      fromIndex >= this.queue.length ||
      toIndex < 0 ||
      toIndex >= this.queue.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    const currentSong = this.getCurrentSong();
    const [item] = this.queue.splice(fromIndex, 1);
    this.queue.splice(toIndex, 0, item);

    if (currentSong) {
      this.currentIndex = this.queue.findIndex(
        (s) => (s._id || s.id) === (currentSong._id || currentSong.id)
      );
      if (fromIndex === this.currentIndex || toIndex === this.currentIndex) {
        // Keep current track pointer exact even with duplicate songs
        if (this.queue[toIndex] === currentSong) this.currentIndex = toIndex;
      }
    }

    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  clear(keepCurrent = true) {
    const current = this.getCurrentSong();
    if (keepCurrent && current) {
      this.queue = [current];
      this.originalQueue = [current];
      this.currentIndex = 0;
    } else {
      this.queue = [];
      this.originalQueue = [];
      this.currentIndex = -1;
    }
    this._save();
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
  }

  jumpTo(index) {
    if (index >= 0 && index < this.queue.length) {
      this.currentIndex = index;
      this._save();
      const song = this.getCurrentSong();
      this._emit("currentsongchanged", song);
      this._emit("queuechanged", {
        queue: this.queue,
        currentIndex: this.currentIndex,
        currentSong: song,
      });
      return song;
    }
    return null;
  }

  next() {
    if (this.queue.length === 0) return null;

    if (this.repeatMode === "one") {
      const song = this.getCurrentSong();
      this._emit("currentsongchanged", song);
      return song;
    }

    if (this.currentIndex < this.queue.length - 1) {
      this.currentIndex += 1;
      this._save();
      const song = this.getCurrentSong();
      this._emit("currentsongchanged", song);
      return song;
    }

    if (this.repeatMode === "all") {
      this.currentIndex = 0;
      this._save();
      const song = this.getCurrentSong();
      this._emit("currentsongchanged", song);
      return song;
    }

    this._emit("queueended");
    return null;
  }

  previous() {
    if (this.queue.length === 0) return null;

    if (this.currentIndex > 0) {
      this.currentIndex -= 1;
      this._save();
      const song = this.getCurrentSong();
      this._emit("currentsongchanged", song);
      return song;
    }

    if (this.repeatMode === "all") {
      this.currentIndex = this.queue.length - 1;
      this._save();
      const song = this.getCurrentSong();
      this._emit("currentsongchanged", song);
      return song;
    }

    const song = this.getCurrentSong();
    this._emit("currentsongchanged", song);
    return song;
  }

  toggleShuffle() {
    this.isShuffle = !this.isShuffle;
    if (this.isShuffle) {
      this._applyShuffle(false);
    } else {
      this._restoreOriginalOrder();
    }
    this._save();
    this._emit("shufflechanged", this.isShuffle);
    this._emit("queuechanged", {
      queue: this.queue,
      currentIndex: this.currentIndex,
      currentSong: this.getCurrentSong(),
    });
    return this.isShuffle;
  }

  _applyShuffle(shuffleAll = false) {
    if (this.queue.length <= 1) return;
    const currentSong = shuffleAll ? null : this.getCurrentSong();

    const pool = currentSong
      ? this.queue.filter((_, idx) => idx !== this.currentIndex)
      : [...this.queue];

    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    if (currentSong) {
      this.queue = [currentSong, ...pool];
      this.currentIndex = 0;
    } else {
      this.queue = pool;
      this.currentIndex = 0;
    }
  }

  _restoreOriginalOrder() {
    const currentSong = this.getCurrentSong();
    this.queue = [...this.originalQueue];
    if (currentSong) {
      this.currentIndex = this.queue.findIndex(
        (s) => (s._id || s.id) === (currentSong._id || currentSong.id)
      );
      if (this.currentIndex === -1) this.currentIndex = 0;
    }
  }

  cycleRepeat() {
    if (this.repeatMode === "off") this.repeatMode = "all";
    else if (this.repeatMode === "all") this.repeatMode = "one";
    else this.repeatMode = "off";

    this._save();
    this._emit("repeatchanged", this.repeatMode);
    return this.repeatMode;
  }

  hydrateFromServer(queueState) {
    if (!queueState || !Array.isArray(queueState.songs) || queueState.songs.length === 0) return;
    // Hydrate server queue only if local queue is currently empty
    if (this.queue.length === 0) {
      this.queue = queueState.songs;
      this.originalQueue = [...this.queue];
      this.currentIndex = Math.max(
        0,
        Math.min(this.queue.length - 1, Number(queueState.currentIndex || 0))
      );
      this._emit("queuechanged", {
        queue: this.queue,
        currentIndex: this.currentIndex,
        currentSong: this.getCurrentSong(),
      });
    }
  }

  _save() {
    try {
      localStorage.setItem("portfolio_music_queue", JSON.stringify(this.queue.slice(0, 60)));
      localStorage.setItem("portfolio_music_curr_idx", String(this.currentIndex));
      localStorage.setItem("portfolio_music_shuffle", String(this.isShuffle));
      localStorage.setItem("portfolio_music_repeat", this.repeatMode);
    } catch (_e) {}

    if (window.MusicApi && window.MusicApi.getListenerToken()) {
      clearTimeout(this._syncTimer);
      this._syncTimer = setTimeout(() => {
        const songIds = this.queue.map((s) => s._id || s.id).filter(Boolean).slice(0, 60);
        window.MusicApi.syncQueue({
          songIds,
          currentIndex: this.currentIndex,
          currentTime: 0,
        });
      }, 1200);
    }
  }

  restore() {
    try {
      const savedQueue = localStorage.getItem("portfolio_music_queue");
      if (savedQueue) {
        this.queue = JSON.parse(savedQueue);
        this.originalQueue = [...this.queue];
      }
      const savedIdx = localStorage.getItem("portfolio_music_curr_idx");
      if (savedIdx !== null) this.currentIndex = parseInt(savedIdx, 10);
      const savedShuffle = localStorage.getItem("portfolio_music_shuffle");
      if (savedShuffle !== null) this.isShuffle = savedShuffle === "true";
      const savedRepeat = localStorage.getItem("portfolio_music_repeat");
      if (savedRepeat) this.repeatMode = savedRepeat;
    } catch (_e) {}
  }
}

if (typeof window !== "undefined") {
  window.QueueManager = QueueManager;
}
