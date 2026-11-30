import { Helpers, ST_Config } from './horloge-helpers.mjs';
import {
  emitSocketCompat,
  offSocketCompat,
  onSocketCompat,
} from './compat/foundry-compat.mjs';

const HORLOGE_MODULE_ID = 'bm-horloge';
const HORLOGE_BOOTSTRAP_KEY = '__BLOODMAN_HORLOGE_BOOTSTRAPPED__';
const HORLOGE_SOCKET = `module.${HORLOGE_MODULE_ID}`;
const HORLOGE_SOCKET_HANDLER_KEY = '__BLOODMAN_HORLOGE_SOCKET_HANDLER__';
const HORLOGE_MODULE_PATH = `modules/${HORLOGE_MODULE_ID}`;
const SETTING_HORLOGE_ACTIVE = 'horloge-active';
const SETTING_HORLOGE_SHOW_FOR_PLAYERS = 'horloge-show-for-players';
const SETTING_HORLOGE_REALTIME_ENABLED = 'horloge-realtime-enabled';
const SETTING_HORLOGE_COMBAT_NORMAL_SPEED = 'horloge-combat-normal-speed';
const SETTING_HORLOGE_RATIO_MINUTE = 'horloge-ratio-minute';
const SETTING_HORLOGE_RATIO_HOUR = 'horloge-ratio-hour';
const SETTING_HORLOGE_RATIO_DAY = 'horloge-ratio-day';
const SETTING_HORLOGE_SUNRISE_TIME = 'horloge-sunrise-time';
const SETTING_HORLOGE_SUNSET_TIME = 'horloge-sunset-time';
const SETTING_HORLOGE_SUN_EVENT_VISIBILITY = 'horloge-sun-event-visibility';
const HORLOGE_DEFAULT_RATIO = 1;
const HORLOGE_REALTIME_TICK_MS = 1000;
const WARNED_INVALID_RATIOS = new Set();
const HORLOGE_STYLE_ID = 'bloodman-horloge-style';
const HORLOGE_STYLE_HREF = `/${HORLOGE_MODULE_PATH}/styles/horloge.css`;
const HORLOGE_DEFAULT_SUNRISE = ST_Config.SunriseEndDefault;
const HORLOGE_DEFAULT_SUNSET = ST_Config.SunsetStartDefault;
const HORLOGE_SUN_EVENT_VISIBILITY_GM = 'gm';
const HORLOGE_SUN_EVENT_VISIBILITY_ALL = 'all';
const ApplicationV2Class = globalThis.foundry?.applications?.api?.ApplicationV2 ?? null;
const HandlebarsApplicationMixin = globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin ?? null;
const BaseFormApplication = globalThis.foundry?.appv1?.api?.FormApplication ?? globalThis.FormApplication;
const BaseHorlogeApplication = ApplicationV2Class && HandlebarsApplicationMixin
  ? HandlebarsApplicationMixin(ApplicationV2Class)
  : BaseFormApplication;
const HORLOGE_USES_APPLICATION_V2 = Boolean(ApplicationV2Class && HandlebarsApplicationMixin);

function getDialogClass() {
  return globalThis.foundry?.appv1?.api?.Dialog ?? globalThis.Dialog ?? null;
}

function createDialog(config, options = undefined) {
  // The Bloodman system builds a current window (DialogV2) in its own look; the old Dialog class
  // is only a fallback and disappears in Foundry 16.
  const bloodmanCreateDialog = globalThis.game?.bloodman?.createDialog;
  if (typeof bloodmanCreateDialog === 'function') return bloodmanCreateDialog(config, options);
  const DialogClass = getDialogClass();
  if (typeof DialogClass !== 'function') return null;
  return options === undefined ? new DialogClass(config) : new DialogClass(config, options);
}

if (globalThis[HORLOGE_BOOTSTRAP_KEY]) {
  console.warn(`[${HORLOGE_MODULE_ID}] horloge-app deja charge, bootstrap ignore.`);
} else {
  globalThis[HORLOGE_BOOTSTRAP_KEY] = true;

function normalizePositiveRatio(value, fallback = HORLOGE_DEFAULT_RATIO) {
  const ratio = Number(value);
  if (!Number.isFinite(ratio) || ratio <= 0) return fallback;
  return ratio;
}

function getDefaultRatioForSetting(settingKey) {
  if (settingKey === SETTING_HORLOGE_RATIO_HOUR) return HORLOGE_DEFAULT_RATIO * 60;
  return HORLOGE_DEFAULT_RATIO;
}

function clampMinuteOfDay(value, fallback = 0) {
  const raw = Number(value);
  if (!Number.isFinite(raw)) return fallback;
  const rounded = Math.round(raw);
  if (rounded < 0 || rounded > 1439) return fallback;
  return rounded;
}

function normalizeClockMinute(value, fallback = 0) {
  const raw = Number(value);
  if (!Number.isFinite(raw)) return fallback;
  const rounded = Math.round(raw);
  return ((rounded % 1440) + 1440) % 1440;
}

function minutesToTimeInput(minutes, fallback = '00:00') {
  const value = clampMinuteOfDay(minutes, NaN);
  if (!Number.isFinite(value)) return fallback;
  const hours = Math.floor(value / 60).toString().padStart(2, '0');
  const mins = (value % 60).toString().padStart(2, '0');
  return `${hours}:${mins}`;
}

function timeInputToMinutes(value, fallback = 0) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return fallback;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return fallback;
  return hours * 60 + minutes;
}

function getRatioMinutes() {
  return getValidatedRatio(SETTING_HORLOGE_RATIO_MINUTE, 'minute');
}

function getRatioHours() {
  return getRatioMinutes() * 60;
}

function getRatioDays() {
  return getValidatedRatio(SETTING_HORLOGE_RATIO_DAY, 'jour');
}

function getValidatedRatio(settingKey, label) {
  const raw = game.settings.get(HORLOGE_MODULE_ID, settingKey);
  const fallback = getDefaultRatioForSetting(settingKey);
  const ratio = normalizePositiveRatio(raw, NaN);
  if (Number.isFinite(ratio) && ratio > 0) {
    WARNED_INVALID_RATIOS.delete(settingKey);
    return ratio;
  }
  if (!WARNED_INVALID_RATIOS.has(settingKey)) {
    ui.notifications?.warn(`Ratio ${label} invalide. Valeur par defaut (${fallback}) appliquee.`);
    WARNED_INVALID_RATIOS.add(settingKey);
  }
  return fallback;
}

function ensureHorlogeStylesLoaded() {
  const existing = document.getElementById(HORLOGE_STYLE_ID);
  if (existing) return;

  const link = document.createElement('link');
  link.id = HORLOGE_STYLE_ID;
  link.rel = 'stylesheet';
  link.href = HORLOGE_STYLE_HREF;
  document.head.appendChild(link);
}

function refreshHorlogeAccessForCurrentUser(options = {}) {
  const moduleRef = game.modules.get(HORLOGE_MODULE_ID);
  if (!moduleRef || !game.user) return;
  const isGM = Boolean(game.user.isGM);
  const isAssistantOrHigher = isGM || Number(game.user.role) >= Number(CONST.USER_ROLES?.ASSISTANT ?? Infinity);
  const hasForcedPlayerVisibilityOption = Object.prototype.hasOwnProperty.call(options, 'showForPlayers');
  const showForPlayersEnabled = hasForcedPlayerVisibilityOption
    ? Boolean(options.showForPlayers)
    : Boolean(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_SHOW_FOR_PLAYERS));

  // Only allow the date display to show if there's a calendar provider available.
  moduleRef.dateAvailable = false;
  if (game.system.id === 'pf2e' || game.modules.get('foundryvtt-simple-calendar')?.active || game.modules.get('calendar-weather')?.active) {
    moduleRef.dateAvailable = true;
  }

  // Check and set the correct level of authorization for the current user.
  moduleRef.viewAuth = false;
  moduleRef.clockAuth = false;
  moduleRef.controlAuth = false;

  // First give view & control to Assistants and GMs.
  if (isAssistantOrHigher) {
    moduleRef.viewAuth = true;
    moduleRef.clockAuth = true;
    moduleRef.controlAuth = true;
  }

  // If the Allow Trusted Player Control setting is on, give Trusted
  // Players control privs as well.
  if (game.settings.get(HORLOGE_MODULE_ID, 'allow-trusted') && game.user.role === CONST.USER_ROLES.TRUSTED) {
    moduleRef.viewAuth = true;
    moduleRef.clockAuth = true;
    moduleRef.controlAuth = true;
  }

  // Bloodman: interrupteur maitre pour tous les non-GM.
  // Active: force l'affichage (fenetre + heure) sans elever les controles.
  // Desactive: masque l'horloge pour tous les non-GM.
  if (!isGM) {
    if (showForPlayersEnabled) {
      moduleRef.viewAuth = true;
      moduleRef.clockAuth = true;
    } else {
      moduleRef.viewAuth = false;
      moduleRef.clockAuth = false;
      moduleRef.controlAuth = false;
    }
  }
}

function getMoonPhaseUrl(phaseName) {
  const safeName = String(phaseName || 'full').trim() || 'full';
  return `url('/${HORLOGE_MODULE_PATH}/images/horloge/moon-phases/${safeName}.webp')`;
}

Hooks.on('init', () => {
  ensureHorlogeStylesLoaded();
  document.documentElement.style.setProperty('--SMLTME-phaseURL', getMoonPhaseUrl(ST_Config.MoonPhases[4]));
  Helpers.configureReleaseSpecificStuff();

  game.keybindings.register(HORLOGE_MODULE_ID, 'toggle-hotkey', {
    name: game.i18n.localize('SMLTME.Toggle_Hotkey'),
    hint: game.i18n.localize('SMLTME.Toggle_Hotkey_Hint'),
    editable: [{ key: 'KeyS', modifiers: ['SHIFT'] }],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    restricted: false,
    onDown: () => {
      HorlogeApp.toggleAppVis('toggle');
      return true;
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_ACTIVE, {
    name: "Horloge active",
    hint: "Active ou desactive l'interface Horloge Bloodman.",
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: (enabled) => {
      if (!game.ready) return;
      HorlogeApp.handleActivationChange(Boolean(enabled));
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_SHOW_FOR_PLAYERS, {
    name: "Afficher l'horloge pour tous les joueurs",
    hint: "Force l'affichage de la fenetre et de l'heure pour tous les joueurs, sans donner les controles MJ.",
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: async (enabled) => {
      if (!game.ready) return;
      if (game.user?.isGM) return;
      await HorlogeApp.handlePlayerHorlogeVisibilityToggle(Boolean(enabled));
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_REALTIME_ENABLED, {
    name: 'Horloge interne temps reel',
    hint: "Fait progresser automatiquement le temps de jeu selon le temps reel.",
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      if (!game.ready) return;
      HorlogeApp.restartRealtimeClock();
      HorlogeApp.refreshRealtimeToggle();
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_COMBAT_NORMAL_SPEED, {
    name: 'Combat: revenir au temps normal',
    hint: 'Si active, la vitesse passe a 1:1 pendant un combat en cours.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      if (!game.ready) return;
      HorlogeApp.restartRealtimeClock();
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE, {
    name: "Quand 1 minute reelle passe, il s'ecoule",
    hint: '... minute(s) dans le jeu.',
    scope: 'world',
    config: true,
    type: Number,
    default: HORLOGE_DEFAULT_RATIO,
    onChange: async () => {
      if (!game.ready) return;
      if (HorlogeApp._syncingRatioSettings) return;
      await HorlogeApp.ensureValidRatioSetting(SETTING_HORLOGE_RATIO_MINUTE, 'minute');
      await HorlogeApp.syncRatioSettingsFrom(SETTING_HORLOGE_RATIO_MINUTE);
      HorlogeApp.restartRealtimeClock();
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_HOUR, {
    name: 'Ratio heure interne',
    hint: 'Calcule automatiquement a partir du ratio minute.',
    scope: 'world',
    config: false,
    type: Number,
    default: HORLOGE_DEFAULT_RATIO * 60,
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_DAY, {
    name: 'Ratio jour (derive de la minute)',
    hint: 'Interne, calcule automatiquement.',
    scope: 'world',
    config: false,
    type: Number,
    default: HORLOGE_DEFAULT_RATIO,
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUNRISE_TIME, {
    name: 'Heure lever du soleil',
    hint: 'Heure du lever du soleil (format HH:MM visible dans les parametres).',
    scope: 'world',
    config: true,
    type: Number,
    default: HORLOGE_DEFAULT_SUNRISE,
    onChange: async () => {
      if (!game.ready) return;
      await HorlogeApp.ensureValidSunTimeSetting(SETTING_HORLOGE_SUNRISE_TIME, 'lever du soleil', HORLOGE_DEFAULT_SUNRISE);
      HorlogeApp.refreshSunPhaseBaseline();
      HorlogeApp.timeTransition(Helpers.getWorldTimeAsDayTime());
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUNSET_TIME, {
    name: 'Heure coucher du soleil',
    hint: 'Heure du coucher du soleil (format HH:MM visible dans les parametres).',
    scope: 'world',
    config: true,
    type: Number,
    default: HORLOGE_DEFAULT_SUNSET,
    onChange: async () => {
      if (!game.ready) return;
      await HorlogeApp.ensureValidSunTimeSetting(SETTING_HORLOGE_SUNSET_TIME, 'coucher du soleil', HORLOGE_DEFAULT_SUNSET);
      HorlogeApp.refreshSunPhaseBaseline();
      HorlogeApp.timeTransition(Helpers.getWorldTimeAsDayTime());
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUN_EVENT_VISIBILITY, {
    name: 'Afficher lever/coucher du soleil',
    hint: "Choisit qui voit le pop-up d'evenement solaire.",
    scope: 'world',
    config: true,
    type: String,
    choices: {
      [HORLOGE_SUN_EVENT_VISIBILITY_GM]: 'GM',
      [HORLOGE_SUN_EVENT_VISIBILITY_ALL]: 'GM et joueurs',
    },
    default: HORLOGE_SUN_EVENT_VISIBILITY_GM,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'current-date', {
    name: 'Current Date',
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  game.settings.register(HORLOGE_MODULE_ID, 'position', {
    name: 'Position',
    scope: 'client',
    config: false,
    type: Object,
    default: { top: 446, left: 15 },
  });

  game.settings.register(HORLOGE_MODULE_ID, 'pinned', {
    name: 'Pinned',
    scope: 'client',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'visible', {
    name: 'Visible',
    scope: 'client',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'date-showing', {
    name: 'Date Showing',
    scope: 'client',
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'time-format', {
    name: game.i18n.localize('SMLTME.Time_Format'),
    scope: 'world',
    config: false,
    type: Number,
    choices: {
      24: game.i18n.localize('SMLTME.24hr'),
    },
    default: 24,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'show-seconds', {
    name: game.i18n.localize('SMLTME.Show_Seconds'),
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
  });

  // If there is one or more available source of calendar information,
  // add them to the list of providers to choose from in Settings.
  const calendarProviders = Helpers.getCalendarProviders();
  const calendarAvailable = Object.keys(calendarProviders).length > 0 ? true : false;
  const defaultCalendarProvider = Object.keys(calendarProviders)[0] ?? 'sc';

  game.settings.register(HORLOGE_MODULE_ID, 'date-format', {
    name: game.i18n.localize('SMLTME.Date_Format'),
    scope: 'world',
    config: false,
    type: Number,
    // These strings are replaced dynamically later.
    choices: {
      0: '0',
      1: '1',
      2: '2',
      3: '3',
      4: '4',
      5: '5',
      6: '6',
      7: '7',
      8: '8',
      9: '9',
      10: '10',
      11: '11',
    },
    default: 0,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'calendar-provider', {
    name: game.i18n.localize('SMLTME.Calendar_Provider'),
    hint: game.i18n.localize('SMLTME.Calendar_Provider_Hint'),
    scope: 'world',
    config: false,
    type: String,
    choices: calendarProviders,
    default: defaultCalendarProvider,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'small-step', {
    name: game.i18n.localize('SMLTME.Small_Step'),
    hint: game.i18n.localize('SMLTME.Small_Step_Hint'),
    scope: 'world',
    config: false,
    requiresReload: true,
    type: Number,
    choices: {
      1: '1',
      5: '5',
      10: '10',
      15: '15',
      20: '20',
      30: '30',
    },
    default: 1,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'large-step', {
    name: game.i18n.localize('SMLTME.Large_Step'),
    hint: game.i18n.localize('SMLTME.Large_Step_Hint'),
    scope: 'world',
    config: false,
    requiresReload: true,
    type: Number,
    choices: {
      20: '20',
      30: '30',
      60: '60',
      240: '120',
      360: '360',
    },
    default: 10,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'opacity', {
    name: game.i18n.localize('SMLTME.Resting_Opacity'),
    hint: game.i18n.localize('SMLTME.Resting_Opacity_Hint'),
    scope: 'client',
    config: false,
    type: Number,
    range: {
      min: 0,
      max: 1,
      step: 0.1,
    },
    default: 0.8,
    // Realtime preview of the opacity setting.
    onChange: (value) => {
      document.documentElement.style.setProperty('--SMLTME-opacity', value);
    },
  });

  game.settings.register(HORLOGE_MODULE_ID, 'max-darkness', {
    scope: 'world',
    config: false,
    type: Number,
    default: ST_Config.MaxDarknessDefault,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'min-darkness', {
    scope: 'world',
    config: false,
    type: Number,
    default: ST_Config.MinDarknessDefault,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'sunrise-start', {
    scope: 'world',
    config: false,
    type: Number,
    default: ST_Config.SunriseStartDefault,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'sunrise-end', {
    scope: 'world',
    config: false,
    type: Number,
    default: ST_Config.SunriseEndDefault,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'sunset-start', {
    scope: 'world',
    config: false,
    type: Number,
    default: ST_Config.SunsetStartDefault,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'sunset-end', {
    name: game.i18n.localize('SMLTME.Darkness_Config'),
    hint: game.i18n.localize('SMLTME.Darkness_Config_Hint'),
    scope: 'world',
    config: false,
    type: Number,
    default: ST_Config.SunsetEndDefault,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'sun-sync', {
    name: game.i18n.localize('SMLTME.Sun_Sync'),
    hint: game.i18n.localize('SMLTME.Sun_Sync_Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'darkness-default', {
    name: game.i18n.localize('SMLTME.Darkness_Default'),
    hint: game.i18n.localize('SMLTME.Darkness_Default_Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'moon-darkness', {
    name: game.i18n.localize('SMLTME.Moon_Darkness'),
    hint: game.i18n.localize('SMLTME.Moon_Darkness_Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'moon-tint', {
    name: game.i18n.localize('SMLTME.Moon_Tint'),
    hint: game.i18n.localize('SMLTME.Moon_Tint_Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'phase-impact', {
    name: game.i18n.localize('SMLTME.Phase_Impact'),
    hint: game.i18n.localize('SMLTME.Phase_Impact_Hint'),
    scope: 'world',
    config: false,
    type: Number,
    range: {
      min: 0,
      max: 1,
      step: 0.1,
    },
    default: 0.4,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'allow-trusted', {
    name: game.i18n.localize('SMLTME.Allow_Trusted'),
    hint: game.i18n.localize('SMLTME.Allow_Trusted_Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings.register(HORLOGE_MODULE_ID, 'moon-phase', {
    name: 'Moon Phase',
    scope: 'world',
    config: false,
    type: Number,
    // Default is full moon.
    default: 4,
  });
});

Hooks.on('setup', () => {
  refreshHorlogeAccessForCurrentUser();
});

Hooks.on('canvasInit', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
});

// Set the initial state for newly rendered scenes.
Hooks.on('canvasReady', async () => {
  refreshHorlogeAccessForCurrentUser();
  if (!HorlogeApp.isHorlogeActive()) {
    HorlogeApp.stopRealtimeClock();
    if (HorlogeApp._isOpen) {
      game.modules.get(HORLOGE_MODULE_ID)?.myApp?.close?.({ smallTime: true });
    }
    return;
  }

  if (game.modules.get(HORLOGE_MODULE_ID).viewAuth) {
    await HorlogeApp.toggleAppVis('initial');
    if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
      HorlogeApp.pinApp();
    }
  } else if (HorlogeApp._isOpen && !game.modules.get(HORLOGE_MODULE_ID).controlAuth) {
    // If the Horloge app was visible, but we're now in a scene where
    // the player doesn't have permission to view it, close the app.
    game.modules.get(HORLOGE_MODULE_ID).myApp.close({ smallTime: true });
  }
  // Collapse the display if the user isn't allowed to see the clock.
  if (!game.modules.get(HORLOGE_MODULE_ID).clockAuth) {
    game.settings.set(HORLOGE_MODULE_ID, 'date-showing', false);
    document.documentElement.style.setProperty('--SMLTME-display-vis', 'none');
  } else {
    document.documentElement.style.setProperty('--SMLTME-display-vis', 'flex');
  }
  // Render at opacity per user prefs.
  const userOpacity = game.settings.get(HORLOGE_MODULE_ID, 'opacity');
  document.documentElement.style.setProperty('--SMLTME-opacity', userOpacity);

  if (game.modules.get(HORLOGE_MODULE_ID).controlAuth) {
    HorlogeApp.timeTransition(Helpers.getWorldTimeAsDayTime());
  }
});

Hooks.on('ready', async () => {
  ensureHorlogeStylesLoaded();
  const previousSocketHandler = globalThis[HORLOGE_SOCKET_HANDLER_KEY];
  if (typeof previousSocketHandler === 'function') {
    offSocketCompat(HORLOGE_SOCKET, previousSocketHandler);
  }

  // Send incoming socket emissions through the async function.
  const doSocket = async (data) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'changeTime') {
      if (game.user.isGM) {
        await Helpers.setWorldTime(data.payload);
      }
      Helpers.handleTimeChange(data.payload);
    }
    if (data.type === 'changeSetting') {
      // Only the moon phase may be changed this way: any other request is ignored, so a
      // client cannot make the GM write an arbitrary Foundry setting.
      if (!game.user.isGM) return;
      const { scope, key, value } = data.payload || {};
      const phaseCount = ST_Config.MoonPhases?.length || 0;
      const phase = Number(value);
      if (scope !== HORLOGE_MODULE_ID || key !== 'moon-phase') return;
      if (!Number.isInteger(phase) || phase < 0 || phase >= phaseCount) return;
      await game.settings.set(HORLOGE_MODULE_ID, 'moon-phase', phase);
    }
    if (data.type === 'handleRealtime') {
      Helpers.handleRealtimeState();
      HorlogeApp.restartRealtimeClock();
    }
  };

  const socketBound = onSocketCompat(HORLOGE_SOCKET, doSocket);
  if (socketBound) {
    globalThis[HORLOGE_SOCKET_HANDLER_KEY] = doSocket;
  } else {
    console.warn(`[${HORLOGE_MODULE_ID}] echec binding socket`, { socket: HORLOGE_SOCKET });
  }
  Helpers.setCalendarFallback();

  await HorlogeApp.ensureValidRatioSetting(SETTING_HORLOGE_RATIO_MINUTE, 'minute');
  await HorlogeApp.ensureValidRatioSetting(SETTING_HORLOGE_RATIO_HOUR, 'heure');
  await HorlogeApp.syncRatioSettingsFrom(SETTING_HORLOGE_RATIO_MINUTE);
  await HorlogeApp.ensureValidSunTimeSetting(SETTING_HORLOGE_SUNRISE_TIME, 'lever du soleil', HORLOGE_DEFAULT_SUNRISE);
  await HorlogeApp.ensureValidSunTimeSetting(SETTING_HORLOGE_SUNSET_TIME, 'coucher du soleil', HORLOGE_DEFAULT_SUNSET);
  await HorlogeApp.ensureValidSunEventVisibility();
  HorlogeApp.refreshSunPhaseBaseline();
  if (game.user?.isGM && game.settings.get(HORLOGE_MODULE_ID, 'time-format') !== 24) {
    await game.settings.set(HORLOGE_MODULE_ID, 'time-format', 24);
  }
  HorlogeApp.restartRealtimeClock();
  if (game.modules.get(HORLOGE_MODULE_ID)?.viewAuth) {
    await HorlogeApp.toggleAppVis('initial');
    if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
      HorlogeApp.pinApp();
    }
  }
  await HorlogeApp.closeDuplicateInstances();
  HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID)?.myApp?.getHorlogeElement?.()?.[0]);
  HorlogeApp.queueEnsureVisibleOnScreen();
});

// Wait for the app to be rendered, then adjust the CSS to
// account for the date display, if showing.
Hooks.on('renderHorlogeApp', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID)?.myApp?.getHorlogeElement?.()?.[0]);
  // Disable controls for non-GMs.
  if (!game.modules.get(HORLOGE_MODULE_ID).controlAuth) {
    document.documentElement.style.setProperty('--SMLTME-pointer-events', 'none');
    $('#decrease-large').addClass('hide-for-players');
    $('#decrease-small').addClass('hide-for-players');
    $('#increase-large').addClass('hide-for-players');
    $('#increase-small').addClass('hide-for-players');
  }
  // Also manage the height of the app window to match the contents.
  if (!game.modules.get(HORLOGE_MODULE_ID).clockAuth) {
    $('#timeDisplay').addClass('hide-for-players');
    $('#horloge-app').css({ height: '35px' });
  } else {
    $('#timeDisplay').removeClass('hide-for-players');
    $('#horloge-app').css({ height: '58px' });
  }
  if (game.settings.get(HORLOGE_MODULE_ID, 'date-showing') && game.modules.get(HORLOGE_MODULE_ID).dateAvailable) {
    $('#horloge-app').addClass('show-date');
    $('#horloge-app').css({ height: '79px' });
  }
  Helpers.handleTimeChange(Helpers.getWorldTimeAsDayTime());
});

Hooks.on('renderSettingsConfig', (obj) => {
  const root = $(obj.element || '#client-settings');
  const settingKeys = [
    SETTING_HORLOGE_ACTIVE,
    SETTING_HORLOGE_SHOW_FOR_PLAYERS,
    SETTING_HORLOGE_REALTIME_ENABLED,
    SETTING_HORLOGE_COMBAT_NORMAL_SPEED,
    SETTING_HORLOGE_RATIO_MINUTE,
    SETTING_HORLOGE_SUNRISE_TIME,
    SETTING_HORLOGE_SUNSET_TIME,
    SETTING_HORLOGE_SUN_EVENT_VISIBILITY,
    'show-seconds',
  ];

  const rows = settingKeys
    .map((key) => root.find(`[name="${HORLOGE_MODULE_ID}.${key}"]`).closest('.form-group'))
    .filter((row) => row.length > 0);

  if (!rows.length) return;

  const uniqueRows = [];
  const seen = new Set();
  for (const row of rows) {
    const el = row[0];
    if (!el || seen.has(el)) continue;
    seen.add(el);
    uniqueRows.push(row);
  }
  if (!uniqueRows.length) return;

  const settingsList = uniqueRows[0].parent();
  for (const row of uniqueRows) {
    settingsList.append(row);
  }

  root.find('#horloge-settings-divider').remove();
  root.find('#horloge-ratio-summary-note').remove();
  root.find('#horloge-sun-summary-note').remove();
  const header = $(`
    <div id="horloge-settings-divider" class="horloge-settings-divider notes">
      <strong>Horloge Bloodman</strong>
      <div>Parametres horloge places en fin de liste. Clic droit sur l'horloge en jeu pour ouvrir la fenetre rapide.</div>
      <hr>
    </div>
  `);
  uniqueRows[0].before(header);

  const minuteRow = root.find(`[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_RATIO_MINUTE}"]`).closest('.form-group');
  const combatRow = root.find(`[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_COMBAT_NORMAL_SPEED}"]`).closest('.form-group');
  const sunriseRow = root.find(`[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_SUNRISE_TIME}"]`).closest('.form-group');
  const sunsetRow = root.find(`[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_SUNSET_TIME}"]`).closest('.form-group');
  const visibilityRow = root.find(`[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_SUN_EVENT_VISIBILITY}"]`).closest('.form-group');

  if (combatRow.length) {
    combatRow.find('label').text('En combat, revenir au temps normal (1:1)');
    combatRow.find('.hint').text("Quand un combat est en cours, le temps reel = temps de jeu.");
  }

  let minuteInput = null;
  let summaryNote = null;
  let sunSummaryNote = null;
  let sunrisePreview = HorlogeApp.getSunriseMinute();
  let sunsetPreview = HorlogeApp.getSunsetMinute();

  const refreshSummaryNotes = () => {
    if (summaryNote?.length && minuteInput?.length) {
      const minuteValue = normalizePositiveRatio(minuteInput.val(), HORLOGE_DEFAULT_RATIO);
      summaryNote.text(HorlogeApp.getRealtimeSummary(minuteValue));
    }
    if (sunSummaryNote?.length) {
      sunSummaryNote.text(`Cycle solaire: lever ${minutesToTimeInput(sunrisePreview)} | coucher ${minutesToTimeInput(sunsetPreview)}.`);
    }
  };

  if (minuteRow.length) {
    minuteRow.addClass('horloge-ratio-inline');
    minuteRow.find('label').text("Quand 1 minute reelle passe, il s'ecoule");

    minuteInput = minuteRow.find(`input[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_RATIO_MINUTE}"]`);
    const minuteFields = minuteRow.find('.form-fields');
    minuteRow.find('.hint, .notes').remove();
    minuteFields.find('.horloge-ratio-suffix').remove();
    minuteFields.append('<span class="horloge-ratio-suffix">minute(s) dans le jeu.</span>');

    minuteRow.after('<p id="horloge-ratio-summary-note" class="notes"></p>');
    minuteRow.after('<p id="horloge-sun-summary-note" class="notes"></p>');
    summaryNote = root.find('#horloge-ratio-summary-note');
    sunSummaryNote = root.find('#horloge-sun-summary-note');

    minuteInput.off('input.horloge-link change.horloge-link');
    minuteInput.on('input.horloge-link change.horloge-link', refreshSummaryNotes);
    refreshSummaryNotes();
  }

  const wireSunTimeRow = (row, settingKey, label, fallback, onPreviewChange) => {
    if (!row.length) return;

    row.addClass('horloge-ratio-inline horloge-time-setting-row');
    row.find('label').text(label);
    row.find('.hint').text('Format HH:MM (24h).');

    const hiddenInput = row.find(`input[name="${HORLOGE_MODULE_ID}.${settingKey}"]`);
    if (!hiddenInput.length) return;

    const fields = row.find('.form-fields');
    const storedMinute = clampMinuteOfDay(hiddenInput.val(), fallback);
    hiddenInput.attr('type', 'hidden').addClass('horloge-setting-hidden');

    fields.find('.horloge-time-setting-input, .horloge-time-preview').remove();
    const timeInputHtml = `<input type="time" class="horloge-time-setting-input" value="${minutesToTimeInput(storedMinute, minutesToTimeInput(fallback))}">`;
    const previewHtml = `<span class="horloge-time-preview">${minutesToTimeInput(storedMinute)}</span>`;
    fields.append(timeInputHtml);
    fields.append(previewHtml);

    const timeInput = fields.find('.horloge-time-setting-input');
    const preview = fields.find('.horloge-time-preview');
    const syncTime = () => {
      const minuteValue = timeInputToMinutes(timeInput.val(), NaN);
      if (!Number.isFinite(minuteValue)) {
        row.addClass('horloge-setting-invalid');
        return;
      }
      row.removeClass('horloge-setting-invalid');
      hiddenInput.val(`${minuteValue}`);
      preview.text(minutesToTimeInput(minuteValue));
      if (typeof onPreviewChange === 'function') {
        onPreviewChange(minuteValue);
      }
    };

    timeInput.off('input.horloge-time change.horloge-time');
    timeInput.on('input.horloge-time change.horloge-time', syncTime);
    syncTime();
  };

  wireSunTimeRow(
    sunriseRow,
    SETTING_HORLOGE_SUNRISE_TIME,
    'Lever du soleil',
    HORLOGE_DEFAULT_SUNRISE,
    (value) => {
      sunrisePreview = value;
      refreshSummaryNotes();
    }
  );
  wireSunTimeRow(
    sunsetRow,
    SETTING_HORLOGE_SUNSET_TIME,
    'Coucher du soleil',
    HORLOGE_DEFAULT_SUNSET,
    (value) => {
      sunsetPreview = value;
      refreshSummaryNotes();
    }
  );

  if (visibilityRow.length) {
    visibilityRow.addClass('horloge-visibility-setting-row');
    visibilityRow.find('label').text('Afficher le lever/coucher du soleil');
    visibilityRow.find('.hint').text("Choix de diffusion du pop-up: GM uniquement, ou GM et joueurs.");

    const visibilitySelect = visibilityRow.find(`select[name="${HORLOGE_MODULE_ID}.${SETTING_HORLOGE_SUN_EVENT_VISIBILITY}"]`);
    const fields = visibilityRow.find('.form-fields');
    if (visibilitySelect.length && fields.length) {
      visibilitySelect.addClass('horloge-setting-hidden');
      fields.find('.horloge-visibility-choice').remove();

      const choiceHtml = `
        <div class="horloge-visibility-choice">
          <label><input type="checkbox" class="horloge-visibility-gm"> GM</label>
          <label><input type="checkbox" class="horloge-visibility-all"> GM et joueurs</label>
        </div>`;
      fields.append(choiceHtml);

      const gmCheckbox = fields.find('.horloge-visibility-gm');
      const allCheckbox = fields.find('.horloge-visibility-all');

      const setMode = (mode) => {
        const resolvedMode = mode === HORLOGE_SUN_EVENT_VISIBILITY_ALL
          ? HORLOGE_SUN_EVENT_VISIBILITY_ALL
          : HORLOGE_SUN_EVENT_VISIBILITY_GM;
        gmCheckbox.prop('checked', resolvedMode === HORLOGE_SUN_EVENT_VISIBILITY_GM);
        allCheckbox.prop('checked', resolvedMode === HORLOGE_SUN_EVENT_VISIBILITY_ALL);
        visibilitySelect.val(resolvedMode);
      };

      setMode(visibilitySelect.val());

      gmCheckbox.off('change.horloge-visibility').on('change.horloge-visibility', function () {
        if (this.checked) {
          setMode(HORLOGE_SUN_EVENT_VISIBILITY_GM);
          return;
        }
        if (!allCheckbox.is(':checked')) {
          setMode(HORLOGE_SUN_EVENT_VISIBILITY_GM);
        }
      });

      allCheckbox.off('change.horloge-visibility').on('change.horloge-visibility', function () {
        if (this.checked) {
          setMode(HORLOGE_SUN_EVENT_VISIBILITY_ALL);
          return;
        }
        if (!gmCheckbox.is(':checked')) {
          setMode(HORLOGE_SUN_EVENT_VISIBILITY_GM);
        }
      });
    }
  }

  root.find(`input[name="${HORLOGE_MODULE_ID}.show-seconds"]`)
    .off('change.horloge')
    .on('change.horloge', function () {
      if (this.checked) {
        $('#secondsSpan').css('display', 'inline');
      } else {
        $('#secondsSpan').css('display', 'none');
      }
    });

  refreshSummaryNotes();
  obj.setPosition();
});

// Undo the opacity preview settings.
Hooks.on('closeSettingsConfig', () => {
  $('#horloge-app').css({
    opacity: '',
    'transition-delay': '',
    transition: '',
  });
});

// Add a toggle button inside the Journal Notes tool layer.
Hooks.on('getSceneControlButtons', (controls) => {
  if (!HorlogeApp.isHorlogeActive()) return;
  if (game.modules.get(HORLOGE_MODULE_ID).viewAuth) {
    controls.notes.tools.horloge = {
      name: 'horloge',
      title: 'Toggle Horloge',
      icon: 'fas fa-adjust',
      onChange: (event, active) => {
        HorlogeApp.toggleAppVis('toggle');
      },
      button: true,
    };
  }
});

// Listen for changes to the worldTime from elsewhere.
Hooks.on('updateWorldTime', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  Helpers.handleTimeChange(Helpers.getWorldTimeAsDayTime());
});

// Handle toggling of time separator flash when game is paused/unpaused.
Hooks.on('pauseGame', () => {
  Helpers.handleRealtimeState();
  HorlogeApp.restartRealtimeClock();
});

// Listen for changes to the realtime clock state.
Hooks.on('simple-calendar-clock-start-stop', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  HorlogeApp.emitSocket('handleRealtime');
  HorlogeApp.restartRealtimeClock();
});

Hooks.on('simple-calendar-date-time-change', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  Helpers.handleTimeChange(Helpers.getWorldTimeAsDayTime());
});

// Re-evaluate effective realtime ratio when combat state changes.
Hooks.on('createCombat', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  HorlogeApp.restartRealtimeClock();
});
Hooks.on('updateCombat', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  HorlogeApp.restartRealtimeClock();
});
Hooks.on('deleteCombat', () => {
  if (!HorlogeApp.isHorlogeActive()) return;
  HorlogeApp.restartRealtimeClock();
});

class HorlogeApp extends (BaseHorlogeApplication ?? class {}) {
  static _isOpen = false;
  static _realtimeIntervalId = null;
  static _realtimeLastTickMs = 0;
  static _realtimeRemainderSeconds = 0;
  static _realtimeAdvancePending = false;
  static _realtimeRestartQueued = false;
  static _syncingRatioSettings = false;
  static _lastDaylightState = null;
  static _sunTransitionDialog = null;
  static _simpleCalendarDateTimeHookId = null;

  static getOpenInstances() {
    const instances = Object.values(ui.windows || {}).filter((app) => app?.options?.id === 'horloge-app');
    const moduleApp = game.modules.get(HORLOGE_MODULE_ID)?.myApp;
    if (moduleApp && !instances.includes(moduleApp)) instances.push(moduleApp);
    return instances;
  }

  static getHorlogeDomElements() {
    const candidates = [
      ...document.querySelectorAll('#horloge-app, .horloge-app-window'),
      ...Array.from(document.querySelectorAll('#timeSlider, #displayContainer, #dragHandle'))
        .map((element) => element.closest('#horloge-app, .horloge-app-window, .window-app, .application') ?? element.closest('form') ?? element),
    ];
    return candidates.filter((element, index, collection) => (
      element instanceof HTMLElement && collection.indexOf(element) === index
    ));
  }

  static cleanupDuplicateDomElements(keepElement = null) {
    const keep = keepElement instanceof HTMLElement ? keepElement : keepElement?.[0];
    const elements = HorlogeApp.getHorlogeDomElements();
    if (elements.length <= 1) {
      if (keep && elements.includes(keep)) keep.classList.add('horloge-active-instance');
      return;
    }
    const keeper = keep && elements.includes(keep) ? keep : elements[elements.length - 1];
    for (const element of elements) element.classList.remove('horloge-active-instance');
    keeper.classList.add('horloge-active-instance');
    for (const element of elements) {
      if (element === keeper) continue;
      if (element.contains(keeper)) continue;
      if (keeper.contains(element)) continue;
      element.remove();
    }
  }

  static async closeDuplicateInstances() {
    const instances = HorlogeApp.getOpenInstances();
    if (instances.length <= 1) {
      HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID)?.myApp?.getHorlogeElement?.()?.[0]);
      return;
    }
    const keep = game.modules.get(HORLOGE_MODULE_ID)?.myApp && instances.includes(game.modules.get(HORLOGE_MODULE_ID).myApp)
      ? game.modules.get(HORLOGE_MODULE_ID).myApp
      : instances[instances.length - 1];

    for (const app of instances) {
      if (app === keep) continue;
      await app.close();
    }
    game.modules.get(HORLOGE_MODULE_ID).myApp = keep;
    HorlogeApp._isOpen = true;
  }

  static syncExistingInstance() {
    const existing = HorlogeApp.getOpenInstances();
    if (existing.length === 0) return false;
    game.modules.get(HORLOGE_MODULE_ID).myApp = existing[existing.length - 1];
    HorlogeApp._isOpen = true;
    return true;
  }

  static isHorlogeActive() {
    return Boolean(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_ACTIVE));
  }

  static isRealtimeEnabled() {
    return Boolean(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_REALTIME_ENABLED));
  }

  static refreshRealtimeToggle(toggle = $('#realtime-toggle')) {
    if (!toggle?.length) return;
    const running = HorlogeApp.isRealtimeEnabled();
    toggle
      .toggleClass('fa-pause', running)
      .toggleClass('fa-play', !running)
      .toggleClass('is-paused', !running)
      .attr('data-tooltip', running ? "Mettre l'horloge en pause" : "Relancer l'horloge")
      .toggle(Boolean(game.user?.isGM));
  }

  static isRealtimeAuthority() {
    if (!game.user?.isGM) return false;
    const activeGM = game.users?.activeGM;
    if (!activeGM) return true;
    return activeGM.id === game.user.id;
  }

  static hasExternalRealtimeClock() {
    if (!game.modules.get('foundryvtt-simple-calendar')?.active) return false;
    try {
      return Boolean(SimpleCalendar?.api?.clockStatus?.()?.started);
    } catch (_error) {
      return false;
    }
  }

  static getRealtimeRatios() {
    const minuteRatio = getRatioMinutes();
    const hourRatio = HorlogeApp.minuteRatioToHourlyMinutes(minuteRatio);
    const dayRatio = getRatioDays();
    return {
      minute: minuteRatio,
      hour: hourRatio,
      day: dayRatio,
    };
  }

  static minuteRatioToHourlyMinutes(sourceValue = null) {
    const minuteRatio = normalizePositiveRatio(sourceValue, HORLOGE_DEFAULT_RATIO);
    return minuteRatio * 60;
  }

  static hourlyMinutesToMinuteRatio(sourceValue = null) {
    const hourlyMinutes = normalizePositiveRatio(sourceValue, HORLOGE_DEFAULT_RATIO * 60);
    return hourlyMinutes / 60;
  }

  static formatRatioValue(sourceValue) {
    const ratio = normalizePositiveRatio(sourceValue, HORLOGE_DEFAULT_RATIO);
    const rounded = Math.round(ratio * 1000) / 1000;
    return `${rounded}`;
  }

  static isCombatNormalSpeedEnabled() {
    return Boolean(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_COMBAT_NORMAL_SPEED));
  }

  static isCombatModeActive() {
    const combats = game.combats?.contents ?? [];
    return combats.some((combat) => {
      if (!combat) return false;
      if (combat.started === true) return true;
      const round = Number(combat.round ?? 0);
      if (Number.isFinite(round) && round > 0) return true;
      const turn = Number(combat.turn ?? -1);
      return Number.isFinite(turn) && turn >= 0;
    });
  }

  static getSunriseMinute() {
    return clampMinuteOfDay(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUNRISE_TIME), HORLOGE_DEFAULT_SUNRISE);
  }

  static getSunsetMinute() {
    return clampMinuteOfDay(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUNSET_TIME), HORLOGE_DEFAULT_SUNSET);
  }

  static isDaytimeMinute(timeNow, sunriseMinute = HorlogeApp.getSunriseMinute(), sunsetMinute = HorlogeApp.getSunsetMinute()) {
    const t = normalizeClockMinute(timeNow, Helpers.getWorldTimeAsDayTime());
    const sunrise = clampMinuteOfDay(sunriseMinute, HORLOGE_DEFAULT_SUNRISE);
    const sunset = clampMinuteOfDay(sunsetMinute, HORLOGE_DEFAULT_SUNSET);
    if (sunrise === sunset) return false;
    if (sunrise < sunset) {
      return t >= sunrise && t < sunset;
    }
    // Handles edge cases where sunrise is set after sunset.
    return t >= sunrise || t < sunset;
  }

  static refreshSunPhaseBaseline(timeNow = Helpers.getWorldTimeAsDayTime()) {
    HorlogeApp._lastDaylightState = HorlogeApp.isDaytimeMinute(timeNow);
  }

  static getSunEventVisibility() {
    const raw = String(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUN_EVENT_VISIBILITY) ?? '');
    return raw === HORLOGE_SUN_EVENT_VISIBILITY_ALL
      ? HORLOGE_SUN_EVENT_VISIBILITY_ALL
      : HORLOGE_SUN_EVENT_VISIBILITY_GM;
  }

  static async ensureValidSunEventVisibility() {
    const current = HorlogeApp.getSunEventVisibility();
    const raw = String(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUN_EVENT_VISIBILITY) ?? '');
    if (raw === current) return true;
    if (game.user?.isGM) {
      await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUN_EVENT_VISIBILITY, current);
      ui.notifications?.warn('Visibilite lever/coucher invalide. Reinitialisee sur GM.');
    }
    return false;
  }

  static maybeNotifySunTransition(isDayNow, sunriseMinute, sunsetMinute) {
    const visibility = HorlogeApp.getSunEventVisibility();
    if (visibility === HORLOGE_SUN_EVENT_VISIBILITY_GM && !game.user?.isGM) return;

    if (HorlogeApp._lastDaylightState === null) {
      HorlogeApp._lastDaylightState = isDayNow;
      return;
    }
    if (HorlogeApp._lastDaylightState === isDayNow) return;

    HorlogeApp._lastDaylightState = isDayNow;
    const when = isDayNow ? minutesToTimeInput(sunriseMinute) : minutesToTimeInput(sunsetMinute);
    HorlogeApp.showSunTransitionPopup(isDayNow, when);
  }

  static showSunTransitionPopup(isDayNow, when) {
    const title = isDayNow ? 'Lever du soleil' : 'Coucher du soleil';
    const subtitle = isDayNow
      ? "L'aube se leve sur le monde."
      : 'La nuit commence.';
    const imagePath = isDayNow
      ? `/${HORLOGE_MODULE_PATH}/images/horloge/sun.webp`
      : `/${HORLOGE_MODULE_PATH}/images/horloge/moon-phases/full.webp`;
    const flavorClass = isDayNow ? 'is-sunrise' : 'is-sunset';

    const content = `
      <section class="horloge-sun-event ${flavorClass}">
        <div class="horloge-sun-event-image-wrap">
          <img src="${imagePath}" alt="${title}" class="horloge-sun-event-image">
        </div>
        <div class="horloge-sun-event-text">
          <h2>${title}</h2>
          <p class="horloge-sun-event-subtitle">${subtitle}</p>
          <p class="horloge-sun-event-time">Heure de reference: <strong>${when}</strong></p>
        </div>
      </section>`;

    if (HorlogeApp._sunTransitionDialog?.rendered) {
      HorlogeApp._sunTransitionDialog.close();
    }

    let dialog;
    dialog = createDialog(
      {
        title: `Horloge Bloodman - ${title}`,
        content,
        buttons: {
          close: {
            icon: '<i class="fas fa-times"></i>',
            label: 'Fermer',
          },
        },
        default: 'close',
        render: (html) => {
          const app = html.closest('.app, .application');
          app.addClass('horloge-sun-event-dialog');
        },
        close: () => {
          if (HorlogeApp._sunTransitionDialog === dialog) {
            HorlogeApp._sunTransitionDialog = null;
          }
        },
      },
      {
        width: 560,
        classes: ['horloge-sun-event-dialog'],
        resizable: false,
      }
    );

    if (!dialog) return;
    HorlogeApp._sunTransitionDialog = dialog;
    dialog.render(true);

    window.setTimeout(() => {
      if (HorlogeApp._sunTransitionDialog !== dialog) return;
      dialog.close();
    }, 10000);
  }

  static getSunCycleSummary() {
    const sunrise = HorlogeApp.getSunriseMinute();
    const sunset = HorlogeApp.getSunsetMinute();
    return `Cycle solaire: lever ${minutesToTimeInput(sunrise)} | coucher ${minutesToTimeInput(sunset)}.`;
  }

  static async ensureValidSunTimeSetting(settingKey, label, fallback) {
    const raw = game.settings.get(HORLOGE_MODULE_ID, settingKey);
    const minute = clampMinuteOfDay(raw, NaN);
    if (Number.isFinite(minute)) return true;
    if (game.user?.isGM) {
      await game.settings.set(HORLOGE_MODULE_ID, settingKey, fallback);
    }
    ui.notifications?.warn(`Heure ${label} invalide. Reinitialisee a ${minutesToTimeInput(fallback)}.`);
    return false;
  }

  static getEffectiveMinuteRatio(sourceRatio = null) {
    const ratio = normalizePositiveRatio(
      sourceRatio ?? game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE),
      HORLOGE_DEFAULT_RATIO
    );
    if (HorlogeApp.isCombatNormalSpeedEnabled() && HorlogeApp.isCombatModeActive()) {
      return HORLOGE_DEFAULT_RATIO;
    }
    return ratio;
  }

  static getAutoHourSummary(sourceRatio = null) {
    const minuteRatio = HorlogeApp.getEffectiveMinuteRatio(
      sourceRatio ?? game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE),
    );
    const hourlyMinutes = HorlogeApp.minuteRatioToHourlyMinutes(minuteRatio);
    return `Equivalent automatique: 1 heure reelle = ${HorlogeApp.formatRatioValue(hourlyMinutes)} minute(s) en jeu (soit ${HorlogeApp.formatRatioValue(minuteRatio)} heure(s)).`;
  }

  static getRealtimeSummary(sourceRatio = null) {
    const minuteRatio = HorlogeApp.getEffectiveMinuteRatio(
      sourceRatio ?? game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE),
    );
    const minuteSummary = HorlogeApp.formatRatioValue(minuteRatio);
    const hourSummary = HorlogeApp.getAutoHourSummary(minuteRatio);
    const combatSummary = HorlogeApp.isCombatNormalSpeedEnabled()
      ? (HorlogeApp.isCombatModeActive() ? 'Combat actif: vitesse actuellement forcee a 1:1.' : 'Si un combat commence, la vitesse passera automatiquement a 1:1.')
      : 'En combat, ce ratio reste applique.';
    return `Lecture simple: 1 minute reelle = ${minuteSummary} minute(s) en jeu. ${hourSummary} ${combatSummary}`;
  }

  static async syncRatioSettingsFrom(sourceSettingKey, sourceRatio = null) {
    const sourceKey = sourceSettingKey === SETTING_HORLOGE_RATIO_HOUR
      ? SETTING_HORLOGE_RATIO_HOUR
      : SETTING_HORLOGE_RATIO_MINUTE;

    const sourceValue = normalizePositiveRatio(
      sourceRatio ?? game.settings.get(HORLOGE_MODULE_ID, sourceKey),
      sourceKey === SETTING_HORLOGE_RATIO_HOUR ? HORLOGE_DEFAULT_RATIO * 60 : HORLOGE_DEFAULT_RATIO
    );
    const minuteRatio = sourceKey === SETTING_HORLOGE_RATIO_HOUR
      ? HorlogeApp.hourlyMinutesToMinuteRatio(sourceValue)
      : normalizePositiveRatio(sourceValue, HORLOGE_DEFAULT_RATIO);
    const hourlyMinutes = HorlogeApp.minuteRatioToHourlyMinutes(minuteRatio);

    if (!game.user?.isGM) return minuteRatio;
    if (HorlogeApp._syncingRatioSettings) return minuteRatio;

    HorlogeApp._syncingRatioSettings = true;
    try {
      const currentMinute = normalizePositiveRatio(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE), NaN);
      if (!(Number.isFinite(currentMinute) && currentMinute === minuteRatio)) {
        await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE, minuteRatio);
      }

      const currentHour = normalizePositiveRatio(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_HOUR), NaN);
      if (!(Number.isFinite(currentHour) && currentHour === hourlyMinutes)) {
        await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_HOUR, hourlyMinutes);
      }

      // Keep day internally aligned for backward compatibility.
      const currentDay = normalizePositiveRatio(game.settings.get(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_DAY), NaN);
      if (!(Number.isFinite(currentDay) && currentDay === minuteRatio)) {
        await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_DAY, minuteRatio);
      }
    } finally {
      HorlogeApp._syncingRatioSettings = false;
    }

    return minuteRatio;
  }

  static async ensureValidRatioSetting(settingKey, label) {
    const raw = game.settings.get(HORLOGE_MODULE_ID, settingKey);
    const fallback = getDefaultRatioForSetting(settingKey);
    const ratio = normalizePositiveRatio(raw, NaN);
    if (Number.isFinite(ratio) && ratio > 0) {
      WARNED_INVALID_RATIOS.delete(settingKey);
      return true;
    }
    ui.notifications?.error(`Ratio ${label} invalide. Reinitialisation a ${fallback}.`);
    await game.settings.set(HORLOGE_MODULE_ID, settingKey, fallback);
    return false;
  }

  static computeRealtimeDeltaInGameSeconds(realSeconds) {
    const minuteRatio = HorlogeApp.getEffectiveMinuteRatio();
    const safeRealSeconds = Math.max(0, Number(realSeconds) || 0);
    return safeRealSeconds * minuteRatio;
  }

  static tickRealtimeClock() {
    if (!HorlogeApp.isHorlogeActive()) return;
    if (!HorlogeApp.isRealtimeEnabled()) return;
    if (!HorlogeApp.isRealtimeAuthority()) return;
    if (HorlogeApp.hasExternalRealtimeClock()) return;
    if (game.paused) return;
    if (HorlogeApp._realtimeAdvancePending) return;

    const now = Date.now();
    if (!HorlogeApp._realtimeLastTickMs) {
      HorlogeApp._realtimeLastTickMs = now;
      return;
    }

    const elapsedRealSeconds = (now - HorlogeApp._realtimeLastTickMs) / 1000;
    HorlogeApp._realtimeLastTickMs = now;
    if (!(elapsedRealSeconds > 0)) return;

    const gameSeconds = HorlogeApp.computeRealtimeDeltaInGameSeconds(elapsedRealSeconds) + HorlogeApp._realtimeRemainderSeconds;
    const wholeSeconds = Math.trunc(gameSeconds);
    // Without the seconds on display, the world time is only written when the shown minute
    // changes: one server write per game minute instead of one per real second.
    if (wholeSeconds > 0 && !game.settings.get(HORLOGE_MODULE_ID, 'show-seconds')) {
      const worldTime = Number(game.time?.worldTime) || 0;
      if (Math.floor((worldTime + wholeSeconds) / 60) === Math.floor(worldTime / 60)) {
        HorlogeApp._realtimeRemainderSeconds = gameSeconds;
        return;
      }
    }
    HorlogeApp._realtimeRemainderSeconds = gameSeconds - wholeSeconds;

    if (wholeSeconds !== 0) {
      try {
        const advanceResult = game.time.advance(wholeSeconds);
        if (advanceResult && typeof advanceResult.then === 'function') {
          HorlogeApp._realtimeAdvancePending = true;
          Promise.resolve(advanceResult)
            .catch(error => {
              console.warn(`[${HORLOGE_MODULE_ID}] echec avancee temps reel`, error);
            })
            .finally(() => {
              HorlogeApp._realtimeAdvancePending = false;
            });
        }
      } catch (error) {
        console.warn(`[${HORLOGE_MODULE_ID}] echec appel game.time.advance`, error);
      }
    }
  }

  static startRealtimeClock() {
    if (HorlogeApp._realtimeIntervalId) return;
    HorlogeApp._realtimeLastTickMs = Date.now();
    HorlogeApp._realtimeRemainderSeconds = 0;
    HorlogeApp._realtimeIntervalId = window.setInterval(() => {
      HorlogeApp.tickRealtimeClock();
    }, HORLOGE_REALTIME_TICK_MS);
  }

  static stopRealtimeClock() {
    // Game seconds still waiting for the next minute are written now, so a restart (pause,
    // combat turn...) does not lose them.
    const pendingSeconds = Math.trunc(HorlogeApp._realtimeRemainderSeconds || 0);
    if (HorlogeApp._realtimeIntervalId && pendingSeconds > 0 && HorlogeApp.isRealtimeAuthority()) {
      Promise.resolve(game.time.advance(pendingSeconds)).catch(error => {
        console.warn(`[${HORLOGE_MODULE_ID}] echec ecriture du temps en attente`, error);
      });
    }
    if (HorlogeApp._realtimeIntervalId) {
      window.clearInterval(HorlogeApp._realtimeIntervalId);
      HorlogeApp._realtimeIntervalId = null;
    }
    HorlogeApp._realtimeLastTickMs = 0;
    HorlogeApp._realtimeRemainderSeconds = 0;
    HorlogeApp._realtimeAdvancePending = false;
  }

  static restartRealtimeClock() {
    if (HorlogeApp._realtimeRestartQueued) return;
    HorlogeApp._realtimeRestartQueued = true;
    queueMicrotask(() => {
      HorlogeApp._realtimeRestartQueued = false;
      HorlogeApp.stopRealtimeClock();
      if (!HorlogeApp.isHorlogeActive()) return;
      if (!HorlogeApp.isRealtimeEnabled()) return;
      HorlogeApp.startRealtimeClock();
    });
  }

  static async handleActivationChange(enabled) {
    if (!enabled) {
      HorlogeApp.stopRealtimeClock();
      if (HorlogeApp._isOpen) {
        await game.modules.get(HORLOGE_MODULE_ID)?.myApp?.close?.({ smallTime: true });
      }
      await game.settings.set(HORLOGE_MODULE_ID, 'visible', false);
      return;
    }
    HorlogeApp.restartRealtimeClock();
    await HorlogeApp.toggleAppVis('initial');
  }

  static async handlePlayerHorlogeVisibilityToggle(showForPlayers = undefined) {
    const refreshOptions = showForPlayers === undefined ? {} : { showForPlayers };
    refreshHorlogeAccessForCurrentUser(refreshOptions);
    if (!game.ready) return;

    if (!HorlogeApp.isHorlogeActive()) {
      ui.controls?.render?.({ reset: true });
      return;
    }

    const moduleRef = game.modules.get(HORLOGE_MODULE_ID);
    if (!moduleRef) return;

    if (canvas?.ready) {
      if (moduleRef.viewAuth) {
        await HorlogeApp.toggleAppVis('initial');
        if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
          HorlogeApp.pinApp();
        }
      } else if (HorlogeApp._isOpen) {
        await moduleRef.myApp?.close?.({ smallTime: true });
      }

      if (!moduleRef.clockAuth) {
        await game.settings.set(HORLOGE_MODULE_ID, 'date-showing', false);
        document.documentElement.style.setProperty('--SMLTME-display-vis', 'none');
      } else {
        document.documentElement.style.setProperty('--SMLTME-display-vis', 'flex');
      }

      const userOpacity = game.settings.get(HORLOGE_MODULE_ID, 'opacity');
      document.documentElement.style.setProperty('--SMLTME-opacity', userOpacity);

      if (moduleRef.controlAuth) {
        HorlogeApp.timeTransition(Helpers.getWorldTimeAsDayTime());
      }
    }

    ui.controls?.render?.({ reset: true });
  }

  static async openRatioContextMenu() {
    if (!game.modules.get(HORLOGE_MODULE_ID)?.controlAuth) return;
    if (!(game.user?.isGM || game.user?.can?.('SETTINGS_MODIFY'))) {
      ui.notifications?.warn('Seul un MJ peut modifier les reglages horloge (temps reel/jeu).');
      return;
    }

    const minuteRatio = getRatioMinutes();
    const realtimeEnabled = HorlogeApp.isRealtimeEnabled();
    const combatNormalSpeed = HorlogeApp.isCombatNormalSpeedEnabled();
    const sunVisibility = HorlogeApp.getSunEventVisibility();
    const sunPopupForAll = sunVisibility === HORLOGE_SUN_EVENT_VISIBILITY_ALL;
    const sunriseTime = minutesToTimeInput(HorlogeApp.getSunriseMinute(), minutesToTimeInput(HORLOGE_DEFAULT_SUNRISE));
    const sunsetTime = minutesToTimeInput(HorlogeApp.getSunsetMinute(), minutesToTimeInput(HORLOGE_DEFAULT_SUNSET));
    const title = 'Horloge - Ratio temps reel';
    const content = `
      <form class="flexcol horloge-ratio-card">
        <div class="horloge-ratio-grid">
          <div class="form-group horloge-ratio-inline">
            <label>Quand 1 minute reelle passe, il s'ecoule</label>
            <div class="form-fields">
              <input type="number" step="0.01" min="0.01" name="ratioMinute" value="${minuteRatio}">
              <span class="horloge-ratio-suffix">minute(s) dans le jeu.</span>
            </div>
          </div>
          <div class="form-group horloge-ratio-inline horloge-time-inline">
            <label>Lever du soleil</label>
            <div class="form-fields">
              <input type="time" name="sunriseTime" value="${sunriseTime}">
            </div>
          </div>
          <div class="form-group horloge-ratio-inline horloge-time-inline">
            <label>Coucher du soleil</label>
            <div class="form-fields">
              <input type="time" name="sunsetTime" value="${sunsetTime}">
            </div>
          </div>
        </div>
        <p id="horloge-dialog-hour-note" class="notes">${HorlogeApp.getRealtimeSummary(minuteRatio)}</p>
        <p id="horloge-dialog-sun-note" class="notes">${HorlogeApp.getSunCycleSummary()}</p>
        <div class="form-group">
          <label>Horloge interne active</label>
          <input type="checkbox" name="realtimeEnabled" ${realtimeEnabled ? 'checked' : ''}>
        </div>
        <div class="form-group">
          <label>En combat, revenir au temps normal (1:1)</label>
          <input type="checkbox" name="combatNormalSpeed" ${combatNormalSpeed ? 'checked' : ''}>
        </div>
        <div class="form-group horloge-popup-audience-group">
          <label>Afficher le lever/coucher du soleil</label>
          <div class="form-fields horloge-popup-audience-fields">
            <label><input type="checkbox" name="sunPopupGmOnly" ${sunPopupForAll ? '' : 'checked'}> GM</label>
            <label><input type="checkbox" name="sunPopupAll" ${sunPopupForAll ? 'checked' : ''}> GM et joueurs</label>
          </div>
        </div>
      </form>`;

    createDialog({
      title,
      content,
      buttons: {
        save: {
          icon: '<i class="fas fa-save"></i>',
          label: 'Appliquer',
          callback: async (html) => {
            const ratioMinute = normalizePositiveRatio(html.find('input[name="ratioMinute"]').val(), NaN);
            const realtimeEnabledValue = html.find('input[name="realtimeEnabled"]').is(':checked');
            const combatNormalValue = html.find('input[name="combatNormalSpeed"]').is(':checked');
            const sunPopupGmOnly = html.find('input[name="sunPopupGmOnly"]').is(':checked');
            const sunPopupAll = html.find('input[name="sunPopupAll"]').is(':checked');
            const sunriseValue = timeInputToMinutes(html.find('input[name="sunriseTime"]').val(), NaN);
            const sunsetValue = timeInputToMinutes(html.find('input[name="sunsetTime"]').val(), NaN);

            if (!Number.isFinite(ratioMinute) || ratioMinute <= 0) {
              ui.notifications?.error('Le ratio minute doit etre un nombre strictement superieur a 0.');
              return;
            }
            if (!Number.isFinite(sunriseValue) || !Number.isFinite(sunsetValue)) {
              ui.notifications?.error("Les heures du lever/coucher du soleil doivent etre valides (format HH:MM).");
              return;
            }
            if (sunriseValue === sunsetValue) {
              ui.notifications?.error("Le lever et le coucher du soleil ne peuvent pas etre identiques.");
              return;
            }
            if (!sunPopupGmOnly && !sunPopupAll) {
              ui.notifications?.error("Choisissez qui voit le pop-up: 'GM' ou 'GM et joueurs'.");
              return;
            }

            await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_RATIO_MINUTE, ratioMinute);
            await HorlogeApp.syncRatioSettingsFrom(SETTING_HORLOGE_RATIO_MINUTE, ratioMinute);
            await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUNRISE_TIME, sunriseValue);
            await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_SUNSET_TIME, sunsetValue);
            await game.settings.set(
              HORLOGE_MODULE_ID,
              SETTING_HORLOGE_SUN_EVENT_VISIBILITY,
              sunPopupAll ? HORLOGE_SUN_EVENT_VISIBILITY_ALL : HORLOGE_SUN_EVENT_VISIBILITY_GM
            );
            await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_REALTIME_ENABLED, realtimeEnabledValue);
            await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_COMBAT_NORMAL_SPEED, combatNormalValue);
            HorlogeApp.refreshSunPhaseBaseline(Helpers.getWorldTimeAsDayTime());
            HorlogeApp.timeTransition(Helpers.getWorldTimeAsDayTime());
            HorlogeApp.restartRealtimeClock();
            ui.notifications?.info("Parametres temps reel de l'horloge appliques.");
          },
        },
        cancel: {
          icon: '<i class="fas fa-times"></i>',
          label: 'Annuler',
        },
      },
      default: 'save',
      render: (html) => {
        html.closest('.app, .application').addClass('horloge-ratio-dialog');
        const minuteInput = html.find('input[name="ratioMinute"]');
        const hourNote = html.find('#horloge-dialog-hour-note');
        const sunNote = html.find('#horloge-dialog-sun-note');
        const sunriseInput = html.find('input[name="sunriseTime"]');
        const sunsetInput = html.find('input[name="sunsetTime"]');
        const gmOnlyCheckbox = html.find('input[name="sunPopupGmOnly"]');
        const allCheckbox = html.find('input[name="sunPopupAll"]');

        const setPopupAudience = (showAll) => {
          gmOnlyCheckbox.prop('checked', !showAll);
          allCheckbox.prop('checked', showAll);
        };

        gmOnlyCheckbox.on('change', function () {
          if (this.checked) {
            setPopupAudience(false);
            return;
          }
          if (!allCheckbox.is(':checked')) {
            setPopupAudience(false);
          }
        });

        allCheckbox.on('change', function () {
          if (this.checked) {
            setPopupAudience(true);
            return;
          }
          if (!gmOnlyCheckbox.is(':checked')) {
            setPopupAudience(false);
          }
        });

        const refresh = () => {
          const minuteValue = normalizePositiveRatio(minuteInput.val(), HORLOGE_DEFAULT_RATIO);
          hourNote.text(HorlogeApp.getRealtimeSummary(minuteValue));
          const sunriseValue = timeInputToMinutes(sunriseInput.val(), HorlogeApp.getSunriseMinute());
          const sunsetValue = timeInputToMinutes(sunsetInput.val(), HorlogeApp.getSunsetMinute());
          sunNote.text(`Cycle solaire: lever ${minutesToTimeInput(sunriseValue)} | coucher ${minutesToTimeInput(sunsetValue)}.`);
        };

        minuteInput.on('input change', refresh);
        sunriseInput.on('input change', refresh);
        sunsetInput.on('input change', refresh);

        setPopupAudience(HorlogeApp.getSunEventVisibility() === HORLOGE_SUN_EVENT_VISIBILITY_ALL);
        refresh();
      },
    })?.render(true);
  }

  async _render(force = false, options = {}) {
    if (HORLOGE_USES_APPLICATION_V2) return super._render?.(force, options);
    if (!HorlogeApp.isHorlogeActive()) return;
    await super._render(force, options);
    await this.afterHorlogeRender();
  }

  async _onRender(context, options) {
    if (typeof super._onRender === 'function') await super._onRender(context, options);
    await this.afterHorlogeRender();
    this.activateListeners(this.getHorlogeHtml());
  }

  async afterHorlogeRender() {
    if (!HorlogeApp.isHorlogeActive()) return;
    ensureHorlogeStylesLoaded();
    const element = this.getHorlogeElement();
    if (element?.length) {
      element.attr('id', 'horloge-app');
      element.addClass('horloge-app-window');
      element.addClass('horloge-active-instance');
    }
    game.modules.get(HORLOGE_MODULE_ID).myApp = this;
    if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
      HorlogeApp.pinApp();
    } else {
      this.setPosition(this._horlogePosition);
    }
    HorlogeApp._isOpen = true;
    await HorlogeApp.closeDuplicateInstances();
    HorlogeApp.cleanupDuplicateDomElements(element?.[0]);
    // Remove the window from candidates for closing via Escape.
    if (this.appId) delete ui.windows[this.appId];
  }

  // Override original #close method inherited from parent class.
  async close(options = {}) {
    this.disposeHorlogeDrag();
    const element = this.getHorlogeElement();
    element?.off?.('.horloge');
    element?.find?.('#timeSlider')?.off?.('.horloge');
    // Keep internal state in sync even when the window is closed externally
    // (Escape, scene/UI lifecycle, duplicate cleanup, etc.).
    HorlogeApp._isOpen = false;
    // If called by Horloge, record that it is no longer visible.
    if (options.smallTime) {
      game.settings.set(HORLOGE_MODULE_ID, 'visible', false);
    }
    return super.close(options);
  }

  constructor() {
    const savedPosition = game.settings.get(HORLOGE_MODULE_ID, 'position') ?? {};
    const fallbackTop = Number.isFinite(Number(savedPosition.top)) ? Number(savedPosition.top) : 120;
    const fallbackLeft = Number.isFinite(Number(savedPosition.left)) ? Number(savedPosition.left) : 15;
    const options = HORLOGE_USES_APPLICATION_V2
      ? { position: { top: fallbackTop, left: fallbackLeft } }
      : {};
    super(options);
    this._horlogePosition = { top: fallbackTop, left: fallbackLeft, width: 200, height: 'auto' };
    this.currentTime = Helpers.getWorldTimeAsDayTime();
  }

  static DEFAULT_OPTIONS = {
    id: 'horloge-app',
    classes: ['form'],
    tag: 'div',
    position: {
      top: 120,
      left: 15,
      width: 200,
      height: 'auto',
    },
    window: {
      title: 'Horloge Bloodman',
      minimizable: false,
      resizable: false,
    },
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
  };

  static PARTS = {
    body: {
      template: `modules/${HORLOGE_MODULE_ID}/templates/horloge.html`,
    },
  };

  static get defaultOptions() {
    const savedPosition = game.settings.get(HORLOGE_MODULE_ID, 'position') ?? {};
    const fallbackTop = Number.isFinite(Number(savedPosition.top)) ? Number(savedPosition.top) : 120;
    const fallbackLeft = Number.isFinite(Number(savedPosition.left)) ? Number(savedPosition.left) : 15;
    this.initialPosition = { top: fallbackTop, left: fallbackLeft };

    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['form'],
      popOut: true,
      submitOnChange: true,
      closeOnSubmit: false,
      minimizable: false,
      template: `modules/${HORLOGE_MODULE_ID}/templates/horloge.html`,
      id: 'horloge-app',
      title: 'Horloge Bloodman',
      top: this.initialPosition.top,
      left: this.initialPosition.left,
    });
  }

  async _updateObject(event, formData) {
    // Get the slider value.
    const newTime = formData.timeSlider;
    // Save the new time.
    if (game.user.isGM) {
      await Helpers.setWorldTime(newTime);
    } else {
      HorlogeApp.emitSocket('changeTime', newTime);
    }
  }

  getData() {
    // Send values to the HTML template.
    return {
      timeValue: this.currentTime,
      hourString: HorlogeApp.convertTimeIntegerToDisplay(this.currentTime).hours,
      minuteString: HorlogeApp.convertTimeIntegerToDisplay(this.currentTime).minutes,
      dateString: game.settings.get(HORLOGE_MODULE_ID, 'current-date'),
    };
  }

  async _prepareContext(_options = {}) {
    return this.getData();
  }

  async _processSubmitData(event, _form, formData) {
    const submittedData = formData?.object ?? formData;
    return this._updateObject(event, submittedData);
  }

  render(forceOrOptions = {}, maybeOptions = {}) {
    if (HORLOGE_USES_APPLICATION_V2) {
      const options = typeof forceOrOptions === 'boolean'
        ? { ...(maybeOptions || {}), force: forceOrOptions }
        : { ...(forceOrOptions || {}) };
      return super.render(options);
    }
    return super.render(forceOrOptions, maybeOptions);
  }

  setPosition(options = {}) {
    if (!HORLOGE_USES_APPLICATION_V2) return super.setPosition(options);

    const nextPosition = { ...(this._horlogePosition ?? {}), ...(options || {}) };
    this._horlogePosition = nextPosition;
    const element = this.getHorlogeElement();
    const node = element?.[0];
    if (node instanceof HTMLElement) {
      const left = Number(nextPosition.left);
      const top = Number(nextPosition.top);
      const width = Number(nextPosition.width);
      const height = Number(nextPosition.height);
      if (!node.classList.contains('pinned') && !node.style.position) node.style.position = 'absolute';
      if (Number.isFinite(left)) node.style.left = `${left}px`;
      if (Number.isFinite(top)) node.style.top = `${top}px`;
      if (Number.isFinite(width)) node.style.width = `${width}px`;
      if (Number.isFinite(height)) node.style.height = `${height}px`;
    }
    return nextPosition;
  }

  getHorlogeElement() {
    const jq = globalThis.jQuery || globalThis.$;
    if (typeof jq !== 'function') return this.element;
    const element = this.element instanceof HTMLElement
      ? this.element
      : (this.element?.[0] ?? this.element ?? document.getElementById('horloge-app'));
    return element ? jq(element) : jq();
  }

  getHorlogeHtml() {
    const element = this.getHorlogeElement();
    const form = element?.find?.('form');
    return form?.length ? form : element;
  }

  disposeHorlogeDrag() {
    const drag = this._horlogeDrag;
    if (!drag) return;
    for (const handle of drag.handles ?? []) {
      handle?.removeEventListener?.('pointerdown', drag.onPointerDown);
      handle?.classList?.remove('draggable', 'resizable');
      if (handle) handle.style.touchAction = '';
    }
    window.removeEventListener('pointermove', drag.onPointerMove);
    window.removeEventListener('pointerup', drag.onPointerUp);
    this._horlogeDrag = null;
  }

  activateListeners(html) {
    if (!HORLOGE_USES_APPLICATION_V2) super.activateListeners(html);
    const element = this.getHorlogeElement();
    if (!element?.length) return;

    element.off('contextmenu.horloge').on('contextmenu.horloge', (event) => {
      event.preventDefault();
      HorlogeApp.openRatioContextMenu();
    });

    const dragHandle = html.find('#dragHandle')[0] ?? element.find('.window-header')[0];
    if (!dragHandle) return;
    this.disposeHorlogeDrag();
    HorlogeApp.cleanupDuplicateDomElements(element[0]);

    // Pin zone is the "jiggle area" in which the app will be locked
    // to a pinned position if dropped. pinZone stores whether or not
    // we're currently in that area.
    let pinZone = false;
    let dragState = null;
    let lastMove = 0;

    const updatePinZone = (event) => {
      const playerApp = document.getElementById('players-inactive') ?? document.getElementById('players');
      const playerAppPos = playerApp?.getBoundingClientRect?.() ?? null;
      const playerAppUpperBound = playerAppPos ? playerAppPos.top - 50 : 0;
      const playerAppLowerBound = playerAppPos ? playerAppPos.top + 50 : 0;

      pinZone = Boolean(
        playerAppPos
        && event.clientX > playerAppPos.left
        && event.clientX < playerAppPos.left + playerAppPos.width
        && event.clientY > playerAppUpperBound
        && event.clientY < playerAppLowerBound
      );
      element.css('animation', pinZone ? 'jiggle 0.2s infinite' : '');
    };

    const onPointerMove = (event) => {
      if (!dragState) return;
      event.preventDefault();

      // Limit dragging to 60 updates per second.
      const now = Date.now();
      if (now - lastMove < 1000 / 60) return;
      lastMove = now;

      dragState.moved = true;

      // Follow the mouse.
      this.setPosition({
        left: dragState.left + (event.clientX - dragState.x),
        top: dragState.top + (event.clientY - dragState.y),
      });

      updatePinZone(event);
    };

    const onPointerUp = async (event) => {
      if (!dragState) return;
      event.preventDefault();

      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);

      // If the mouseup happens inside the Pin zone, pin the app.
      if (!dragState.moved && dragState.wasPinned) {
        HorlogeApp.pinApp();
        await game.settings.set(HORLOGE_MODULE_ID, 'pinned', true);
      } else if (pinZone) {
        HorlogeApp.pinApp();
        await game.settings.set(HORLOGE_MODULE_ID, 'pinned', true);
      } else {
        const rect = element[0].getBoundingClientRect();
        const newPos = { top: rect.top, left: rect.left };
        await game.settings.set(HORLOGE_MODULE_ID, 'position', newPos);
        await game.settings.set(HORLOGE_MODULE_ID, 'pinned', false);
      }

      // Kill the jiggle animation on mouseUp.
      element.css('animation', '');
      pinZone = false;
      dragState = null;
    };

    const onPointerDown = (event) => {
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest?.('input, button, select, textarea, .arrow, .darkness-select')) return;
      event.preventDefault();
      this.bringToFront?.();

      const node = element[0];
      const rect = node.getBoundingClientRect();
      const wasPinned = element.hasClass('pinned');
      if (wasPinned) HorlogeApp.unPinApp();
      this.setPosition({ left: rect.left, top: rect.top });

      dragState = {
        left: rect.left,
        top: rect.top,
        x: event.clientX,
        y: event.clientY,
        moved: false,
        wasPinned,
      };
      lastMove = 0;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    };

    const handles = [element[0], dragHandle].filter((handle, index, collection) => (
      handle instanceof HTMLElement && collection.indexOf(handle) === index
    ));
    for (const handle of handles) {
      handle.classList.add('draggable');
      handle.style.touchAction = 'none';
      handle.addEventListener('pointerdown', onPointerDown);
    }
    this._horlogeDrag = { handles, onPointerDown, onPointerMove, onPointerUp };

    // An initial set of the sun/moon/bg/time/date display in case it hasn't been
    // updated since a settings change for some reason.
    HorlogeApp.timeTransition(this.currentTime);
    HorlogeApp.updateDate();

    const slider = html.find('#timeSlider');

    // Handle cycling through the moon phases on Shift-clicks.
    slider.off('click.horloge').on('click.horloge', async function (event) {
      if (event.shiftKey && game.modules.get(HORLOGE_MODULE_ID).controlAuth) {
        const startingPhase = game.settings.get(HORLOGE_MODULE_ID, 'moon-phase');
        const newPhase = (startingPhase + 1) % ST_Config.MoonPhases.length;

        document.documentElement.style.setProperty('--SMLTME-phaseURL', getMoonPhaseUrl(ST_Config.MoonPhases[newPhase]));

        // Set and broadcast the change.
        if (game.user.isGM) {
          await game.settings.set(HORLOGE_MODULE_ID, 'moon-phase', newPhase);
        } else {
          HorlogeApp.emitSocket('changeSetting', {
            scope: HORLOGE_MODULE_ID,
            key: 'moon-phase',
            value: newPhase,
          });
        }
        if (game.user.isGM) {
          await Helpers.setWorldTime($(this).val());
        }
        HorlogeApp.emitSocket('changeTime', $(this).val());
      }
    });

    // Handle live feedback while dragging the sun/moon slider.
    slider.off('input.horloge').on(
      'input.horloge',
      foundry.utils.debounce(async function () {
        $('#hourString').text(HorlogeApp.convertTimeIntegerToDisplay($(this).val()).hours);
        $('#minuteString').text(HorlogeApp.convertTimeIntegerToDisplay($(this).val()).minutes);
        HorlogeApp.timeTransition($(this).val());
        if (game.user.isGM) {
          HorlogeApp.emitSocket('changeTime', $(this).val());
        }
      }, 100),
    );

    // Wait for the actual change event to do the time set.
    slider.off('change.horloge').on('change.horloge', async function () {
      if (game.user.isGM) {
        await Helpers.setWorldTime($(this).val());
      } else {
        HorlogeApp.emitSocket('changeTime', $(this).val());
      }
    });

    // Toggle the date display div, if a calendar provider is enabled.
    // The inline CSS overrides are a bit hacky, but were the
    // only way I could get the desired behaviour.
    html.find('#timeDisplay').on('click', async function (event) {
      if (event.shiftKey && game.modules.get(HORLOGE_MODULE_ID).controlAuth && !game.paused && game.modules.get('foundryvtt-simple-calendar')?.active) {
        if (SimpleCalendar.api.clockStatus().started) {
          SimpleCalendar.api.stopClock();
        } else {
          SimpleCalendar.api.startClock();
        }
        if (game.user.isGM) {
          Helpers.handleRealtimeState();
        }
        HorlogeApp.emitSocket('handleRealtime');
      } else {
        if (!game.settings.get(HORLOGE_MODULE_ID, 'date-showing') && game.modules.get(HORLOGE_MODULE_ID).dateAvailable) {
          $('#horloge-app').addClass('show-date');
          $('#horloge-app').animate({ height: '79px' }, 80);
          if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
            HorlogeApp.unPinApp();
            HorlogeApp.pinApp();
          }
          await game.settings.set(HORLOGE_MODULE_ID, 'date-showing', true);
        } else {
          $('#horloge-app').removeClass('show-date');
          $('#horloge-app').animate({ height: '59px' }, 80);
          if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
            HorlogeApp.unPinApp();
            HorlogeApp.pinApp();
          }
          await game.settings.set(HORLOGE_MODULE_ID, 'date-showing', false);
        }
      }
    });

    // Open the Simple Calendar interface on date clicks.
    html.find('#dateDisplay').on('click', async function () {
      if (game.settings.get(HORLOGE_MODULE_ID, 'calendar-provider') === 'sc' && game.modules.get('foundryvtt-simple-calendar')?.active)
        SimpleCalendar.api.showCalendar();
    });

    // Handle the increment/decrement buttons with fixed steps.
    const minuteStep = 1;
    const hourStep = 60;

    html.find('#decrease-small').on('click', () => this.timeRatchet(-minuteStep));
    html.find('#increase-small').on('click', () => this.timeRatchet(minuteStep));
    html.find('#decrease-large').on('click', () => this.timeRatchet(-hourStep));
    html.find('#increase-large').on('click', () => this.timeRatchet(hourStep));

    // Pause button: stops or restarts the real-time clock (GM only).
    const realtimeToggle = html.find('#realtime-toggle');
    HorlogeApp.refreshRealtimeToggle(realtimeToggle);
    realtimeToggle.on('click', async () => {
      if (!game.user?.isGM) return;
      await game.settings.set(HORLOGE_MODULE_ID, SETTING_HORLOGE_REALTIME_ENABLED, !HorlogeApp.isRealtimeEnabled());
    });

    // Listen for moon phase changes from Simple Calendar.
    HorlogeApp.registerSimpleCalendarMoonPhaseHook();
  }

  // Helper function for handling sockets.
  static emitSocket(type, payload) {
    emitSocketCompat(HORLOGE_SOCKET, {
      type: type,
      payload: payload,
    });
  }

  static registerSimpleCalendarMoonPhaseHook() {
    if (HorlogeApp._simpleCalendarDateTimeHookId !== null) return;
    if (!game.user?.isGM) return;
    if (!game.modules.get('foundryvtt-simple-calendar')?.active) return;

    const hookName = globalThis.SimpleCalendar?.Hooks?.DateTimeChange;
    if (!hookName) return;

    HorlogeApp._simpleCalendarDateTimeHookId = Hooks.on(hookName, async (data) => {
      const firstMoon = data?.moons?.[0];
      if (typeof firstMoon === 'undefined') return;

      const newPhases = [];
      data.moons.forEach((moon) => {
        const newPhase = ST_Config.MoonPhases.findIndex((phase) => phase === moon?.currentPhase?.icon);
        if (newPhase >= 0) newPhases.push(newPhase);
      });

      if (!newPhases.length) return;
      await game.settings.set(HORLOGE_MODULE_ID, 'moon-phase', newPhases[0]);
      HorlogeApp.timeTransition(Helpers.getWorldTimeAsDayTime());
    });
  }

  // Functionality for increment/decrement buttons.
  async timeRatchet(delta) {
    let currentTime = Helpers.getWorldTimeAsDayTime();
    let newTime = normalizeClockMinute(currentTime + delta, currentTime);

    if (game.user.isGM) {
      const advanceResult = game.time.advance(delta * 60);
      if (advanceResult && typeof advanceResult.then === 'function') {
        await advanceResult;
      }
    } else {
      HorlogeApp.emitSocket('changeTime', newTime);
    }
    HorlogeApp.timeTransition(newTime);
  }

  // Render changes to the sun/moon slider.
  static async timeTransition(timeNow) {
    const safeTimeNow = normalizeClockMinute(timeNow, Helpers.getWorldTimeAsDayTime());
    const sunriseMinute = HorlogeApp.getSunriseMinute();
    const sunsetMinute = HorlogeApp.getSunsetMinute();
    const isDayNow = HorlogeApp.isDaytimeMinute(safeTimeNow, sunriseMinute, sunsetMinute);

    const midnight = 1440;

    // Handles the range slider's sun/moon icons, and the BG color changes.
    // The 2000 here is the height of the CSS gradient.
    let bgOffset = Math.round((safeTimeNow / midnight) * 2000);

    // Set the offset accordingly.
    $('#slideContainer').css('background-position', `0px -${bgOffset}px`);

    // Swap out the moon for the sun during daytime,
    // changing phase as appropriate.
    const currentPhase = game.settings.get(HORLOGE_MODULE_ID, 'moon-phase');

    if (isDayNow) {
      $('#timeSlider').removeClass('moon');
      $('#timeSlider').addClass('sun');
    } else {
      $('#timeSlider').removeClass('sun');
      $('#timeSlider').addClass('moon');
      document.documentElement.style.setProperty('--SMLTME-phaseURL', getMoonPhaseUrl(ST_Config.MoonPhases[currentPhase]));
    }

    HorlogeApp.maybeNotifySunTransition(isDayNow, sunriseMinute, sunsetMinute);
  }

  // Convert the integer time value to hours and minutes.
  static convertTimeIntegerToDisplay(timeInteger) {
    let theHours = Math.floor(timeInteger / 60);
    let theMinutes = Math.trunc(timeInteger - theHours * 60);

    if (theMinutes < 10) theMinutes = `0${theMinutes}`;
    if (theMinutes === 0) theMinutes = '00';
    if (theHours < 10) theHours = `0${theHours}`;

    const timeObj = { hours: theHours, minutes: theMinutes };

    return timeObj;
  }

  // Pin the app above the Players list inside the ui-left container.
  static async pinApp() {
    const app = game.modules.get(HORLOGE_MODULE_ID).myApp;
    const playersPanel = $('#players');
    const element = app?.getHorlogeElement?.();
    if (element?.length && playersPanel.length) {
      element.css({ position: '', left: '', top: '' });
      if (!element.hasClass('pinned')) {
        playersPanel.before(element);
        element.addClass('pinned');
      }
    }
  }

  // Un-pin the app.
  static unPinApp() {
    const app = game.modules.get(HORLOGE_MODULE_ID).myApp;
    const element = app?.getHorlogeElement?.();
    if (element?.length && element.hasClass('pinned')) {
      $('body').append(element);
      element.removeClass('pinned');
      return true;
    }
    return false;
  }

  static queueEnsureVisibleOnScreen() {
    window.setTimeout(() => {
      try {
        const app = game.modules.get(HORLOGE_MODULE_ID).myApp;
        HorlogeApp.cleanupDuplicateDomElements(app?.getHorlogeElement?.()?.[0]);
        HorlogeApp.ensureVisibleOnScreen();
      } catch (error) {
        console.warn(`[${HORLOGE_MODULE_ID}] echec repositionnement horloge`, error);
      }
    }, 0);
  }

  static ensureVisibleOnScreen() {
    const app = game.modules.get(HORLOGE_MODULE_ID).myApp;
    if (!app) return false;

    if (game.settings.get(HORLOGE_MODULE_ID, 'pinned')) {
      HorlogeApp.pinApp();
      return true;
    }

    const element = app.getHorlogeElement?.()?.[0] ?? app.element?.[0] ?? app.element ?? document.getElementById('horloge-app');
    if (!(element instanceof HTMLElement)) return false;

    const rect = element.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement?.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 0;
    if (viewportWidth <= 0 || viewportHeight <= 0) return false;

    const margin = 8;
    const maxLeft = Math.max(margin, viewportWidth - rect.width - margin);
    const maxTop = Math.max(margin, viewportHeight - rect.height - margin);
    const nextLeft = Math.min(maxLeft, Math.max(margin, rect.left));
    const nextTop = Math.min(maxTop, Math.max(margin, rect.top));

    if (Math.abs(nextLeft - rect.left) < 1 && Math.abs(nextTop - rect.top) < 1) return true;

    app.setPosition({ left: nextLeft, top: nextTop });
    void game.settings.set(HORLOGE_MODULE_ID, 'position', { top: nextTop, left: nextLeft });
    return true;
  }

  // Toggle visibility of the main window.
  static async toggleAppVis(mode) {
    if (!HorlogeApp.isHorlogeActive()) {
      HorlogeApp.stopRealtimeClock();
      if (HorlogeApp._isOpen) {
        await game.modules.get(HORLOGE_MODULE_ID)?.myApp?.close?.({ smallTime: true });
      }
      HorlogeApp.cleanupDuplicateDomElements();
      return;
    }
    if (!game.modules.get(HORLOGE_MODULE_ID).viewAuth) return;
    HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID)?.myApp?.getHorlogeElement?.()?.[0]);
    if (mode === 'initial' && game.settings.get(HORLOGE_MODULE_ID, 'visible') !== true) {
      await game.settings.set(HORLOGE_MODULE_ID, 'visible', true);
    }
    if (mode === 'initial' && HorlogeApp.syncExistingInstance()) {
      await HorlogeApp.closeDuplicateInstances();
      HorlogeApp.queueEnsureVisibleOnScreen();
      return;
    }
    if (mode === 'initial') {
      if (HorlogeApp._isOpen) {
        // Internal rerender on scene change: keep the user's visibility
        // preference intact and avoid close/render races on the shared DOM id.
        await game.modules.get(HORLOGE_MODULE_ID)?.myApp?.close?.();
      }
      game.modules.get(HORLOGE_MODULE_ID).myApp = await new HorlogeApp().render(true);
      HorlogeApp.restartRealtimeClock();
      HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID).myApp?.getHorlogeElement?.()?.[0]);
      HorlogeApp.queueEnsureVisibleOnScreen();
      return;
    }
    if (mode === 'toggle') {
      if (game.settings.get(HORLOGE_MODULE_ID, 'visible') === true) {
        // Stop any currently-running animations, and then animate the app
        // away before close(), to avoid the stock close() animation.
        $('#horloge-app').stop();
        $('#horloge-app').css({ animation: 'close 0.2s', opacity: '0' });
        setTimeout(function () {
          // Pass an object to .close() to indicate that it came from Horloge,
          // and not from an Escape keypress.
          game.modules.get(HORLOGE_MODULE_ID).myApp.close({ smallTime: true });
        }, 200);
      } else {
        // Make sure there isn't already an instance of the app rendered.
        // Fire off a close() just in case, clears up some stuck states.
        if (HorlogeApp._isOpen) {
          await game.modules.get(HORLOGE_MODULE_ID)?.myApp?.close?.({ smallTime: true });
        }
        game.modules.get(HORLOGE_MODULE_ID).myApp = await new HorlogeApp().render(true);
        game.settings.set(HORLOGE_MODULE_ID, 'visible', true);
        HorlogeApp.restartRealtimeClock();
        HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID).myApp?.getHorlogeElement?.()?.[0]);
        HorlogeApp.queueEnsureVisibleOnScreen();
      }
    } else if (game.settings.get(HORLOGE_MODULE_ID, 'visible') === true) {
      if (HorlogeApp.syncExistingInstance()) {
        await HorlogeApp.closeDuplicateInstances();
        HorlogeApp.queueEnsureVisibleOnScreen();
        return;
      }
      game.modules.get(HORLOGE_MODULE_ID).myApp = await new HorlogeApp().render(true);
      HorlogeApp.restartRealtimeClock();
      HorlogeApp.cleanupDuplicateDomElements(game.modules.get(HORLOGE_MODULE_ID).myApp?.getHorlogeElement?.()?.[0]);
      HorlogeApp.queueEnsureVisibleOnScreen();
    }
  }

  // Get the date from various calendar providers.
  static async updateDate() {
    const displayDate = String(
      Helpers.getDate(
        game.settings.get(HORLOGE_MODULE_ID, 'calendar-provider'),
        game.settings.get(HORLOGE_MODULE_ID, 'date-format')
      ) || ''
    );
    const dateDisplay = document.getElementById('dateDisplay');
    if (dateDisplay && dateDisplay.textContent !== displayDate) {
      dateDisplay.textContent = displayDate;
    }

    // Save this string so we can display it on initial load-in,
    // before the calendar provider is ready.
    if (game.user.isGM) {
      const storedDate = String(game.settings.get(HORLOGE_MODULE_ID, 'current-date') || '');
      if (storedDate !== displayDate) {
        await game.settings.set(HORLOGE_MODULE_ID, 'current-date', displayDate);
      }
    }
  }
}

globalThis.HorlogeApp = HorlogeApp;
}
