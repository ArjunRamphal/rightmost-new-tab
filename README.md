# Rightmost New Tab (Firefox desktop)

Version 1.0.1. Requires Firefox 140 or newer.

Keeps an unused New Tab at the far right of each normal browser window.
When a webpage opens after it, the unused tab moves back to the end. When you
type a URL or search into that final New Tab, a replacement is created in the
background. If you close the reserved New Tab yourself, it stays closed instead
of reopening automatically; normal rightmost behavior resumes if you open a New
Tab again (for example with `Ctrl+T` or `+`).

Manual tab dragging is respected: dragging a tab past the rightmost New Tab
(or dragging the New Tab to the left) leaves it where you dropped it instead of
snapping it back. Normal rightmost behavior resumes automatically once the New
Tab returns to the far right or is replaced. Opening a new window (`Ctrl+N`)
adopts its initial New Tab rather than creating a duplicate blank tab.

It uses your configured New Tab page, including Firefox Home or a blank page.
It preserves the relative order of webpage tabs and does not switch focus when
creating a replacement. It does not close tabs, merge duplicate blank tabs,
change preferences, or inject scripts into websites.

## Install (recommended, signed release)

A Mozilla-signed `.xpi` is available on the [Releases](https://github.com/ArjunRamphal/rightmost-new-tab/releases) page for permanent installation in standard Firefox:

1. Download the latest signed `.xpi` (`rightmost-new-tab-1.0.1.xpi` or newer) from the [Releases](https://github.com/ArjunRamphal/rightmost-new-tab/releases) page.
2. Open `about:addons` in Firefox, click the gear menu, and choose **Install Add-on From File...** (or drag and drop the `.xpi` file into Firefox).
3. Accept Firefox's installation prompt.

## Try it from source (temporary installation)

1. Clone or download this repository (or package `manifest.json`, `background.js`, and `README.md` into `Rightmost-New-Tab.zip` with `manifest.json` at the root).
2. In Firefox's address bar, enter `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...**.
4. Select `manifest.json` from this folder (or select `Rightmost-New-Tab.zip`).

Try opening a link in a new tab, opening a new window (`Ctrl+N`), dragging a page tab
past the last blank tab (it stays where you drop it), and using the last blank tab to visit a website.

This is an unsigned extension. Firefox removes temporary extensions when it
restarts. To undo it sooner, click **Remove** on the extension's card in
`about:debugging`. Existing webpage tabs remain open; the spare blank tab can
then be closed normally.

## Keep it installed after Firefox restarts

Normal Firefox requires Mozilla signing for permanent installation.

1. Go to https://addons.mozilla.org/developers/addon/submit/ and sign in with a
   Mozilla account. Accept the developer agreement if this is your first upload.
2. Choose **On your own** (self-distribution / unlisted). This requests signing
   without publishing a public add-on listing.
3. Upload the original **Rightmost-New-Tab.zip**. Keep all files in the archive
   at their current paths; `manifest.json` is at its root.
4. Follow the validator's prompts. The JavaScript is the complete readable
   source, with no compilation, minification, build step, or extra source bundle.
   Select desktop platforms if asked.
5. Once Mozilla signs it, download the signed `.xpi` from your submissions page.
   Signing may require review; it is not guaranteed or instantaneous.
6. Remove the temporary copy in `about:debugging`. Then open `about:addons`,
   click the gear menu, choose **Install Add-on From File…**, and select the
   signed `.xpi`. Accept Firefox's installation prompt.

You do not need to disable signature checks or change `about:config` settings.
Only the signed XPI is a permanent installation package; renaming this ZIP to
XPI does not sign it.

## Permissions and privacy

- `tabs`: reads tab URLs and positions to recognize unused New Tab pages and
  maintain their position. URLs are used only in memory.
- `browserSettings`: reads the configured New Tab URL so a custom New Tab page
  can be recognized. The extension does not write browser settings.

The extension has no telemetry, account, persistent browsing log, external
network requests, host permissions, or content scripts. A custom New Tab page
can still make its own normal network requests independently of this extension.

## Practical limits

- It reacts to Firefox tab events, so a newly opened tab may briefly appear to
  the right of the spare tab before the spare tab moves back to the end.
- It leaves pinned, hidden, and grouped blank tabs in place and creates or reuses
  a separate ungrouped spare tab. Pop-up windows are ignored. Private windows
  are handled only if you explicitly allow the add-on in private browsing.
- Custom New Tab pages that redirect to changing URLs, or other extensions
  that continually reorder tabs, may conflict with this behavior. After three
  rapid automatic replacements it uses a plain blank page to stop a redirect
  loop from creating tabs indefinitely.
- Pressing Ctrl+T still opens another tab normally. Existing extra blank tabs
  are preserved rather than automatically closed.

Validation: the tab-event logic was tested in a simulated WebExtensions API,
covering navigation, bursts of tabs, focus, multiple windows, window closing,
dragging tabs between windows, grouped/pinned/hidden tabs, and custom New Tab
URLs. This package has not been tested inside a running Firefox instance here.

## AI declaration

Parts of this extension's code and documentation were written and refined with the assistance of AI coding tools, and reviewed and tested by the author.

## Mozilla documentation

- Temporary installation:
  https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/
- Signing requirements:
  https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/
- Submission steps:
  https://extensionworkshop.com/documentation/publish/submitting-an-add-on/
