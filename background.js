/**
 * Background script for vcstool repos shortcut extension
 * Monitors GitHub URL changes and notifies content scripts
 * Compatible with both Chrome and Firefox
 */

/**
 * Browser API compatibility layer
 */
const browserAPI = (() => {
  // Check if we're in Firefox or Chrome
  if (typeof browser !== "undefined") {
    // Firefox uses the browser global
    return browser;
  } else if (typeof chrome !== "undefined") {
    // Chrome uses the chrome global
    return chrome;
  }
  throw new Error("Extension API not available. This script must run in a browser extension environment with either Chrome or Firefox APIs.");
})();

/**
 * Configuration constants
 */
const CONFIG = {
  GITHUB_MATCH: /https:\/\/github\.com\//, // Regex to quickly verify we care about the navigated URL
  MESSAGE_TYPE: "VCSTOOL_REPOS_URL_CHANGE_DETECTED", // Message type sent to content script
  DEBUG: false, // Enable/disable verbose logging
};

/**
 * Logger utility for consistent logging
 */
const Logger = {
  info: (message, ...args) =>
    CONFIG.DEBUG && console.log(`[Background] ${message}`, ...args),
  warn: (message, ...args) => console.warn(`[Background] ${message}`, ...args),
  error: (message, ...args) =>
    console.error(`[Background] ${message}`, ...args),
};

/**
 * Navigation handler class to manage URL monitoring
 */
class NavigationHandler {
  /**
   * Check if URL matches GitHub pattern
   * @param {string} url - URL to check
   * @returns {boolean} True if URL is a GitHub URL
   */
  static isGitHubUrl(url) {
    return url && CONFIG.GITHUB_MATCH.test(url);
  }

  /**
   * Notify content script about URL change
   * @param {number} tabId - Tab ID
   * @param {string} url - New URL
   */
  static notifyTab(tabId, url) {
    // Fire-and-forget: don't await sendMessage. This prevents spurious
    // warnings from bubbling up in normal cases where content scripts
    // may not be present yet (SPA transitions, early navigation, etc.).
    NavigationHandler.sendMessageToTab(tabId, {
      type: CONFIG.MESSAGE_TYPE,
      url,
    }).then((ok) => {
      // Only log positive confirmation when DEBUG is enabled.
      if (ok && CONFIG.DEBUG) {
        Logger.info(`Notified tab ${tabId} about URL change: ${url}`);
      }
      // Do not log failures at warn/error level to avoid console noise.
    });
  }

  /**
   * Robust wrapper around browserAPI.tabs.sendMessage that works across
   * environments (Firefox `browser` promise-based API and Chrome
   * `chrome` callback-based API). Returns a Promise that resolves to true
   * when a receiver handled the message, or false otherwise.
   *
   * @param {number} tabId
   * @param {any} message
   * @returns {Promise<boolean>}
   */
  static sendMessageToTab(tabId, message) {
    return new Promise((resolve) => {
      try {
        // Try calling sendMessage and capture its return value. In
        // environments where it returns a Promise (Firefox), we'll handle
        // that below. In Chrome, `sendMessage` returns undefined and uses
        // the callback.
        const maybePromise = browserAPI.tabs.sendMessage(tabId, message, (response) => {
          // This callback path is used in Chrome. Check for runtime.lastError
          // to detect when no receiver exists.
          if (browserAPI.runtime && browserAPI.runtime.lastError) {
            // Downgrade this to debug/info so it doesn't spam the console in
            // normal operation. Developers can enable CONFIG.DEBUG for details.
            if (CONFIG.DEBUG) {
              Logger.info(
                `Failed to notify tab ${tabId}: ${browserAPI.runtime.lastError.message}`
              );
            }
            return resolve(false);
          }
          // No runtime.lastError - assume the message was delivered.
          resolve(true);
        });

        // If a Promise was returned (Firefox / promise polyfill), attach
        // handlers to it.
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise
            .then(() => resolve(true))
            .catch((err) => {
              if (CONFIG.DEBUG) {
                Logger.info(
                  `Failed to notify tab ${tabId}: ${err && err.message ? err.message : err}`
                );
              }
              resolve(false);
            });
        }
      } catch (err) {
        if (CONFIG.DEBUG) {
          Logger.info(
            `Failed to notify tab ${tabId}: ${err && err.message ? err.message : err}`
          );
        }
        resolve(false);
      }
    });
  }

  /**
   * Handle navigation events
   * @param {Object} details - Navigation details from webNavigation API
   * @param {string} eventType - Type of navigation event
   */
  static handleNavigation(details, eventType) {
    if (!details.tabId || !NavigationHandler.isGitHubUrl(details.url)) {
      return; // Ignore non-GitHub navigations or missing tab info
    }

    Logger.info(`${eventType}:`, details.url);
    NavigationHandler.notifyTab(details.tabId, details.url);
  }

  /**
   * Initialize navigation listeners
   */
  static init() {
    // SPA navigations (pushState/replaceState) on GitHub
    browserAPI.webNavigation.onHistoryStateUpdated.addListener((details) => {
      NavigationHandler.handleNavigation(details, "History state updated");
    });

    // Standard committed navigations (page loads, link clicks)
    browserAPI.webNavigation.onCommitted.addListener((details) => {
      NavigationHandler.handleNavigation(details, "Navigation committed");
    });

    // URL fragment (#hash) updates
    browserAPI.webNavigation.onReferenceFragmentUpdated.addListener(
      (details) => {
        NavigationHandler.handleNavigation(
          details,
          "Reference fragment updated"
        );
      }
    );

    // Tab updates (reload or load completion)
    browserAPI.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (
        changeInfo.status === "complete" &&
        NavigationHandler.isGitHubUrl(tab.url)
      ) {
        Logger.info("Tab updated:", tab.url);
        NavigationHandler.notifyTab(tabId, tab.url);
      }
    });

    Logger.info("Navigation handlers initialized");
  }
}

// Initialize the extension (entry point for background service worker)
NavigationHandler.init();
