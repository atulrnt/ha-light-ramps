(() => {
  'use strict';

  const TAG = 'light-ramps-card-editor';
  if (customElements.get(TAG)) return;

  // Home Assistant loads this module only through the card, which holds the shared schedule rules.
  const lib = () => customElements.get('light-ramps-graph').lib;

  const HIDE = ['title', 'times', 'status'];
  const CHECK_DELAY_MS = 400;
  const REFRESH_MS = 60_000;
  const EN = {
    cardTitle: 'Card title', hideTitle: 'Hide title', titleHint: 'An empty title hides it. Reset to use the schedule name.',
    reset: 'Reset', auto: 'Schedule name', hide: 'Hide card elements', hide_title: 'Title', hide_times: 'Start and end times',
    hide_status: '“Disabled” label',
    schedule: 'Schedule', choose: 'Choose a schedule', unpinned: 'Not pinned — choose a schedule to pin it',
    required: 'Choose a schedule for this card.', legacy: 'Pinned by name:', current: 'Current value:',
    missing: 'The configured schedule was not found.', ambiguous: 'More than one schedule has the configured name.',
    conflict: 'The schedule name and entry ID point to different schedules.',
    loading: 'Loading schedules…', waiting: 'Waiting for Home Assistant…', empty: 'No Light Ramps schedules are available.',
    denied: 'Only Home Assistant administrators can list schedules.', failed: 'Could not load schedules.', retry: 'Retry',
    settings: 'Schedule settings', chooseFirst: 'Choose a schedule to edit its settings.',
    viewOnly: 'This card only displays the schedule. Change a setting to manage the schedule from this card.',
    withCard: 'These settings are part of the card: Home Assistant’s Save button saves and applies them.',
    unsaved: 'Unsaved changes: not applied to the lights until you press Save.',
    refused: 'The scheduler will not apply these settings:', checkFailed: 'Could not check these settings with Home Assistant.',
    sourceConflict: 'Several cards configure this schedule with different settings. Keep one configuring card per schedule.',
    otherDashboard: (names) => `Also configured on another dashboard (${names}). Different settings here will conflict.`,
    defaultDashboard: 'default dashboard',
    start: 'Start lighting', end: 'Lights fully off', graph: 'Preview of planned brightness and color over the schedule',
    duration: 'Ramp duration', steps: 'Steps per ramp', curve: 'Brightness curve',
    linear: 'Linear', smooth: 'S-curve', gentle: 'Gentle start', quick: 'Quick start',
    mode: 'Lighting mode', brightness: 'Target brightness', brightnessMode: 'Brightness only',
    temperature: 'Color temperature', rgb: 'RGB color', start_kelvin: 'Starting temperature',
    end_kelvin: 'Target temperature', start_rgb: 'Starting color', end_rgb: 'Target color', enabled: 'Enabled',
    equal: 'Choose different start and end times.', overlap: 'Both ramps must fit inside the scheduled window.',
    invalid: 'Check the settings and choose a supported lighting mode.',
    badSteps: 'The step count exceeds the limit for this duration.', useSteps: (n) => `Use ${n} ${n === 1 ? 'step' : 'steps'}`,
    badTime: 'Enter valid start and end times.', badProfile: 'Adjust the window or ramp settings to see a preview.',
    direct: 'Direct on and off, without intermediate steps.', directDuration: '0 min · direct',
    phase: (peak, fall) => `Target at ${peak} · ramp down from ${fall}`, midnight: 'crosses midnight',
    live: 'Dot: current position on the applied schedule.', useKelvin: (k) => `Use ${k} K`,
    reasons: {
      invalid_settings: 'The settings are invalid.',
      schedule_conflict: 'The window overlaps or touches another schedule on the same light.',
      members_unavailable: 'A light group is unavailable, so the overlap cannot be checked. Save again once it is back.',
      dashboard_unavailable: 'A dashboard cannot be loaded, so no card settings are applied. Fix it first.',
      unsupported_mode: 'The light does not support this color mode.',
      not_found: 'The schedule was not found.',
    },
  };
  const FR = {
    cardTitle: 'Titre de la carte', hideTitle: 'Masquer le titre', titleHint: 'Un titre vide le masque. Réinitialisez pour utiliser le nom du cycle.',
    reset: 'Réinitialiser', auto: 'Nom du cycle', hide: 'Masquer des éléments de la carte', hide_title: 'Titre',
    hide_times: 'Heures de début et de fin', hide_status: 'Mention « Désactivé »',
    schedule: 'Cycle', choose: 'Choisir un cycle', unpinned: 'Non épinglé — choisissez un cycle à épingler',
    required: 'Choisissez un cycle pour cette carte.', legacy: 'Épinglé par nom :', current: 'Valeur actuelle :',
    missing: 'Le cycle configuré est introuvable.', ambiguous: 'Plusieurs cycles portent le nom configuré.',
    conflict: 'Le nom et l’identifiant désignent des cycles différents.',
    loading: 'Chargement des cycles…', waiting: 'En attente de Home Assistant…', empty: 'Aucun cycle Light Ramps disponible.',
    denied: 'Seuls les administrateurs de Home Assistant peuvent afficher les cycles.', failed: 'Impossible de charger les cycles.', retry: 'Réessayer',
    settings: 'Réglages du cycle', chooseFirst: 'Choisissez un cycle pour modifier ses réglages.',
    viewOnly: 'Cette carte affiche seulement le cycle. Modifiez un réglage pour gérer le cycle depuis cette carte.',
    withCard: 'Ces réglages font partie de la carte : le bouton Enregistrer de Home Assistant les enregistre et les applique.',
    unsaved: 'Modifications non enregistrées : elles ne s’appliquent aux lumières qu’après avoir cliqué sur Enregistrer.',
    refused: 'Le planificateur n’appliquera pas ces réglages :', checkFailed: 'Impossible de vérifier ces réglages avec Home Assistant.',
    sourceConflict: 'Plusieurs cartes configurent ce cycle différemment. Gardez une seule carte de configuration par cycle.',
    otherDashboard: (names) => `Aussi configuré sur un autre tableau de bord (${names}). Des réglages différents ici créeront un conflit.`,
    defaultDashboard: 'tableau de bord par défaut',
    start: 'Allumage', end: 'Extinction complète', graph: 'Aperçu de l’intensité et de la couleur prévues pendant le cycle',
    duration: 'Durée de rampe', steps: 'Paliers par rampe', curve: 'Courbe d’intensité',
    linear: 'Linéaire', smooth: 'Courbe en S', gentle: 'Départ doux', quick: 'Départ rapide',
    mode: 'Mode d’éclairage', brightness: 'Intensité cible', brightnessMode: 'Intensité seule',
    temperature: 'Température de couleur', rgb: 'Couleur RVB', start_kelvin: 'Temp. de départ',
    end_kelvin: 'Temp. cible', start_rgb: 'Couleur de départ', end_rgb: 'Couleur cible', enabled: 'Activé',
    equal: 'Choisissez deux horaires différents.', overlap: 'Les deux rampes doivent tenir dans la plage horaire.',
    invalid: 'Vérifiez les réglages et choisissez un mode d’éclairage compatible.',
    badSteps: 'Le nombre de paliers dépasse la limite pour cette durée.', useSteps: (n) => `Utiliser ${n} ${n === 1 ? 'palier' : 'paliers'}`,
    badTime: 'Saisissez des horaires valides.', badProfile: 'Corrigez la plage ou les réglages pour afficher un aperçu.',
    direct: 'Allumage et extinction sans palier intermédiaire.', directDuration: '0 min · direct',
    phase: (peak, fall) => `Cible à ${peak} · descente à ${fall}`, midnight: 'passe minuit',
    live: 'Point : position actuelle dans le cycle appliqué.', useKelvin: (k) => `Utiliser ${k} K`,
    reasons: {
      invalid_settings: 'Les réglages sont invalides.',
      schedule_conflict: 'La plage chevauche ou touche un autre cycle sur la même lumière.',
      members_unavailable: 'Un groupe de lumières est indisponible : le chevauchement ne peut pas être vérifié. Enregistre à nouveau quand il revient.',
      dashboard_unavailable: 'Un dashboard ne se charge pas : aucun réglage de carte n’est appliqué. Corrige-le d’abord.',
      unsupported_mode: 'La lumière ne prend pas en charge ce mode de couleur.',
      not_found: 'Le cycle est introuvable.',
    },
  };

  const RANGES = ['start', 'end', 'duration', 'steps', 'brightness', 'start_kelvin', 'end_kelvin'];

  const range = (id, min, max, css = '') => `<input id="${id}" type="range" ${min == null ? '' : `min="${min}" max="${max}"`} step="1" class="${css}">`;
  const slider = (id, min, max, css = '') => `<div class="control">
    <div class="line"><label for="${id}" data-text="${id}"></label><output id="${id}Value" for="${id}"></output></div>
    ${range(id, min, max, css)}${css === 'temperature' || id === 'steps' ? `<button class="wide" id="${id}Fixed" type="button" hidden></button>` : ''}</div>`;
  const timeInput = (id) => `<div><label id="${id}Label" for="${id}Time" data-text="${id}"></label>
    <input id="${id}Time" type="time" step="60" required></div>`;
  const colorInput = (id) => `<div class="line"><label for="${id}" data-text="${id}"></label><input id="${id}" type="color"></div>`;

  const template = ({ DAY, DURATIONS, CURVES }) => `
    <style>
      :host{display:block;container-type:inline-size;color:var(--primary-text-color,#202124);font-family:inherit;line-height:1.45;
        --lr-line:var(--divider-color,#d7dcdf);--lr-muted:var(--secondary-text-color,#50565a);
        --lr-accent:var(--primary-color,#007b9e);--lr-sun:var(--warning-color,#c2781f);
        --lr-field:var(--card-background-color,#fff)}
      *,*::before,*::after{box-sizing:border-box}
      [hidden]{display:none!important}
      .form,.settings{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0}
      .field{display:grid;gap:4px;min-width:0}
      .row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
      .row>input{flex:1 1 8rem}
      input,select,button{font:inherit;color:inherit}
      input:not([type=range],[type=checkbox]),select,button{min-height:40px;min-width:0;max-width:100%;padding:6px 8px;
        border:1px solid var(--lr-line);border-radius:8px;background:var(--lr-field)}
      button{cursor:pointer}
      button:disabled{opacity:.55;cursor:default}
      :focus-visible{outline:2px solid var(--lr-accent);outline-offset:2px}
      small{color:var(--lr-muted);overflow-wrap:anywhere}
      details,section{border-top:1px solid var(--lr-line);padding-top:8px}
      summary{font-weight:600;padding-block:6px;cursor:pointer}
      .hide{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr));gap:4px 10px}
      .hide label{display:flex;align-items:center;gap:8px;min-height:32px}
      input[type=checkbox]{margin:0;accent-color:var(--lr-accent)}
      h3{margin:0;font-size:1.1rem}
      .notice{margin:0;padding:8px 10px;border-inline-start:4px solid var(--lr-sun);overflow-wrap:anywhere}
      .error{border-color:var(--error-color,#b22029);color:var(--error-color,#b22029)}
      #graph{height:120px}
      .line,.ticks,.ends{display:flex;justify-content:space-between;align-items:center;gap:8px 12px}
      .line{font-weight:650}
      .line label{min-width:0;overflow-wrap:anywhere}
      output,.ends input{font-variant-numeric:tabular-nums;font-weight:700}
      output{text-align:end;overflow-wrap:anywhere;min-width:0}
      .ends{align-items:start}
      .ends>div{min-width:0;display:grid;gap:4px}
      .ends>div+div{margin-inline-start:auto;text-align:end}
      .ends label{font-size:.85rem;color:var(--lr-muted)}
      .timeline{height:44px;position:relative;direction:ltr}
      .rail{position:absolute;inset:18px 10px auto;height:8px;border-radius:20px;background:var(--lr-line);overflow:hidden}
      .period{position:absolute;height:100%;background:var(--lr-accent)}
      input[type=range]{appearance:none;display:block;width:100%;margin:0;height:42px;background:transparent;cursor:pointer}
      input[type=range]::-webkit-slider-runnable-track{height:8px;border-radius:20px;background:var(--track,var(--lr-line))}
      input[type=range]::-moz-range-track{height:8px;border-radius:20px;background:var(--track,var(--lr-line))}
      input[type=range]::-webkit-slider-thumb{appearance:none;pointer-events:auto;background:var(--thumb,var(--lr-accent));
        border:2px solid var(--lr-field);box-shadow:0 0 0 1px var(--thumb,var(--lr-accent));
        height:20px;width:20px;border-radius:50%;margin-top:-6px}
      input[type=range]::-moz-range-thumb{pointer-events:auto;background:var(--thumb,var(--lr-accent));
        border:2px solid var(--lr-field);box-shadow:0 0 0 1px var(--thumb,var(--lr-accent));height:16px;width:16px;border-radius:50%}
      input:disabled{cursor:default}
      .timeline input{position:absolute;inset:1px 0 auto;pointer-events:none;touch-action:none;--track:transparent}
      .timeline input:focus{z-index:2}
      #end{--thumb:var(--lr-sun)}
      .timeline.coincident #start{top:-9px}
      .timeline.coincident #end{top:11px}
      .ticks{direction:ltr;font-size:.75rem;color:var(--lr-muted)}
      .controls,.pair{display:grid;grid-template-columns:minmax(0,1fr);gap:10px 20px;align-content:start}
      .pair{grid-column:1/-1}
      .control{min-width:0}
      .wide{width:100%}
      .curve-label{display:block;font-weight:650}
      #curve{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin-top:4px}
      #curve button{padding:4px}
      #curve button[aria-pressed=true]{border-color:var(--lr-accent);box-shadow:inset 0 0 0 1px var(--lr-accent)}
      #curve svg{display:block;width:100%;height:24px}
      #curve path{fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round}
      #mode{max-width:60%}
      .intensity{--track:linear-gradient(90deg,var(--lr-line),var(--lr-accent))}
      input[type=color]{width:48px;padding:3px!important;cursor:pointer}
      #enabled{appearance:none;display:flex;align-items:center;flex:none;width:44px;height:26px;
        border:1px solid var(--lr-muted);border-radius:20px;background:var(--lr-line);padding:3px;cursor:pointer}
      #enabled::before{content:'';width:18px;height:18px;border-radius:50%;background:var(--lr-field);border:1px solid var(--lr-muted)}
      #enabled:checked{background:var(--lr-accent);justify-content:flex-end}
      @media (forced-colors:active){#enabled{background:Canvas;border-color:ButtonText}
        #enabled::before{background:ButtonText;border-color:ButtonText}#enabled:checked{background:Highlight}}
      #graph:not([live])~#liveLabel{display:none}
      #liveLabel,#phase{display:block}
      @container (min-width:421px){.controls,.pair{grid-template-columns:repeat(2,minmax(0,1fr))}}
      @container (max-width:269px){
        .ends{display:grid;grid-template-columns:minmax(0,1fr)}
        .ends>div+div{margin-inline-start:0;text-align:start}
        .ticks span:nth-child(even){display:none}
      }
    </style>
    <div class="form" id="form">
      <div class="field"><label for="schedule" data-text="schedule"></label>
        <select id="schedule" aria-describedby="schedule-status"></select></div>
      <small id="schedule-status" role="status"></small>
      <button id="retry" type="button" data-text="retry" hidden></button>
      <div class="field"><label for="title" data-text="cardTitle"></label>
        <div class="row"><input id="title" type="text" aria-describedby="title-hint">
          <button id="title-reset" type="button" data-text="reset"></button>
          <button id="title-blank" type="button" data-text="hideTitle"></button></div>
        <small id="title-hint" data-text="titleHint"></small></div>
      <details id="hide"><summary data-text="hide"></summary><div class="hide">
        ${HIDE.map((key) => `<label><input id="hide-${key}" type="checkbox"><span data-text="hide_${key}"></span></label>`).join('')}
      </div></details>
      <small id="choose-hint" data-text="chooseFirst" hidden></small>
      <section id="settings" class="settings" aria-labelledby="settingsHeading" hidden>
        <h3 id="settingsHeading" data-text="settings"></h3>
        <small id="note"></small>
        <div>
          <light-ramps-graph id="graph"></light-ramps-graph>
          <small id="phase"></small>
          <small id="liveLabel" data-text="live"></small>
        </div>
        <p class="notice" id="unsaved" data-text="unsaved" role="status" hidden></p>
        <p class="notice error" id="status" role="alert" hidden></p>
        <p class="notice" id="other" role="status" hidden></p>
        <div class="ends">${timeInput('start')}${timeInput('end')}</div>
        <div>
          <div class="timeline" id="timeline">
            <div class="rail" aria-hidden="true"><div class="period" id="periodA"></div><div class="period" id="periodB"></div></div>
            ${range('start', 0, DAY - 1)}${range('end', 0, DAY - 1)}
          </div>
          <div class="ticks" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
        </div>
        <div class="controls">
          ${slider('duration', 0, DURATIONS.length - 1)}
          ${slider('steps', 1, 60)}
          <div class="control"><span class="curve-label" id="curveLabel" data-text="curve"></span>
            <div id="curve" role="group" aria-labelledby="curveLabel">${Object.entries(CURVES).map(([name, fn]) => `<button type="button" data-curve="${name}" aria-pressed="false">
              <svg viewBox="0 0 32 24" aria-hidden="true"><path d="${Array.from({ length: 17 }, (_, i) =>
                `${i ? 'L' : 'M'}${2 + 28 * i / 16} ${(21 - 18 * fn(i / 16)).toFixed(2)}`).join(' ')}"/></svg></button>`).join('')}</div></div>
          ${slider('brightness', 1, 100, 'intensity')}
          <div class="line" id="modeRow"><label for="mode" data-text="mode"></label><select id="mode"></select></div>
          <div class="line"><label for="enabled" data-text="enabled"></label><input id="enabled" type="checkbox" role="switch"></div>
          <div class="pair" id="temperature" hidden>
            ${slider('start_kelvin', null, null, 'temperature')}${slider('end_kelvin', null, null, 'temperature')}
          </div>
          <div class="pair" id="rgb" hidden>${colorInput('start_rgb')}${colorInput('end_rgb')}</div>
        </div>
      </section>
    </div>`;

  const setValue = (input, value) => {
    if (input.value !== String(value)) input.value = value;
  };
  function selectOptions(input, options, value) {
    if (input.options.length !== options.length || options.some(([key, text, disabled], i) => {
      const option = input.options[i];
      return option.value !== String(key) || option.text !== text || option.disabled !== Boolean(disabled);
    })) {
      input.replaceChildren(...options.map(([key, text, disabled]) => Object.assign(document.createElement('option'), {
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
      if (!lib().validRecord(record) || !id.trim() || records.has(id)) throw new Error('Invalid schedule');
      records.set(id, { ...record, title: typeof record.title === 'string' && record.title ? record.title : id });
    }
    return records;
  }

  class LightRampsCardEditor extends HTMLElement {
    constructor() {
      super();
      this._records = new Map();
      this._generation = 0;
      this._checkSequence = 0;
      this._text = EN;
      this.attachShadow({ mode: 'open' }).innerHTML = template(lib());
      customElements.upgrade(this.shadowRoot);
      this.$ = Object.fromEntries([...this.shadowRoot.querySelectorAll('[id]')].map((el) => [el.id, el]));
      this._curveButtons = [...this.$.curve.querySelectorAll('button')];
      this.$.graph.onTick = (now) => this._refreshExpired(now);
      this._listen();
      this._localize();
    }

    _listen() {
      const { DURATIONS, COLOR_FIELDS, maxSteps, timeValue, fromHex, temperatureBounds } = lib();
      this.$.schedule.addEventListener('change', () => this._choose(this.$.schedule.value));
      this.$.retry.addEventListener('click', () => this._load());
      this.$.title.addEventListener('change', () => this._writeCard('title', this.$.title.value));
      this.$['title-reset'].addEventListener('click', () => this._writeCard('title', undefined));
      this.$['title-blank'].addEventListener('click', () => this._writeCard('title', ''));
      for (const key of HIDE) {
        const input = this.$[`hide-${key}`];
        input.addEventListener('change', () => this._writeHide(key, input.checked));
      }
      for (const id of RANGES) this.$[id].addEventListener('input', () => {
        const value = this.$[id].valueAsNumber;
        this._edit(id, id === 'duration' ? DURATIONS[value] : value);
      });
      for (const id of ['start', 'end']) {
        const time = this.$[`${id}Time`];
        this.$[id].setAttribute('aria-labelledby', `${id}Label`);
        time.addEventListener('input', () => this._edit(id, timeValue(time.value), time));
      }
      this.$.stepsFixed.addEventListener('click', () => {
        if (this._shown) this._edit('steps', maxSteps(this._shown.duration));
      });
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
    }

    connectedCallback() {
      if (this._config) this._sync();
    }

    disconnectedCallback() {
      clearTimeout(this._checkTimer);
      ++this._checkSequence;
      this._checkKey = undefined;
    }

    setConfig(config) {
      this._config = { ...config };
      this._sync();
      this._loadIfReady();
    }

    set hass(hass) {
      const text = lib().language(hass) === 'fr' ? FR : EN;
      const id = hass?.user?.id;
      const admin = hass?.user?.is_admin;
      const connection = hass?.connection;
      const canList = typeof hass?.callWS === 'function';
      const userChanged = id !== this._userId || admin !== this._admin;
      const contextChanged = userChanged || connection !== this._connection || canList !== this._canList;
      this._hass = hass;
      this.$.form.style.colorScheme = hass?.themes?.darkMode === true ? 'dark' : hass?.themes?.darkMode === false ? 'light' : '';
      this.$.graph.timeZone = hass?.config?.time_zone;
      if (contextChanged) {
        this._userId = id;
        this._admin = admin;
        this._connection = connection;
        this._canList = canList;
        ++this._generation;
        ++this._checkSequence;
        clearTimeout(this._checkTimer);
        this._checkKey = undefined;
        this._state = undefined;
        if (userChanged) {
          this._records.clear();
          this._loaded = false;
        }
      }
      if (text !== this._text) {
        this._text = text;
        this._localize();
        this._shown = null;
        this._sync();
      } else if (contextChanged) this._sync();
      this._loadIfReady();
    }

    _localize() {
      const t = this._text;
      this.$.form.lang = t === FR ? 'fr' : 'en';
      for (const node of this.shadowRoot.querySelectorAll('[data-text]')) node.textContent = t[node.dataset.text];
      for (const button of this._curveButtons) {
        button.title = t[button.dataset.curve];
        button.setAttribute('aria-label', button.title);
      }
      this.$.graph.label = t.graph;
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
        this._loaded = true;
        this._state = 'loaded';
      } catch (error) {
        if (generation !== this._generation) return;
        if (lib().forbidden(error)) {
          this._records.clear();
          this._loaded = false;
          this._state = 'denied';
        } else this._state = this._loaded ? 'loaded' : 'failed';
      }
      this._sync();
    }

    _refreshExpired(now) {
      const end = this._record?.active_window?.end;
      if (!Number.isFinite(end) || now < end || now < (this._windowRetryAt ?? 0)) return;
      this._windowRetryAt = now + REFRESH_MS;
      this._load();
    }

    _selection() {
      if (!this._loaded) return {};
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
      const input = this.$.schedule;
      const t = this._text;
      const { require_selection, entry_id, schedule } = this._config ?? {};
      const pinned = entry_id !== undefined || schedule !== undefined;
      const placeholder = legacy ? `${t.legacy} ${record.title}` : pinned && !record
        ? `${t.current} ${schedule ?? entry_id}` : require_selection ? t.choose : t.unpinned;
      const labels = new Map();
      for (const item of this._records.values()) labels.set(item.title, (labels.get(item.title) ?? 0) + 1);
      const options = [...this._records.values()].map(({ entry_id: id, title }) => [id, labels.get(title) > 1 ? `${title} (${id})` : title]);
      selectOptions(input, [['', placeholder, true], ...options], legacy ? '' : record?.entry_id ?? '');
      input.disabled = !options.length;
      input.required = require_selection === true;
      const status = this._admin === false ? 'denied' : !this._loaded ? (this._state === 'loaded' ? null : this._state ?? 'waiting')
        : error ?? (!options.length ? 'empty' : require_selection && !record ? 'required' : null);
      this.$['schedule-status'].textContent = status ? t[status] : '';
      this.$['schedule-status'].hidden = !status;
      this.$.retry.hidden = !['failed', 'denied', 'empty'].includes(status) || this._admin !== true || !this._canList;
    }

    _sync() {
      const config = this._config ?? {};
      const selection = this._selection();
      this._syncSchedule(selection);
      this.$.title.placeholder = this._text.auto;
      setValue(this.$.title, config.title ?? '');
      this.$['title-reset'].disabled = !Object.hasOwn(config, 'title');
      this.$['title-blank'].hidden = config.title === '';
      for (const key of HIDE) this.$[`hide-${key}`].checked = Array.isArray(config.hide) && config.hide.includes(key);
      this._syncSettings(selection);
    }

    // The card's own block once there is one; until then, what the scheduler currently applies.
    _draft(record) {
      const { mapping, fromBlock, copy } = lib();
      return mapping(this._config?.settings) ? fromBlock(this._config.settings) : copy(record.settings);
    }

    _syncSettings({ record }) {
      this.$.settings.hidden = !record;
      this.$['choose-hint'].hidden = Boolean(record) || !this._loaded || !this._records.size;
      if (!record) {
        this._record = this._shown = null;
        this.$.graph.show(null);
        this._check();
        return;
      }
      const draft = this._draft(record);
      const capabilities = JSON.stringify(record.capabilities);
      // An echo of our own config-changed must not rewrite the control being typed in or dragged.
      const stale = !this._shown || this._record.entry_id !== record.entry_id
        || this._capabilities !== capabilities || !lib().sameSettings(draft, this._shown);
      this._record = record;
      this._capabilities = capabilities;
      this._shown = draft;
      if (stale) {
        this._blankTime = false;
        this._syncControls();
      }
      this._update();
    }

    _syncControls() {
      const { COLOR_FIELDS, DURATIONS, DAY, availableModes, temperatureBounds, kelvinColor, inRange, validRgb, hhmm, toHex } = lib();
      const t = this._text;
      const s = this._shown;
      const caps = this._record.capabilities;
      selectOptions(this.$.mode, availableModes(caps).map((mode) => [mode, t[mode === 'brightness' ? 'brightnessMode' : mode]]), s.mode);
      const bounds = temperatureBounds(caps);
      for (const id of COLOR_FIELDS.temperature) {
        const el = this.$[id];
        if (bounds) {
          const { min, max } = bounds;
          const colors = [0, .25, .5, .75, 1].map((step) => kelvinColor(min + (max - min) * step));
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
      this.$.enabled.checked = s.enabled === true;
      for (const id of ['start_rgb', 'end_rgb']) this.$[id].value = validRgb(s[id]) ? toHex(s[id]) : '#000000';
    }

    _edit(id, value, source) {
      if (!this._record || !this._shown || this._admin !== true) return;
      const { COLOR_FIELDS, availableModes, temperatureBounds, maxSteps, validRgb, sameSettings, toBlock, mapping, hhmm, toHex } = lib();
      const caps = this._record.capabilities;
      if (id === 'mode' && !availableModes(caps).includes(value)) return;
      // A half-typed time keeps the previous value rather than writing an unusable card.
      this._blankTime = value === null && (id === 'start' || id === 'end');
      if (this._blankTime) {
        this._update();
        return;
      }
      const s = { ...this._shown, [id]: value };
      if (id === 'duration') s.steps = Math.min(s.steps, maxSteps(value));
      if (COLOR_FIELDS.temperature.includes(id)) this.$[id].value = value;
      if (id === 'start' || id === 'end') {
        if (!source) this.$[`${id}Time`].value = hhmm(value);
        else this.$[id].value = value;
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
      // Do not take ownership of the schedule until something actually changes.
      if (!mapping(this._config.settings) && sameSettings(s, this._record.settings)) return;
      this._shown = s;
      this._emit({ ...this._config, settings: toBlock(s) });
    }

    _update() {
      const { DAY, COLOR_FIELDS, maxSteps, inRange, sameSettings, temperatureBounds, profileValidation, hhmm, mapping } = lib();
      const t = this._text;
      const s = this._shown;
      const record = this._record;
      const caps = record.capabilities;
      const bounds = temperatureBounds(caps);
      this.$.modeRow.hidden = this.$.mode.options.length === 1 && s.mode === 'brightness';
      this.$.temperature.hidden = s.mode !== 'temperature' || !bounds;
      this.$.rgb.hidden = s.mode !== 'rgb' || caps.rgb !== true;
      const stepLimit = maxSteps(s.duration);
      this.$.steps.max = stepLimit;
      this.$.steps.value = s.steps;
      this.$.steps.disabled = stepLimit === 1;
      this.$.stepsFixed.hidden = !(s.steps > stepLimit);
      this.$.stepsFixed.textContent = t.useSteps(stepLimit);
      for (const button of this._curveButtons) button.setAttribute('aria-pressed', String(button.dataset.curve === s.curve));
      for (const id of COLOR_FIELDS.temperature) {
        const fixed = bounds && bounds.min === bounds.max;
        const button = this.$[`${id}Fixed`];
        this.$[id].disabled = Boolean(fixed || !bounds);
        button.hidden = !fixed || s[id] === bounds.min;
        if (fixed) {
          button.textContent = t.useKelvin(bounds.min);
          button.setAttribute('aria-label', `${t[id]}: ${button.textContent}`);
        }
      }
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
      this.$.timeline.classList.toggle('coincident', hasTimes && s.start === s.end);
      period('periodA', hasTimes ? s.start : 0, hasTimes ? (overnight ? DAY - 1 : s.end) : 0);
      period('periodB', 0, overnight ? s.end : 0);

      // Shape errors are explained here; whether the lamps accept a color is the scheduler's call.
      const invalid = profileValidation(s);
      const direct = s.duration === 0 || s.steps === 1;
      this.$.phase.textContent = invalid ? t.badProfile : [
        direct ? t.direct : t.phase(hhmm(s.start + s.duration), hhmm(s.end - s.duration)),
        ...(overnight ? [t.midnight] : []),
      ].join(' · ');
      this.$.graph.show(s, record);

      const owned = mapping(this._config.settings);
      const pending = owned && !sameSettings(s, record.settings);
      this.$.note.textContent = owned ? t.withCard : t.viewOnly;
      this.$.unsaved.hidden = !pending;
      this._check();

      const problem = this._blankTime ? t.badTime : owned && invalid ? t[invalid] : null;
      const refused = this._result?.valid === false ? this._result : null;
      const status = problem ?? (!refused ? '' : refused.code === 'checkFailed' ? t.checkFailed : [
        t.refused, t.reasons[refused.code] ?? '', refused.message ? `(${refused.message})` : '',
      ].filter(Boolean).join(' '));
      if (this.$.status.textContent !== status) this.$.status.textContent = status;
      this.$.status.hidden = !status;
      const other = this._otherWarning(record, pending);
      if (this.$.other.textContent !== other) this.$.other.textContent = other;
      this.$.other.hidden = !other;
    }

    _otherWarning(record, pending) {
      const t = this._text;
      const { state, dashboards } = record.source ?? {};
      if (state === 'conflict') return t.sourceConflict;
      if (!pending || !Array.isArray(dashboards)) return '';
      // The default dashboard lives at /lovelace and may be reported as a null url_path.
      const current = window.location.pathname.split('/')[1];
      const others = [...new Set(dashboards)].filter((path) => (path ?? 'lovelace') !== current);
      return others.length ? t.otherDashboard(others.map((path) => path ?? t.defaultDashboard).join(', ')) : '';
    }

    // Ask the scheduler, debounced, whether it would accept the card settings before they are saved.
    _check() {
      const { mapping, profileValidation } = lib();
      const record = this._record;
      const block = this._config?.settings;
      const key = record && this.isConnected && mapping(block) && !profileValidation(this._shown)
        ? JSON.stringify([record.entry_id, block]) : null;
      if (key === this._checkKey) return;
      this._checkKey = key;
      this._result = null;
      clearTimeout(this._checkTimer);
      const sequence = ++this._checkSequence;
      if (!key) return;
      this._checkTimer = setTimeout(async () => {
        let result;
        try {
          result = await this._hass.callWS({ type: 'light_ramps/validate', entry_id: record.entry_id, settings: block });
          if (typeof result?.valid !== 'boolean') throw new Error('Invalid validation response');
        } catch {
          result = { valid: false, code: 'checkFailed' };
        }
        if (sequence !== this._checkSequence) return;
        this._result = result;
        if (this._record) this._update();
      }, CHECK_DELAY_MS);
    }

    _choose(id) {
      if (!this._config || !this._records.has(id)) return;
      if (this._config.entry_id === id && !Object.hasOwn(this._config, 'schedule')
          && !Object.hasOwn(this._config, 'require_selection')) return;
      const next = { ...this._config, entry_id: id };
      // Settings belong to the schedule they were made for.
      if (this._selection().record?.entry_id !== id) delete next.settings;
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
