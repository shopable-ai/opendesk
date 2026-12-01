(function installOpenDeskProductAppController(global) {
  'use strict';

  function errorDetails(error) {
    return {
      message: error && error.message ? String(error.message) : String(error || 'unknown error'),
      stack: error && error.stack ? String(error.stack) : '',
    };
  }

  function createController(options) {
    const settings = options || {};
    const appRuntime = settings.appRuntime || (global.automation && global.automation.app);
    const flowRunner = settings.flowRunner;
    const schedulerCenter = settings.schedulerCenter;
    const runtimeLog = settings.runtimeLog;
    const permissionsCenter = settings.permissionsCenter;
    const about = settings.about;
    const inspectorLauncher = settings.inspectorLauncher;
    const developerTools = settings.developerTools;
    const officialShell = settings.officialShell;
    const promotions = settings.promotions || null;
    const productActivityClient = settings.productActivityClient || null;
    const logger = settings.logger || global.console;
    let started = false;
    let handledActions = 0;
    let failedActions = 0;
    let quitPending = false;

    if (!appRuntime || typeof appRuntime.onAction !== 'function') {
      throw new Error('OpenDesk product controller requires automation.app.onAction()');
    }
    if (!flowRunner || typeof flowRunner.open !== 'function') {
      throw new Error('OpenDesk product controller requires Flow Runner');
    }
    if (!schedulerCenter
      || typeof schedulerCenter.open !== 'function'
      || typeof schedulerCenter.openCreate !== 'function') {
      throw new Error('OpenDesk product controller requires Scheduler Center');
    }
    if (!about || typeof about.open !== 'function') {
      throw new Error('OpenDesk product controller requires About');
    }

    async function beforeProductSurface(reason) {
      if (promotions && typeof promotions.beforeInteraction === 'function') {
        await promotions.beforeInteraction(reason);
      }
    }

    async function acknowledgeNativeActivity() {
      if (productActivityClient && typeof productActivityClient.acknowledgeProductActivity === 'function') {
        await productActivityClient.acknowledgeProductActivity();
      }
    }

    async function requestAppQuit() {
      if (quitPending) return;
      quitPending = true;
      try {
        await appRuntime.quit();
      } finally {
        quitPending = false;
      }
    }

    async function dispatch(event, restoreFocus) {
      if (!event || !event.id) return false;
      const source = event.source || event.id;
      switch (event.id) {
        case 'app.quit-requested':
          await requestAppQuit();
          return true;
        case 'opendesk.activity.suspend':
          try {
            await beforeProductSurface(`native:${source}`);
          } finally {
            await acknowledgeNativeActivity();
          }
          return true;
        case 'opendesk.open':
        case 'flow-runner.open':
        // Existing App Shell action ID retained for installed clients.
        case 'runner.open':
          await flowRunner.open(source);
          return true;
        case 'opendesk.flow-runner.hidden':
          if (typeof flowRunner.toolbarHidden === 'function') await flowRunner.toolbarHidden();
          if (promotions) await promotions.setFlowRunnerSurface(null);
          return true;
        case 'scheduler.open':
        case 'scheduler.center':
          await beforeProductSurface('scheduler-window');
          await schedulerCenter.open(source);
          return true;
        case 'scheduler.new':
          await beforeProductSurface('scheduler-create-window');
          await schedulerCenter.openCreate(source);
          return true;
        case 'inspector.open':
          if (!inspectorLauncher || typeof inspectorLauncher.open !== 'function') return false;
          await beforeProductSurface('inspector-window');
          await inspectorLauncher.open(source);
          return true;
        case 'runtime.log':
          if (!runtimeLog || typeof runtimeLog.open !== 'function') return false;
          await beforeProductSurface('runtime-log-window');
          if (restoreFocus) await runtimeLog.open(source, restoreFocus);
          else await runtimeLog.open(source);
          return true;
        case 'opendesk.api-docs':
        case 'opendesk.examples':
          if (typeof flowRunner.activateOfficialAction !== 'function') return false;
          await flowRunner.activateOfficialAction(event.id, {notifyOnSuccess: false});
          return true;
        case 'permissions.open':
          if (!permissionsCenter || typeof permissionsCenter.open !== 'function') return false;
          await beforeProductSurface('permissions-window');
          await permissionsCenter.open(source);
          return true;
        case 'opendesk.about':
          await beforeProductSurface('about-window');
          await about.open(source);
          return true;
        case 'opendesk.marketplace':
          if (source !== 'tray-menu' || !officialShell || typeof officialShell.activate !== 'function') return false;
          await officialShell.activate(event.id);
          return true;
        default: {
          if (developerTools
            && typeof developerTools.activate === 'function'
            && [
              'opendesk.status',
              'opendesk.inspector.open',
              'opendesk.logs.open',
            ].includes(event.id)) {
            await beforeProductSurface('developer-tool');
            await developerTools.activate(event.id, source);
            return true;
          }
          if (!officialShell || typeof officialShell.activate !== 'function') return false;
          const isBuiltInSupportAction = ['opendesk.home', 'opendesk.help', 'opendesk.customize'].includes(event.id);
          const isConfiguredTraySupportAction = event.source === 'tray-menu'
            && typeof event.id === 'string'
            && event.id.startsWith('opendesk.support.')
            && typeof officialShell.getAction === 'function'
            && officialShell.getAction(event.id);
          if (!isBuiltInSupportAction && !isConfiguredTraySupportAction) return false;
          await officialShell.activate(event.id);
          return true;
        }
      }
    }

    async function handle(event) {
      const action = event && event.id ? String(event.id) : 'unknown';
      try {
        const handled = await dispatch(event);
        if (handled) handledActions++;
        return handled;
      } catch (error) {
        failedActions++;
        const details = errorDetails(error);
        if (logger && typeof logger.error === 'function') {
          let prefix = '[APP_ACTION]';
          if (action === 'scheduler.open' || action === 'scheduler.new') prefix = '[SCHEDULER_CENTER]';
          if (action === 'inspector.open' || action === 'opendesk.inspector.open') prefix = '[INSPECTOR]';
          if (action === 'opendesk.about') prefix = '[ABOUT]';
          if (action === 'opendesk.activity.suspend') prefix = '[PRODUCT_ACTIVITY]';
          logger.error(`${prefix} action=${action} stage=dispatch message=${JSON.stringify(details.message)} stack=${JSON.stringify(details.stack)}`);
        }
        return false;
      }
    }

    function start() {
      if (started) return state();
      appRuntime.onAction(event => {
        void handle(event);
      });
      started = true;
      return state();
    }

    function state() {
      return Object.freeze({started, handledActions, failedActions});
    }

    return Object.freeze({start, dispatch, handle, state});
  }

  global.OpenDeskProductAppController = Object.freeze({create: createController});
})(globalThis);
