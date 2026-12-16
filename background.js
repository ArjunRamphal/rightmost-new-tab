"use strict";

// Only tab placement changes. No tab is closed and no browser setting is written.
const windowStates = new Map();
const closingWindows = new Set();
let configuredNewTabURL = "about:newtab";

function acceptNewTabSetting(setting) {
  if (typeof setting.value === "string" && setting.value) {
    configuredNewTabURL = setting.value;
  }
}

// Read the configured page so custom new-tab extensions can also be recognized.
const settingReady = browser.browserSettings.newTabPageOverride.get({})
  .then(acceptNewTabSetting)
  .catch(() => {
    console.warn("Rightmost New Tab: could not read the configured New Tab page.");
  });

function isAvailableNewTab(tab) {
  if (!tab || tab.pinned || tab.hidden) return false;
  // A grouped blank tab belongs to its group; leave it there.
  if (typeof tab.groupId === "number" && tab.groupId !== -1) return false;
  const url = tab.url || "";
  return /^about:(?:blank|newtab)(?:[?#]|$)/.test(url) ||
    url === configuredNewTabURL;
}

function isExplicitNewTab(tab) {
  const url = (tab && tab.url) || "";
  return /^about:newtab(?:[?#]|$)/.test(url) ||
    (configuredNewTabURL !== "about:blank" && url === configuredNewTabURL);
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

  let createdReserved = false;
  let reserved = tabs.find(tab => tab.id === state.reservedId);
  if (!isAvailableNewTab(reserved)) {
    // Prefer an existing, fully loaded New Tab. Avoid adopting the temporary
    // about:blank that can appear while a real webpage is being created, but
    // allow adopting an explicit about:newtab (e.g. when opening a new window).
    reserved = [...tabs].reverse().find(tab =>
      isAvailableNewTab(tab) && (tab.status !== "loading" || isExplicitNewTab(tab)));
    if (!reserved) {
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

  if (state.closed) return;
  // Move just the reserved blank tab. The relative order of all page tabs
  // stays intact, including batches of links and restored tabs.
  const currentTabs = await browser.tabs.query({ windowId });
  const current = currentTabs.find(tab => tab.id === state.reservedId);
  if (!current || !isAvailableNewTab(current) || state.closed) return;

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

function requestReconcile(windowId, { fromMove = false } = {}) {
  if (!Number.isInteger(windowId) || windowId < 0 ||
      closingWindows.has(windowId)) return;
  let state = windowStates.get(windowId);
  if (!state) {
    state = {
      reservedId: null, dirty: false, running: false, closed: false,
      sawMove: false, allowTabsAfterReserved: false,
      recentCreations: []
    };
    windowStates.set(windowId, state);
  }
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

browser.tabs.onCreated.addListener(tab => requestReconcile(tab.windowId));
browser.tabs.onUpdated.addListener((_id, change, tab) => {
  if (["url", "status", "pinned", "hidden", "groupId"].some(key => key in change)) {
    requestReconcile(tab.windowId);
  }
});
browser.tabs.onMoved.addListener((_id, info) =>
  requestReconcile(info.windowId, { fromMove: true }));
browser.tabs.onRemoved.addListener((_id, info) => {
  if (info.isWindowClosing) forgetWindow(info.windowId);
  else requestReconcile(info.windowId);
});
browser.tabs.onDetached.addListener((_id, info) => requestReconcile(info.oldWindowId));
browser.tabs.onAttached.addListener((_id, info) => requestReconcile(info.newWindowId));
browser.windows.onCreated.addListener(window => requestReconcile(window.id));
browser.windows.onRemoved.addListener(forgetWindow);
browser.browserSettings.newTabPageOverride.onChange.addListener(setting => {
  acceptNewTabSetting(setting);
  void requestAllWindows();
});

void settingReady.then(requestAllWindows);
