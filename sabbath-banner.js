/* SelahScroll Shared Sabbath Sunset Banner (100% offline NOAA calculation)
 * Usage:
 *   Home page (subtle, Friday approaching + Sabbath hours only, dismissible):
 *     <script src="./sabbath-banner.js" data-mode="subtle" defer></script>
 *   Adventist Corner (full, always shows next Sabbath + optional location button):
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

  function loadLocation() {
    try {
      const raw = localStorage.getItem(LOC_KEY);
      if (!raw) return DEFAULT_LOC;
      const p = JSON.parse(raw);
      if (p && typeof p === "object" && isValidCoords(p.lat, p.lng) && isValidTimezone(p.tz)) {
        const label = typeof p.label === "string" && p.label.trim() ? p.label.trim() : "Local";
        return { lat: p.lat, lng: p.lng, tz: p.tz, label };
      }
      // Remove corrupted saved location data so it cannot break future loads
      clearLocation();
    } catch (_) {
      clearLocation();
    }
    return DEFAULT_LOC;
  }

  function saveLocation(loc) {
    try { localStorage.setItem(LOC_KEY, JSON.stringify(loc)); } catch (_) {}
  }

  function clearLocation() {
    try { localStorage.removeItem(LOC_KEY); } catch (_) {}
  }

  // Extract local calendar date parts (year, month 1-12, day 1-31, weekday 0=Sun..6=Sat) in a timezone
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

  // NOAA solar sunset formula (returns approximate UTC Date for sunset on local calendar y/m/d)
  function computeSunsetUTC(year, month, day, lat, lng) {
    const deg2rad = Math.PI / 180;
    const rad2deg = 180 / Math.PI;
    const zenith = 90.833; // Official sunset zenith (includes refraction + solar radius)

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

    if (cosH < -1 || cosH > 1) return null; // Polar day/night guard

    const H = rad2deg * Math.acos(cosH) / 15;
    const T = H + RA - 0.06571 * t - 6.622;
    let UT = T - lngHour;
    UT = ((UT % 24) + 24) % 24;

    const utcBase = Date.UTC(year, month - 1, day, 0, 0, 0);
    let sunsetMs = utcBase + UT * 3600 * 1000;
    // Handle locations where UTC sunset rolls across midnight relative to local date
    const offsetHint = -lng / 15; // rough local UTC offset in hours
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
    // Find nearest relevant Friday relative to current local day
    let daysToFriday = (5 - p.weekday + 7) % 7;
    if (p.weekday === 6) daysToFriday = -1; // Saturday: yesterday was Friday

    const friDate = addCalendarDays(p.year, p.month, p.day, daysToFriday);
    const satDate = addCalendarDays(friDate.year, friDate.month, friDate.day, 1);

    let friSunset = computeSunsetUTC(friDate.year, friDate.month, friDate.day, loc.lat, loc.lng);
    let satSunset = computeSunsetUTC(satDate.year, satDate.month, satDate.day, loc.lat, loc.lng);
    if (!friSunset || !satSunset) return null;

    // If it's Saturday after sunset, advance to next week's Friday/Saturday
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
      /* FULL MODE (in-flow inside Adventist Corner) */
      .selah-sabbath-full {
        max-width: 920px;
        margin: 10px auto 0;
        padding: 0 16px;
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
      html.light-mode .selah-sabbath-card {
        background: linear-gradient(135deg, rgba(254, 243, 199, 0.92), rgba(209, 250, 229, 0.72));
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
      html.light-mode .selah-sabbath-title {
        color: #92400e;
      }
      .selah-sabbath-sub {
        color: rgba(250, 250, 250, 0.82);
        font-size: 13px;
      }
      html.light-mode .selah-sabbath-sub {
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
      html.light-mode .selah-sabbath-btn {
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

      /* SUBTLE MODE (slim dismissible bottom pill on main Home page) */
      .selah-sabbath-subtle {
        position: fixed;
        bottom: max(14px, env(safe-area-inset-bottom));
        left: 50%;
        transform: translateX(-50%);
        z-index: 60;
        width: calc(100% - 28px);
        max-width: 480px;
      }
      .selah-sabbath-subtle .selah-sabbath-card {
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        background: rgba(20, 20, 24, 0.92);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), 0 0 18px rgba(251, 191, 36, 0.16);
        padding: 10px 12px 10px 14px;
        flex-wrap: nowrap;
      }
      html.light-mode .selah-sabbath-subtle .selah-sabbath-card {
        background: rgba(255, 251, 235, 0.96);
        box-shadow: 0 10px 26px rgba(180, 83, 9, 0.18);
      }
      @media (prefers-reduced-motion: reduce) {
        .selah-sabbath-icon { animation: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  let container = null;

  function render() {
    const loc = loadLocation();
    const info = getSabbathState(new Date(), loc);
    if (!info) {
      if (container) {
        container.remove();
        container = null;
      }
      return;
    }

    // Subtle mode: show ONLY when approaching or active, and respect per-weekend dismissal
    if (MODE === "subtle") {
      if (info.state === "upcoming") {
        if (container) container.remove(), (container = null);
        return;
      }
      try {
        if (localStorage.getItem(DISMISS_KEY) === info.fridayKey) {
          if (container) container.remove(), (container = null);
          return;
        }
      } catch (_) {}
    }

    injectStyles();

    if (!container) {
      container = document.createElement("div");
      container.className = `selah-sabbath-wrap ${MODE === "full" ? "selah-sabbath-full" : "selah-sabbath-subtle"}`;
      if (MODE === "full") {
        const main = document.querySelector("main");
        if (main && main.parentNode) main.parentNode.insertBefore(container, main);
        else document.body.appendChild(container);
      } else {
        document.body.appendChild(container);
      }
    }

    const friStr = fmtTime(info.friSunset, loc.tz);
    const satStr = fmtTime(info.satSunset, loc.tz);

    let title = "";
    let sub = "";
    let icon = "🕯️";
    const isCustomLoc = loc.label !== DEFAULT_LOC.label;
    const locNote = isCustomLoc ? "device time zone" : loc.label;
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

    container.innerHTML = "";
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
      const isCustom = loc.label !== DEFAULT_LOC.label;
      locBtn.textContent = isCustom ? "Reset to Jamaica" : "Use my location";
      locBtn.title = isCustom ? "Using your device time zone for approximate local sunset" : "Uses your location and device time zone for approximate sunset";
      locBtn.addEventListener("click", () => {
        if (isCustom) {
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
        if (container) container.remove(), (container = null);
      });
      actions.appendChild(closeBtn);
    }

    card.appendChild(actions);
    container.appendChild(card);
  }

  // Expose helper for testing in console if ever needed
  window.SelahSabbathBanner = { computeSunsetUTC, getSabbathState, isValidCoords, isValidTimezone, refresh: render };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render);
  } else {
    render();
  }
  setInterval(render, 60000);
})();
