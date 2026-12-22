"use strict";

// Only tab placement changes. No tab is closed and no browser setting is written.
const windowStates = new Map();
const closingWindows = new Set();
let configuredNewTabURL = "about:newtab";
let configuredHomeURL = "";

function acceptNewTabSetting(setting) {
  if (typeof setting.value === "string" && setting.value) {
    configuredNewTabURL = setting.value;
  }
}

function acceptHomeSetting(setting) {
  if (typeof setting.value === "string" && setting.value) {
    const first = setting.value.split("|")[0].trim();
    if (/^(?:about:|moz-extension:)/.test(first)) {
      configuredHomeURL = first;
    } else {
      configuredHomeURL = "";
    }
  }
}

// Read the configured pages so custom new-tab/home extensions can be recognized.
const settingReady = Promise.all([
  browser.browserSettings.newTabPageOverride.get({})
    .then(acceptNewTabSetting)
    .catch(() => {
      console.warn("Rightmost New Tab: could not read the configured New Tab page.");
    }),
  browser.browserSettings.homepageOverride.get({})
    .then(acceptHomeSetting)
    .catch(() => {})
]);

function isAvailableNewTab(tab) {
  if (!tab || tab.pinned || tab.hidden) return false;
  // A grouped blank tab belongs to its group; leave it there.
  if (typeof tab.groupId === "number" && tab.groupId !== -1) return false;
  const url = tab.url || "";
  return /^about:(?:blank|newtab|home)(?:[?#]|$)/.test(url) ||
    /^chrome:\/\/browser\/content\/blanktab\.html(?:[?#]|$)/.test(url) ||
    url === configuredNewTabURL ||
    (configuredHomeURL !== "" && url === configuredHomeURL);
}

function isExplicitNewTab(tab) {
  const url = (tab && tab.url) || "";
  return /^about:(?:newtab|home)(?:[?#]|$)/.test(url) ||
    /^chrome:\/\/browser\/content\/blanktab\.html(?:[?#]|$)/.test(url) ||
    (configuredNewTabURL !== "about:blank" && url === configuredNewTabURL) ||
    (configuredHomeURL !== "" && configuredHomeURL !== "about:blank" && url === configuredHomeURL);
}

function isAdoptableNewTab(tab) {
  return isAvailableNewTab(tab) && (tab.status !== "loading" || isExplicitNewTab(tab));
}

function isInitializingTab(tab) {
  if (!tab || tab.pinned || tab.hidden) return false;
  if (typeof tab.groupId === "number" && tab.groupId !== -1) return false;
  const url = tab.url || "";
  if (url === "") return true;
  return isAvailableNewTab(tab) && tab.status === "loading";
}

async function reconcile(windowId, state, sawMove) {
  await settingReady;
  if (state.closed) return;

  let window;
  try {
    window = await browser.windows.get(windowId);
  } catch (_) {
    return; // A window may disappear between an event and its handler.
  }
  if (window.type !== "normal" || state.closed) return;

  const tabs = (await browser.tabs.query({ windowId }))
    .sort((a, b) => a.index - b.index);
  if (tabs.length === 0 || state.closed) return;

  if (state.suppressed) {
    // The user explicitly closed the reserved New Tab. Stay inactive in this
    // window until the user opens a new New Tab (e.g. Ctrl+T or "+").
    let resumedTab = null;
    for (const tab of tabs) {
      if (!state.resumeCandidateIds.has(tab.id)) continue;
      if (isAdoptableNewTab(tab)) {
        resumedTab = tab;
        break;
      }
      if (!isAvailableNewTab(tab)) {
        state.resumeCandidateIds.delete(tab.id);
      }
    }
    if (!resumedTab) return;
    state.suppressed = false;
    state.resumeCandidateIds.clear();
    state.reservedId = resumedTab.id;
    state.allowTabsAfterReserved = false;
  }

  let createdReserved = false;
  let reserved = tabs.find(tab => tab.id === state.reservedId);
  if (!isAvailableNewTab(reserved)) {
    // Prefer an existing, fully loaded New Tab (or an explicit about:newtab /
    // about:home). Avoid adopting a temporary loading about:blank that can
    // appear while a real webpage or a new window (Ctrl+N) is still loading.
    reserved = [...tabs].reverse().find(isAdoptableNewTab);
    if (!reserved) {
      // Wait if a tab is still initializing (e.g. Ctrl+N starting with an empty
      // URL or loading about:blank before transitioning to about:home / about:newtab).
      if (tabs.some(isInitializingTab)) {
        return;
      }
      if (state.closed) return;
      const now = Date.now();
      state.recentCreations = state.recentCreations.filter(time => now - time < 2000);
      // Omitting url opens the user's configured New Tab page. active:false
      // preserves focus on the page the user was viewing.
      const properties = {
        windowId,
        index: tabs.length,
        active: false
      };
      // A custom New Tab page that redirects to an unrecognized URL must not
      // cause an endless stream of replacement tabs. Fall back to about:blank.
      if (state.recentCreations.length >= 3) properties.url = "about:blank";
      state.recentCreations.push(now);
      reserved = await browser.tabs.create(properties);
      createdReserved = true;
    }
    state.reservedId = reserved.id;
    state.allowTabsAfterReserved = false;
  }

  if (state.closed || state.suppressed) return;
  // Move just the reserved blank tab. The relative order of all page tabs
  // stays intact, including batches of links and restored tabs.
  const currentTabs = await browser.tabs.query({ windowId });
  const current = currentTabs.find(tab => tab.id === state.reservedId);
  if (!current || !isAvailableNewTab(current) || state.closed || state.suppressed) return;

  if (current.index === currentTabs.length - 1) {
    state.allowTabsAfterReserved = false;
    return;
  }

  // If the user manually dragged a tab past the reserved New Tab (or dragged
  // the reserved New Tab left), respect that placement until it returns to the
  // end or is replaced.
  if (sawMove && !createdReserved) {
    state.allowTabsAfterReserved = true;
    return;
  }

  if (!state.allowTabsAfterReserved) {
    await browser.tabs.move(current.id, { index: -1 });
  }
}

function getOrCreateState(windowId) {
  let state = windowStates.get(windowId);
  if (!state) {
    state = {
      reservedId: null, dirty: false, running: false, closed: false,
      sawMove: false, allowTabsAfterReserved: false,
      suppressed: false, suppressedAt: 0, lastTabCreatedAt: 0,
      resumeCandidateIds: new Set(),
      recentCreations: []
    };
    windowStates.set(windowId, state);
  }
  return state;
}

function requestReconcile(windowId, { fromMove = false } = {}) {
  if (!Number.isInteger(windowId) || windowId < 0 ||
      closingWindows.has(windowId)) return;
  const state = getOrCreateState(windowId);
  state.dirty = true;
  if (fromMove) state.sawMove = true;
  if (state.running) return;
  state.running = true;

  // Serialize per window and merge overlapping events. Our own create/move
  // events request another check, which makes no further changes once stable.
  Promise.resolve().then(async () => {
    while (state.dirty && !state.closed) {
      const sawMove = state.sawMove;
      state.dirty = false;
      state.sawMove = false;
      try {
        await reconcile(windowId, state, sawMove);
      } catch (_) {
        // A tab can be closed or detached while an asynchronous call is pending.
        // Its next tab/window event will schedule a fresh snapshot.
        if (!state.closed) {
          console.warn("Rightmost New Tab: a tab changed during placement.");
        }
      }
    }
  }).finally(() => {
    state.running = false;
    if (state.dirty && !state.closed) requestReconcile(windowId);
  });
}

function forgetWindow(windowId) {
  closingWindows.add(windowId);
  const state = windowStates.get(windowId);
  if (state) state.closed = true;
  windowStates.delete(windowId);
}

async function requestAllWindows() {
  try {
    for (const window of await browser.windows.getAll({ windowTypes: ["normal"] })) {
      requestReconcile(window.id);
    }
  } catch (_) {
    // Firefox may be shutting down.
  }
}

// Window of time (ms) in which a paired tab creation + reserved-tab removal
// is treated as Firefox replacing the lone New Tab (e.g. Ctrl+Shift+T) rather
// than the user manually closing the New Tab.
const REPLACE_PAIR_MS = 250;

browser.tabs.onCreated.addListener(tab => {
  const state = getOrCreateState(tab.windowId);
  const now = Date.now();
  state.lastTabCreatedAt = now;
  if (state.suppressed) {
    if (now - state.suppressedAt < REPLACE_PAIR_MS) {
      // Firefox removed the reserved New Tab and immediately created a
      // restored tab in its place; do not stay suppressed.
      state.suppressed = false;
      state.suppressedAt = 0;
      state.resumeCandidateIds.clear();
    } else {
      state.resumeCandidateIds.add(tab.id);
    }
  }
  requestReconcile(tab.windowId);
});
browser.tabs.onUpdated.addListener((tabId, change, tab) => {
  const state = windowStates.get(tab.windowId);
  const reservedNavigated = state && tabId === state.reservedId && !isAvailableNewTab(tab);
  if (reservedNavigated ||
      ["url", "status", "pinned", "hidden", "groupId"].some(key => key in change)) {
    requestReconcile(tab.windowId);
  }
});
browser.tabs.onMoved.addListener((_id, info) =>
  requestReconcile(info.windowId, { fromMove: true }));
browser.tabs.onRemoved.addListener((tabId, info) => {
  if (info.isWindowClosing) {
    forgetWindow(info.windowId);
    return;
  }
  const state = windowStates.get(info.windowId);
  if (state) {
    state.resumeCandidateIds.delete(tabId);
    if (tabId === state.reservedId) {
      state.reservedId = null;
      state.allowTabsAfterReserved = false;
      state.resumeCandidateIds.clear();
      if (Date.now() - state.lastTabCreatedAt < REPLACE_PAIR_MS) {
        // Firefox just created a restored tab and removed the lone New Tab
        // in its place; create a replacement New Tab on the right.
        requestReconcile(info.windowId);
        return;
      }
      // Respect the user closing the reserved New Tab instead of recreating it.
      state.suppressed = true;
      state.suppressedAt = Date.now();
      return;
    }
  }
  requestReconcile(info.windowId);
});
browser.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
  for (const [windowId, state] of windowStates) {
    if (state.reservedId === removedTabId) {
      state.reservedId = null;
      state.allowTabsAfterReserved = false;
      requestReconcile(windowId);
      break;
    }
  }
});
browser.tabs.onDetached.addListener((_id, info) => requestReconcile(info.oldWindowId));
browser.tabs.onAttached.addListener((_id, info) => requestReconcile(info.newWindowId));
browser.windows.onCreated.addListener(window => requestReconcile(window.id));
browser.windows.onRemoved.addListener(forgetWindow);
browser.browserSettings.newTabPageOverride.onChange.addListener(setting => {
  acceptNewTabSetting(setting);
  void requestAllWindows();
});
if (browser.browserSettings.homepageOverride &&
    browser.browserSettings.homepageOverride.onChange) {
  browser.browserSettings.homepageOverride.onChange.addListener(setting => {
    acceptHomeSetting(setting);
    void requestAllWindows();
  });
}

void settingReady.then(requestAllWindows);
