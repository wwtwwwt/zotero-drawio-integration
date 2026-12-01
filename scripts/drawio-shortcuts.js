// Keep clipboard commands in the embedded Gecko document, independent of when
// the user pressed the modifier key or which editor panel last held focus.
(() => {
  EditorUi.prototype.installNativeClipboardHandler = function () {
    const ui = this;
    const graph = this.editor.graph;
    const container = graph.container;
    const clipboard = document.createElement("div");
    clipboard.contentEditable = "true";
    clipboard.tabIndex = -1;
    clipboard.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
    ui.clipboardElt = clipboard;
    let previousFocus;
    let plainPaste = false;

    function restoreFocus() {
      const restore = document.activeElement === clipboard;
      clipboard.remove();
      plainPaste = false;
      if (restore) {
        const target = previousFocus?.isConnected && previousFocus !== document.body ? previousFocus : container;
        target.focus({ preventScroll: true });
      }
    }

    function isCanvasTarget(target) {
      return !graph.isEditing() &&
        !ui.dialogs?.length && !document.querySelector("dialog[open]") &&
        (target === ui.typingShim || target === clipboard ||
          !target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']"));
    }

    function canHandle(target) {
      return isCanvasTarget(target) && graph.isEnabled() && !ui.isLocked() &&
        !graph.isMouseDown && !graph.popupMenuHandler?.isMenuShowing();
    }

    function isEditEnabled(command) {
      if (!canHandle(document.activeElement)) return false;
      if (command === "paste" || command === "paste-plain") return !graph.isCellLocked(graph.getDefaultParent());
      return ui.actions.get(command)?.isEnabled();
    }

    let updatePending = false;
    function updateEditMenu() {
      if (updatePending) return;
      updatePending = true;
      setTimeout(() => {
        updatePending = false;
        document.dispatchEvent(new Event("diagram-attachments:edit-state"));
      }, 0);
    }
    graph.getSelectionModel().addListener(mxEvent.CHANGE, updateEditMenu);
    document.addEventListener("focusin", updateEditMenu);
    document.addEventListener("focusout", updateEditMenu);

    document.addEventListener("diagram-attachments:can-edit", event => {
      const allowed = event.detail === null ? isCanvasTarget(document.activeElement) : isEditEnabled(event.detail);
      if (allowed) event.preventDefault();
    });
    document.addEventListener("diagram-attachments:run-edit", event => {
      if (!["delete", "selectAll", "undo", "redo"].includes(event.detail) || !isEditEnabled(event.detail)) return;
      ui.actions.get(event.detail).funct();
      event.preventDefault();
    });

    function prepareClipboard() {
      if (!clipboard.isConnected) previousFocus = document.activeElement;
      clipboard.textContent = "\u00a0";
      clipboard.style.left = container.scrollLeft + "px";
      clipboard.style.top = container.scrollTop + "px";
      if (!clipboard.isConnected) container.append(clipboard);
      clipboard.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(clipboard);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }

    // Zotero executes the OS edit command while this selection exists. Some
    // macOS menu commands arrive without a keydown inside the content document.
    document.addEventListener("diagram-attachments:prepare-clipboard", event => {
      if (!isEditEnabled(event.detail)) return;
      plainPaste = event.detail === "paste-plain";
      prepareClipboard();
      event.preventDefault();
    });
    document.addEventListener("diagram-attachments:finish-clipboard", restoreFocus);

    for (const type of ["copy", "cut"]) {
      document.addEventListener(type, event => {
        if (!event.isTrusted || !event.clipboardData || event.defaultPrevented ||
            !canHandle(event.target) || graph.isSelectionEmpty()) return;
        const cut = type === "cut";
        const selected = graph.getSelectionCells();
        const cells = cut ? graph.getCutCells(selected) : selected;
        const exported = mxUtils.sortCells(graph.getExportableCells(graph.model.getTopmostCells(cells)));
        if (!exported.length) return;
        const xml = mxUtils.getXml(graph.encodeCells(exported));
        event.clipboardData.setData("text/plain", xml);
        event.preventDefault();
        mxClipboard.copy(graph, exported);
        graph.lastPasteXml = cut ? null : xml;
        graph.pasteCounter = 0;
        if (cut) graph.removeCells(exported, false);
      }, true);
    }
    document.addEventListener("paste", event => {
      if (!event.isTrusted || !event.clipboardData || event.defaultPrevented || !canHandle(event.target) ||
          graph.isCellLocked(graph.getDefaultParent())) return;
      // pasteCells looks for binary clipboard items only when its fallback element is empty.
      ui.pasteCells(event, document.createElement("div"), true, true, plainPaste);
    }, true);

    document.addEventListener("keydown", event => {
      if (!event.target.closest?.(".da-panel input, .da-panel select, .da-inspector input, .da-inspector textarea")) return;
      // Keep Zotero/draw.io's document shortcuts away from the plugin's text controls.
      if (event.key === "Backspace" || event.key === "Delete" || event.metaKey || event.ctrlKey) {
        event.stopPropagation();
      }
    });
    document.addEventListener("keydown", event => {
      if (event.defaultPrevented || !canHandle(event.target) ||
          EditorUi.isComposingKeyEvent(event) || EditorUi.isAltGraphKeyEvent(event)) return;
      const accelerator = mxClient.IS_MAC ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();
      const editShortcut = accelerator && !event.altKey && ["a", "z", "y"].includes(key);
      if (!editShortcut && ((key !== "delete" && key !== "backspace") ||
          (!container.contains(event.target) && graph.isSelectionEmpty()))) return;
      const action = ui.keyHandler.resolveFunction(event);
      if (!action) return;
      action(event);
      mxEvent.consume(event);
    }, true);
    for (const code of [67, 86, 88]) ui.keyHandler.bindControlKey(code, null);
  };
})();
