// Edit mode, loaded only by edit/server.py (the published pages never load it): text elements become
// editable in place and "保存" writes the changed ones back into the page's HTML file.
(function () {
  "use strict";
  var config = window.__EDIT__;
  if (!config) {
    return;
  }
  var STATE_KEY = "edit-state:" + config.path;
  var editing = false;
  var baseline = new Map();
  var roots = Array.prototype.filter.call(document.querySelectorAll("[data-edit-id]"), function (el) {
    return !el.parentElement.closest("[data-edit-id]");
  });
  var plainOnly = (function () {
    var probe = document.createElement("div");
    probe.contentEditable = "plaintext-only";
    return probe.contentEditable === "plaintext-only";
  })();

  var style = document.createElement("style");
  style.textContent =
    ".edit-bar{position:fixed;right:16px;bottom:16px;z-index:2147483000;display:flex;flex-wrap:wrap;gap:6px;" +
    "align-items:center;max-width:calc(100vw - 32px);padding:8px;border:1px solid GrayText;border-radius:8px;" +
    "background:Canvas;color:CanvasText;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.18)}" +
    ".edit-bar button{font:inherit;padding:4px 10px;border:1px solid GrayText;border-radius:6px;" +
    "background:ButtonFace;color:ButtonText;cursor:pointer}" +
    ".edit-bar button[hidden]{display:none}" +
    ".edit-bar__status{padding:0 4px}.edit-bar__status--error{color:#d33}" +
    "html.edit-mode [data-edit-root]{outline:1px dashed rgba(127,127,127,.55);outline-offset:2px;cursor:text}" +
    "html.edit-mode [data-edit-root]:focus{outline:2px solid #3b82f6}" +
    "html.edit-mode .edit-changed{background:rgba(255,196,0,.22)}";
  document.head.appendChild(style);

  var bar = document.createElement("div");
  bar.className = "edit-bar";
  bar.innerHTML =
    '<button type="button" data-act="toggle">编辑</button>' +
    '<button type="button" data-act="save" hidden>保存</button>' +
    '<button type="button" data-act="revert" hidden>撤销未保存</button>' +
    '<button type="button" data-act="open" hidden>全部展开</button>' +
    '<span class="edit-bar__status" role="status"></span>';
  document.body.appendChild(bar);
  var statusEl = bar.querySelector(".edit-bar__status");

  function button(act) {
    return bar.querySelector('[data-act="' + act + '"]');
  }

  function status(text, error) {
    statusEl.textContent = text || "";
    statusEl.classList.toggle("edit-bar__status--error", !!error);
  }

  var VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|param)$/;
  var BOOLEAN = /^(disabled|checked|hidden|open|controls|playsinline|muted|autoplay|loop|defer|async|readonly|required|selected|multiple|popover|novalidate|reversed)$/;
  var SKIP_ATTR = /^(data-edit-id|data-edit-root|contenteditable|spellcheck)$/;

  function escapeText(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;");
  }

  // the element's HTML as it is written back: like innerHTML, but without the edit ids and editing
  // attributes, and with boolean attributes bare (disabled, not disabled="") as the pages write them
  function serialize(node) {
    var out = "";
    Array.prototype.forEach.call(node.childNodes, function (child) {
      if (child.nodeType === 3) {
        out += escapeText(child.data);
      } else if (child.nodeType === 8) {
        out += "<!--" + child.data + "-->";
      } else if (child.nodeType === 1) {
        var tag = child.localName;
        out += "<" + tag;
        Array.prototype.forEach.call(child.attributes, function (a) {
          if (SKIP_ATTR.test(a.name)) {
            return;
          }
          out += a.value === "" && BOOLEAN.test(a.name) ? " " + a.name :
            " " + a.name + '="' + a.value.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"';
        });
        out += ">";
        if (!VOID.test(tag)) {
          out += serialize(child) + "</" + tag + ">";
        }
      }
    });
    return out;
  }

  var clean = serialize;

  function changedRoots() {
    return roots.filter(function (el) {
      return baseline.has(el) && clean(el) !== baseline.get(el);
    });
  }

  function refreshCount() {
    var n = changedRoots().length;
    roots.forEach(function (el) {
      el.classList.toggle("edit-changed", baseline.has(el) && clean(el) !== baseline.get(el));
    });
    if (n) {
      status(n + " 处未保存");
    }
  }

  function setEditing(on) {
    editing = on;
    document.documentElement.classList.toggle("edit-mode", on);
    roots.forEach(function (el) {
      if (on) {
        if (!baseline.has(el)) {
          baseline.set(el, clean(el));
        }
        el.setAttribute("data-edit-root", "");
        el.contentEditable = plainOnly ? "plaintext-only" : "true";
        el.spellcheck = false;
      } else {
        el.removeAttribute("contenteditable");
        el.removeAttribute("data-edit-root");
      }
    });
    button("toggle").textContent = on ? "退出编辑" : "编辑";
    ["save", "revert", "open"].forEach(function (act) {
      button(act).hidden = !on;
    });
    if (on && !changedRoots().length) {
      status("点文字直接改；Ctrl+S 保存");
    }
  }

  function remember(extra) {
    var open = [];
    Array.prototype.forEach.call(document.querySelectorAll("details"), function (d, i) {
      if (d.open) {
        open.push(i);
      }
    });
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify(Object.assign({
        y: window.scrollY, open: open, editing: editing
      }, extra || {})));
    } catch (e) {
      // no session storage: the page just loads fresh
    }
  }

  function restore() {
    var state;
    try {
      state = JSON.parse(sessionStorage.getItem(STATE_KEY) || "null");
      sessionStorage.removeItem(STATE_KEY);
    } catch (e) {
      state = null;
    }
    if (!state) {
      return;
    }
    var all = document.querySelectorAll("details");
    (state.open || []).forEach(function (i) {
      if (all[i]) {
        all[i].open = true;
      }
    });
    if (state.editing) {
      setEditing(true);
    }
    if (state.message) {
      status(state.message);
    }
    requestAnimationFrame(function () {
      window.scrollTo(0, state.y || 0);
    });
  }

  function save() {
    var changed = changedRoots();
    if (!changed.length) {
      status("没有改动");
      return;
    }
    var edits = changed.map(function (el) {
      return { id: Number(el.getAttribute("data-edit-id")), html: clean(el) };
    });
    status("保存中…");
    fetch("/edit/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: config.path, hash: config.hash, edits: edits })
    }).then(function (response) {
      return response.json().then(function (body) {
        if (!response.ok) {
          throw new Error(body.error || response.status);
        }
        return body;
      });
    }).then(function (body) {
      var message = "已保存 " + edits.length + " 处到 " + body.file + "（还没提交）";
      config.hash = body.hash;
      if (body.reload) {
        // elements were added or removed: the ids after them moved, so load the page again
        baseline.clear();
        remember({ message: message });
        window.location.reload();
        return;
      }
      changed.forEach(function (el) {
        baseline.set(el, clean(el));
      });
      refreshCount();
      status(message);
    }).catch(function (error) {
      status("保存失败：" + error.message, true);
    });
  }

  function revert() {
    changedRoots().forEach(function (el) {
      el.innerHTML = baseline.get(el);
    });
    refreshCount();
    status("已撤销未保存的改动");
  }

  bar.addEventListener("click", function (event) {
    var act = event.target.getAttribute && event.target.getAttribute("data-act");
    if (act === "toggle") {
      setEditing(!editing);
    } else if (act === "save") {
      save();
    } else if (act === "revert") {
      revert();
    } else if (act === "open") {
      var details = document.querySelectorAll("details");
      var anyClosed = Array.prototype.some.call(details, function (d) { return !d.open; });
      Array.prototype.forEach.call(details, function (d) { d.open = anyClosed; });
      event.target.textContent = anyClosed ? "全部收起" : "全部展开";
    }
  });

  document.addEventListener("input", function (event) {
    if (editing && event.target.closest && event.target.closest("[data-edit-root]")) {
      refreshCount();
    }
  });

  // a click on an editable summary places the caret instead of opening or closing its details
  document.addEventListener("click", function (event) {
    if (editing && event.target.closest && event.target.closest("summary[data-edit-root], summary [data-edit-root]")) {
      event.preventDefault();
    }
  }, true);

  document.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      if (editing) {
        event.preventDefault();
        save();
      }
      return;
    }
    var root = editing && event.target.closest && event.target.closest("[data-edit-root]");
    if (!root) {
      return;
    }
    var inSummary = !!root.closest("summary");
    if (event.key === "Escape") {
      root.blur();
    } else if (event.key === "Enter") {
      // Enter would split the element into new ones; Shift+Enter is a line break (<br>) in text blocks
      event.preventDefault();
      if (event.shiftKey && !inSummary && !/^H[1-6]$/.test(root.tagName)) {
        var selection = window.getSelection();
        var range = selection.getRangeAt(0);
        var br = document.createElement("br");
        range.deleteContents();
        range.insertNode(br);
        range.setStartAfter(br);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        refreshCount();
      }
    } else if (event.key === " " && inSummary) {
      // a space in a summary would toggle its details
      event.preventDefault();
      document.execCommand("insertText", false, " ");
    }
  });

  // pasted text arrives without its formatting
  document.addEventListener("paste", function (event) {
    if (editing && event.target.closest && event.target.closest("[data-edit-root]")) {
      event.preventDefault();
      document.execCommand("insertText", false, (event.clipboardData || window.clipboardData).getData("text/plain"));
    }
  });

  window.addEventListener("beforeunload", function (event) {
    if (changedRoots().length) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  restore();
})();
