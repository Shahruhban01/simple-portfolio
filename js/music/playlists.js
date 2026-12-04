// Server-Synced Library & Favorites Manager for Ruhban Abdullah Music Platform
// Persists likes, recently played, folders, and visitor identity on backend MongoDB,
// using localStorage only as fast-boot cache rather than primary data store.

export class PlaylistManager {
  constructor() {
    this.favoritesKey = "portfolio_music_favorites";
    this.recentsKey = "portfolio_music_recents";
    this.likedIds = new Set();
    this.favorites = this._loadList(this.favoritesKey);
    this.recents = this._loadList(this.recentsKey);
    this.listener = null;
    this.initialized = false;

    this.favorites.forEach((s) => {
      const id = s._id || s.id;
      if (id) this.likedIds.add(String(id));
    });

    this.listeners = new Map();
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
        console.error(`PlaylistManager error on "${event}":`, err);
      }
    }
  }

  _loadList(key) {
    try {
      const data = localStorage.getItem(key);
      return data ? JSON.parse(data) : [];
    } catch (_e) {
      return [];
    }
  }

  _saveList(key, list) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch (_e) {}
  }

  /**
   * Hydrate authoritative listener identity, favorites & recents from backend
   */
  async syncFromServer(MusicApi) {
    if (!MusicApi) return null;
    try {
      const me = await MusicApi.getMe();
      this.listener = me.listener || null;

      if (Array.isArray(me.likedSongIds)) {
        this.likedIds = new Set(me.likedSongIds.map(String));
      }
      if (Array.isArray(me.recents)) {
        this.recents = me.recents;
        this._saveList(this.recentsKey, this.recents);
      }

      const favRes = await MusicApi.getFavorites().catch(() => null);
      if (favRes && Array.isArray(favRes.songs)) {
        this.favorites = favRes.songs;
        this._saveList(this.favoritesKey, this.favorites);
      }

      this.initialized = true;
      this._emit("synced", { listener: this.listener, me });
      this._emit("favoriteschanged", { synced: true, favorites: this.favorites });
      this._emit("recentschanged", this.recents);
      return me;
    } catch (err) {
      console.warn("Could not hydrate listener profile from server:", err.message);
      return null;
    }
  }

  setLikedIdsFromSongsResponse(likedSongIds) {
    if (!Array.isArray(likedSongIds)) return;
    this.likedIds = new Set(likedSongIds.map(String));
  }

  isFavorite(songId) {
    if (!songId) return false;
    return this.likedIds.has(String(songId));
  }

  async toggleFavorite(song) {
    if (!song) return false;
    const songId = String(song._id || song.id);
    const wasFav = this.isFavorite(songId);
    const nextFav = !wasFav;

    // Optimistic local state while committing to backend
    if (nextFav) {
      this.likedIds.add(songId);
      if (!this.favorites.some((s) => String(s._id || s.id) === songId)) {
        this.favorites.unshift({ ...song, isLiked: true });
      }
    } else {
      this.likedIds.delete(songId);
      this.favorites = this.favorites.filter((s) => String(s._id || s.id) !== songId);
    }
    this._saveList(this.favoritesKey, this.favorites);

    let serverLikeCount = song.likeCount;
    if (window.MusicApi) {
      try {
        const res = nextFav
          ? await window.MusicApi.likeSong(songId)
          : await window.MusicApi.unlikeSong(songId);
        if (typeof res.likeCount === "number") {
          serverLikeCount = res.likeCount;
          song.likeCount = res.likeCount;
        }
      } catch (err) {
        // Revert optimistic update on backend rejection
        if (nextFav) this.likedIds.delete(songId);
        else this.likedIds.add(songId);
        throw err;
      }
    }

    this._emit("favoriteschanged", {
      songId,
      isFavorite: nextFav,
      likeCount: serverLikeCount,
      favorites: this.favorites,
    });
    return { isFavorite: nextFav, likeCount: serverLikeCount };
  }

  getFavorites() {
    return [...this.favorites];
  }

  addRecent(song) {
    if (!song) return;
    const songId = String(song._id || song.id);
    this.recents = this.recents.filter((s) => String(s._id || s.id) !== songId);
    this.recents.unshift({
      ...song,
      playedAt: new Date().toISOString(),
    });
    if (this.recents.length > 40) {
      this.recents = this.recents.slice(0, 40);
    }
    this._saveList(this.recentsKey, this.recents);
    this._emit("recentschanged", this.recents);
  }

  getRecents() {
    return [...this.recents];
  }
}

if (typeof window !== "undefined") {
  window.PlaylistManager = PlaylistManager;
}
