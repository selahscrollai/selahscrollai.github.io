/* SelahScroll Shared Sabbath Sunset Banner (100% offline NOAA calculation)
 * Usage:
 *   Home page (subtle, Friday approaching + Sabbath hours only, dismissible, auto-lifts above mobile dock & #plan-reminder):
 *     <script src="./sabbath-banner.js" data-mode="subtle" data-adventist-url="./adventist/" defer></script>
 *   Adventist Corner (full, compact bar inside .app-chrome Sun–Thu + full card below .welcome-frame;
 *                     promotes glowing greeting banner above the fold when Sabbath is approaching/active):
 *     <script src="../sabbath-banner.js" data-mode="full" defer></script>
 */
(function () {
  if (window.__selahSabbathBannerLoaded) return;
  window.__selahSabbathBannerLoaded = true;

  const scriptEl = document.currentScript || document.querySelector("script[src*='sabbath-banner.js']");
  const MODE = (scriptEl && scriptEl.getAttribute("data-mode")) === "full" ? "full" : "subtle";
  const ADVENTIST_URL = (scriptEl && scriptEl.getAttribute("data-adventist-url")) || "./adventist/";

  const DEFAULT_LOC = { lat: 18.1096, lng: -77.2975, tz: "America/Jamaica", label: "Jamaica" };
  const LOC_KEY = "selahscroll_sabbath_loc_v1";
  const DISMISS_KEY = "selahscroll_sabbath_dismiss_v1";
  const APPROACHING_MS = 2 * 60 * 60 * 1000; // 2 hours before Friday sunset

  function isValidTimezone(tz) {
    if (typeof tz !== "string" || !tz.trim()) return false;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch (_) {
      return false;
    }
  }

  function isValidCoords(lat, lng) {
    return (
      typeof lat === "number" && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
      typeof lng === "number" && Number.isFinite(lng) && lng >= -180 && lng <= 180
    );
  }

  function clearLocation() {
    try { localStorage.removeItem(LOC_KEY); } catch (_) {}
  }

  function saveLocation(loc) {
    try { localStorage.setItem(LOC_KEY, JSON.stringify(loc)); } catch (_) {}
  }

  function loadLocation() {
    try {
      const raw = localStorage.getItem(LOC_KEY);
      if (!raw) return DEFAULT_LOC;
      const p = JSON.parse(raw);
      if (p && typeof p === "object" && isValidCoords(p.lat, p.lng) && isValidTimezone(p.tz)) {
        const label = typeof p.label === "string" && p.label.trim() ? p.label.trim() : "Local";
        return { lat: p.lat, lng: p.lng, tz: p.tz, label };
      }
      clearLocation();
    } catch (_) {
      clearLocation();
    }
    return DEFAULT_LOC;
  }

  function getLocalDateParts(date, timeZone) {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short"
    });
    const parts = {};
    fmt.formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
    const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      weekday: wdMap[parts.weekday] ?? 0
    };
  }

  // NOAA solar sunset approximation (returns UTC Date for sunset on local calendar y/m/d)
  function computeSunsetUTC(year, month, day, lat, lng) {
    const deg2rad = Math.PI / 180;
    const rad2deg = 180 / Math.PI;
    const zenith = 90.833;

    const n1 = Math.floor((275 * month) / 9);
    const n2 = Math.floor((month + 9) / 12);
    const n3 = 1 + Math.floor((year - 4 * Math.floor(year / 4) + 2) / 3);
    const dayOfYear = n1 - n2 * n3 + day - 30;

    const lngHour = lng / 15;
    const t = dayOfYear + (18 - lngHour) / 24;

    const M = 0.9856 * t - 3.289;
    let L = M + 1.916 * Math.sin(M * deg2rad) + 0.020 * Math.sin(2 * M * deg2rad) + 282.634;
    L = ((L % 360) + 360) % 360;

    let RA = rad2deg * Math.atan(0.91764 * Math.tan(L * deg2rad));
    RA = ((RA % 360) + 360) % 360;
    const Lquadrant = Math.floor(L / 90) * 90;
    const RAquadrant = Math.floor(RA / 90) * 90;
    RA = (RA + (Lquadrant - RAquadrant)) / 15;

    const sinDec = 0.39782 * Math.sin(L * deg2rad);
    const cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(zenith * deg2rad) - sinDec * Math.sin(lat * deg2rad)) / (cosDec * Math.cos(lat * deg2rad));

    if (cosH < -1 || cosH > 1) return null;

    const H = rad2deg * Math.acos(cosH) / 15;
    const T = H + RA - 0.06571 * t - 6.622;
    let UT = T - lngHour;
    UT = ((UT % 24) + 24) % 24;

    const utcBase = Date.UTC(year, month - 1, day, 0, 0, 0);
    let sunsetMs = utcBase + UT * 3600 * 1000;
    const offsetHint = -lng / 15;
    const expectedUtcHour = (18 + offsetHint + 48) % 24;
    if (UT - expectedUtcHour < -12) sunsetMs += 86400000;
    if (UT - expectedUtcHour > 12) sunsetMs -= 86400000;

    return new Date(sunsetMs);
  }

  function addCalendarDays(y, m, d, delta) {
    const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
    return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
  }

  function fmtTime(date, timeZone) {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      minute: "2-digit"
    }).format(date);
  }

  function fmtCountdown(ms) {
    if (ms <= 0) return "now";
    const totalMin = Math.ceil(ms / 60000);
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days >= 1) return `${days}d ${hours}h`;
    if (hours >= 1) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function getSabbathState(now, loc) {
    try {
      if (!loc || !isValidCoords(loc.lat, loc.lng) || !isValidTimezone(loc.tz)) return null;
      const p = getLocalDateParts(now, loc.tz);
      let daysToFriday = (5 - p.weekday + 7) % 7;
      if (p.weekday === 6) daysToFriday = -1;

      const friDate = addCalendarDays(p.year, p.month, p.day, daysToFriday);
      const satDate = addCalendarDays(friDate.year, friDate.month, friDate.day, 1);

      let friSunset = computeSunsetUTC(friDate.year, friDate.month, friDate.day, loc.lat, loc.lng);
      let satSunset = computeSunsetUTC(satDate.year, satDate.month, satDate.day, loc.lat, loc.lng);
      if (!friSunset || !satSunset) return null;

      if (now.getTime() >= satSunset.getTime()) {
        const nextFri = addCalendarDays(friDate.year, friDate.month, friDate.day, 7);
        const nextSat = addCalendarDays(nextFri.year, nextFri.month, nextFri.day, 1);
        friSunset = computeSunsetUTC(nextFri.year, nextFri.month, nextFri.day, loc.lat, loc.lng);
        satSunset = computeSunsetUTC(nextSat.year, nextSat.month, nextSat.day, loc.lat, loc.lng);
        if (!friSunset || !satSunset) return null;
        return {
          state: "upcoming",
          fridayKey: `${nextFri.year}-${nextFri.month}-${nextFri.day}`,
          friSunset,
          satSunset,
          msUntilStart: friSunset.getTime() - now.getTime(),
          msUntilEnd: satSunset.getTime() - now.getTime()
        };
      }

      const fridayKey = `${friDate.year}-${friDate.month}-${friDate.day}`;
      const msUntilStart = friSunset.getTime() - now.getTime();
      const msUntilEnd = satSunset.getTime() - now.getTime();

      if (now.getTime() >= friSunset.getTime() && now.getTime() < satSunset.getTime()) {
        return { state: "active", fridayKey, friSunset, satSunset, msUntilStart: 0, msUntilEnd };
      }
      if (msUntilStart > 0 && msUntilStart <= APPROACHING_MS) {
        return { state: "approaching", fridayKey, friSunset, satSunset, msUntilStart, msUntilEnd };
      }
      return { state: "upcoming", fridayKey, friSunset, satSunset, msUntilStart, msUntilEnd };
    } catch (_) {
      return null;
    }
  }

  function injectStyles() {
    if (document.getElementById("selah-sabbath-styles")) return;
    const style = document.createElement("style");
    style.id = "selah-sabbath-styles";
    style.textContent = `
      .selah-sabbath-wrap {
        font-family: Inter, system-ui, -apple-system, sans-serif;
        box-sizing: border-box;
      }
      .selah-sabbath-wrap *, .selah-sabbath-wrap *::before, .selah-sabbath-wrap *::after {
        box-sizing: border-box;
      }

      /* COMPACT BAR (docked inside .app-chrome on Adventist Corner Sun–Thu) */
      .selah-sabbath-chrome-strip {
        max-width: 920px;
        margin: 0 auto;
        padding: 0 14px 8px;
      }
      .selah-sabbath-compact {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.25);
        background: linear-gradient(90deg, rgba(251, 191, 36, 0.11), rgba(52, 211, 153, 0.08));
        color: #fafafa;
        font-size: 12.5px;
        line-height: 1.25;
      }
      html.light-mode .selah-sabbath-compact,
      body.light-mode .selah-sabbath-compact {
        background: linear-gradient(90deg, rgba(254, 243, 199, 0.88), rgba(209, 250, 229, 0.65));
        border-color: rgba(180, 83, 9, 0.24);
        color: #1c1917;
      }
      .selah-sabbath-compact-left {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .selah-sabbath-compact-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .selah-sabbath-compact strong {
        color: #fbbf24;
        font-weight: 700;
      }
      html.light-mode .selah-sabbath-compact strong,
      body.light-mode .selah-sabbath-compact strong {
        color: #92400e;
      }
      .selah-sabbath-jump {
        border: 0;
        background: rgba(251, 191, 36, 0.16);
        color: #fde68a;
        border-radius: 999px;
        padding: 3px 9px;
        font-size: 11.5px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .selah-sabbath-jump:hover { background: rgba(251, 191, 36, 0.26); }
      html.light-mode .selah-sabbath-jump,
      body.light-mode .selah-sabbath-jump {
        background: rgba(180, 83, 9, 0.12);
        color: #92400e;
      }

      /* FULL CARD (below .welcome-frame Sun–Thu, OR promoted inside .app-chrome Fri approaching -> Sat sunset) */
      .selah-sabbath-full {
        max-width: 920px;
        margin: 14px auto 18px;
        padding: 0;
      }
      .selah-sabbath-full.in-chrome {
        margin: 0 auto;
        padding: 0 14px 10px;
      }
      .selah-sabbath-card {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px 14px;
        padding: 11px 15px;
        border-radius: 16px;
        border: 1px solid rgba(251, 191, 36, 0.28);
        background: linear-gradient(135deg, rgba(251, 191, 36, 0.13), rgba(52, 211, 153, 0.08));
        color: #fafafa;
        font-size: 13.5px;
        line-height: 1.4;
        position: relative;
        overflow: hidden;
      }
      .selah-sabbath-card.is-active {
        border-color: rgba(251, 191, 36, 0.55);
        box-shadow: 0 6px 24px rgba(245, 158, 11, 0.18);
      }
      .selah-sabbath-card.is-approaching {
        border-color: rgba(251, 191, 36, 0.45);
      }
      html.light-mode .selah-sabbath-card,
      body.light-mode .selah-sabbath-card {
        background: linear-gradient(135deg, rgba(254, 243, 199, 0.94), rgba(209, 250, 229, 0.72));
        border-color: rgba(180, 83, 9, 0.28);
        color: #1c1917;
      }
      .selah-sabbath-main {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      .selah-sabbath-icon {
        font-size: 20px;
        line-height: 1;
        flex-shrink: 0;
      }
      .selah-sabbath-card.is-active .selah-sabbath-icon,
      .selah-sabbath-card.is-approaching .selah-sabbath-icon {
        animation: selahCandleGlow 2.8s ease-in-out infinite;
      }
      @keyframes selahCandleGlow {
        0%, 100% { transform: scale(1); filter: drop-shadow(0 0 2px rgba(251, 191, 36, 0.4)); }
        50%      { transform: scale(1.1); filter: drop-shadow(0 0 8px rgba(251, 191, 36, 0.85)); }
      }
      .selah-sabbath-title {
        font-weight: 700;
        color: #fbbf24;
        margin-right: 6px;
      }
      html.light-mode .selah-sabbath-title,
      body.light-mode .selah-sabbath-title {
        color: #92400e;
      }
      .selah-sabbath-sub {
        color: rgba(250, 250, 250, 0.84);
        font-size: 13px;
      }
      html.light-mode .selah-sabbath-sub,
      body.light-mode .selah-sabbath-sub {
        color: #44403c;
      }
      .selah-sabbath-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .selah-sabbath-btn {
        border: 1px solid rgba(251, 191, 36, 0.35);
        background: rgba(251, 191, 36, 0.14);
        color: #fde68a;
        border-radius: 999px;
        padding: 5px 11px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        text-decoration: none;
        white-space: nowrap;
        transition: opacity 0.2s, background 0.2s;
      }
      .selah-sabbath-btn:hover { background: rgba(251, 191, 36, 0.24); }
      html.light-mode .selah-sabbath-btn,
      body.light-mode .selah-sabbath-btn {
        background: rgba(180, 83, 9, 0.1);
        border-color: rgba(180, 83, 9, 0.3);
        color: #92400e;
      }
      .selah-sabbath-close {
        border: 0;
        background: transparent;
        color: inherit;
        opacity: 0.65;
        font-size: 18px;
        line-height: 1;
        padding: 2px 6px;
        cursor: pointer;
      }
      .selah-sabbath-close:hover { opacity: 1; }

      /* SUBTLE MODE (homepage floating pill — auto-positioned above #mobile-bottom-dock & #plan-reminder) */
      .selah-sabbath-subtle {
        position: fixed;
        bottom: max(14px, env(safe-area-inset-bottom));
        left: 50%;
        transform: translateX(-50%);
        z-index: 60;
        width: calc(100% - 28px);
        max-width: 480px;
        transition: bottom 0.22s ease;
      }
      .selah-sabbath-subtle .selah-sabbath-card {
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        background: rgba(20, 20, 24, 0.92);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), 0 0 18px rgba(251, 191, 36, 0.16);
        padding: 10px 12px 10px 14px;
        flex-wrap: nowrap;
      }
      html.light-mode .selah-sabbath-subtle .selah-sabbath-card,
      body.light-mode .selah-sabbath-subtle .selah-sabbath-card {
        background: rgba(255, 251, 235, 0.96);
        box-shadow: 0 10px 26px rgba(180, 83, 9, 0.18);
      }
      @media (prefers-reduced-motion: reduce) {
        .selah-sabbath-icon { animation: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  let chromeContainer = null;
  let fullContainer = null;
  let subtleContainer = null;
  let barsObserver = null;
  let domObserver = null;
  const observedEls = new WeakSet();

  function clearAll() {
    if (chromeContainer) { chromeContainer.remove(); chromeContainer = null; }
    if (fullContainer) { fullContainer.remove(); fullContainer = null; }
    if (subtleContainer) { subtleContainer.remove(); subtleContainer = null; }
  }

  function notifyChromeResize() {
    // Lets adventist/index.html syncChromeHeight() immediately recalculate --chrome-h
    try { window.dispatchEvent(new Event("resize")); } catch (_) {}
  }

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      parseFloat(style.opacity || "1") > 0 &&
      el.getBoundingClientRect().height > 0
    );
  }

  // Lift subtle homepage pill above #mobile-bottom-dock and #plan-reminder without ever overlapping either
  function positionSubtleBanner() {
    if (!subtleContainer) return;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    let floorPx = 14;

    const dock = document.getElementById("mobile-bottom-dock");
    if (isElementVisible(dock)) {
      const rect = dock.getBoundingClientRect();
      if (rect.bottom > vh - 40) {
        floorPx = Math.max(floorPx, Math.ceil(vh - rect.top) + 10);
      }
    }

    const reminder = document.getElementById("plan-reminder");
    if (reminder && !reminder.classList.contains("hidden") && isElementVisible(reminder)) {
      const rect = reminder.getBoundingClientRect();
      if (rect.top < vh && rect.bottom > vh - 220) {
        floorPx = Math.max(floorPx, Math.ceil(vh - rect.top) + 10);
      }
    }

    // Compute safe clearance below any visible top header/chrome element
    let topClearPx = 10;
    document.querySelectorAll("header, .app-chrome, [role='banner']").forEach((hdr) => {
      if (!isElementVisible(hdr)) return;
      const rect = hdr.getBoundingClientRect();
      if (rect.top <= 16 && rect.bottom > 0) {
        topClearPx = Math.max(topClearPx, Math.ceil(rect.bottom) + 10);
      }
    });

    const bannerHeight = Math.ceil(subtleContainer.getBoundingClientRect().height || 64);
    const safeGap = 12;
    const fitsAboveBottomBars = vh <= 0 || (floorPx + bannerHeight + safeGap <= vh - topClearPx);
    const fitsBelowHeader = vh > 0 && (topClearPx + bannerHeight + safeGap <= vh - floorPx);

    if (fitsAboveBottomBars) {
      subtleContainer.style.visibility = "visible";
      subtleContainer.style.pointerEvents = "auto";
      subtleContainer.style.top = "auto";
      subtleContainer.style.bottom = `max(${floorPx}px, env(safe-area-inset-bottom))`;
    } else if (fitsBelowHeader) {
      subtleContainer.style.visibility = "visible";
      subtleContainer.style.pointerEvents = "auto";
      subtleContainer.style.bottom = "auto";
      subtleContainer.style.top = `max(${topClearPx}px, env(safe-area-inset-top))`;
    } else {
      // Neither position has safe clearance—temporarily hide rather than overlapping UI chrome
      subtleContainer.style.visibility = "hidden";
      subtleContainer.style.pointerEvents = "none";
    }
  }

  let repositionRaf = null;
  function scheduleReposition() {
    if (repositionRaf !== null) return;
    const run = () => {
      repositionRaf = null;
      observeBarElements();
      positionSubtleBanner();
    };
    if (typeof requestAnimationFrame === "function") {
      repositionRaf = requestAnimationFrame(run);
    } else {
      repositionRaf = setTimeout(run, 16);
    }
  }

  function findBarsParent() {
    const dock = document.getElementById("mobile-bottom-dock");
    const reminder = document.getElementById("plan-reminder");
    if (dock && reminder && dock.parentNode && dock.parentNode === reminder.parentNode) {
      return dock.parentNode;
    }
    if (dock && reminder) {
      let node = dock.parentNode;
      while (node && node !== document) {
        if (node.contains(reminder)) return node;
        node = node.parentNode;
      }
    }
    return document.body;
  }

  function observeBarElements() {
    if (!barsObserver) return;
    ["mobile-bottom-dock", "plan-reminder"].forEach((id) => {
      const el = document.getElementById(id);
      if (el && !observedEls.has(el)) {
        barsObserver.observe(el, { attributes: true, attributeFilter: ["class", "style"] });
        observedEls.add(el);
      }
    });
  }

  function watchHomepageBars() {
    if (typeof MutationObserver === "undefined") return;
    if (!barsObserver) {
      barsObserver = new MutationObserver(() => scheduleReposition());
    }
    observeBarElements();
    if (!domObserver && document.body) {
      const target = findBarsParent() || document.body;
      domObserver = new MutationObserver((mutations) => {
        // Ignore mutations that only touch our own banner node
        const hasRelevant = mutations.some(
          (m) => !(subtleContainer && subtleContainer.contains(m.target))
        );
        if (hasRelevant) scheduleReposition();
      });
      domObserver.observe(target, { childList: true, subtree: true });
    }
  }

  function jumpToFullBanner() {
    if (!fullContainer) return;
    if (fullContainer.offsetParent !== null) {
      fullContainer.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const welcomeTab = document.querySelector(
      '[data-tab="welcome"], #tab-welcome, [aria-controls="view-welcome"]'
    );
    if (welcomeTab && typeof welcomeTab.click === "function") {
      welcomeTab.click();
      setTimeout(() => {
        if (fullContainer && fullContainer.offsetParent !== null) {
          fullContainer.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 60);
    }
  }

  function buildFullCard(info, loc) {
    const friStr = fmtTime(info.friSunset, loc.tz);
    const satStr = fmtTime(info.satSunset, loc.tz);
    const isCustomLoc = loc.label !== DEFAULT_LOC.label;
    const locNote = isCustomLoc ? "device time zone" : loc.label;

    let title = "";
    let sub = "";
    let icon = "🕯️";
    if (info.state === "active") {
      title = "Happy Sabbath";
      sub = `Ends Saturday around ${satStr} (approx., ${locNote})`;
      icon = "🕯️";
    } else if (info.state === "approaching") {
      title = "Sabbath Approaching";
      sub = `Sunset around ${friStr} • approx. ${fmtCountdown(info.msUntilStart)} away (${locNote})`;
      icon = "🌅";
    } else {
      title = "Next Sabbath";
      sub = `Friday sunset around ${friStr} • approx. ${fmtCountdown(info.msUntilStart)} away (${locNote})`;
      icon = "🕰️";
    }

    const card = document.createElement("div");
    card.className = `selah-sabbath-card is-${info.state}`;
    card.setAttribute("role", "status");
    card.setAttribute("aria-live", "polite");

    const mainDiv = document.createElement("div");
    mainDiv.className = "selah-sabbath-main";

    const iconSpan = document.createElement("span");
    iconSpan.className = "selah-sabbath-icon";
    iconSpan.setAttribute("aria-hidden", "true");
    iconSpan.textContent = icon;

    const textDiv = document.createElement("div");
    const titleSpan = document.createElement("span");
    titleSpan.className = "selah-sabbath-title";
    titleSpan.textContent = title;
    const subSpan = document.createElement("span");
    subSpan.className = "selah-sabbath-sub";
    subSpan.textContent = sub;
    textDiv.appendChild(titleSpan);
    textDiv.appendChild(subSpan);

    mainDiv.appendChild(iconSpan);
    mainDiv.appendChild(textDiv);
    card.appendChild(mainDiv);

    const actions = document.createElement("div");
    actions.className = "selah-sabbath-actions";

    if (MODE === "full") {
      const locBtn = document.createElement("button");
      locBtn.type = "button";
      locBtn.className = "selah-sabbath-btn";
      locBtn.textContent = isCustomLoc ? "Reset to Jamaica" : "Use my location";
      locBtn.title = isCustomLoc
        ? "Using your device time zone for approximate local sunset"
        : "Uses your location and device time zone for approximate sunset";
      locBtn.addEventListener("click", () => {
        if (isCustomLoc) {
          clearLocation();
          render();
          return;
        }
        if (!navigator.geolocation) {
          locBtn.textContent = "Location unavailable";
          return;
        }
        locBtn.textContent = "Checking...";
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
            const tz = isValidTimezone(detectedTz) ? detectedTz : DEFAULT_LOC.tz;
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;
            if (!isValidCoords(lat, lng)) {
              clearLocation();
              render();
              return;
            }
            saveLocation({ lat, lng, tz, label: "Local" });
            render();
          },
          () => {
            locBtn.textContent = "Using Jamaica";
            setTimeout(() => { locBtn.textContent = "Use my location"; }, 2200);
          },
          { timeout: 8000 }
        );
      });
      actions.appendChild(locBtn);
    } else {
      const link = document.createElement("a");
      link.href = ADVENTIST_URL;
      link.className = "selah-sabbath-btn";
      link.textContent = "Adventist Corner";
      actions.appendChild(link);

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "selah-sabbath-close";
      closeBtn.setAttribute("aria-label", "Dismiss Sabbath banner");
      closeBtn.textContent = "×";
      closeBtn.addEventListener("click", () => {
        try { localStorage.setItem(DISMISS_KEY, info.fridayKey); } catch (_) {}
        clearAll();
      });
      actions.appendChild(closeBtn);
    }

    card.appendChild(actions);
    return card;
  }

    let sabbathIntroPlayedKey = "";

    function playSabbathSunsetIntro(fridayKey) {
    if (document.getElementById("sabbath-sunset-intro")) return;

        const key = "selah_sabbath_intro_" + fridayKey;
    if (sabbathIntroPlayedKey === key) {
      document.documentElement.classList.remove("sabbath-preload");
      return;
    }

    try {
      if (sessionStorage.getItem(key)) {
        sabbathIntroPlayedKey = key;
        document.documentElement.classList.remove("sabbath-preload");
        return;
      }
      sessionStorage.setItem(key, "1");
    } catch (_) {}

    sabbathIntroPlayedKey = key;

    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const style = document.createElement("style");
    style.textContent = `
      #sabbath-sunset-intro {
        position: fixed;
        inset: 0;
        z-index: 9999;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 24px;
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        background: linear-gradient(180deg, #070b1a 0%, #16183a 38%, #402138 66%, #7c3a2d 84%, #10101e 100%);
        opacity: 1;
        transition: opacity 1.1s ease;
        cursor: pointer;
        overflow: hidden;
      }
      #sabbath-sunset-intro.fade-out {
        opacity: 0;
        pointer-events: none;
      }
      .ssi-sky-veil {
        position: absolute;
        inset: 0;
        background: linear-gradient(180deg, #050814 0%, #0d122d 55%, #19172e 100%);
        opacity: 0;
        animation: ssi-dusk 4.8s ease forwards;
        pointer-events: none;
      }
      .ssi-stars {
        position: absolute;
        inset: 0;
        pointer-events: none;
        opacity: 0;
        animation: ssi-stars-in 2.6s ease 1.4s forwards;
      }
      .ssi-star {
        position: absolute;
        border-radius: 999px;
        background: #fef9c3;
        box-shadow: 0 0 8px rgba(254, 249, 195, 0.85);
        animation: ssi-twinkle 2.8s ease-in-out infinite alternate;
      }
      .ssi-scene {
        position: relative;
        z-index: 1;
        width: 280px;
        height: 170px;
        overflow: hidden;
        border-bottom: 1.5px solid rgba(251, 191, 36, 0.45);
        box-shadow: 0 18px 36px -18px rgba(245, 158, 11, 0.45);
      }
      .ssi-glow {
        position: absolute;
        left: 50%;
        bottom: -45px;
        width: 220px;
        height: 120px;
        margin-left: -110px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(251, 146, 60, 0.55) 0%, rgba(251, 191, 36, 0.18) 45%, transparent 72%);
        animation: ssi-glow-fade 4.4s ease forwards;
      }
      .ssi-sun {
        position: absolute;
        left: 50%;
        width: 92px;
        height: 92px;
        margin-left: -46px;
        border-radius: 50%;
        background: radial-gradient(circle at 50% 42%, #fef9c3 0%, #fbbf24 42%, #ea580c 82%, rgba(234, 88, 12, 0.15) 100%);
        box-shadow: 0 0 40px rgba(251, 191, 36, 0.85), 0 0 88px rgba(234, 88, 12, 0.45);
        animation: ssi-set 4.2s cubic-bezier(0.32, 0, 0.25, 1) forwards;
      }
      .ssi-water {
        position: relative;
        z-index: 1;
        width: 240px;
        height: 22px;
        margin-top: 2px;
        background: radial-gradient(ellipse at 50% 0%, rgba(251, 191, 36, 0.42) 0%, rgba(234, 88, 12, 0.16) 45%, transparent 78%);
        animation: ssi-water-fade 4.4s ease forwards;
      }
      .ssi-text {
        position: relative;
        z-index: 1;
        margin-top: 20px;
        font-family: Georgia, "Times New Roman", serif;
        font-size: 1.75rem;
        font-weight: 700;
        letter-spacing: 0.08em;
        color: #fef3c7;
        text-shadow: 0 2px 24px rgba(251, 191, 36, 0.38);
        opacity: 0;
        transform: translateY(8px);
        animation: ssi-reveal 1.1s cubic-bezier(0.22, 1, 0.36, 1) 0.3s forwards;
      }
      .ssi-sub {
        position: relative;
        z-index: 1;
        margin-top: 8px;
        font-size: 0.9rem;
        letter-spacing: 0.08em;
        color: rgba(254, 243, 199, 0.82);
        opacity: 0;
        transform: translateY(6px);
        animation: ssi-reveal 1s ease 0.75s forwards;
      }
      .ssi-skip {
        position: fixed;
        bottom: max(22px, env(safe-area-inset-bottom));
        left: 50%;
        transform: translateX(-50%);
        z-index: 2;
        font-size: 11px;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: rgba(254, 243, 199, 0.5);
        opacity: 0;
        animation: ssi-reveal 0.8s ease 1.3s forwards;
      }
      @keyframes ssi-set {
        0%   { bottom: 68px; opacity: 1; transform: scale(1); }
        68%  { bottom: -16px; opacity: 0.92; transform: scale(1.03); }
        100% { bottom: -66px; opacity: 0; transform: scale(0.96); }
      }
      @keyframes ssi-glow-fade {
        0%   { opacity: 0.95; transform: scale(1); }
        70%  { opacity: 0.65; transform: scale(1.08); }
        100% { opacity: 0.15; transform: scale(0.92); }
      }
      @keyframes ssi-water-fade {
        0%   { opacity: 0.9; transform: scaleX(1.05); }
        100% { opacity: 0.12; transform: scaleX(0.6); }
      }
      @keyframes ssi-dusk {
        0%   { opacity: 0; }
        100% { opacity: 0.78; }
      }
      @keyframes ssi-stars-in {
        to { opacity: 0.9; }
      }
      @keyframes ssi-twinkle {
        0%   { opacity: 0.35; transform: scale(0.85); }
        100% { opacity: 1; transform: scale(1.2); }
      }
      @keyframes ssi-reveal {
        to { opacity: 1; transform: translateY(0); }
      }
      ${reduceMotion ? `
        #sabbath-sunset-intro * { animation: none !important; }
        .ssi-sun { bottom: 6px; opacity: 0.95; }
        .ssi-text, .ssi-sub, .ssi-skip { opacity: 1; transform: none; }
      ` : ""}
    `;
    document.head.appendChild(style);

    const overlay = document.createElement("div");
    overlay.id = "sabbath-sunset-intro";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-label", "Happy Sabbath");
    overlay.innerHTML = `
      <div class="ssi-sky-veil" aria-hidden="true"></div>
      <div class="ssi-stars" aria-hidden="true">
        <span class="ssi-star" style="top:14%;left:18%;width:3px;height:3px;animation-delay:0s"></span>
        <span class="ssi-star" style="top:22%;right:20%;width:2.5px;height:2.5px;animation-delay:0.8s"></span>
        <span class="ssi-star" style="top:11%;left:52%;width:2px;height:2px;animation-delay:1.4s"></span>
        <span class="ssi-star" style="top:28%;left:32%;width:2.5px;height:2.5px;animation-delay:0.4s"></span>
        <span class="ssi-star" style="top:19%;right:36%;width:3px;height:3px;animation-delay:1.1s"></span>
        <span class="ssi-star" style="top:34%;right:14%;width:2px;height:2px;animation-delay:1.8s"></span>
      </div>
      <div class="ssi-scene" aria-hidden="true">
        <div class="ssi-glow"></div>
        <div class="ssi-sun"></div>
      </div>
      <div class="ssi-water" aria-hidden="true"></div>
      <div class="ssi-text">Happy Sabbath</div>
      <div class="ssi-sub">Enter into His rest</div>
      <div class="ssi-skip">Tap to continue</div>
    `;
        document.body.appendChild(overlay);
    document.documentElement.classList.remove("sabbath-preload");

    let dismissed = false;
    const onKeyDown = (event) => {
      if (event.key === "Escape") dismiss();
    };
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      document.removeEventListener("keydown", onKeyDown);
      overlay.classList.add("fade-out");
      setTimeout(() => {
        overlay.remove();
        style.remove();
      }, 1150);
    };

    document.addEventListener("keydown", onKeyDown);
    overlay.addEventListener("click", dismiss, { once: true });
    setTimeout(dismiss, reduceMotion ? 3200 : 5400);
  } 

  function render() {
    const loc = loadLocation();
    const info = getSabbathState(new Date(), loc);
        if (!info) {
      document.documentElement.classList.remove("sabbath-preload");
      clearAll();
      if (MODE === "full") notifyChromeResize();
      return;
    }

    injectStyles();

    if (MODE === "subtle") {
      if (info.state === "upcoming") {
        clearAll();
        return;
      }
      try {
        if (localStorage.getItem(DISMISS_KEY) === info.fridayKey) {
          clearAll();
          return;
        }
      } catch (_) {}

      if (!subtleContainer) {
        subtleContainer = document.createElement("div");
        subtleContainer.className = "selah-sabbath-wrap selah-sabbath-subtle";
        document.body.appendChild(subtleContainer);
      }
      subtleContainer.innerHTML = "";
      subtleContainer.appendChild(buildFullCard(info, loc));
      watchHomepageBars();
      positionSubtleBanner();
      return;
    }

    // FULL MODE (Adventist Corner)
    const chrome = document.querySelector(".app-chrome");
    const welcomeFrame = document.querySelector(".welcome-frame");
    const isUrgent = info.state === "approaching" || info.state === "active";

    if (isUrgent) {
      // Promote full glowing greeting banner inside .app-chrome above the fold
      if (fullContainer) { fullContainer.remove(); fullContainer = null; }
      if (!chromeContainer) {
        chromeContainer = document.createElement("div");
        chromeContainer.className = "selah-sabbath-wrap selah-sabbath-full in-chrome";
        if (chrome) chrome.appendChild(chromeContainer);
        else {
          const main = document.querySelector("main");
          if (main && main.parentNode) main.parentNode.insertBefore(chromeContainer, main);
          else document.body.appendChild(chromeContainer);
        }
      } else {
        chromeContainer.className = "selah-sabbath-wrap selah-sabbath-full in-chrome";
      }
            chromeContainer.innerHTML = "";
      chromeContainer.appendChild(buildFullCard(info, loc));
      notifyChromeResize();
            if (info.state === "active") {
        playSabbathSunsetIntro(info.fridayKey);
      } else {
        document.documentElement.classList.remove("sabbath-preload");
      }
      return;
    }

    // Sun–Thu: compact one-line bar inside .app-chrome + full card cleanly below .welcome-frame
    const friStr = fmtTime(info.friSunset, loc.tz);
    const isCustomLoc = loc.label !== DEFAULT_LOC.label;
    const locShort = isCustomLoc ? "Local" : loc.label;

    if (!chromeContainer) {
      chromeContainer = document.createElement("div");
      chromeContainer.className = "selah-sabbath-wrap selah-sabbath-chrome-strip";
      if (chrome) chrome.appendChild(chromeContainer);
      else {
        const main = document.querySelector("main");
        if (main && main.parentNode) main.parentNode.insertBefore(chromeContainer, main);
        else document.body.appendChild(chromeContainer);
      }
    } else {
      chromeContainer.className = "selah-sabbath-wrap selah-sabbath-chrome-strip";
    }

    chromeContainer.innerHTML = "";
    const compact = document.createElement("div");
    compact.className = "selah-sabbath-compact";
    compact.setAttribute("role", "status");

    const left = document.createElement("div");
    left.className = "selah-sabbath-compact-left";
    const cIcon = document.createElement("span");
    cIcon.setAttribute("aria-hidden", "true");
    cIcon.textContent = "🕯️";
    const cText = document.createElement("span");
    cText.className = "selah-sabbath-compact-text";
    const strong = document.createElement("strong");
    strong.textContent = "Next Sabbath: ";
    cText.appendChild(strong);
    cText.appendChild(document.createTextNode(`Fri ~${friStr} • ${locShort}`));
    left.appendChild(cIcon);
    left.appendChild(cText);
    compact.appendChild(left);

    const jumpBtn = document.createElement("button");
    jumpBtn.type = "button";
    jumpBtn.className = "selah-sabbath-jump";
    jumpBtn.textContent = "Details ↓";
    jumpBtn.addEventListener("click", jumpToFullBanner);
    compact.appendChild(jumpBtn);
    chromeContainer.appendChild(compact);

    if (!fullContainer) {
      fullContainer = document.createElement("div");
      fullContainer.className = "selah-sabbath-wrap selah-sabbath-full";
      if (welcomeFrame && welcomeFrame.parentNode) {
        welcomeFrame.parentNode.insertBefore(fullContainer, welcomeFrame.nextSibling);
      } else {
        const main = document.querySelector("main");
        if (main) main.appendChild(fullContainer);
        else document.body.appendChild(fullContainer);
      }
    }
    fullContainer.innerHTML = "";
    fullContainer.appendChild(buildFullCard(info, loc));
    notifyChromeResize();
  }

  window.SelahSabbathBanner = {
    computeSunsetUTC,
    getSabbathState,
    isValidCoords,
    isValidTimezone,
    refresh: render
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render);
  } else {
    render();
  }
  window.addEventListener("resize", () => { if (MODE === "subtle") positionSubtleBanner(); }, { passive: true });
  window.addEventListener("orientationchange", () => { if (MODE === "subtle") setTimeout(positionSubtleBanner, 120); }, { passive: true });
  setInterval(render, 60000);
})();
