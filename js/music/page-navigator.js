// Seamless Public Page Navigator for Ruhban Abdullah Portfolio & Music Platform
// Preserves persistent audio playback across /, /music, /music/folder/:id, /music/playlist/:id without interrupting the audio element.

export class PageNavigator {
  constructor() {
    this.isNavigating = false;
    this.handlers = new Map();
    this.cachedViews = new Map();

    const initialMain = document.querySelector("main");
    if (initialMain) {
      if (
        initialMain.classList.contains("music-app-shell") ||
        initialMain.classList.contains("music-page-container")
      ) {
        this.cachedViews.set("music", initialMain);
      } else {
        this.cachedViews.set("portfolio", initialMain);
      }
    }

    this._setupProgressBar();
    this._attachLinkInterceptor();
    this._attachPopstateListener();
  }

  _setupProgressBar() {
    let bar = document.getElementById("nav-progress-indicator");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "nav-progress-indicator";
      bar.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        height: 3px;
        width: 0%;
        background-color: var(--m-accent, var(--accent, #38bdf8));
        z-index: 99999;
        transition: width 0.2s ease, opacity 0.3s ease;
        opacity: 0;
        pointer-events: none;
      `;
      document.body.appendChild(bar);
    }
    this.progressBar = bar;
  }

  _startProgress() {
    if (!this.progressBar) return;
    this.progressBar.style.opacity = "1";
    this.progressBar.style.width = "40%";
  }

  _finishProgress() {
    if (!this.progressBar) return;
    this.progressBar.style.width = "100%";
    setTimeout(() => {
      this.progressBar.style.opacity = "0";
      setTimeout(() => {
        this.progressBar.style.width = "0%";
      }, 300);
    }, 200);
  }

  _isMusicUrl(url) {
    const pathname = url.pathname.replace(/\/$/, "");
    if (pathname.startsWith("/admin/music")) return false;
    if (pathname === "/music/v1" || pathname.startsWith("/music/v1/")) return false;
    return (
      pathname === "/music" ||
      pathname.startsWith("/music/") ||
      pathname.endsWith("/music/index.html")
    );
  }

  _isPortfolioUrl(url) {
    const pathname = url.pathname.replace(/\/$/, "");
    return pathname === "" || pathname.endsWith("/simple-portfolio") || pathname.endsWith("/index.html");
  }

  _ensureCssLoaded(href) {
    if (document.querySelector(`link[href="${href}"]`)) return Promise.resolve();
    return new Promise((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = resolve;
      link.onerror = resolve;
      document.head.appendChild(link);
    });
  }

  _attachLinkInterceptor() {
    document.addEventListener("click", (e) => {
      const link = e.target.closest("a");
      if (!link) return;

      const href = link.getAttribute("href");
      if (!href) return;

      if (
        link.target === "_blank" ||
        link.hasAttribute("download") ||
        link.hasAttribute("data-no-spa") ||
        href.startsWith("mailto:") ||
        href.startsWith("tel:") ||
        href.startsWith("javascript:")
      ) {
        return;
      }

      try {
        const dest = new URL(href, window.location.href);
        if (dest.origin !== window.location.origin) return;
        if (dest.pathname.includes("/admin") || dest.pathname.includes("upload.html")) return;

        const isDestMusic = this._isMusicUrl(dest);
        const isDestPortfolio = this._isPortfolioUrl(dest);

        if (!isDestMusic && !isDestPortfolio) return;

        const isCurrentMusic = this._isMusicUrl(window.location);
        const isCurrentPortfolio = this._isPortfolioUrl(window.location);

        if (isCurrentPortfolio && isDestPortfolio && dest.hash) {
          return;
        }

        e.preventDefault();
        if (isCurrentMusic && isDestMusic) {
          window.history.pushState({ targetType: "music", url: dest.href }, "", dest.href);
          this._emit("musicRouteChanged", { url: dest.href, pathname: dest.pathname });
          return;
        }

        this.navigate(dest.href, true, dest.hash);
      } catch (_e) {}
    });
  }

  _attachPopstateListener() {
    window.addEventListener("popstate", () => {
      if (this._isMusicUrl(window.location) && document.body.classList.contains("music-app-body")) {
        this._emit("musicRouteChanged", {
          url: window.location.href,
          pathname: window.location.pathname,
        });
        return;
      }
      this.navigate(window.location.href, false, window.location.hash);
    });
  }

  async navigate(urlStr, pushState = true, hash = "") {
    if (this.isNavigating) return;
    this.isNavigating = true;
    this._startProgress();

    try {
      const dest = new URL(urlStr, window.location.href);
      const isTargetMusic = this._isMusicUrl(dest);
      const targetType = isTargetMusic ? "music" : "portfolio";
      const currentMain = document.querySelector("main");

      if (isTargetMusic) {
        await this._ensureCssLoaded("/music/v2/music.css");
        await this._ensureCssLoaded("/js/music/player.css");
      } else {
        await this._ensureCssLoaded("/style.css");
      }

      if (this.cachedViews.has(targetType)) {
        const cachedMain = this.cachedViews.get(targetType);
        if (currentMain && currentMain !== cachedMain) {
          currentMain.replaceWith(cachedMain);
        }
        this._syncBodyClasses(targetType);
        this._updateDocumentState(targetType, dest.href, pushState, hash);
        await this._triggerPostNavigate(targetType, { fromCache: true, url: dest.href });
        return;
      }

      const fetchUrl = isTargetMusic ? "/music/v2/index.html" : "/";
      const response = await fetch(fetchUrl, {
        headers: { "X-Requested-With": "SPA-Navigator" },
      });

      if (!response.ok) {
        window.location.href = dest.href;
        return;
      }

      const htmlText = await response.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlText, "text/html");

      const selector = isTargetMusic ? "main.music-app-shell" : "main.container";
      const newMain = doc.querySelector(selector) || doc.querySelector("main");

      if (newMain && currentMain) {
        this.cachedViews.set(targetType, newMain);

        if (targetType === "portfolio") {
          this._ensurePortfolioShell(doc);
        }

        currentMain.replaceWith(newMain);
        this._syncBodyClasses(targetType);
        this._updateDocumentState(targetType, dest.href, pushState, hash, doc.title);
        await this._triggerPostNavigate(targetType, { fromCache: false, doc, url: dest.href });
      } else {
        window.location.href = dest.href;
      }
    } catch (err) {
      console.warn("Navigation error, fallback:", err);
      window.location.href = urlStr;
    } finally {
      this._finishProgress();
      this.isNavigating = false;
    }
  }

  _syncBodyClasses(targetType) {
    if (targetType === "music") {
      document.body.classList.add("music-app-body");
    } else {
      document.body.classList.remove("music-app-body");
    }
  }

  _updateDocumentState(targetType, url, pushState, hash = "", title = "") {
    const defaultTitle =
      targetType === "music"
        ? "Ruhban Audio — Music Streaming & Personal Library"
        : "Ruhban Abdullah | Software Engineer & Backend Developer";

    document.title = title || defaultTitle;

    if (pushState) {
      window.history.pushState({ targetType, url }, "", url);
    }

    if (hash) {
      const id = hash.replace("#", "");
      const elem = document.getElementById(id);
      if (elem) {
        setTimeout(() => elem.scrollIntoView({ behavior: "smooth" }), 50);
        return;
      }
    }

    window.scrollTo({ top: 0, behavior: "instant" });
  }

  _ensurePortfolioShell(doc) {
    const requiredIds = [
      "palette-overlay",
      "terminal-drawer",
      "shortcuts-overlay",
      "game-overlay",
      "apocalypse-overlay",
      "toast-container",
      "location-prompt",
    ];

    requiredIds.forEach((id) => {
      if (!document.getElementById(id)) {
        const sourceElem = doc.getElementById(id);
        if (sourceElem) {
          document.body.appendChild(sourceElem.cloneNode(true));
        }
      }
    });

    if (!window.portfolioScriptLoaded && !document.querySelector('script[src*="script.js"]')) {
      window.portfolioScriptLoaded = true;
      const scripts = [
        "/script.js",
        "/js/storage.js",
        "/js/history.js",
        "/js/presets.js",
        "/js/drag-drop.js",
        "/js/resize.js",
        "/js/editor.js",
        "/js/hire-game.js",
        "/js/ats-apocalypse.js",
      ];
      scripts.forEach((src) => {
        const s = document.createElement("script");
        s.src = src;
        document.body.appendChild(s);
      });
    }
  }

  async _triggerPostNavigate(targetType, data) {
    if (targetType === "music") {
      if (window.initMusicApp) {
        window.initMusicApp();
      } else {
        try {
          const mod = await import("/music/v2/music.js");
          if (mod && mod.initMusicApp) mod.initMusicApp();
        } catch (_e) {}
      }
      this._emit("musicLoaded", data);
    } else {
      if (window.initPortfolioApp) window.initPortfolioApp();
      this._emit("portfolioLoaded", data);
    }
  }

  on(event, callback) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event).push(callback);
    return () => {
      const arr = this.handlers.get(event);
      if (arr) this.handlers.set(event, arr.filter((cb) => cb !== callback));
    };
  }

  _emit(event, data) {
    const arr = this.handlers.get(event);
    if (!arr) return;
    arr.forEach((cb) => {
      try {
        cb(data);
      } catch (e) {
        console.error(`PageNavigator error on ${event}:`, e);
      }
    });
  }
}

if (typeof window !== "undefined") {
  window.PageNavigator = PageNavigator;
}
