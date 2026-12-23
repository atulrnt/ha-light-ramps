(() => {
  'use strict';

  const TAG = 'light-ramps-card';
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
  const RANGES = ['start', 'end', 'duration', 'steps', 'brightness', 'start_kelvin', 'end_kelvin'];
  const HIDE = ['title', 'schedule', 'timeline', 'preview', 'save', 'status', ...FIELDS];
  const MINUTE_MS = 60_000;
  const MINUTE_SECONDS = 60;
  const EN = {
    title: 'Light ramps', entry: 'Schedule', enabled: 'Enabled',
    start: 'Start lighting', end: 'Lights fully off', preview: 'Brightness profile',
    graph: 'Preview of planned brightness and color over the schedule',
    expand: 'Show settings', collapse: 'Hide settings', choose: 'Choose a schedule in the card editor.',
    duration: 'Ramp duration', steps: 'Steps per ramp', curve: 'Brightness curve',
    linear: 'Linear', smooth: 'S-curve', gentle: 'Gentle start', quick: 'Quick start',
    mode: 'Lighting mode', brightness: 'Target brightness', brightnessMode: 'Brightness only',
    temperature: 'Color temperature', rgb: 'RGB color', start_kelvin: 'Starting temperature',
    end_kelvin: 'Target temperature', start_rgb: 'Starting color', end_rgb: 'Target color',
    save: 'Save settings', reset: 'Reset draft', saved: 'Settings saved.', changed: 'Unsaved changes.',
    loading: 'Loading schedules…', saving: 'Saving settings…', retry: 'Retry',
    empty: 'No light ramp schedules are available.', missing: 'The configured schedule was not found.',
    ambiguous: 'The configured schedule matches more than one entry.', conflict: 'entry_id and schedule refer to different entries.',
    loadError: 'Could not load schedules.', saveError: 'Could not save settings. Your changes are still here.',
    scheduleConflict: 'This schedule overlaps or touches another enabled schedule for the same light. Your changes are still here.',
    readOnly: 'Only Home Assistant administrators can save settings.',
    listDenied: 'Only Home Assistant administrators can access lighting schedules.',
    forbidden: 'Home Assistant denied permission to save. Your changes are still here.',
    equal: 'Choose different start and end times.', overlap: 'Both ramps must fit inside the scheduled window.',
    invalid: 'Check the settings and choose a supported lighting mode.',
    badSteps: 'The step count exceeds the limit for this duration.', useSteps: (n) => `Use ${n} ${n === 1 ? 'step' : 'steps'}`,
    badTime: 'Enter valid start and end times.', badProfile: 'Adjust the window or ramp settings to see a preview.',
    direct: 'Direct on and off, without intermediate steps.', directDuration: '0 min · direct',
    phase: (peak, fall) => `Target at ${peak} · ramp down from ${fall}`,
    midnight: 'crosses midnight',
    live: 'Dot: current position on the saved schedule.', useKelvin: (k) => `Use ${k} K`,
  };
  const FR = {
    title: 'Rampes lumineuses', entry: 'Cycle', enabled: 'Activé',
    start: 'Allumage', end: 'Extinction complète', preview: 'Profil d’intensité',
    graph: 'Aperçu de l’intensité et de la couleur prévues pendant le cycle',
    expand: 'Afficher les réglages', collapse: 'Masquer les réglages', choose: 'Choisissez un cycle dans l’éditeur de la carte.',
    duration: 'Durée de rampe', steps: 'Paliers par rampe', curve: 'Courbe d’intensité',
    linear: 'Linéaire', smooth: 'Courbe en S', gentle: 'Départ doux', quick: 'Départ rapide',
    mode: 'Mode d’éclairage', brightness: 'Intensité cible', brightnessMode: 'Intensité seule',
    temperature: 'Température de couleur', rgb: 'Couleur RVB', start_kelvin: 'Temp. de départ',
    end_kelvin: 'Temp. cible', start_rgb: 'Couleur de départ', end_rgb: 'Couleur cible',
    save: 'Valider les réglages', reset: 'Annuler les modifications', saved: 'Réglages enregistrés.', changed: 'Modifications non enregistrées.',
    loading: 'Chargement des cycles…', saving: 'Enregistrement des réglages…', retry: 'Réessayer',
    empty: 'Aucun cycle d’éclairage disponible.', missing: 'Le cycle configuré est introuvable.',
    ambiguous: 'Le cycle configuré correspond à plusieurs entrées.', conflict: 'entry_id et schedule désignent des entrées différentes.',
    loadError: 'Impossible de charger les cycles.', saveError: 'Échec de l’enregistrement. Vos modifications sont conservées.',
    scheduleConflict: 'Ce cycle chevauche ou touche un autre cycle activé pour la même lumière. Vos modifications sont conservées.',
    readOnly: 'Seuls les administrateurs de Home Assistant peuvent enregistrer les réglages.',
    listDenied: 'Seuls les administrateurs de Home Assistant peuvent accéder aux cycles d’éclairage.',
    forbidden: 'Home Assistant a refusé l’enregistrement. Vos modifications sont conservées.',
    equal: 'Choisissez deux horaires différents.', overlap: 'Les deux rampes doivent tenir dans la plage horaire.',
    invalid: 'Vérifiez les réglages et choisissez un mode d’éclairage compatible.',
    badSteps: 'Le nombre de paliers dépasse la limite pour cette durée.', useSteps: (n) => `Utiliser ${n} ${n === 1 ? 'palier' : 'paliers'}`,
    badTime: 'Saisissez des horaires valides.', badProfile: 'Corrigez la plage ou les réglages pour afficher un aperçu.',
    direct: 'Allumage et extinction sans palier intermédiaire.', directDuration: '0 min · direct',
    phase: (peak, fall) => `Cible à ${peak} · descente à ${fall}`,
    midnight: 'passe minuit',
    live: 'Point : position actuelle dans le cycle enregistré.', useKelvin: (k) => `Utiliser ${k} K`,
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

  const mapping = (value) => value != null && [Object.prototype, null].includes(Object.getPrototypeOf(value));

  function parseDefaults(defaults = {}) {
    if (!mapping(defaults)) throw new Error('defaults must be a mapping');
    const validators = {
      start: (v) => inRange(v, 0, DAY - 1), end: (v) => inRange(v, 0, DAY - 1),
      duration: (v) => DURATIONS.includes(v),
      steps: (v) => inRange(v, 1, 60), brightness: (v) => inRange(v, 1, 100),
      curve: (v) => typeof v === 'string' && Object.hasOwn(CURVES, v),
      mode: (v) => typeof v === 'string' && Object.hasOwn(COLOR_FIELDS, v),
      enabled: (v) => typeof v === 'boolean',
      start_kelvin: (v) => v === null || inRange(v, 1, Number.MAX_SAFE_INTEGER),
      end_kelvin: (v) => v === null || inRange(v, 1, Number.MAX_SAFE_INTEGER),
      start_rgb: (v) => v === null || validRgb(v), end_rgb: (v) => v === null || validRgb(v),
    };
    return Object.fromEntries(Object.entries(defaults).map(([key, raw]) => {
      if (!Object.hasOwn(validators, key)) throw new Error(`Unknown defaults field: ${key}`);
      const value = ['start', 'end'].includes(key) && typeof raw === 'string' ? timeValue(raw) : raw;
      if (!validators[key](value)) throw new Error(`Invalid defaults.${key}`);
      return [key, Array.isArray(value) ? [...value] : value];
    }));
  }

  function temperatureBounds(caps) {
    const { min_kelvin: min, max_kelvin: max } = caps;
    return caps.temperature === true && Number.isInteger(min) && Number.isInteger(max) && min > 0 && max >= min
      ? { min, max } : null;
  }

  function prefill(record, defaults) {
    const draft = copy({ ...record.settings, ...defaults });
    // Older YAML could request up to 60 steps at any duration. Keep the
    // persisted card config intact while making its prefilled draft usable.
    draft.steps = Math.min(draft.steps, maxSteps(draft.duration));
    if (defaults.mode === 'temperature') {
      const bounds = temperatureBounds(record.capabilities);
      if (bounds) {
        if (!Object.hasOwn(defaults, 'start_kelvin')) draft.start_kelvin ??= bounds.min;
        if (!Object.hasOwn(defaults, 'end_kelvin')) draft.end_kelvin ??= bounds.max;
      }
    }
    if (defaults.mode === 'rgb') {
      if (!Object.hasOwn(defaults, 'start_rgb')) draft.start_rgb ??= [255, 170, 90];
      if (!Object.hasOwn(defaults, 'end_rgb')) draft.end_rgb ??= [255, 255, 255];
    }
    return draft;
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

  function validation(s, caps, baseline) {
    const invalid = profileValidation(s);
    if (invalid) return invalid;
    if (typeof s.enabled !== 'boolean' || typeof s.mode !== 'string' || !Object.hasOwn(COLOR_FIELDS, s.mode)) return 'invalid';
    if (COLOR_FIELDS.temperature.some((k) => (s[k] != null || s.mode === 'temperature') && !inRange(s[k], 1, Infinity))
        || COLOR_FIELDS.rgb.some((k) => (s[k] != null || s.mode === 'rgb') && !validRgb(s[k]))) return 'invalid';

    const bounds = temperatureBounds(caps);
    if (bounds && COLOR_FIELDS.temperature.some((k) => s[k] != null && !sameValue(s[k], baseline[k])
        && !inRange(s[k], bounds.min, bounds.max))) return 'invalid';

    // A disabled schedule can retain its saved color profile without current lamp capabilities.
    const colorChanged = s.mode !== baseline.mode || COLOR_FIELDS[s.mode].some((k) => !sameValue(s[k], baseline[k]));
    if (!s.enabled && !colorChanged) return null;
    if (!availableModes(caps).includes(s.mode)) return 'invalid';
    if (s.mode === 'temperature') {
      const { min, max } = bounds;
      if (!inRange(s.start_kelvin, min, max) || !inRange(s.end_kelvin, min, max)) return 'invalid';
    }
    return null;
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

  const range = (id, min, max, step = 1, css = '') => `<input id="${id}" type="range" ${min == null ? '' : `min="${min}" max="${max}"`} step="${step}" class="${css}">`;
  const slider = (id, min, max, step, css) => `<div class="slider" data-field="${id}">
    <div class="row"><label for="${id}" data-text="${id}"></label><output id="${id}Value" for="${id}"></output></div>
    ${range(id, min, max, step, css)}${css === 'temperature' || id === 'steps' ? `<button class="secondary" id="${id}Fixed" type="button" hidden></button>` : ''}</div>`;
  const selectRow = (id) => `<div class="row choice" id="${id}Row">
    <label for="${id}" data-text="${id}"></label><select id="${id}"></select></div>`;
  const timeInput = (id) => `<div data-field="${id}"><label id="${id}Label" for="${id}Time" data-text="${id}"></label>
    <input id="${id}Time" type="time" step="60" required></div>`;
  const curveButtons = Object.entries(CURVES).map(([name, fn]) => `<button type="button" data-curve="${name}" aria-pressed="false">
    <svg viewBox="0 0 32 24" aria-hidden="true"><path d="${Array.from({ length: 17 }, (_, i) =>
      `${i ? 'L' : 'M'}${2 + 28 * i / 16} ${(21 - 18 * fn(i / 16)).toFixed(2)}`).join(' ')}"/></svg></button>`).join('');

  const TEMPLATE = `
    <style>
      :host{display:block;min-width:0;color:var(--primary-text-color,#202124);font:inherit}
      *,*::before,*::after{box-sizing:border-box}
      [hidden]{display:none!important}
      ha-card{display:block;container-type:inline-size;background:var(--ha-card-background,var(--card-background-color,#fff));
        --lr-line:var(--divider-color,#d7dcdf);--lr-muted:var(--secondary-text-color,#50565a);
        --lr-accent:var(--primary-color,#007b9e);--lr-sun:var(--warning-color,#c2781f);
        --lr-inset:var(--secondary-background-color,#f3f5f6);--lr-thumb-border:var(--card-background-color,#fff)}
      .body{padding:20px;line-height:1.45}
      .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px!important;overflow:hidden;
        clip-path:inset(50%);white-space:nowrap}
      .eyebrow{font-size:.72rem;letter-spacing:.13em;text-transform:uppercase;color:var(--lr-muted);font-weight:750}
      h2{margin:0 0 .45em;font-size:1.65rem;line-height:1.2;overflow-wrap:anywhere}
      small,#status{color:var(--lr-muted)}
      .row,.ticks,.ends{display:flex;justify-content:space-between;align-items:center;gap:8px 12px}
      .row{margin-top:12px;font-weight:650}
      .row label{min-width:0;overflow-wrap:anywhere}
      output,.ends input{font-variant-numeric:tabular-nums;font-weight:700}
      output{text-align:end;overflow-wrap:anywhere;min-width:0}
      .ends{margin-top:12px;align-items:start}
      .ends>div{min-width:0}
      .ends>div+div:not([hidden]){margin-inline-start:auto;text-align:end}
      .ends label{display:block;font-size:.81rem;color:var(--lr-muted)}
      .ends input{font-size:1.08rem;max-width:100%;min-height:34px;padding:2px 4px;color:inherit}
      input,select,button{font:inherit;color:inherit}
      input[type=time],select,input[type=color]{border:1px solid var(--lr-line);border-radius:8px;background:var(--lr-inset)}
      select{min-width:0;max-width:60%;padding:6px;min-height:34px;text-overflow:ellipsis}
      .timeline{height:44px;position:relative;margin:3px 0 0;direction:ltr}
      .rail{position:absolute;inset:18px 10px auto;height:8px;border-radius:20px;background:var(--lr-line);overflow:hidden}
      .period{position:absolute;height:100%;background:var(--lr-accent)}
      input[type=range]{appearance:none;display:block;width:100%;margin:0;height:42px;background:transparent;
        accent-color:var(--lr-accent);cursor:pointer}
      input[type=range]::-webkit-slider-runnable-track{height:8px;border-radius:20px;background:var(--track,var(--lr-line))}
      input[type=range]::-moz-range-track{height:8px;border-radius:20px;background:var(--track,var(--lr-line))}
      input[type=range]::-webkit-slider-thumb{appearance:none;pointer-events:auto;background:var(--thumb,var(--lr-accent));
        border:2px solid var(--lr-thumb-border);box-shadow:0 0 0 1px var(--thumb,var(--lr-accent));
        height:20px;width:20px;border-radius:50%;margin-top:-6px}
      input[type=range]::-moz-range-thumb{pointer-events:auto;background:var(--thumb,var(--lr-accent));
        border:2px solid var(--lr-thumb-border);box-shadow:0 0 0 1px var(--thumb,var(--lr-accent));
        height:16px;width:16px;border-radius:50%}
      input[type=range]:disabled{cursor:default}
      input[type=range]:disabled::-webkit-slider-thumb{pointer-events:none}
      input[type=range]:disabled::-moz-range-thumb{pointer-events:none}
      input:focus-visible,select:focus-visible,button:focus-visible{outline:2px solid var(--lr-accent);outline-offset:3px}
      .timeline input{position:absolute;inset:1px 0 auto;pointer-events:none;touch-action:none;--track:transparent}
      .timeline input:focus{z-index:2}
      #end{--thumb:var(--lr-sun)}
      .timeline.coincident #start{top:-9px}
      .timeline.coincident #end{top:11px}
      .ticks{direction:ltr;font-size:.75rem;color:var(--lr-muted)}
      .preview{margin:0 0 2px;padding:10px 12px;background:var(--lr-inset);border-radius:13px;border:1px solid var(--lr-line)}
      .chart{position:relative}
      .chart svg{width:100%;height:64px;display:block}
      .preview path{fill:none;stroke-width:2.5;stroke-linejoin:round;vector-effect:non-scaling-stroke}
      #profile{stroke:url(#profilePaint)}
      #savedProfile{stroke:url(#savedPaint);stroke-dasharray:4 4;stroke-width:2}
      #cursor{position:absolute;width:9px;height:9px;border-radius:50%;border:1.5px solid var(--lr-thumb-border);
        background:var(--lr-sun);transform:translate(-50%,-50%);pointer-events:none}
      #liveLabel{display:block}
      #collapse{display:block;width:44px;min-height:44px;margin:0;margin-inline-start:auto;padding:0;
        background:transparent;color:var(--lr-muted)}
      #collapse:hover{background:var(--lr-inset);color:var(--primary-text-color,#202124)}
      #collapse svg{display:block;margin:auto;width:20px;height:20px}
      #collapse[aria-expanded=true] svg{transform:rotate(180deg)}
      .form,.pair{display:grid;grid-template-columns:minmax(0,1fr);gap:10px 20px}
      .form:not([hidden]){border-top:1px solid var(--lr-line);margin-top:16px;padding-top:6px}
      .pair{grid-column:1/-1}
      .form .row{margin-top:6px}
      .curve-label{display:block;font-weight:650;margin-top:6px}
      #curve{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin-top:4px}
      #curve button{min-width:0;margin:0;padding:4px;border:1px solid var(--lr-line);border-radius:8px;
        background:var(--lr-inset);color:var(--primary-text-color,#202124)}
      #curve button[aria-pressed=true]{border-color:var(--lr-accent);box-shadow:inset 0 0 0 1px var(--lr-accent)}
      #curve svg{display:block;width:100%;height:24px}
      #curve path{fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round}
      .intensity{--track:linear-gradient(90deg,var(--lr-line),var(--lr-accent))}
      input[type=color]{width:44px;min-width:44px;height:36px;padding:3px;cursor:pointer}
      #enabled{appearance:none;display:flex;align-items:center;flex:none;margin:0;width:44px;height:26px;
        border:1px solid var(--lr-muted);border-radius:20px;background:var(--lr-line);padding:3px;cursor:pointer}
      #enabled::before{content:'';width:18px;height:18px;border-radius:50%;background:var(--lr-thumb-border);
        border:1px solid var(--lr-muted)}
      #enabled:checked{background:var(--lr-accent);justify-content:flex-end}
      #enabled:disabled{opacity:.55;cursor:not-allowed}
      @media (forced-colors:active){#enabled{background:Canvas;border-color:ButtonText}
        #enabled::before{background:ButtonText;border-color:ButtonText}#enabled:checked{background:Highlight}}
      button{margin-top:12px;width:100%;border:0;border-radius:12px;padding:10px;min-height:44px;
        background:var(--lr-accent);color:var(--text-primary-color,#fff);font-weight:750;cursor:pointer}
      button:disabled{opacity:.55;cursor:not-allowed}
      .secondary{background:var(--lr-inset);color:inherit;border:1px solid var(--lr-line);overflow-wrap:anywhere}
      #actions{display:flex;flex-wrap:wrap;gap:0 10px}
      #actions button{flex:1 1 130px;overflow-wrap:anywhere}
      #status{min-height:1.45em;margin:.55em 0 0;overflow-wrap:anywhere}
      #status:empty{margin:0;min-height:0}
      #status.error{color:var(--error-color,#b22029)}
      @container (min-width: 421px){.form,.pair{grid-template-columns:repeat(2,minmax(0,1fr))}}
      @container (max-width: 420px){.body{padding:14px}}
      @container (max-width: 269px){
        .body{padding:10px}.ends{display:grid;grid-template-columns:minmax(0,1fr)}
        .ends>div+div:not([hidden]){margin-inline-start:0;text-align:start}
        .choice{align-items:stretch;flex-direction:column}.choice select{max-width:100%}
        .ticks span:nth-child(even){display:none}
      }
    </style>
    <ha-card><div class="body">
      <header id="heading" data-field="title"><h2 id="title"></h2></header>
      <div class="preview" id="preview" data-field="preview" hidden><div class="eyebrow" data-text="preview"></div>
        <div class="chart">
          <svg id="graph" viewBox="0 0 300 60" preserveAspectRatio="none" role="img" aria-describedby="phase liveLabel">
            <defs><linearGradient id="profilePaint" x1="0" x2="300" gradientUnits="userSpaceOnUse"></linearGradient>
              <linearGradient id="savedPaint" x1="0" x2="300" gradientUnits="userSpaceOnUse"></linearGradient></defs>
            <path id="profile"></path><path id="savedProfile" hidden></path>
          </svg>
          <span id="cursor" hidden aria-hidden="true"></span>
        </div>
        <small id="phase"></small>
        <small id="liveLabel" data-text="live" hidden></small>
      </div>
      <button id="collapse" type="button" aria-controls="details" aria-expanded="true" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <div id="details" hidden>
        ${selectRow('entry')}
        <div id="settings" hidden>
          <div class="ends" id="ends">${timeInput('start')}${timeInput('end')}</div>
          <div id="timelineGroup" data-field="timeline">
            <div class="timeline" id="timeline">
              <div class="rail" aria-hidden="true"><div class="period" id="periodA"></div><div class="period" id="periodB"></div></div>
              ${range('start', 0, DAY - 1)}${range('end', 0, DAY - 1)}
            </div>
            <div class="ticks" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
          </div>
          <div class="form" id="form">
            ${slider('duration', 0, DURATIONS.length - 1, 1)}
            ${slider('steps', 1, 60, 1)}
            <div data-field="curve"><span class="curve-label" id="curveLabel" data-text="curve"></span>
              <div id="curve" role="group" aria-labelledby="curveLabel">${curveButtons}</div></div>
            ${slider('brightness', 1, 100, 1, 'intensity')}
            ${selectRow('mode')}
            <div class="row" data-field="enabled"><label for="enabled" data-text="enabled"></label><input id="enabled" type="checkbox" role="switch"></div>
            <div class="pair" id="temperature" hidden>
              ${slider('start_kelvin', null, null, 1, 'temperature')}${slider('end_kelvin', null, null, 1, 'temperature')}
            </div>
            <div class="pair" id="rgb" hidden>
              <div class="row" data-field="start_rgb"><label for="start_rgb" data-text="start_rgb"></label><input id="start_rgb" type="color"></div>
              <div class="row" data-field="end_rgb"><label for="end_rgb" data-text="end_rgb"></label><input id="end_rgb" type="color"></div>
            </div>
          </div>
          <div id="actions" data-field="save">
            <button id="save" type="button" data-text="save" disabled></button>
            <button id="reset" class="secondary" type="button" data-text="reset" disabled></button>
          </div>
        </div>
      </div>
      <button id="retry" type="button" data-text="retry" hidden></button>
      <p id="status" role="status" aria-live="polite"></p>
    </div></ha-card>`;

  class LightRampsCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = TEMPLATE;
      this.$ = Object.fromEntries([...this.shadowRoot.querySelectorAll('[id]')].map((el) => [el.id, el]));
      this._records = new Map();
      this._drafts = new Map();
      this._generation = 0;
      this._hidden = new Set();
      this._curveButtons = [...this.$.curve.querySelectorAll('button')];
      this._hideTargets = [...this.shadowRoot.querySelectorAll('[data-field]')];
      this._text = EN;
      this._localize();
      for (const id of RANGES) this.$[id].addEventListener('input', () => {
        const value = this.$[id].valueAsNumber;
        this._edit(id, id === 'duration' ? DURATIONS[value] : value);
      });
      this.$.stepsFixed.addEventListener('click', () => {
        if (this._draft) this._edit('steps', maxSteps(this._draft.duration));
      });
      this.$.collapse.addEventListener('click', () => {
        this._collapsed = !this._collapsed;
        this._syncCollapse();
      });
      for (const id of ['start', 'end']) {
        const time = this.$[`${id}Time`];
        this.$[id].setAttribute('aria-labelledby', `${id}Label`);
        time.addEventListener('input', () => this._edit(id, timeValue(time.value), time));
      }
      for (const button of this._curveButtons) button.addEventListener('click', () => this._edit('curve', button.dataset.curve));
      this.$.mode.addEventListener('change', () => this._edit('mode', this.$.mode.value));
      for (const id of COLOR_FIELDS.temperature) {
        this.$[`${id}Fixed`].addEventListener('click', () => {
          const bounds = this._record && temperatureBounds(this._record.capabilities);
          if (bounds && bounds.min === bounds.max) this._edit(id, bounds.min);
        });
      }
      for (const id of ['start_rgb', 'end_rgb']) this.$[id].addEventListener('input', () => this._edit(id, fromHex(this.$[id].value)));
      this.$.enabled.addEventListener('change', () => this._edit('enabled', this.$.enabled.checked));
      this.$.entry.addEventListener('change', () => {
        if (!this.$.entryRow.hidden && !this._saving && this._records.has(this.$.entry.value)) this._select(this.$.entry.value);
      });
      this.$.retry.addEventListener('click', () => this._load());
      this.$.save.addEventListener('click', () => this._save());
      this.$.reset.addEventListener('click', () => {
        if (!this._draft || this.$.reset.disabled) return;
        this._drafts.set(this._entryId, copy(this._record.settings));
        this._select(this._entryId);
      });
    }

    static getStubConfig() { return { require_selection: true }; }

    static async getConfigElement() {
      if (!customElements.get('light-ramps-card-editor')) await import('/light_ramps/light-ramps-editor.js');
      return document.createElement('light-ramps-card-editor');
    }

    getCardSize() { return this._collapsed ? 3 : 11; }

    getGridOptions() { return { columns: 'full', min_columns: 6, rows: 'auto' }; }

    connectedCallback() {
      this._syncClock();
    }

    disconnectedCallback() {
      clearInterval(this._clockTimer);
      this._clockTimer = undefined;
    }

    setConfig(config) {
      const { entry_id, schedule, title, collapsed = false, require_selection = false, defaults, hide = [] } = config ?? {};
      for (const [key, value] of Object.entries({ entry_id, schedule })) {
        if (value !== undefined && (typeof value !== 'string' || !value.trim())) {
          throw new Error(`${key} must be a non-empty string`);
        }
      }
      if (!Array.isArray(hide) || [...hide].some((field) => !HIDE.includes(field))) {
        throw new Error('hide must be a list of supported field names');
      }
      if (title !== undefined && typeof title !== 'string') throw new Error('title must be a string');
      if (typeof collapsed !== 'boolean') throw new Error('collapsed must be a boolean');
      if (typeof require_selection !== 'boolean') throw new Error('require_selection must be a boolean');
      const parsed = parseDefaults(defaults);
      const pendingSelection = require_selection && entry_id === undefined && schedule === undefined;
      const changed = !this._config || this._config.entry_id !== entry_id || this._config.schedule !== schedule
        || this._config.pendingSelection !== pendingSelection;
      const oldDefaults = this._config?.defaults;
      const defaultsChanged = oldDefaults && !sameSettings(oldDefaults, parsed);
      if (this._config?.collapsed !== collapsed) this._collapsed = collapsed;
      this._config = { entry_id, schedule, title, collapsed, pendingSelection, defaults: parsed };
      this._hidden = new Set(hide);
      for (const node of this._hideTargets) node.hidden = this._hidden.has(node.dataset.field);
      if (defaultsChanged && this._loaded) {
        for (const [id, draft] of this._drafts) {
          const record = this._records.get(id);
          if (record && (sameSettings(draft, record.settings) || sameSettings(draft, prefill(record, oldDefaults)))) {
            this._drafts.set(id, prefill(record, parsed));
          }
        }
      }
      if (changed && this._loaded) this._chooseEntry();
      else if (defaultsChanged && this._record && this._draft !== this._drafts.get(this._entryId)) this._select(this._entryId);
      else this._update();
      this._loadIfReady();
    }

    set hass(hass) {
      const user = hass?.user;
      const lang = String(hass?.locale?.language || hass?.language || 'en').split(/[-_]/)[0].toLowerCase();
      const text = lang === 'fr' ? FR : EN;
      const dark = hass?.themes?.darkMode;
      if (dark !== this._dark) {
        this._dark = dark;
        this.$.settings.closest('.body').style.colorScheme = dark === true ? 'dark' : dark === false ? 'light' : '';
      }
      const userChanged = this._userId != null && user?.id != null && this._userId !== user.id;
      const wasAdmin = this._isAdmin;
      this._hass = hass;
      const timeZone = hass?.config?.time_zone;
      if (timeZone !== this._timeZone) {
        this._timeZone = timeZone;
        this._clock = null;
        if (timeZone) {
          try {
            this._clock = new Intl.DateTimeFormat('en-GB', {
              timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
            });
          } catch { /* No trustworthy fallback clock for an invalid HA timezone. */ }
        }
        this._drawCursor();
      }
      if (user?.id != null) this._userId = user.id;
      this._isAdmin = user?.is_admin === true;
      if (userChanged) {
        ++this._generation;
        this._records.clear();
        this._duplicateIds = false;
        this._drafts.clear();
        this._loaded = this._loading = this._saving = this._denied = false;
        this._loadError = null;
        this._chooseEntry();
      } else if (wasAdmin === false && this._isAdmin) {
        this._denied = false;
        if (this._message === 'forbidden') this._message = null;
        if (this._loadError === 'listDenied') this._loadError = null;
      }
      if (this._text !== text) {
        this._text = text;
        this._localize();
      } else if (this._isAdmin !== wasAdmin) {
        this._update();
      }
      this._loadIfReady();
    }

    _localize() {
      this.$.settings.closest('.body').lang = this._text === FR ? 'fr' : 'en';
      for (const el of this.shadowRoot.querySelectorAll('[data-text]')) el.textContent = this._text[el.dataset.text];
      this.$.graph.setAttribute('aria-label', this._text.graph);
      for (const button of this._curveButtons) {
        button.title = this._text[button.dataset.curve];
        button.setAttribute('aria-label', button.title);
      }
      this._update();
    }

    _loadIfReady() {
      if (this._config && !this._config.pendingSelection && this._hass?.callWS
          && !this._loaded && !this._loading && !this._loadError) this._load();
    }

    async _load() {
      if (this._config?.pendingSelection || !this._hass?.callWS || this._loading) return;
      const generation = this._generation;
      this._loading = true;
      this._loadError = null;
      this._update();
      try {
        const records = await this._hass.callWS({ type: 'light_ramps/list' });
        if (generation !== this._generation) return;
        if (!Array.isArray(records) || !records.every(validRecord)) throw new Error('Invalid list response');
        this._records = new Map(records.map((record) => [record.entry_id, record]));
        this._duplicateIds = this._records.size !== records.length;
        this._loaded = true;
        this._chooseEntry();
      } catch (error) {
        if (generation === this._generation) this._loadError = forbidden(error) ? 'listDenied' : 'loadError';
      } finally {
        if (generation === this._generation) {
          this._loading = false;
          this._update();
        }
      }
    }

    _chooseEntry() {
      const { entry_id, schedule, pendingSelection } = this._config ?? {};
      this._pinned = entry_id !== undefined || schedule !== undefined;
      this._selectionError = this._duplicateIds ? 'ambiguous' : null;
      let id = entry_id;
      if (schedule !== undefined && !this._selectionError) {
        const matches = [...this._records.values()].filter((item) => item.title === schedule);
        if (matches.length > 1) this._selectionError = 'ambiguous';
        else if (!matches.length) this._selectionError = 'missing';
        else if (entry_id !== undefined && !this._records.has(entry_id)) this._selectionError = 'missing';
        else if (entry_id !== undefined && entry_id !== matches[0].entry_id) this._selectionError = 'conflict';
        else id = matches[0].entry_id;
      }
      if (!this._pinned && !pendingSelection) id = this._records.has(this._entryId) ? this._entryId : this._records.keys().next().value;
      this.$.entry.replaceChildren();
      for (const [value, record] of this._records) {
        this.$.entry.add(new Option(record.title || value, value));
      }
      this._select(this._selectionError ? undefined : id);
    }

    _select(id) {
      this._entryId = id;
      this._record = this._records.get(id);
      this._message = null;
      if (this._record && !this._drafts.has(id)) {
        this._drafts.set(id, prefill(this._record, this._config.defaults));
      }
      this._draft = this._record ? this._drafts.get(id) : null;
      this.$.entry.value = id ?? '';
      this.$.settings.hidden = !this._record;
      if (this._record) this._syncControls();
      this._update();
    }

    _syncControls() {
      const s = this._draft;
      const caps = this._record.capabilities;
      this.$.mode.replaceChildren();
      for (const mode of availableModes(caps)) {
        const key = mode === 'brightness' ? 'brightnessMode' : mode;
        const option = new Option(this._text[key], mode);
        option.dataset.text = key;
        this.$.mode.add(option);
      }
      const bounds = temperatureBounds(caps);
      for (const id of COLOR_FIELDS.temperature) {
        const el = this.$[id];
        if (bounds) {
          const { min, max } = bounds;
          const colors = [0, .25, .5, .75, 1].map((t) => kelvinColor(min + (max - min) * t));
          el.min = min;
          el.max = max;
          el.style.setProperty('--track', `linear-gradient(90deg,${colors.join(',')})`);
          el.value = s[id] ?? (id === 'start_kelvin' ? min : max);
        } else {
          el.removeAttribute('min');
          el.removeAttribute('max');
          el.style.removeProperty('--track');
        }
      }
      this.$.duration.value = DURATIONS.indexOf(s.duration);
      for (const id of RANGES) if (id !== 'duration' && s[id] != null) this.$[id].value = s[id];
      for (const id of ['start', 'end']) this.$[`${id}Time`].value = inRange(s[id], 0, DAY - 1) ? hhmm(s[id]) : '';
      this.$.enabled.checked = s.enabled;
      this.$.mode.value = s.mode;
      for (const id of ['start_rgb', 'end_rgb']) this.$[id].value = validRgb(s[id]) ? toHex(s[id]) : '#000000';
    }

    _edit(id, value, source) {
      if (!this._draft || this._saving || !this._isAdmin || this._denied) return;
      const s = this._draft;
      const caps = this._record.capabilities;
      if (id === 'mode' && !availableModes(caps).includes(value)) return;
      s[id] = value;
      if (id === 'duration') s.steps = Math.min(s.steps, maxSteps(value));
      if (COLOR_FIELDS.temperature.includes(id)) this.$[id].value = value;
      this._message = null;
      if (id === 'start' || id === 'end') {
        if (!source) this.$[`${id}Time`].value = hhmm(value);
        else if (value !== null) this.$[id].value = value;
      }
      if (id === 'mode' && value === 'temperature') {
        const { min, max } = temperatureBounds(caps);
        for (const [key, fallback] of [['start_kelvin', min], ['end_kelvin', max]]) {
          s[key] = Number.isInteger(s[key]) ? Math.min(max, Math.max(min, s[key])) : fallback;
          this.$[key].value = s[key];
        }
      }
      if (id === 'mode' && value === 'rgb') {
        for (const [key, fallback] of [['start_rgb', [255, 170, 90]], ['end_rgb', [255, 255, 255]]]) {
          if (!validRgb(s[key])) s[key] = fallback;
          this.$[key].value = toHex(s[key]);
        }
      }
      this._update();
    }

    _changedFields() {
      return FIELDS.filter((key) => !sameValue(this._draft[key], this._record.settings[key]));
    }

    _syncCollapse() {
      const canCollapse = Boolean(this._record) && [this.$.entryRow, this.$.ends, this.$.timelineGroup, this.$.form, this.$.actions]
        .some((el) => !el.hidden);
      const collapsed = canCollapse && this._collapsed;
      this.$.collapse.hidden = !canCollapse;
      this.$.collapse.title = this._text[collapsed ? 'expand' : 'collapse'];
      this.$.collapse.setAttribute('aria-label', this.$.collapse.title);
      this.$.collapse.setAttribute('aria-expanded', String(!collapsed));
      this.$.details.hidden = !canCollapse || collapsed;
      this.$.status.classList.toggle('sr-only', this._hidden.has('status') || collapsed);
    }

    _update() {
      const t = this._text;
      const s = this._draft;
      const needsSelection = Boolean(this._config?.pendingSelection);
      this.$.title.textContent = this._config?.title ?? (this._record?.title || t.title);
      this.$.heading.hidden = this._hidden.has('title') || this.$.title.textContent === '';
      this.$.preview.hidden = !s || this._hidden.has('preview');
      this.$.retry.hidden = needsSelection || !this._loadError || (this._loadError === 'listDenied' && !this._isAdmin);
      this.$.entryRow.hidden = this._hidden.has('schedule') || this._pinned || this._records.size < 2 || Boolean(this._selectionError);
      this.$.entry.disabled = Boolean(this._saving);
      this.$.ends.hidden = this._hidden.has('start') && this._hidden.has('end');
      for (const id of ['start', 'end']) this.$[id].hidden = this._hidden.has(id);
      let message = this._loading ? 'loading' : this._loadError;
      let error = Boolean(this._loadError);
      if (s) {
        const caps = this._record.capabilities;
        const invalid = validation(s, caps, this._record.settings);
        const locked = !this._isAdmin || this._denied || this._saving;
        const bounds = temperatureBounds(caps);
        this.$.modeRow.hidden = this._hidden.has('mode') || (this.$.mode.options.length === 1 && s.mode === 'brightness');
        this.$.temperature.hidden = s.mode !== 'temperature' || !bounds || COLOR_FIELDS.temperature.every((id) => this._hidden.has(id));
        this.$.rgb.hidden = s.mode !== 'rgb' || caps.rgb !== true || COLOR_FIELDS.rgb.every((id) => this._hidden.has(id));
        this.$.form.hidden = [...this.$.form.children].every((el) => el.hidden);
        for (const el of this.$.settings.querySelectorAll('input,select')) el.disabled = Boolean(locked);
        const stepLimit = maxSteps(s.duration);
        this.$.steps.max = stepLimit;
        this.$.steps.value = s.steps;
        this.$.steps.disabled = Boolean(locked || stepLimit === 1);
        this.$.stepsFixed.hidden = !(s.steps > stepLimit);
        this.$.stepsFixed.disabled = Boolean(locked);
        this.$.stepsFixed.textContent = t.useSteps(stepLimit);
        for (const button of this._curveButtons) {
          button.setAttribute('aria-pressed', String(button.dataset.curve === s.curve));
          button.disabled = Boolean(locked);
        }
        for (const id of COLOR_FIELDS.temperature) {
          const fixed = bounds && bounds.min === bounds.max;
          const button = this.$[`${id}Fixed`];
          this.$[id].disabled = Boolean(locked || fixed || !bounds);
          button.hidden = !fixed || s[id] === bounds.min;
          button.disabled = Boolean(locked);
          if (fixed) {
            button.textContent = t.useKelvin(bounds.min);
            button.setAttribute('aria-label', `${t[id]}: ${button.textContent}`);
          }
        }
        const dirty = this._changedFields().length > 0;
        this.$.save.disabled = Boolean(locked || invalid || !dirty || this._hidden.has('save'));
        this.$.reset.disabled = Boolean(locked || !dirty || this._hidden.has('save'));
        this._draw(s, invalid);
        message = this._saving ? 'saving' : this._denied ? 'forbidden' : !this._isAdmin ? 'readOnly'
          : invalid || this._message || (dirty ? 'changed' : null);
        error = Boolean(invalid || this._denied || ['saveError', 'scheduleConflict'].includes(this._message));
      } else if (needsSelection) {
        message = 'choose';
        error = false;
      } else if (!message && this._loaded) {
        message = this._selectionError || (this._pinned ? 'missing' : 'empty');
        error = message !== 'empty';
      }
      const status = message ? t[message] : '';
      if (this.$.status.textContent !== status) this.$.status.textContent = status;
      this.$.status.classList.toggle('error', error);
      this._syncCollapse();
      this._syncClock();
    }

    _draw(s, invalid) {
      const t = this._text;
      const values = {
        duration: s.duration ? `${s.duration} min` : t.directDuration, steps: String(s.steps),
        brightness: `${s.brightness} %`, start_kelvin: `${s.start_kelvin ?? '—'} K`, end_kelvin: `${s.end_kelvin ?? '—'} K`,
      };
      for (const id of RANGES) {
        const value = id === 'start' || id === 'end' ? hhmm(this.$[id].valueAsNumber) : values[id];
        this.$[id].setAttribute('aria-valuetext', value);
        if (this.$[`${id}Value`]) this.$[`${id}Value`].textContent = value;
      }
      const period = (id, start, end) => {
        this.$[id].style.left = `${100 * start / (DAY - 1)}%`;
        this.$[id].style.width = `${100 * (end - start) / (DAY - 1)}%`;
      };
      const hasTimes = inRange(s.start, 0, DAY - 1) && inRange(s.end, 0, DAY - 1);
      const overnight = hasTimes && s.end < s.start;
      this.$.timeline.classList.toggle('coincident', hasTimes && s.start === s.end && !this.$.start.hidden && !this.$.end.hidden);
      period('periodA', hasTimes ? s.start : 0, hasTimes ? (overnight ? DAY - 1 : s.end) : 0);
      period('periodB', 0, overnight ? s.end : 0);
      const direct = s.duration === 0 || s.steps === 1;
      this.$.phase.textContent = invalid ? t.badProfile : [
        direct ? t.direct : t.phase(hhmm(s.start + s.duration), hhmm(s.end - s.duration)),
        ...(overnight ? [t.midnight] : []),
      ].join(' · ');
      const points = invalid ? null : profile(s);
      const path = points ? plot(s, points) : '';
      this.$.profile.setAttribute('d', path);
      if (points) paint(this.$.profilePaint, s, points);
      const saved = this._record.settings;
      this._savedPoints = saved.enabled === true && !profileValidation(saved) ? profile(saved) : null;
      const savedPath = this._savedPoints ? plot(saved, this._savedPoints) : '';
      const sameGraph = savedPath === path && points?.every((point, i) => point[2] === this._savedPoints[i][2]);
      this.$.savedProfile.setAttribute('d', sameGraph ? '' : savedPath);
      if (savedPath && !sameGraph) paint(this.$.savedPaint, saved, this._savedPoints);
    }

    _syncClock() {
      const shouldRun = this.isConnected && this._record?.settings.enabled === true && !this._hidden.has('preview');
      if (shouldRun && this._clockTimer === undefined) {
        this._clockTimer = setInterval(() => this._tickClock(), 1000);
      } else if (!shouldRun && this._clockTimer !== undefined) {
        clearInterval(this._clockTimer);
        this._clockTimer = undefined;
      }
      this._tickClock();
    }

    _tickClock(now = Date.now()) {
      this._drawCursor(now);
      const record = this._record;
      const end = record?.active_window?.end;
      if (!this.isConnected || this._hidden.has('preview') || !this._isAdmin || this._denied
          || this._saving || this._windowRefreshing || record?.settings.enabled !== true
          || !Number.isFinite(end) || now < end || now < (this._windowRetryAt ?? 0)) return;
      this._windowRetryAt = now + 60_000;
      void this._refreshWindow(record);
    }

    async _refreshWindow(record) {
      const generation = this._generation;
      this._windowRefreshing = true;
      try {
        const records = await this._hass.callWS({ type: 'light_ramps/list' });
        if (generation !== this._generation || !this.isConnected || !this._isAdmin || this._saving
            || this._record !== record || !Array.isArray(records)) return;
        const fresh = records.find((item) => validRecord(item) && item.entry_id === record.entry_id);
        // Refresh the preview alone, not the editor baseline or any unsaved input.
        record.active_window = fresh && sameSettings(fresh.settings, record.settings) ? fresh.active_window ?? null : null;
        this._drawCursor();
      } catch { /* Leave the cursor hidden and retry at most once per minute. */ }
      finally { this._windowRefreshing = false; }
    }

    _drawCursor(now = Date.now()) {
      const s = this._record?.settings;
      let position = null;
      const span = s ? spanOf(s) * MINUTE_SECONDS : 0;
      if (s?.enabled === true && span > 0 && this._savedPoints && !this._hidden.has('preview')) {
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
      this.$.cursor.toggleAttribute('hidden', !live);
      this.$.liveLabel.hidden = !live;
      this.$.savedProfile.toggleAttribute('hidden', !live || !this.$.savedProfile.getAttribute('d'));
      if (!live) return;
      const [offset, level] = position;
      this.$.cursor.style.left = `${plotX(offset, span) / 3}%`;
      this.$.cursor.style.top = `${100 * plotY(level) / 60}%`;
    }

    async _save() {
      if (!this._hass?.callWS || !this._draft || !this._isAdmin || this._denied || this._saving || this._hidden.has('save')
          || validation(this._draft, this._record.capabilities, this._record.settings)) return;
      // The server merges with current settings; never resend untouched values from a stale card.
      const changed = this._changedFields();
      if (!changed.length) return;
      const generation = this._generation;
      const id = this._entryId;
      const settings = copy(this._draft, changed);
      this._saving = true;
      this._message = null;
      this._update();
      try {
        const record = await this._hass.callWS({ type: 'light_ramps/save', entry_id: id, settings });
        if (generation !== this._generation) return;
        if (!validRecord(record) || record.entry_id !== id) throw new Error('Invalid save response');
        this._records.set(id, record);
        this._drafts.set(id, copy(record.settings));
        this._chooseEntry();
        if (this._entryId === id) this._message = 'saved';
      } catch (error) {
        if (generation === this._generation) {
          if (forbidden(error)) this._denied = true;
          else if (this._entryId === id) this._message = error?.code === 'schedule_conflict' ? 'scheduleConflict' : 'saveError';
        }
      } finally {
        if (generation === this._generation) {
          this._saving = false;
          this._update();
        }
      }
    }
  }

  if (!customElements.get(TAG)) {
    customElements.define(TAG, LightRampsCard);
    window.customCards = window.customCards || [];
    window.customCards.push({ type: TAG, name: 'Light Ramps', preview: true, description: 'Edit a scheduled lighting ramp.' });
  }
})();
