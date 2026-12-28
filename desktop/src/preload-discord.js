'use strict';

/**
 * Preload til Discord Web-visningen.
 *
 * Kører i Electrons isolerede preload-verden (samme isoleringsmodel som et Chrome
 * content script): eksponerer aldrig ipcRenderer til Discords egen side, men giver
 * projektets uændrede extension/rtc-sender.js og extension/content.js et minimalt
 * chrome.runtime / chrome.storage-lag direkte over IPC til hovedprocessen.
 */

const vm = require('vm');
const { ipcRenderer } = require('electron');

const DISCORD_HOSTS = new Set(['discord.com', 'ptb.discord.com', 'canary.discord.com']);

function installCaptureBridge() {
  if (!DISCORD_HOSTS.has(window.location.hostname)) return;

  const storageListeners = new Set();
  const messageListeners = new Set();
  const disconnectListeners = new Set();

  ipcRenderer.on('discord:port-message', (_event, msg) => {
    for (const fn of messageListeners) {
      try {
        fn(msg);
      } catch (err) {
        console.error('[desktop-bridge] port message fejl:', err);
      }
    }
  });

  ipcRenderer.on('discord:storage-changed', (_event, changes) => {
    for (const fn of storageListeners) {
      try {
        fn(changes, 'local');
      } catch (err) {
        console.error('[desktop-bridge] storage change fejl:', err);
      }
    }
  });

  const chromeShim = {
    runtime: {
      connect() {
        ipcRenderer.send('discord:port-connect');
        return {
          postMessage(msg) {
            ipcRenderer.send('discord:port-message', msg);
          },
          disconnect() {
            ipcRenderer.send('discord:port-disconnect');
            for (const fn of disconnectListeners) {
              try {
                fn();
              } catch {
                // ignorer
              }
            }
          },
          onMessage: {
            addListener(fn) {
              messageListeners.add(fn);
            }
          },
          onDisconnect: {
            addListener(fn) {
              disconnectListeners.add(fn);
            }
          }
        };
      }
    },
    storage: {
      local: {
        async get(defaults) {
          const current = await ipcRenderer.invoke('discord:storage-get');
          return { ...(defaults || {}), ...(current || {}) };
        }
      },
      onChanged: {
        addListener(fn) {
          storageListeners.add(fn);
        }
      }
    }
  };

  globalThis.chrome = chromeShim;

  const scripts = ipcRenderer.sendSync('discord:get-scripts');
  if (!scripts || !scripts.rtcSender || !scripts.content) {
    console.error('[desktop-bridge] Kunne ikke hente rtc-sender.js / content.js');
    return;
  }

  window.addEventListener('beforeunload', () => {
    try {
      globalThis.DWO?.stopContent?.();
    } catch {
      // ignorer
    }
    ipcRenderer.send('discord:port-disconnect');
  });

  const start = () => {
    try {
      vm.runInThisContext(scripts.rtcSender, { filename: 'extension/rtc-sender.js' });
      vm.runInThisContext(scripts.content, { filename: 'extension/content.js' });
    } catch (err) {
      console.error('[desktop-bridge] Kunne ikke starte capture-scripts:', err);
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

installCaptureBridge();
