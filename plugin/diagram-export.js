"use strict";

async function chooseDiagramExportPath(window, filename) {
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const picker = new FilePicker();
  picker.init(window, strings.exportTitle, picker.modeSave);
  picker.defaultString = filename;
  const extension = filename.match(/\.([a-z0-9]+)$/i)?.[1];
  if (extension) {
    picker.defaultExtension = extension;
    picker.appendFilter(extension.toUpperCase(), "*." + extension);
  }
  picker.appendFilters(picker.filterAll);
  const result = await picker.show();
  return result === picker.returnOK || result === picker.returnReplace ? picker.file : null;
}

async function exportDiagramPDF(frame, path, title) {
  const settings = Cc["@mozilla.org/gfx/printsettings-service;1"]
    .getService(Ci.nsIPrintSettingsService).createNewPrintSettings();
  const directory = await IOUtils.createUniqueDirectory(
    path ? PathUtils.parent(path) : Zotero.getTempDirectory().path, "zotero-drawio-pdf");
  const temporary = PathUtils.join(directory, /\.pdf$/i.test(title) ? title : title + ".pdf");
  let opened = false;
  try {
    // The macOS print backend needs an initialized printer even for PDF output.
    settings.printerName = "Mozilla Save to PDF";
    settings.isInitializedFromPrinter = settings.isInitializedFromPrefs = true;
    settings.paperSizeUnit = Ci.nsIPrintSettings.kPaperSizeInches;
    settings.paperWidth = 8.5;
    settings.paperHeight = 11;
    settings.outputFormat = Ci.nsIPrintSettings.kOutputFormatPDF;
    settings.outputDestination = Ci.nsIPrintSettings.kOutputDestinationFile;
    settings.toFileName = temporary;
    settings.printSilent = true;
    settings.printBGColors = settings.printBGImages = true;
    settings.usePageRuleSizeAsPaperSize = true;
    for (const edge of ["Top", "Bottom", "Left", "Right"]) settings["margin" + edge] = 0;
    for (const edge of ["Left", "Center", "Right"]) {
      settings["headerStr" + edge] = settings["footerStr" + edge] = "";
    }
    await frame.contentWindow.browsingContext.print(settings);
    if (path) {
      await IOUtils.move(temporary, path);
    } else {
      Zotero.launchFile(temporary);
      opened = true;
    }
  } finally {
    if (!opened) await IOUtils.remove(directory, { recursive: true, ignoreAbsent: true }).catch(Zotero.logError);
  }
}

async function showDiagramExport(payload) {
  const page = editorAssets.origin + "/web/preview.html";
  const id = Services.uuid.generateUUID().toString().slice(1, -1);
  const blank = "about:blank#" + id;
  const viewer = Zotero.openInViewer(blank);
  // The viewer normally switches to a remote process on navigation. Keep
  // this browser local for the same content-only bridge used by the editor.
  let browser;
  const deadline = Date.now() + 10000;
  while (!viewer.closed && Date.now() < deadline) {
    if (!browser && viewer.viewerOriginalURI === blank) {
      const original = viewer.document.querySelector("browser");
      browser = viewer.document.createXULElement("browser");
      browser.setAttribute("type", "content");
      browser.setAttribute("flex", "1");
      browser.setAttribute("disableglobalhistory", "true");
      browser.setAttribute("src", page);
      original.replaceWith(browser);
      viewer.gBrowser = browser;
      viewer.browser = browser;
    }
    const doc = browser?.contentDocument;
    if (doc?.documentURI === page && !browser.contentPrincipal.isSystemPrincipal &&
        doc.documentElement.dataset.drawioViewerReady === "true") {
      const event = doc.createEvent("CustomEvent");
      event.initCustomEvent(EVENT_PREFIX + "preview", false, false, JSON.stringify({
        ...payload, blank: strings.previewBlank, failed: strings.previewFailed,
        previous: strings.previewPrevious, next: strings.previewNext,
      }));
      doc.dispatchEvent(event);
      viewer.document.title = payload.title;
      return;
    }
    await Zotero.Promise.delay(50);
  }
  if (!viewer.closed) {
    viewer.close();
    throw new Error("The export viewer did not load");
  }
}

async function exportDiagram(session, detail) {
  const { mode, filename, mime, data, base64, printFrame } = JSON.parse(detail);
  if (!["save", "open"].includes(mode) || typeof filename !== "string" ||
      typeof mime !== "string" || typeof base64 !== "boolean") return;
  const title = Zotero.File.getValidFileName(filename) || strings.untitled;
  let frame;
  if (printFrame != null) {
    if (mime !== "application/pdf" || !/^zotero-print-[\da-f-]{36}$/.test(printFrame)) return;
    const editor = session.content.querySelector("iframe").contentDocument;
    frame = editor.getElementById(printFrame);
    // document.open() gives the generated document its creator's URI in Gecko.
    if (frame?.localName !== "iframe" || frame.hasAttribute("src") ||
        frame.getAttribute("sandbox") !== "allow-same-origin" ||
        frame.contentDocument?.documentURI !== editor.documentURI) return;
  } else if (typeof data !== "string") {
    return;
  }

  try {
    const path = mode === "save" ? await chooseDiagramExportPath(session.window, title) : null;
    if ((mode === "save" && !path) || session.closed || (frame && !frame.isConnected)) return;
    if (frame) {
      await exportDiagramPDF(frame, path, title);
    } else if (mode === "open") {
      await showDiagramExport({ title, mime, data, base64 });
    } else {
      const bytes = base64 ? Uint8Array.fromBase64(data) :
        new TextEncoder().encode(data);
      await writeAtomic(path, bytes);
    }
  } finally {
    frame?.remove();
  }
}
