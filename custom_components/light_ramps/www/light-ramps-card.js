(() => {
  'use strict';

  const TAG = 'light-ramps-card';
  const GRAPH_TAG = 'light-ramps-graph';
  const DAY = 1440;
  const DURATIONS = [...Array.from({ length: 16 }, (_, i) => i), ...Array.from({ length: 21 }, (_, i) => 20 + i * 5)];
  const maxSteps = (duration) => duration === 0 ? 1 : Math.min(60, 2 * duration);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CURVES = {
    linear: (t) => t,
    smooth: (t) => t * t * (3 - 2 * t),
    gentle: (t) => t * t,
    quick: (t) => 1 - (1 - t) ** 2,
  };
  const FIELDS = [
    'start', 'end', 'duration', 'steps', 'brightness', 'curve', 'enabled',
    'mode', 'start_kelvin', 'end_kelvin', 'start_rgb', 'end_rgb',
  ];
  const COLOR_FIELDS = { brightness: [], temperature: ['start_kelvin', 'end_kelvin'], rgb: ['start_rgb', 'end_rgb'] };
  const HIDE = ['title', 'times', 'status'];
  // Keys for controls that moved to the editor stay valid in existing YAML.
  const OLD_HIDE = ['schedule', 'timeline', 'preview', 'save', ...FIELDS];
  const REFRESH_MS = 60_000;
  // Saving a dashboard reaches the scheduler shortly after the card sees its new YAML.
  const APPLY_RETRY_MS = [500, 2000, 5000];
  // The scheduler's defaults for fields omitted from a card's `settings` block.
  const DEFAULTS = Object.freeze({
    start: 540, end: 1020, duration: 60, steps: 6, brightness: 40, curve: 'linear', enabled: false,
    mode: 'brightness', start_kelvin: null, end_kelvin: null, start_rgb: null, end_rgb: null,
  });
  const MINUTE_MS = 60_000;
  const MINUTE_SECONDS = 60;
  const EN = {
    title: 'Light ramps', disabled: 'Disabled',
    graph: (start, end) => `Planned brightness and color from ${start} to ${end}`,
    choose: 'Choose a schedule in the card editor.',
    loading: 'Loading schedules…', empty: 'No light ramp schedules are available.',
    missing: 'The configured schedule was not found.',
    ambiguous: 'The configured schedule matches more than one entry.', conflict: 'entry_id and schedule refer to different entries.',
    loadError: 'Could not load schedules. Retrying automatically.',
    listDenied: 'Only Home Assistant administrators can access lighting schedules.',
    badProfile: 'These schedule settings cannot be drawn.',
    unapplied: 'Card settings not applied.',
    reasons: {
      conflict: 'Another card configures this schedule differently.',
      invalid_settings: 'The settings are invalid.',
      schedule_conflict: 'The window overlaps or touches another schedule on the same light.',
      members_unavailable: 'A light group is unavailable, so the overlap cannot be checked. Save again once it is back.',
      dashboard_unavailable: 'A dashboard cannot be loaded, so no card settings are applied. Fix it first.',
      unsupported_mode: 'The light does not support this color mode.',
    },
  };
  const FR = {
    title: 'Rampes lumineuses', disabled: 'Désactivé',
    graph: (start, end) => `Intensité et couleur prévues de ${start} à ${end}`,
    choose: 'Choisissez un cycle dans l’éditeur de la carte.',
    loading: 'Chargement des cycles…', empty: 'Aucun cycle d’éclairage disponible.',
    missing: 'Le cycle configuré est introuvable.',
    ambiguous: 'Le cycle configuré correspond à plusieurs entrées.', conflict: 'entry_id et schedule désignent des entrées différentes.',
    loadError: 'Impossible de charger les cycles. Nouvel essai automatique.',
    listDenied: 'Seuls les administrateurs de Home Assistant peuvent accéder aux cycles d’éclairage.',
    badProfile: 'Impossible de tracer ces réglages.',
    unapplied: 'Réglages de la carte non appliqués.',
    reasons: {
      conflict: 'Une autre carte configure ce cycle différemment.',
      invalid_settings: 'Les réglages sont invalides.',
      schedule_conflict: 'La plage chevauche ou touche un autre cycle sur la même lumière.',
      members_unavailable: 'Un groupe de lumières est indisponible : le chevauchement ne peut pas être vérifié. Enregistre à nouveau quand il revient.',
      dashboard_unavailable: 'Un dashboard ne se charge pas : aucun réglage de carte n’est appliqué. Corrige-le d’abord.',
      unsupported_mode: 'La lumière ne prend pas en charge ce mode de couleur.',
    },
  };

  const inRange = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const validRgb = (v) => Array.isArray(v) && v.length === 3 && [...v].every((x) => inRange(x, 0, 255));
  const sameValue = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b)
    && a.length === b.length && a.every((value, i) => value === b[i]));
  const copy = (s, fields = FIELDS) => Object.fromEntries(fields.map((k) => [k, Array.isArray(s[k]) ? [...s[k]] : s[k]]));
  const sameSettings = (a, b) => FIELDS.every((key) => sameValue(a[key], b[key]));
  const spanOf = (s) => (s.end - s.start + DAY) % DAY;
  const hhmm = (minutes) => {
    const m = (minutes + DAY) % DAY;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };
  const timeValue = (text) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)
    ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3)) : null;
  const toHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const fromHex = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const forbidden = (error) => ['unauthorized', 'forbidden'].includes(error?.code);
  const validRecord = (record) => typeof record?.entry_id === 'string'
    && record.settings && typeof record.settings === 'object' && record.capabilities && typeof record.capabilities === 'object';

  function temperatureBounds(caps) {
    const { min_kelvin: min, max_kelvin: max } = caps;
    return caps.temperature === true && Number.isInteger(min) && Number.isInteger(max) && min > 0 && max >= min
      ? { min, max } : null;
  }

  function availableModes(caps) {
    return ['brightness', ...(temperatureBounds(caps) ? ['temperature'] : []), ...(caps.rgb === true ? ['rgb'] : [])];
  }

  // Approximate warm-to-cool display colors; sampled over the device's actual range.
  function kelvinColor(kelvin) {
    const t = Math.max(1000, Math.min(kelvin, 40000)) / 100;
    const channels = t <= 66
      ? [255, 99.47 * Math.log(t) - 161.12, t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04]
      : [329.70 * (t - 60) ** -0.1332, 288.12 * (t - 60) ** -0.07551, 255];
    return toHex(channels.map((c) => Math.round(Math.max(0, Math.min(c, 255)))));
  }

  function profileValidation(s) {
    if (!inRange(s.start, 0, DAY - 1) || !inRange(s.end, 0, DAY - 1)) return 'badTime';
    if (!spanOf(s)) return 'equal';
    if (!DURATIONS.includes(s.duration)
        || !inRange(s.brightness, 1, 100) || typeof s.curve !== 'string' || !Object.hasOwn(CURVES, s.curve)) return 'invalid';
    if (!inRange(s.steps, 1, maxSteps(s.duration))) return 'badSteps';
    return s.duration * 2 > spanOf(s) ? 'overlap' : null;
  }

  // Match Python's round-to-even brightness and color channel quantization.
  const roundEven = (v) => v % 2 === 0.5 ? Math.floor(v) : Math.round(v);
  const lerpChannel = (start, end, i, n) => roundEven((start * (n - i) + end * i) / n);
  const commandColor = (s, i, n) => {
    if (s.mode === 'rgb' && validRgb(s.start_rgb) && validRgb(s.end_rgb)) {
      return toHex(s.start_rgb.map((c, channel) => lerpChannel(c, s.end_rgb[channel], i, n)));
    }
    if (s.mode === 'temperature' && Number.isInteger(s.start_kelvin) && Number.isInteger(s.end_kelvin)) {
      return kelvinColor(lerpChannel(s.start_kelvin, s.end_kelvin, i, n));
    }
    return 'var(--lr-accent)';
  };

  function profile(s) {
    const span = spanOf(s) * MINUTE_SECONDS;
    const level = (fraction) => Math.max(1, roundEven(255 * s.brightness / 100 * fraction));
    const off = [span, 0, commandColor(s, 0, 1)];
    if (!s.duration || s.steps === 1) return [[0, level(1), commandColor(s, 1, 1)], off];
    const d = s.duration * MINUTE_SECONDS;
    const n = s.steps;
    const commands = Array.from({ length: n }, (_, i) => [level(CURVES[s.curve]((i + 1) / n)), commandColor(s, i, n - 1)]);
    const rise = commands.map((command, i) => [d * i / (n - 1), ...command]);
    const fall = commands.reverse().map((command, i) => [span - d + d * i / n, ...command]);
    return [...rise, ...(span === 2 * d ? fall.slice(1) : fall), off];
  }

  const plotX = (offset, span) => 4 + 292 * offset / span;
  const plotY = (brightness) => 55 - 51 * brightness / 255;
  const plot = (s, points) => `M0 55 ${points.map(([offset, level]) =>
    `H${plotX(offset, spanOf(s) * MINUTE_SECONDS).toFixed(2)} V${plotY(level).toFixed(2)}`).join(' ')} H300`;

  function paint(gradient, s, points) {
    const span = spanOf(s) * MINUTE_SECONDS;
    const stop = (x, level, color) => {
      const el = document.createElementNS(SVG_NS, 'stop');
      el.setAttribute('offset', x / 300);
      el.setAttribute('stop-color', color);
      // Leave a visible floor so the first few dim commands are still legible.
      el.setAttribute('stop-opacity', 0.28 + 0.72 * level / 255);
      return el;
    };
    const stops = points.flatMap(([offset, level, color], i) => {
      const x = plotX(offset, span);
      if (!i) return [stop(0, level, color)];
      const [, previousLevel, previousColor] = points[i - 1];
      return [stop(x, previousLevel, previousColor), stop(x, level, color)];
    });
    gradient.replaceChildren(...stops);
  }

  function scheduledPosition(window, now, span, points) {
    if (!Number.isFinite(window?.start) || !Number.isFinite(window?.end)
      || now < window.start || now >= window.end || !Array.isArray(window.steps)) return null;
    let last;
    let next = [window.end, span];
    for (const step of window.steps) {
      if (!Array.isArray(step)) return null;
      const [epoch, offset] = step;
      if (!Number.isFinite(epoch) || !Number.isFinite(offset) || epoch < window.start || epoch > window.end
        || offset < 0 || offset > span || (last && (epoch < last[0] || offset < last[1]))) return null;
      if (epoch > now) {
        next = step;
        break;
      }
      // When the spring gap maps several steps to one instant, the last one wins.
      last = step;
    }
    if (!last) return null;
    const [epoch, offset] = last;
    // Use the last mapped step for brightness, not the interpolated x coordinate.
    const point = points.find(([nominal]) => Math.abs(nominal - offset) <= 1e-6);
    if (!point) return null;
    // A spring-forward jump may combine several nominal steps. Stay on the
    // current plateau before the jump, rather than drawing across skipped steps.
    const plateauEnd = points.find(([nominal]) => nominal > offset + 1e-6)?.[0] ?? span;
    const endpoint = Math.min(next[1], plateauEnd);
    return [offset + (endpoint - offset) * (now - epoch) / (next[0] - epoch), point[1]];
  }

  function wallMinute(clock, now) {
    if (!clock) return null;
    const t = Object.fromEntries(clock.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
    return t.hour * 60 + t.minute + t.second / 60 + now % 1000 / MINUTE_MS;
  }

  const mapping = (value) => value != null && typeof value === 'object' && !Array.isArray(value);
  // Card YAML -> the integer-minute form used by schedule records.
  function fromBlock(block) {
    const settings = copy({ ...DEFAULTS, ...block });
    // Like the scheduler, lower only the default step count for a short ramp.
    if (!Object.hasOwn(block, 'steps')) settings.steps = Math.min(DEFAULTS.steps, maxSteps(settings.duration));
    for (const key of ['start', 'end']) {
      if (typeof settings[key] === 'string') settings[key] = timeValue(settings[key]);
    }
    return settings;
  }
  // A complete `settings` block with readable times.
  function toBlock(settings) {
    const block = copy(settings);
    for (const key of ['start', 'end']) if (inRange(block[key], 0, DAY - 1)) block[key] = hhmm(block[key]);
    return block;
  }

  const language = (hass) => String(hass?.locale?.language || hass?.language || 'en').split(/[-_]/)[0].toLowerCase();

  const GRAPH_TEMPLATE = `
    <style>
      :host{display:block;position:relative;min-width:0;min-height:0;direction:ltr}
      :host([hidden]){display:none}
      [hidden]{display:none!important}
      /* The 5px margin leaves room for the stroke and the dot at the extremes. */
      .plot{position:absolute;inset:5px 0}
      svg{display:block;width:100%;height:100%;overflow:visible}
      path{fill:none;stroke-width:2.5;stroke-linejoin:round;vector-effect:non-scaling-stroke}
      /* Pale planned colors stay legible on any card without a background behind them. */
      #edge{stroke:var(--secondary-text-color,#50565a);stroke-width:4;stroke-opacity:.45}
      #profile{stroke:url(#profilePaint)}
      #savedProfile{stroke:url(#savedPaint);stroke-dasharray:4 4;stroke-width:2}
      #cursor{position:absolute;box-sizing:border-box;width:10px;height:10px;border-radius:50%;
        border:1.5px solid var(--card-background-color,#fff);background:var(--warning-color,#c2781f);
        transform:translate(-50%,-50%);pointer-events:none}
    </style>
    <div class="plot">
      <svg id="svg" viewBox="0 4 300 51" preserveAspectRatio="none" role="img">
        <defs><linearGradient id="profilePaint" x1="0" x2="300" gradientUnits="userSpaceOnUse"></linearGradient>
          <linearGradient id="savedPaint" x1="0" x2="300" gradientUnits="userSpaceOnUse"></linearGradient></defs>
        <path id="edge"></path><path id="profile"></path><path id="savedProfile" hidden></path>
      </svg>
      <span id="cursor" hidden aria-hidden="true"></span>
    </div>`;

  // Shared by the card (saved settings) and the editor (unsaved draft).
  class LightRampsGraph extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = GRAPH_TEMPLATE;
      this.$ = Object.fromEntries([...this.shadowRoot.querySelectorAll('[id]')].map((el) => [el.id, el]));
    }

    connectedCallback() {
      this._syncTimer();
      this.drawCursor();
    }

    disconnectedCallback() {
      this._syncTimer();
    }

    set label(text) { this.$.svg.setAttribute('aria-label', text); }

    set timeZone(timeZone) {
      if (timeZone === this._timeZone) return;
      this._timeZone = timeZone;
      this._clock = null;
      if (timeZone) {
        try {
          this._clock = new Intl.DateTimeFormat('en-GB', {
            timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
          });
        } catch { /* No trustworthy fallback clock for an invalid HA timezone. */ }
      }
      this.drawCursor();
    }

    // `settings` is what gets drawn; `record` carries the saved schedule that the dot follows.
    show(settings, record) {
      this._record = record;
      const points = settings && !profileValidation(settings) ? profile(settings) : null;
      const path = points ? plot(settings, points) : '';
      this.$.edge.setAttribute('d', path);
      this.$.profile.setAttribute('d', path);
      if (points) paint(this.$.profilePaint, settings, points);
      const saved = record?.settings;
      this._savedPoints = saved?.enabled === true && !profileValidation(saved) ? profile(saved) : null;
      const savedPath = this._savedPoints ? plot(saved, this._savedPoints) : '';
      const sameGraph = savedPath === path && points?.every((point, i) => point[2] === this._savedPoints[i][2]);
      this.$.savedProfile.setAttribute('d', sameGraph ? '' : savedPath);
      if (savedPath && !sameGraph) paint(this.$.savedPaint, saved, this._savedPoints);
      // Fill the available height with the highest drawn level; paths stay in absolute units.
      const drawn = [...(points ?? []), ...(savedPath && !sameGraph ? this._savedPoints : [])];
      const peak = Math.max(0, ...drawn.map((point) => point[1])) || 255;
      this._height = (55 - plotY(peak)) * 1.08;
      this._top = 55 - this._height;
      this.$.svg.setAttribute('viewBox', `0 ${this._top} 300 ${this._height}`);
      this._syncTimer();
      this.drawCursor();
    }

    _syncTimer() {
      const shouldRun = this.isConnected && Boolean(this._savedPoints);
      if (shouldRun && this._timer === undefined) {
        this._timer = setInterval(() => this._tick(), 1000);
      } else if (!shouldRun && this._timer !== undefined) {
        clearInterval(this._timer);
        this._timer = undefined;
      }
    }

    _tick(now = Date.now()) {
      this.drawCursor(now);
      this.onTick?.(now);
    }

    drawCursor(now = Date.now()) {
      const s = this._record?.settings;
      let position = null;
      const span = s ? spanOf(s) * MINUTE_SECONDS : 0;
      if (span > 0 && this._savedPoints) {
        if (Object.hasOwn(this._record, 'active_window')) {
          // Do not infer a future cycle or a lit state from an expired or null response.
          position = scheduledPosition(this._record.active_window, now, span, this._savedPoints);
        } else {
          // Legacy backend only: use HA's timezone, never the browser's timezone.
          const minute = wallMinute(this._clock, now);
          if (minute !== null) {
            const offset = ((minute - s.start + DAY) % DAY) * MINUTE_SECONDS;
            if (offset < span) position = [offset, this._savedPoints.findLast(([nominal]) => nominal <= offset)[1]];
          }
        }
      }
      const live = position !== null;
      this.toggleAttribute('live', live);
      this.$.cursor.toggleAttribute('hidden', !live);
      this.$.savedProfile.toggleAttribute('hidden', !live || !this.$.savedProfile.getAttribute('d'));
      if (!live) return;
      const [offset, level] = position;
      this.$.cursor.style.left = `${plotX(offset, span) / 3}%`;
      this.$.cursor.style.top = `${100 * (plotY(level) - this._top) / this._height}%`;
    }
  }

  const TEMPLATE = `
    <style>
      :host{display:block;height:100%;min-width:0;color:var(--primary-text-color,#202124);font:inherit}
      *,*::before,*::after{box-sizing:border-box}
      [hidden]{display:none!important}
      ha-card{display:flex;flex-direction:column;height:100%;overflow:hidden;
        background:var(--ha-card-background,var(--card-background-color,#fff));
        --lr-muted:var(--secondary-text-color,#50565a);--lr-accent:var(--primary-color,#007b9e)}
      .body{flex:1 1 auto;display:flex;flex-direction:column;gap:4px;min-height:0;padding:12px 16px;line-height:1.3}
      header{flex:none;display:flex;align-items:baseline;justify-content:flex-end;gap:8px;min-width:0}
      h2{flex:1 1 auto;min-width:0;margin:0;font-size:1.15rem;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      small,#status{color:var(--lr-muted)}
      #badge{flex:none;font-size:.8rem}
      /* 120px is the height in auto layouts; fixed rows stretch or shrink it. */
      #graph{flex:1 1 120px;min-height:20px}
      .disabled #graph{opacity:.4;filter:grayscale(.6)}
      .times{flex:none;display:flex;justify-content:space-between;gap:8px;direction:ltr;font-size:.75rem;line-height:1.2;
        font-variant-numeric:tabular-nums}
      #status{margin:0;overflow-wrap:anywhere}
      /* A note under a drawn graph stays short so that the graph keeps its room. */
      #status.note{flex:none;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;
        font-size:.75rem;line-height:1.2}
      #status.error{color:var(--error-color,#b22029)}
      .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px!important;overflow:hidden;
        clip-path:inset(50%);white-space:nowrap}
    </style>
    <ha-card><div class="body" id="body">
      <header id="header"><h2 id="title"></h2><small id="badge"></small></header>
      <light-ramps-graph id="graph" hidden></light-ramps-graph>
      <div class="times" id="times" hidden><small id="startTime"></small><small id="peak"></small><small id="endTime"></small></div>
      <p id="status" role="status" aria-live="polite"></p>
    </div></ha-card>`;

  class LightRampsCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = TEMPLATE;
      customElements.upgrade(this.shadowRoot);
      this.$ = Object.fromEntries([...this.shadowRoot.querySelectorAll('[id]')].map((el) => [el.id, el]));
      this.$.graph.onTick = (now) => this._refreshExpired(now);
      this._records = new Map();
      this._request = 0;
      this._hidden = new Set();
      this._text = EN;
    }

    // Home Assistant sets this in the card editor and in dashboard edit mode.
    set preview(value) {
      this._preview = Boolean(value);
      if (this._config) this._update();
    }

    get preview() { return Boolean(this._preview); }

    static getStubConfig() { return { require_selection: true }; }

    static async getConfigElement() {
      if (!customElements.get('light-ramps-card-editor')) await import('/light_ramps/light-ramps-editor.js');
      return document.createElement('light-ramps-card-editor');
    }

    getCardSize() { return 4; }

    getGridOptions() { return { columns: 'full', min_columns: 6, rows: 4, min_rows: 2 }; }

    connectedCallback() {
      this._refreshTimer ??= setInterval(() => this._load(), REFRESH_MS);
      // A reattached card may have missed changes while it was away.
      if (this._loaded) this._load();
      else this._loadIfReady();
      if (this._config) this._update();
    }

    disconnectedCallback() {
      clearInterval(this._refreshTimer);
      this._refreshTimer = undefined;
      clearTimeout(this._applyTimer);
      this._mismatch = null;
      this._unapplied = false;
    }

    setConfig(config) {
      // `collapsed` and `defaults` from earlier versions are accepted and ignored.
      const { entry_id, schedule, title, settings, require_selection = false, hide = [] } = config ?? {};
      for (const [key, value] of Object.entries({ entry_id, schedule })) {
        if (value !== undefined && (typeof value !== 'string' || !value.trim())) {
          throw new Error(`${key} must be a non-empty string`);
        }
      }
      if (!Array.isArray(hide) || [...hide].some((key) => !HIDE.includes(key) && !OLD_HIDE.includes(key))) {
        throw new Error('hide must be a list of supported names');
      }
      if (title !== undefined && typeof title !== 'string') throw new Error('title must be a string');
      if (typeof require_selection !== 'boolean') throw new Error('require_selection must be a boolean');
      // Values are checked by the scheduler; a draft that cannot be drawn must not break the card.
      if (settings !== undefined && !mapping(settings)) throw new Error('settings must be a mapping');
      const pendingSelection = require_selection && entry_id === undefined && schedule === undefined;
      this._config = { entry_id, schedule, title, settings, pendingSelection };
      this._hidden = new Set(hide);
      this._update();
      this._loadIfReady();
    }

    set hass(hass) {
      const user = hass?.user;
      const userChanged = this._userId != null && user?.id != null && this._userId !== user.id;
      const wasAdmin = this._isAdmin;
      this._hass = hass;
      if (user?.id != null) this._userId = user.id;
      this._isAdmin = user?.is_admin === true;
      this.$.graph.timeZone = hass?.config?.time_zone;
      const dark = hass?.themes?.darkMode;
      if (dark !== this._dark) {
        this._dark = dark;
        this.$.body.style.colorScheme = dark === true ? 'dark' : dark === false ? 'light' : '';
      }
      const text = language(hass) === 'fr' ? FR : EN;
      let changed = text !== this._text;
      this._text = text;
      if (userChanged) {
        ++this._request;
        this._records.clear();
        this._loaded = this._loading = false;
        this._loadError = null;
        changed = true;
      } else if (wasAdmin === false && this._isAdmin && this._loadError === 'listDenied') {
        this._loadError = null;
        changed = true;
      }
      if (changed) this._update();
      this._loadIfReady();
    }

    _loadIfReady() {
      if (!this._loaded && !this._loading && !this._loadError) this._load();
    }

    // Only the newest request may apply, so late or previous-user responses are dropped.
    async _load() {
      if (!this._config || this._config.pendingSelection || !this._hass?.callWS
          || this._loadError === 'listDenied') return;
      const request = ++this._request;
      this._loading = true;
      if (!this._loaded) this._update();
      try {
        const records = await this._hass.callWS({ type: 'light_ramps/list' });
        if (request !== this._request) return;
        if (!Array.isArray(records) || !records.every(validRecord)) throw new Error('Invalid list response');
        this._records = new Map(records.map((record) => [record.entry_id, record]));
        this._duplicateIds = this._records.size !== records.length;
        this._loaded = true;
        this._loadError = null;
      } catch (error) {
        if (request !== this._request) return;
        if (forbidden(error)) {
          this._records.clear();
          this._loaded = false;
          this._loadError = 'listDenied';
        } else if (!this._loaded) this._loadError = 'loadError';
        // Otherwise keep showing the last good schedule and try again later.
      }
      this._loading = false;
      this._update();
    }

    _refreshExpired(now) {
      const end = this._record?.active_window?.end;
      if (this._loading || !Number.isFinite(end) || now < end || now < (this._windowRetryAt ?? 0)) return;
      this._windowRetryAt = now + REFRESH_MS;
      this._load();
    }

    _choose() {
      this._record = this._selectionError = undefined;
      const { entry_id, schedule, pendingSelection } = this._config ?? {};
      this._pinned = entry_id !== undefined || schedule !== undefined;
      if (!this._loaded || pendingSelection) return;
      if (this._duplicateIds) {
        this._selectionError = 'ambiguous';
        return;
      }
      let id = entry_id;
      if (schedule !== undefined) {
        const matches = [...this._records.values()].filter((item) => item.title === schedule);
        if (matches.length > 1) this._selectionError = 'ambiguous';
        else if (!matches.length) this._selectionError = 'missing';
        else if (entry_id !== undefined && !this._records.has(entry_id)) this._selectionError = 'missing';
        else if (entry_id !== undefined && entry_id !== matches[0].entry_id) this._selectionError = 'conflict';
        else id = matches[0].entry_id;
      }
      if (this._selectionError) return;
      // Unpinned YAML keeps showing one schedule, the first unless it already has one.
      if (!this._pinned) id = this._records.has(this._entryId) ? this._entryId : this._records.keys().next().value;
      this._entryId = id;
      this._record = this._records.get(id);
    }

    // Card YAML is the source of truth: wait briefly for the scheduler to pick it up, then say so.
    _watchApplied() {
      const block = this._config?.settings;
      const record = this._record;
      const differs = Boolean(record && block) && !this._preview && this.isConnected
        && (!sameSettings(fromBlock(block), record.settings) || Object.keys(block).some((key) => !FIELDS.includes(key)));
      const mismatch = differs ? JSON.stringify([record.entry_id, block]) : null;
      if (mismatch === this._mismatch) return;
      clearTimeout(this._applyTimer);
      this._mismatch = mismatch;
      this._unapplied = false;
      if (mismatch) this._retryApply(mismatch, 0);
    }

    _retryApply(mismatch, attempt) {
      this._applyTimer = setTimeout(async () => {
        await this._load();
        if (mismatch !== this._mismatch) return;
        if (attempt + 1 < APPLY_RETRY_MS.length) this._retryApply(mismatch, attempt + 1);
        else {
          this._unapplied = true;
          this._update();
        }
      }, APPLY_RETRY_MS[attempt]);
    }

    _unappliedMessage() {
      const t = this._text;
      const { state, code, message } = this._record.source ?? {};
      const reason = t.reasons[state === 'conflict' ? 'conflict' : code] ?? message;
      return reason ? `${t.unapplied} ${reason}` : t.unapplied;
    }

    _update() {
      this._choose();
      this._watchApplied();
      const t = this._text;
      const record = this._record;
      // Applied settings normally; the unsaved card settings while Home Assistant previews them.
      const s = record && this._preview && this._config.settings ? fromBlock(this._config.settings) : record?.settings;
      this.$.body.lang = t === FR ? 'fr' : 'en';
      const title = this._config?.title ?? (record?.title || t.title);
      this.$.title.textContent = title;
      this.$.title.hidden = this._hidden.has('title') || title === '';
      const disabled = Boolean(record) && s.enabled !== true;
      this.$.body.classList.toggle('disabled', disabled);
      this.$.badge.textContent = disabled ? t.disabled : '';
      this.$.badge.classList.toggle('sr-only', this._hidden.has('status'));
      this.$.badge.hidden = !disabled;
      this.$.header.hidden = this.$.title.hidden && (!disabled || this._hidden.has('status'));
      // Keep the hidden-status announcement even when the header has nothing to show.
      if (this.$.header.hidden && disabled) {
        this.$.header.hidden = false;
        this.$.header.classList.add('sr-only');
      } else this.$.header.classList.remove('sr-only');
      const invalid = Boolean(record) && Boolean(profileValidation(s));
      this.$.graph.hidden = !record || invalid;
      this.$.graph.show(s, record);
      this.$.times.hidden = this.$.graph.hidden || this._hidden.has('times');
      const [start, end] = record && !invalid ? [hhmm(s.start), hhmm(s.end)] : ['', ''];
      this.$.startTime.textContent = start;
      this.$.endTime.textContent = end;
      // The vertical scale follows the peak, so state the intensity it stands for.
      this.$.peak.textContent = start ? `max ${s.brightness} %` : '';
      this.$.graph.label = t.graph(start, end);
      let message = null;
      if (this._config?.pendingSelection) message = 'choose';
      else if (record) message = invalid ? 'badProfile' : null;
      else if (this._loadError) message = this._loadError;
      else if (this._loaded) message = this._selectionError || (this._pinned ? 'missing' : 'empty');
      else if (this._loading) message = 'loading';
      let status = message ? t[message] : '';
      if (!status && record && this._unapplied) status = this._unappliedMessage();
      if (this.$.status.textContent !== status) this.$.status.textContent = status;
      this.$.status.title = status;
      this.$.status.hidden = !status;
      this.$.status.classList.toggle('note', Boolean(record) && !invalid);
      this.$.status.classList.toggle('error', Boolean(status) && !['choose', 'loading', 'empty'].includes(message));
    }
  }

  if (!customElements.get(GRAPH_TAG)) {
    // The editor borrows the schedule rules from here instead of duplicating them.
    LightRampsGraph.lib = Object.freeze({
      DAY, DURATIONS, CURVES, FIELDS, COLOR_FIELDS, maxSteps, inRange, validRgb, sameValue, copy,
      sameSettings, spanOf, hhmm, timeValue, toHex, fromHex, forbidden, validRecord, language, mapping,
      fromBlock, toBlock, temperatureBounds, availableModes, kelvinColor, profileValidation,
    });
    customElements.define(GRAPH_TAG, LightRampsGraph);
  }
  if (!customElements.get(TAG)) {
    customElements.define(TAG, LightRampsCard);
    window.customCards = window.customCards || [];
    window.customCards.push({ type: TAG, name: 'Light Ramps', preview: true, description: 'Follow a scheduled lighting ramp.' });
  }
})();
