(() => {
  'use strict';

  const TAG = 'light-ramps-card-editor';
  if (customElements.get(TAG)) return;

  // Keep the editor independent of the card module: HA loads it only when editing.
  const DURATIONS = [...Array.from({ length: 16 }, (_, i) => i), ...Array.from({ length: 21 }, (_, i) => 20 + i * 5)];
  const CURVES = ['linear', 'smooth', 'gentle', 'quick'];
  const MODES = ['brightness', 'temperature', 'rgb'];
  const HIDE = ['title', 'schedule', 'start', 'end', 'timeline', 'preview', 'duration', 'steps',
    'curve', 'mode', 'start_kelvin', 'end_kelvin', 'start_rgb', 'end_rgb', 'brightness', 'enabled', 'save', 'status'];
  const EN = {
    title: 'Card title', hideTitle: 'Hide title', titleHint: 'An empty title hides it. Reset to use the schedule name.',
    collapsed: 'Start with settings collapsed', defaults: 'Draft defaults', hide: 'Hide card elements',
    defaultsHint: 'These prefill the card’s draft without changing the saved schedule.', useSchedule: 'Use schedule value',
    schedule: 'Schedule', choose: 'Choose a schedule', unpinned: 'Not pinned — choose a schedule to pin it',
    required: 'Choose a schedule for this card.', legacy: 'Pinned by name:', missing: 'The configured schedule was not found.',
    ambiguous: 'More than one schedule has the configured name.', conflict: 'The schedule name and entry ID point to different schedules.',
    loading: 'Loading schedules…', waiting: 'Waiting for Home Assistant…', empty: 'No Light Ramps schedules are available.',
    denied: 'Only Home Assistant administrators can list schedules.', failed: 'Could not load schedules.', retry: 'Retry',
    reset: 'Reset', set: 'Set', yes: 'Yes', no: 'No', auto: 'Card default', current: 'Current value:',
    start: 'Start lighting', end: 'Lights fully off', timeline: 'Time slider', preview: 'Brightness profile',
    duration: 'Ramp duration (min)', steps: 'Steps per ramp', brightness: 'Target brightness (%)',
    curve: 'Brightness curve', mode: 'Lighting mode', enabled: 'Enabled', start_kelvin: 'Starting temperature (K)',
    end_kelvin: 'Target temperature (K)', start_rgb: 'Starting color', end_rgb: 'Target color', save: 'Save and reset actions',
    status: 'Status', linear: 'Linear', smooth: 'S-curve', gentle: 'Gentle start', quick: 'Quick start',
    brightnessMode: 'Brightness only', temperature: 'Color temperature', rgb: 'RGB color',
    temperatureHint: 'Kelvin overrides require a schedule whose light advertises a temperature range.',
    temperatureRange: (min, max) => `Supported range: ${min}–${max} K`,
    stepHint: 'The saved step count exceeds the limit for this duration. Choose a step count to override it.',
  };
  const FR = {
    title: 'Titre de la carte', hideTitle: 'Masquer le titre', titleHint: 'Un titre vide le masque. Réinitialisez pour utiliser le nom du cycle.',
    collapsed: 'Réglages repliés au départ', defaults: 'Valeurs du brouillon', hide: 'Masquer des éléments de la carte',
    defaultsHint: 'Ces valeurs préremplissent le brouillon sans modifier le cycle enregistré.', useSchedule: 'Valeur du cycle',
    schedule: 'Cycle', choose: 'Choisir un cycle', unpinned: 'Non épinglé — choisissez un cycle à épingler',
    required: 'Choisissez un cycle pour cette carte.', legacy: 'Épinglé par nom :', missing: 'Le cycle configuré est introuvable.',
    ambiguous: 'Plusieurs cycles portent le nom configuré.', conflict: 'Le nom et l’identifiant désignent des cycles différents.',
    loading: 'Chargement des cycles…', waiting: 'En attente de Home Assistant…', empty: 'Aucun cycle Light Ramps disponible.',
    denied: 'Seuls les administrateurs de Home Assistant peuvent afficher les cycles.', failed: 'Impossible de charger les cycles.', retry: 'Réessayer',
    reset: 'Réinitialiser', set: 'Définir', yes: 'Oui', no: 'Non', auto: 'Valeur par défaut', current: 'Valeur actuelle :',
    start: 'Allumage', end: 'Extinction complète', timeline: 'Curseur horaire', preview: 'Profil d’intensité',
    duration: 'Durée de rampe (min)', steps: 'Paliers par rampe', brightness: 'Intensité cible (%)',
    curve: 'Courbe d’intensité', mode: 'Mode d’éclairage', enabled: 'Activé', start_kelvin: 'Température de départ (K)',
    end_kelvin: 'Température cible (K)', start_rgb: 'Couleur de départ', end_rgb: 'Couleur cible', save: 'Enregistrer et réinitialiser',
    status: 'État', linear: 'Linéaire', smooth: 'Courbe en S', gentle: 'Départ doux', quick: 'Départ rapide',
    brightnessMode: 'Intensité seule', temperature: 'Température de couleur', rgb: 'Couleur RVB',
    temperatureHint: 'Pour définir une température, choisissez un cycle dont la lumière indique une plage en kelvins.',
    temperatureRange: (min, max) => `Plage prise en charge : ${min}–${max} K`,
    stepHint: 'Le nombre de paliers du cycle dépasse la limite pour cette durée. Choisissez un autre nombre.',
  };
  const CSS = `
    :host { display:block; color:var(--primary-text-color); font-family:inherit; }
    [hidden] { display:none !important; }
    .form { display:grid; gap:12px; min-width:0; }
    .field { display:grid; gap:4px; min-width:0; }
    .row { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
    .row > input:not([type=color]) { flex:1 1 8rem; }
    input, select, button { font:inherit; color:inherit; }
    input:not([type=checkbox]), select, button {
      box-sizing:border-box; min-height:40px; min-width:0; max-width:100%; padding:6px 8px;
      border:1px solid var(--divider-color,#888); border-radius:6px;
      background:var(--card-background-color,Canvas);
    }
    input[type=color] { width:48px; padding:4px; }
    input[type=checkbox] { margin:0; accent-color:var(--primary-color); }
    button:not(:disabled), summary { cursor:pointer; }
    :focus-visible { outline:2px solid var(--primary-color,#0079ad); outline-offset:2px; }
    details { border-top:1px solid var(--divider-color,#888); padding-top:8px; }
    summary { font-weight:600; padding-block:6px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr)); gap:10px; }
    .hide { grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr)); }
    .hide label { display:flex; align-items:center; gap:8px; min-height:32px; }
    small { color:var(--secondary-text-color); overflow-wrap:anywhere; }
  `;

  const create = (tag, properties = {}) => Object.assign(document.createElement(tag), properties);
  const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const stepLimit = (duration) => Number.isFinite(duration) ? Math.max(1, Math.min(60, 2 * duration)) : 60;
  const mapping = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rgbToHex = (rgb) => Array.isArray(rgb) && rgb.length === 3 && [...rgb].every((v) => integer(v, 0, 255))
    ? `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}` : '';
  const rgbFromHex = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const timeText = (value) => integer(value, 0, 1439)
    ? `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}` : value ?? '';
  const setValue = (input, value) => {
    if (input.value !== String(value)) input.value = value;
  };
  function selectOptions(input, options, value) {
    if (input.options.length !== options.length || options.some(([key, text, disabled], i) => {
      const option = input.options[i];
      return option.value !== String(key) || option.text !== text || option.disabled !== Boolean(disabled);
    })) {
      input.replaceChildren(...options.map(([key, text, disabled]) => create('option', {
        value: String(key), textContent: text, disabled: Boolean(disabled),
      })));
    }
    setValue(input, value);
  }
  function listRecords(response) {
    if (!Array.isArray(response)) throw new Error('Invalid schedules');
    const records = new Map();
    for (const record of response) {
      const id = record?.entry_id;
      if (typeof id !== 'string' || !id.trim() || records.has(id)) throw new Error('Invalid schedule ID');
      const title = typeof record.title === 'string' && record.title ? record.title : id;
      const caps = record.capabilities;
      const { min_kelvin: min, max_kelvin: max } = caps ?? {};
      records.set(id, {
        id, title, duration: record.settings?.duration, steps: record.settings?.steps, rgb: caps?.rgb === true,
        kelvin: caps?.temperature === true && integer(min, 1, Number.MAX_SAFE_INTEGER)
          && integer(max, min, Number.MAX_SAFE_INTEGER) ? { min, max } : null,
      });
    }
    return records;
  }

  class LightRampsCardEditor extends HTMLElement {
    constructor() {
      super();
      this._records = new Map();
      this._generation = 0;
      this._text = EN;
      this._labels = [];
      this._inputs = {};
      this._resets = {};
      this._hide = {};
      this.attachShadow({ mode: 'open' });
      this._form = create('div', { className: 'form' });
      this.shadowRoot.append(create('style', { textContent: CSS }), this._form);
      this._build();
      this._localize();
    }

    setConfig(config) {
      this._config = { ...config };
      this._sync();
      this._loadIfReady();
    }

    set hass(hass) {
      const language = String(hass?.locale?.language || hass?.language || 'en').split(/[-_]/)[0].toLowerCase();
      const text = language === 'fr' ? FR : EN;
      const id = hass?.user?.id;
      const admin = hass?.user?.is_admin;
      const connection = hass?.connection;
      const canList = typeof hass?.callWS === 'function';
      const contextChanged = id !== this._userId || admin !== this._admin
        || connection !== this._connection || canList !== this._canList;
      this._hass = hass;
      this._form.style.colorScheme = hass?.themes?.darkMode === true ? 'dark' : hass?.themes?.darkMode === false ? 'light' : '';
      if (contextChanged) {
        this._userId = id;
        this._admin = admin;
        this._connection = connection;
        this._canList = canList;
        ++this._generation;
        this._records.clear();
        this._state = undefined;
      }
      if (text !== this._text) {
        this._text = text;
        this._localize();
        this._sync();
      } else if (contextChanged) this._sync();
      this._loadIfReady();
    }

    _localize() {
      this._form.lang = this._text === FR ? 'fr' : 'en';
      for (const [node, key] of this._labels) node.textContent = this._text[key];
    }

    _labeled(tag, key, props) {
      const node = create(tag, props);
      this._labels.push([node, key]);
      return node;
    }

    _field(parent, key, tag, type, change, clear) {
      const field = create('div', { className: 'field' });
      const input = this._inputs[key] = create(tag, { id: key });
      if (type) input.type = type;
      field.append(this._labeled('label', key, { htmlFor: key }));
      input.addEventListener('change', () => change(input));
      if (clear) {
        const row = create('div', { className: 'row' });
        const reset = this._resets[key] = this._labeled('button', 'reset', { type: 'button', id: `${key}-reset` });
        reset.addEventListener('click', clear);
        row.append(input, reset);
        field.append(row);
      } else field.append(input);
      parent.append(field);
      return field;
    }

    _build() {
      this._field(this._form, 'schedule', 'select', null, (input) => this._choose(input.value));
      this._status = create('small', { id: 'schedule-status' });
      this._status.setAttribute('role', 'status');
      this._inputs.schedule.setAttribute('aria-describedby', this._status.id);
      this._retry = this._labeled('button', 'retry', { id: 'retry', type: 'button', hidden: true });
      this._retry.addEventListener('click', () => this._load());
      this._form.append(this._status, this._retry);

      const title = this._field(this._form, 'title', 'input', 'text', (input) => this._writeCard('title', input.value),
        () => this._writeCard('title', undefined));
      this._blankTitle = this._labeled('button', 'hideTitle', { type: 'button', id: 'title-blank' });
      this._blankTitle.addEventListener('click', () => this._writeCard('title', ''));
      title.querySelector('.row').append(this._blankTitle);
      title.append(this._labeled('small', 'titleHint', { id: 'title-hint' }));
      this._inputs.title.setAttribute('aria-describedby', 'title-hint');
      this._field(this._form, 'collapsed', 'select', null,
        (input) => this._writeCard('collapsed', input.value ? input.value === 'true' : undefined));

      const defaults = create('details', { id: 'defaults' });
      const fields = create('div', { className: 'grid' });
      this._temperatureHint = create('small', { id: 'temperature-hint' });
      defaults.append(this._labeled('summary', 'defaults'), this._labeled('small', 'defaultsHint'), fields, this._temperatureHint);
      for (const key of ['start', 'end', 'brightness', 'start_kelvin', 'end_kelvin']) {
        const type = key === 'start' || key === 'end' ? 'time' : 'number';
        this._field(fields, key, 'input', type, (input) => {
          if (input.disabled || !input.reportValidity()) return;
          this._writeDefault(key, input.value === '' ? undefined : type === 'time' ? input.value : input.valueAsNumber);
        }, () => this._writeDefault(key, undefined));
        if (type === 'number') this._inputs[key].step = '1';
      }
      this._inputs.brightness.min = '1';
      this._inputs.brightness.max = '100';
      for (const key of ['duration', 'steps', 'curve', 'mode', 'enabled']) {
        const field = this._field(fields, key, 'select', null, (input) => {
          if (input.selectedOptions[0]?.disabled) return;
          let value = input.value || undefined;
          if (value !== undefined && (key === 'duration' || key === 'steps')) value = Number(value);
          if (value !== undefined && key === 'enabled') value = value === 'true';
          this._writeDefault(key, value);
        });
        if (key === 'steps') {
          this._stepHint = this._labeled('small', 'stepHint', { id: 'step-hint' });
          this._inputs.steps.setAttribute('aria-describedby', 'step-hint');
          field.append(this._stepHint);
        }
      }
      for (const key of ['start_rgb', 'end_rgb']) {
        const field = this._field(fields, key, 'input', 'color', (input) => this._writeDefault(key, rgbFromHex(input.value)),
          () => this._writeDefault(key, undefined));
        const button = this._labeled('button', 'set', { type: 'button', id: `${key}-set` });
        button.addEventListener('click', () => this._writeDefault(key, rgbFromHex(this._inputs[key].value)));
        field.querySelector('.row').append(button);
      }
      this._form.append(defaults);

      const hide = create('details', { id: 'hide' });
      const grid = create('div', { className: 'grid hide' });
      for (const key of HIDE) {
        const label = create('label');
        const input = this._hide[key] = create('input', { id: `hide-${key}`, type: 'checkbox' });
        input.addEventListener('change', () => this._writeHide(key, input.checked));
        label.append(input, this._labeled('span', key));
        grid.append(label);
      }
      hide.append(this._labeled('summary', 'hide'), grid);
      this._form.append(hide);
    }

    _loadIfReady() {
      if (!this._state && this._config && this._admin === true && this._canList) this._load();
    }

    async _load() {
      if (this._admin !== true || !this._canList || this._state === 'loading') return;
      const generation = this._generation;
      this._state = 'loading';
      this._sync();
      try {
        const response = await this._hass.callWS({ type: 'light_ramps/list' });
        if (generation !== this._generation) return;
        this._records = listRecords(response);
        this._state = 'loaded';
      } catch (error) {
        if (generation !== this._generation) return;
        this._state = ['unauthorized', 'forbidden'].includes(error?.code) ? 'denied' : 'failed';
      }
      this._sync();
    }

    _selection() {
      if (this._state !== 'loaded') return {};
      const { entry_id, schedule } = this._config ?? {};
      const pinned = this._records.get(entry_id);
      if (schedule !== undefined) {
        const matches = [...this._records.values()].filter((item) => item.title === schedule);
        if (matches.length > 1) return { error: 'ambiguous' };
        if (!matches.length || (entry_id !== undefined && !pinned)) return { error: 'missing' };
        if (pinned && pinned !== matches[0]) return { error: 'conflict' };
        return { record: matches[0], legacy: true };
      }
      return pinned ? { record: pinned } : { error: entry_id !== undefined ? 'missing' : undefined };
    }

    _syncSchedule({ record, error, legacy }) {
      const input = this._inputs.schedule;
      const t = this._text;
      const { require_selection, entry_id, schedule } = this._config ?? {};
      const pinned = entry_id !== undefined || schedule !== undefined;
      const placeholder = legacy ? `${t.legacy} ${record.title}` : pinned && !record
        ? `${t.current} ${schedule ?? entry_id}` : require_selection ? t.choose : t.unpinned;
      const labels = new Map();
      for (const item of this._records.values()) labels.set(item.title, (labels.get(item.title) ?? 0) + 1);
      const options = [...this._records.values()].map(({ id, title }) => [id, labels.get(title) > 1 ? `${title} (${id})` : title]);
      selectOptions(input, [['', placeholder, true], ...options], legacy ? '' : record?.id ?? '');
      input.disabled = !options.length;
      input.required = require_selection === true;
      const status = this._admin === false ? 'denied' : this._state !== 'loaded' ? this._state ?? 'waiting'
        : error ?? (!options.length ? 'empty' : require_selection && !record ? 'required' : null);
      this._status.textContent = status ? t[status] : '';
      this._status.hidden = !status;
      this._retry.hidden = !['failed', 'denied', 'empty'].includes(status) || this._admin !== true || !this._canList;
    }

    _sync() {
      const config = this._config ?? {};
      const defaults = mapping(config.defaults);
      const t = this._text;
      const selection = this._selection();
      const { record } = selection;
      this._syncSchedule(selection);
      this._inputs.title.placeholder = t.auto;
      setValue(this._inputs.title, config.title ?? '');
      this._resets.title.disabled = !Object.hasOwn(config, 'title');
      this._blankTitle.hidden = config.title === '';
      selectOptions(this._inputs.collapsed, [['', t.auto], [true, t.yes], [false, t.no]], config.collapsed ?? '');
      const max = stepLimit(defaults.duration ?? record?.duration);
      this._stepHint.hidden = defaults.steps !== undefined || !(record?.steps > max);
      const choices = {
        duration: DURATIONS.map((v) => [v, `${v}`]), steps: Array.from({ length: max }, (_, i) => [i + 1, `${i + 1}`]),
        curve: CURVES.map((key) => [key, t[key]]), enabled: [[true, t.yes], [false, t.no]],
        mode: MODES.map((key) => [key, t[key === 'brightness' ? 'brightnessMode' : key],
          Boolean(record && (key === 'temperature' && !record.kelvin || key === 'rgb' && !record.rgb))]),
      };
      for (const [key, options] of Object.entries(choices)) {
        const value = defaults[key] ?? '';
        if (value !== '' && !options.some(([option]) => option === value)) options.unshift([value, `${t.current} ${value}`, true]);
        selectOptions(this._inputs[key], [['', t.useSchedule], ...options], value);
      }
      for (const key of ['start', 'end', 'brightness', 'start_kelvin', 'end_kelvin']) {
        const input = this._inputs[key];
        const value = defaults[key];
        if (key.endsWith('_kelvin')) {
          input.disabled = !record?.kelvin;
          input.min = record?.kelvin?.min ?? '';
          input.max = record?.kelvin?.max ?? '';
          input.setAttribute('aria-describedby', 'temperature-hint');
        }
        input.placeholder = t.useSchedule;
        setValue(input, input.type === 'time' ? timeText(value) : value ?? '');
        this._resets[key].hidden = !Object.hasOwn(defaults, key);
        this._resets[key].textContent = t.useSchedule;
      }
      for (const key of ['start_rgb', 'end_rgb']) {
        const value = rgbToHex(defaults[key]);
        setValue(this._inputs[key], value || '#000000');
        this._resets[key].hidden = !Object.hasOwn(defaults, key);
        this._resets[key].textContent = t.useSchedule;
        this.shadowRoot.getElementById(`${key}-set`).hidden = Boolean(value);
      }
      this._temperatureHint.textContent = record?.kelvin
        ? t.temperatureRange(record.kelvin.min, record.kelvin.max) : t.temperatureHint;
      for (const [key, input] of Object.entries(this._hide)) input.checked = Array.isArray(config.hide) && config.hide.includes(key);
    }

    _choose(id) {
      if (!this._config || !this._records.has(id)) return;
      if (this._config.entry_id === id && !Object.hasOwn(this._config, 'schedule')
          && !Object.hasOwn(this._config, 'require_selection')) return;
      const next = { ...this._config, entry_id: id };
      delete next.schedule;
      delete next.require_selection;
      this._emit(next);
    }

    _writeCard(key, value) {
      if (!this._config || this._config[key] === value) return;
      const next = { ...this._config, [key]: value };
      if (value === undefined) delete next[key];
      this._emit(next);
    }

    _writeDefault(key, value) {
      if (!this._config) return;
      const defaults = { ...mapping(this._config.defaults) };
      const previous = defaults[key];
      if (previous === value || (Array.isArray(previous) && Array.isArray(value)
        && previous.length === value.length && previous.every((item, i) => item === value[i]))) return;
      if (value === undefined) delete defaults[key];
      else defaults[key] = value;
      // A duration edit can make a previously explicit step count unavailable.
      if (key === 'duration' && Number.isInteger(defaults.steps)) {
        const max = stepLimit(value ?? this._selection().record?.duration);
        if (defaults.steps > max) defaults.steps = max;
      }
      const next = { ...this._config, defaults };
      if (!Object.keys(defaults).length) delete next.defaults;
      this._emit(next);
    }

    _writeHide(key, checked) {
      if (!this._config) return;
      const hide = Array.isArray(this._config.hide) ? this._config.hide : [];
      if (hide.includes(key) === checked) return;
      const next = { ...this._config, hide: checked ? [...hide, key] : hide.filter((item) => item !== key) };
      if (!next.hide.length) delete next.hide;
      this._emit(next);
    }

    _emit(config) {
      this._config = config;
      this._sync();
      this.dispatchEvent(new CustomEvent('config-changed', { detail: { config }, bubbles: true, composed: true }));
    }
  }

  customElements.define(TAG, LightRampsCardEditor);
})();
