// Keep draw.io's export options and renderers. Zotero owns the destination
// because its embedded editor has neither a download manager nor popup windows.
(() => {
  function deliver(mode, filename, mime, data, base64, printFrame) {
    window.parent.postMessage(JSON.stringify({
      event: "diagram-export", mode, filename, mime, data, base64: !!base64, printFrame,
    }), window.location.origin);
  }

  function chooseDestination(ui, filename, data, mime, base64, allowTab, save, defaultMode) {
    const modes = allowTab ? ["download", "_blank"] : ["download"];
    const dialog = new SaveDialog(ui, filename, (input, mode) => {
      ui.hideDialog(null, null, dialog.container);
      save(mode === "_blank" ? "open" : "save", input.value);
    }, allowTab ? [] : ["_blank"], data, mime, base64, defaultMode, null, modes);
    ui.showDialog(dialog.container, 420, 114, true, true);
    dialog.init();
  }

  EditorUi.prototype.saveLocalFile = function (data, filename, mime, base64, format,
    allowBrowser, allowTab, defaultExtension, defaultMode) {
    const canPreview = allowTab ?? (format !== "vsdx" && format !== "mp4");
    chooseDestination(this, filename, data, mime, base64, canPreview, (mode, name) => {
      if (mime === "text/xml" && !/\.(drawio|xml|svg|html)$/i.test(name)) {
        name += "." + (defaultExtension || "drawio");
      }
      deliver(mode, name, mime, data, base64);
    }, defaultMode);
  };

  EditorUi.prototype.doSaveLocalFile = function (data, filename, mime, base64) {
    deliver("save", filename, mime, data, base64);
  };
  // The clickable thumbnail in SaveDialog bypasses its destination selector.
  EditorUi.prototype.openInNewWindow = function (data, mime, base64) {
    deliver("open", this.getBaseFilename(), mime, data, base64);
  };

  // The offline PDF menu normally renders into window.open(). Give the same
  // paginator a live, script-free document so Gecko can print it to PDF.
  function renderPdf(ui, options, mode, filename) {
    const frame = document.createElement("iframe");
    frame.id = "zotero-print-" + crypto.randomUUID();
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;left:-10000px;width:1024px;height:768px;border:0";
    document.body.append(frame);
    const open = mxPrintPreview.prototype.open;
    try {
      mxPrintPreview.prototype.open = function (css, target, ...args) {
        if (!this.wnd && !target) {
          target = frame.contentWindow;
          const doc = target.document;
          doc.open();
          doc.writeln("<!doctype html><html><head>");
          this.writeHead(doc, css);
          doc.writeln("</head><body>");
        }
        return open.call(this, css, target, ...args);
      };
      const preview = ui.print(true, options);
      if (!preview?.wnd) {
        frame.remove();
        return;
      }
      PrintDialog.waitForResources(preview.wnd, () => {
        deliver(mode, filename, "application/pdf", null, false, frame.id);
      }, PrintDialog.printTimeout);
    } catch (error) {
      frame.remove();
      ui.handleError(error);
    } finally {
      mxPrintPreview.prototype.open = open;
      if (document.activeElement === frame) ui.editor.graph.container.focus({ preventScroll: true });
    }
  }

  const showPrintDialog = EditorUi.prototype.showPrintDialog;
  EditorUi.prototype.showPrintDialog = function (title, handler, button) {
    if (title !== mxResources.get("formatPdf") || handler) {
      return showPrintDialog.apply(this, arguments);
    }
    const dialog = new PrintDialog(this, title, (_preview, options) => {
      chooseDestination(this, this.getBaseFilename(true) + ".pdf", null, "application/pdf", false,
        true, (mode, name) => renderPdf(this, options, mode, name));
    }, button);
    // Native printing produces a PDF without an embedded editable diagram.
    dialog.container.querySelector("#gePrintDlgInclude")?.closest(".geDialogCheckRow")?.remove();
    this.showDialog(dialog.container, 360, null, true, true);
  };
})();
