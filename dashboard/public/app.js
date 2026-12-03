(function () {
  "use strict";

  /* ───────── Helpers ───────── */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmt(n) { return typeof n === "number" ? n.toLocaleString("en-US") : n; }
  function fetchJson(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  function fetchText(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }); }
  function baseName(p) { return String(p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop(); }

  var PALETTE = ["#7fa6ef", "#3e74d6", "#9a9ea6", "#2f5aa8", "#c4d6f5", "#6b6f77", "#7fa6ef", "#c4c7cc", "#4a6fa8", "#8aa6d6"];
  function color(i) { return PALETTE[i % PALETTE.length]; }

  function toast(msg, kind) {
    var el = document.createElement("div");
    el.className = "toast " + (kind || "");
    el.textContent = msg;
    $("toasts").appendChild(el);
    setTimeout(function () { el.remove(); }, 4500);
  }

  // Same display labels as ROLE_TITLES in src/lib/clusters.js.
  var CLUSTER_ROLE_TITLES = {
    tests: "Tests", schema: "Database schema", styles: "Styles", pages: "Pages", ui: "UI",
    api: "Server API", data: "Data access", tooling: "Tooling", config: "Configuration", core: "Core"
  };

  /* ───────── Elements & state ───────── */
  var folderInput = $("folderPath");
  var runBtn = $("runBtn");
  var browseBtn = $("browseBtn");
  var tabButtons = document.querySelectorAll(".tab[data-tab]");
  var panels = document.querySelectorAll(".panel");
  var graphNetworkInstance = null;
  var graphPhysicsOn = true;
  var currentTab = "overview";
  var model = null; // loaded analysis: { folder, clusters, summary, classes, relations, findings, ... }
  var clustersPan = null;
  var currentClustersMmd = null;
  var clustersDiagramRendered = false;
  var runToken = 0;
  var currentProject = null; // { id, name, path, port } of the last opened/remembered project

  if (window.electronAPI && window.electronAPI.isElectron) {
    $("folderHint").textContent = "Click Select project to choose a project from your computer. Analysis runs locally.";
  }

  /* ───────── Status ───────── */
  function setStatus(kind, msg) {
    // kind: idle | running | success | error
    var chip = $("runStatus");
    var cls = { idle: "chip-neutral", running: "chip-info running", success: "chip-success", error: "chip-danger" }[kind] || "chip-neutral";
    chip.className = "chip " + cls;
    $("runStatusText").textContent = msg || { idle: "Idle", running: "Analyzing…", success: "Done", error: "Failed" }[kind];
    runBtn.classList.toggle("loading", kind === "running");
  }

  /* ───────── Tabs & breadcrumbs ───────── */
  function switchTab(tabId, skipHash) {
    currentTab = tabId;
    var label = tabId;
    tabButtons.forEach(function (btn) {
      var id = btn.getAttribute("data-tab");
      var active = id === tabId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      if (active) label = btn.getAttribute("data-label") || id;
    });
    panels.forEach(function (panel) {
      var active = panel.id.replace("panel-", "") === tabId;
      panel.classList.toggle("active", active);
      panel.hidden = !active;
    });
    $("crumbView").textContent = label;
    $("content").scrollTop = 0;
    if (!skipHash) history.replaceState(null, "", "#" + tabId);
    // Mermaid measures element sizes while drawing, so a diagram rendered
    // into a hidden panel comes out with NaN positions. Render the clusters
    // diagram only once its panel is visible.
    if (tabId === "clusters") renderClustersDiagram();
    if (tabId === "diagram") loadDiagramViewer();
    if (tabId === "runtime") runtimeShown();
    else runtimeStopPoll();
    if (tabId === "traces") tracesShown();
    else tracesStopPoll();
    if (tabId === "graph" && graphNetworkInstance) {
      setTimeout(function () { graphNetworkInstance.redraw(); graphNetworkInstance.fit(); }, 30);
    }
  }
  tabButtons.forEach(function (btn) {
    btn.addEventListener("click", function () { switchTab(btn.getAttribute("data-tab")); });
  });

  var dataTabButtons = document.querySelectorAll(".data-tab[data-data-tab]");
  dataTabButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var tab = btn.getAttribute("data-data-tab");
      dataTabButtons.forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-data-tab") === tab); });
      $("dataClasses").classList.toggle("active", tab === "classes");
      $("dataClasses").hidden = tab !== "classes";
      $("dataRelations").classList.toggle("active", tab === "relations");
      $("dataRelations").hidden = tab !== "relations";
    });
  });

  /* ───────── Mermaid ───────── */
  function initMermaidDark() {
    if (window.mermaid && typeof mermaid.initialize === "function") {
      mermaid.initialize({
        startOnLoad: false,
        theme: "dark",
        themeVariables: {
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          primaryColor: "#1d1f23",
          primaryTextColor: "#e7e8ea",
          primaryBorderColor: "#31343a",
          lineColor: "#6b7f9c",
          secondaryColor: "#17191c",
          tertiaryColor: "#121316",
          background: "#0f1012",
          mainBkg: "#1d1f23",
          clusterBkg: "#121316",
          clusterBorder: "#31343a",
          titleColor: "#b0b4bb",
          edgeLabelBackground: "#0f1012"
        },
        maxTextSize: 500000
      });
    }
  }

  /* ───────── Sortable / filterable table ───────── */
  // cols: [{ key, label, num, sortValue(row), render(row) -> html, className }]
  function DataTable(wrap, cols, rows, opts) {
    opts = opts || {};
    var sortKey = opts.sortKey || null;
    var sortDir = opts.sortDir || 1;
    var filterText = "";
    var filterSel = "";

    function visible() {
      var f = filterText.toLowerCase();
      var out = rows.filter(function (r) {
        if (filterSel && opts.selectValue && opts.selectValue(r) !== filterSel) return false;
        if (!f) return true;
        return opts.searchText(r).toLowerCase().indexOf(f) !== -1;
      });
      if (sortKey) {
        var col = cols.filter(function (c) { return c.key === sortKey; })[0];
        var val = col.sortValue || function (r) { return r[col.key]; };
        out = out.slice().sort(function (a, b) {
          var x = val(a), y = val(b);
          if (typeof x === "number" && typeof y === "number") return (x - y) * sortDir;
          return String(x == null ? "" : x).localeCompare(String(y == null ? "" : y), undefined, { numeric: true }) * sortDir;
        });
      }
      return out;
    }

    function draw() {
      var data = visible();
      var html = "<table><thead><tr>" + cols.map(function (c) {
        var cls = (c.num ? "num " : "") + "sortable" + (c.key === sortKey ? " sorted" : "");
        var ind = c.key === sortKey ? (sortDir > 0 ? "▲" : "▼") : "↕";
        return '<th class="' + cls + '" data-key="' + c.key + '" aria-sort="' + (c.key === sortKey ? (sortDir > 0 ? "ascending" : "descending") : "none") + '">' + esc(c.label) + '<span class="sort-ind">' + ind + "</span></th>";
      }).join("") + "</tr></thead><tbody>";
      if (!data.length) {
        html += '<tr><td colspan="' + cols.length + '" class="table-empty">No rows match the current filters.</td></tr>';
      } else {
        data.forEach(function (r) {
          html += "<tr>" + cols.map(function (c) {
            return '<td class="' + (c.num ? "num " : "") + (c.className || "") + '">' + c.render(r) + "</td>";
          }).join("") + "</tr>";
        });
      }
      html += "</tbody></table>";
      wrap.innerHTML = html;
      if (opts.onCount) opts.onCount(data.length, rows.length);
      Array.prototype.forEach.call(wrap.querySelectorAll("th.sortable"), function (th) {
        th.addEventListener("click", function () {
          var k = th.getAttribute("data-key");
          if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; }
          draw();
        });
      });
    }

    draw();
    return {
      setFilter: function (t) { filterText = t || ""; draw(); },
      setSelect: function (v) { filterSel = v || ""; draw(); }
    };
  }

  function bindFilters(searchEl, selectEl, tableApi, values) {
    if (selectEl) {
      selectEl.innerHTML = selectEl.options[0].outerHTML + (values || []).map(function (v) {
        return '<option value="' + esc(v) + '">' + esc(v) + "</option>";
      }).join("");
      selectEl.onchange = function () { tableApi.setSelect(selectEl.value); };
    }
    searchEl.value = "";
    searchEl.oninput = function () { tableApi.setFilter(searchEl.value); };
  }

  /* ───────── Pan / zoom for inline SVG ───────── */
  function PanZoom(stage, inner, levelEl) {
    var s = 1, x = 0, y = 0, dragging = false, lx = 0, ly = 0, natural = { w: 0, h: 0 };
    function apply() {
      inner.style.transform = "translate(" + x + "px," + y + "px) scale(" + s + ")";
      if (levelEl) levelEl.textContent = Math.round(s * 100) + "%";
    }
    function zoomAt(f, cx, cy) {
      var ns = Math.min(4, Math.max(0.1, s * f));
      f = ns / s;
      x = cx - (cx - x) * f; y = cy - (cy - y) * f; s = ns; apply();
    }
    function center() { var r = stage.getBoundingClientRect(); return [r.width / 2, r.height / 2]; }
    var api = {
      setNatural: function (w, h) { natural = { w: w, h: h }; },
      fit: function () {
        if (!natural.w) return;
        var r = stage.getBoundingClientRect();
        var pad = 32;
        var fitW = (r.width - pad * 2) / natural.w;
        s = Math.min(fitW, (r.height - pad * 2 - 40) / natural.h, 1.5);
        // A very tall diagram would shrink to illegible; fit its width and let the user pan down.
        if (s < 0.4) s = Math.min(fitW, 0.4);
        s = Math.max(0.1, s);
        x = (r.width - natural.w * s) / 2;
        y = Math.max(pad / 2, (r.height - 40 - natural.h * s) / 2);
        apply();
      },
      actual: function () {
        var r = stage.getBoundingClientRect();
        s = 1; x = (r.width - natural.w) / 2; y = 16; apply();
      },
      zoomIn: function () { var c = center(); zoomAt(1.25, c[0], c[1]); },
      zoomOut: function () { var c = center(); zoomAt(0.8, c[0], c[1]); }
    };
    stage.addEventListener("wheel", function (e) {
      e.preventDefault();
      var r = stage.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    stage.addEventListener("pointerdown", function (e) {
      if (e.target.closest(".legend")) return;
      dragging = true; lx = e.clientX; ly = e.clientY;
      stage.classList.add("dragging"); stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      x += e.clientX - lx; y += e.clientY - ly; lx = e.clientX; ly = e.clientY; apply();
    });
    function end() { dragging = false; stage.classList.remove("dragging"); }
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    stage.addEventListener("dblclick", function () { api.fit(); });
    return api;
  }

  function toggleFullscreen(card, after) {
    card.classList.toggle("is-fullscreen");
    if (after) setTimeout(after, 50);
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      var fs = document.querySelector(".viz-card.is-fullscreen");
      if (fs) { fs.classList.remove("is-fullscreen"); if (clustersPan) clustersPan.fit(); }
    }
  });

  /* ───────── Diagram tab ───────── */
  var diagramPlaceholder = $("diagramPlaceholder");
  var diagramMermaid = $("diagramMermaid");
  var diagramSvg = $("diagramSvg");
  var diagramViewer = $("diagramViewer");

  function placeholderMsg(el, title, text, isError) {
    el.className = "state " + (isError ? "state-error" : "state-empty") + " compact";
    el.innerHTML = "<h2>" + esc(title) + "</h2><p>" + esc(text) + "</p>";
    el.style.display = "block";
  }

  var diagramPendingUrl = null;
  var diagramDirty = false;

  var DARK_VIEWER_CSS = [
    "html,body{background:#0f1012 !important;color:#e7e8ea !important;color-scheme:dark !important}",
    "header{background:#17191c !important;border-bottom-color:#24262b !important}",
    ".tools button{background:transparent !important;border-color:#31343a !important;color:#e7e8ea !important}",
    ".tools button:hover{background:#202227 !important}",
    "#stage svg{background:transparent !important}",
    ".cluster rect{fill:#121316 !important;stroke:#31343a !important}",
    '.node .label-container path[fill]:not([fill="none"]){fill:#1d1f23 !important}',
    '.node path[fill="none"],.node .divider path{stroke:#40444c !important;fill:none !important}',
    ".node rect{fill:#1d1f23 !important;stroke:#40444c !important}",
    ".nodeLabel,.nodeLabel p,.label text,.cluster-label span,.cluster-label p,.classTitleText{color:#e7e8ea !important;fill:#e7e8ea !important}",
    ".cluster-label span,.cluster-label p{color:#b0b4bb !important;fill:#b0b4bb !important}",
    ".relation,.edgePaths path,.edge-thickness-normal{stroke:#6b7f9c !important}",
    ".marker,marker path,html body #vp #stage .marker,html body #vp #stage marker path{stroke:#6b7f9c !important}",
    "html body #vp #stage .marker.composition,html body #vp #stage .marker.dependency,html body #vp #stage marker.composition path,html body #vp #stage marker.dependency path{fill:#6b7f9c !important}",
    "html body #vp #stage .marker.extension,html body #vp #stage .marker.aggregation,html body #vp #stage marker.extension path,html body #vp #stage marker.aggregation path{fill:transparent !important}",
    ".labelBkg,.edgeLabel,.edgeLabel p,.edgeLabel span{background:#0f1012 !important;color:#9a9ea6 !important}"
  ].join("\n");

  function darkenViewer() {
    try {
      var doc = diagramViewer.contentDocument;
      if (doc && doc.head && !doc.getElementById("wavi-dark")) {
        var st = doc.createElement("style");
        st.id = "wavi-dark";
        st.textContent = DARK_VIEWER_CSS;
        doc.head.appendChild(st);
      }
    } catch (e) { /* not reachable: show the viewer as is */ }
    diagramViewer.style.visibility = "";
  }
  diagramViewer.addEventListener("load", function () {
    if (!diagramViewer.getAttribute("src")) return;
    darkenViewer();
  });

  // Mermaid inside the iframe measures its container, so the viewer only loads
  // once the Diagram panel is visible (a hidden iframe measures 0).
  function loadDiagramViewer() {
    var panel = $("panel-diagram");
    if (!diagramPendingUrl || !diagramDirty || (panel && panel.hidden)) return;
    diagramDirty = false;
    diagramViewer.style.visibility = "hidden";
    // Clear first so an identical URL still reloads on a new analysis.
    diagramViewer.removeAttribute("src");
    diagramViewer.src = diagramPendingUrl;
  }

  function renderDiagram(artifacts) {
    // The HTML viewer (zoom, pan, fit) is the main view; the raw Mermaid below is the fallback.
    var openLink = $("diagramOpen");
    if (artifacts["wavi.html"]) {
      diagramPlaceholder.style.display = "none";
      diagramMermaid.classList.remove("active");
      diagramSvg.classList.remove("active");
      diagramPendingUrl = artifacts["wavi.html"];
      diagramDirty = true;
      diagramViewer.classList.add("active");
      openLink.href = artifacts["wavi.html"];
      openLink.hidden = false;
      loadDiagramViewer();
      return;
    }
    openLink.hidden = true;
    diagramPendingUrl = null;
    diagramViewer.classList.remove("active");
    diagramMermaid.classList.remove("active");
    diagramSvg.classList.remove("active");
    placeholderMsg(diagramPlaceholder, "No diagram yet", "Run wavi to render the class diagram.");

    var mermaidUrl = artifacts["wavi.mmd"];
    var svgUrl = artifacts["wavi.svg"];
    if (mermaidUrl) {
      diagramPlaceholder.style.display = "none";
      fetchText(mermaidUrl).then(function (mmd) {
        diagramMermaid.innerHTML = "";
        diagramMermaid.classList.add("active");
        var div = document.createElement("div");
        div.className = "mermaid";
        div.textContent = mmd;
        diagramMermaid.appendChild(div);
        if (window.mermaid) {
          try {
            initMermaidDark();
            mermaid.run({ nodes: [div], suppressErrors: true }).catch(function () {});
          } catch (e) {
            placeholderMsg(diagramPlaceholder, "Diagram render error", e.message || String(e), true);
          }
        }
      }).catch(function () {
        placeholderMsg(diagramPlaceholder, "Could not load diagram", "The Mermaid source could not be fetched.", true);
      });
    }
    if (svgUrl) {
      fetchText(svgUrl).then(function (svgText) {
        diagramSvg.innerHTML = svgText;
        diagramSvg.classList.add("active");
        diagramPlaceholder.style.display = "none";
      }).catch(function () {});
    }
  }

  $("diagramReload").addEventListener("click", function () {
    if (diagramPendingUrl) { diagramDirty = true; loadDiagramViewer(); }
  });
  $("diagramFullscreen").addEventListener("click", function () {
    toggleFullscreen($("diagramContainer").closest(".viz-card"));
  });

  /* ───────── Clusters ───────── */
  function renderClustersDiagram() {
    if (!currentClustersMmd || clustersDiagramRendered) return;
    var panel = $("panel-clusters");
    if (panel && panel.hidden) return; // wait until the tab is shown (see switchTab)
    clustersDiagramRendered = true;
    var host = $("clustersDiagram");
    host.innerHTML = "";
    host.classList.add("active");
    var div = document.createElement("div");
    div.className = "mermaid";
    div.textContent = currentClustersMmd;
    host.appendChild(div);
    if (!window.mermaid) return;
    try {
      initMermaidDark();
      mermaid.run({ nodes: [div], suppressErrors: true }).then(function () {
        var svg = host.querySelector("svg");
        if (!svg) return;
        var vb = svg.viewBox && svg.viewBox.baseVal;
        var w = vb && vb.width ? vb.width : svg.getBoundingClientRect().width;
        var h = vb && vb.height ? vb.height : svg.getBoundingClientRect().height;
        svg.removeAttribute("style");
        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        if (!clustersPan) clustersPan = PanZoom($("clustersStage"), host, $("cZoomLevel"));
        clustersPan.setNatural(w, h);
        clustersPan.fit();
      }).catch(function () {});
    } catch (e) {
      toast("Cluster diagram render error: " + (e.message || e), "error");
    }
  }

  // The exported .mmd carries light classDefs; rewrite them for the dark UI.
  function darkClusters(mmd) {
    return String(mmd).replace(/classDef\s+cl(\d+)\s+[^\n]*/g, function (line, n) {
      return "classDef cl" + n + " fill:#1d1f23,stroke:" + color(Number(n)) + ",stroke-width:1px,color:#e7e8ea";
    }).replace(/classDef\s+shared\s+[^\n]*/g, "classDef shared fill:#17191c,stroke:#9a9ea6,stroke-dasharray:4 3,color:#b0b4bb");
  }

  function buildClustersLegend(mmd, clusters) {
    var legend = $("clustersLegend");
    var items = [];
    var re = /classDef\s+cl(\d+)\s+[^\n]*?stroke:(#[0-9a-fA-F]{3,8})/g;
    var m;
    while ((m = re.exec(mmd))) {
      var c = clusters[Number(m[1])];
      if (c) items.push('<span class="legend-item"><span class="swatch" style="--sw:' + m[2] + '"></span>' + esc(c.name) + "</span>");
    }
    if (/classDef\s+shared/.test(mmd)) {
      items.push('<span class="legend-item"><span class="swatch" style="--sw:#9a9ea6"></span>Shared (cross-cluster)</span>');
    }
    items.push('<span class="legend-item cell-muted">Arrows: imports</span>');
    legend.innerHTML = items.join("");
    legend.hidden = false;
  }

  function renderClusters(artifacts) {
    var ph = $("clustersPlaceholder");
    $("clustersBody").hidden = true;
    $("clustersDiagram").innerHTML = "";
    $("clustersDiagram").classList.remove("active");
    $("clustersContent").innerHTML = "";
    $("clustersLegend").hidden = true;
    currentClustersMmd = null;
    clustersDiagramRendered = false;
    $("badgeClusters").hidden = true;

    var jsonUrl = artifacts["wavi-clusters.json"];
    if (!jsonUrl) { placeholderBox(ph, "No clusters yet", "Run wavi to see the clusters."); return Promise.resolve(null); }
    skeleton(ph, "Loading clusters…");

    var mmdP = artifacts["wavi-clusters.mmd"] ? fetchText(artifacts["wavi-clusters.mmd"]).catch(function () { return null; }) : Promise.resolve(null);
    var mdP = artifacts["wavi-clusters.md"] ? fetchText(artifacts["wavi-clusters.md"]).catch(function () { return null; }) : Promise.resolve(null);

    return Promise.all([fetchJson(jsonUrl), mmdP, mdP]).then(function (res) {
      var data = res[0], mmd = res[1], md = res[2];
      var clusters = data.clusters || [];
      var summary = data.summary || {};
      if (!clusters.length) { placeholderBox(ph, "No clusters", "Wavi did not find any file clusters in this folder."); return data; }
      ph.hidden = true;
      $("clustersBody").hidden = false;
      $("badgeClusters").textContent = clusters.length;
      $("badgeClusters").hidden = false;

      // KPIs
      var cyc = summary.cycles || 0;
      $("clustersKpis").innerHTML =
        kpi("Files", fmt(summary.files), "", "--c1") +
        kpi("Clusters", clusters.length, summary.rawClusters ? summary.rawClusters + " before merging" : "", "--c3") +
        kpi("Modularity", summary.modularity != null ? summary.modularity : "–", modularityLabel(summary.modularity), "--c2") +
        kpi("Cycles", cyc, cyc ? '<span class="chip chip-danger">review</span>' : '<span class="chip chip-success">none</span>', cyc ? "--c4" : "--c2") +
        kpi("Shared files", summary.shared != null ? summary.shared : 0, "", "--c6");

      // Table
      var byId = {};
      clusters.forEach(function (c) { byId[c.id] = c; });
      function linkNames(links) {
        return (links || []).map(function (l) { return (byId[l.cluster] || {}).name || l.cluster; });
      }
      var rows = clusters.map(function (c, i) {
        return {
          i: i, name: c.name || "", files: c.files ? c.files.length : 0, role: CLUSTER_ROLE_TITLES[c.role] || c.role || "",
          cohesion: c.cohesion != null ? c.cohesion : null, hub: c.hub || "", override: c.source === "override",
          deps: linkNames(c.dependsOn), used: linkNames(c.usedBy)
        };
      });
      function tags(list) {
        if (!list.length) return '<span class="cell-muted">–</span>';
        return '<div class="tag-list">' + list.map(function (n) { return '<span class="tag">' + esc(n) + "</span>"; }).join("") + "</div>";
      }
      var table = DataTable($("clustersTableWrap"), [
        { key: "name", label: "Cluster", render: function (r) {
          return '<span class="swatch" style="--sw:' + color(r.i) + '"></span><span class="cell-strong">' + esc(r.name) + "</span>" +
            (r.override ? ' <span class="chip chip-accent" style="height:18px;font-size:10px">override</span>' : "");
        } },
        { key: "files", label: "Files", num: true, render: function (r) { return fmt(r.files); } },
        { key: "role", label: "Role", render: function (r) { return esc(r.role); } },
        { key: "cohesion", label: "Cohesion", num: true, sortValue: function (r) { return r.cohesion == null ? -1 : r.cohesion; }, render: function (r) {
          if (r.cohesion == null) return '<span class="cell-muted">–</span>';
          var pct = Math.max(0, Math.min(1, r.cohesion)) * 100;
          return '<span class="mini-bar"><span style="width:' + pct + '%"></span></span>' + r.cohesion;
        } },
        { key: "hub", label: "Hub", className: "mono", render: function (r) { return esc(r.hub) || '<span class="cell-muted">–</span>'; } },
        { key: "deps", label: "Depends on", sortValue: function (r) { return r.deps.length; }, render: function (r) { return tags(r.deps); } },
        { key: "used", label: "Used by", sortValue: function (r) { return r.used.length; }, render: function (r) { return tags(r.used); } }
      ], rows, {
        sortKey: "files", sortDir: -1,
        searchText: function (r) { return [r.name, r.role, r.hub, r.deps.join(" "), r.used.join(" ")].join(" "); },
        selectValue: function (r) { return r.role; }
      });
      var roles = Array.from(new Set(rows.map(function (r) { return r.role; }))).sort();
      bindFilters($("clusterFilter"), $("clusterRoleFilter"), table, roles);

      if (mmd) {
        currentClustersMmd = darkClusters(mmd);
        buildClustersLegend(currentClustersMmd, clusters);
        // The panel may still be hidden; renderClustersDiagram waits until it is visible.
        renderClustersDiagram();
      }
      if (md) {
        $("clustersContent").innerHTML = window.marked ? marked.parse(md) : esc(md);
        $("clustersContent").classList.add("active");
      }
      return data;
    }).catch(function () {
      placeholderBox(ph, "Could not load clusters", "The clusters data could not be fetched.", true);
      return null;
    });
  }

  function modularityLabel(q) {
    if (q == null) return "";
    if (q >= 0.5) return '<span class="chip chip-success">strong</span>';
    if (q >= 0.3) return '<span class="chip chip-info">moderate</span>';
    return '<span class="chip chip-warn">weak</span>';
  }

  $("cZoomIn").addEventListener("click", function () { if (clustersPan) clustersPan.zoomIn(); });
  $("cZoomOut").addEventListener("click", function () { if (clustersPan) clustersPan.zoomOut(); });
  $("cFit").addEventListener("click", function () { if (clustersPan) clustersPan.fit(); });
  $("cActual").addEventListener("click", function () { if (clustersPan) clustersPan.actual(); });
  $("cFullscreen").addEventListener("click", function () {
    toggleFullscreen($("clustersStage").closest(".viz-card"), function () { if (clustersPan) clustersPan.fit(); });
  });

  /* ───────── State boxes ───────── */
  function placeholderBox(el, title, text, isError) {
    el.hidden = false;
    el.className = "state " + (isError ? "state-error" : "state-empty");
    el.innerHTML = "<h2>" + esc(title) + "</h2><p>" + esc(text) + "</p>";
  }
  function skeleton(el, text) {
    el.hidden = false;
    el.className = "state state-loading state-empty";
    el.innerHTML = '<div class="skeleton" style="width:40%"></div><div class="skeleton" style="width:70%"></div><div class="skeleton" style="width:55%"></div><p style="margin-top:12px">' + esc(text) + "</p>";
  }

  /* ───────── KPI tile ───────── */
  function kpi(label, value, foot, colorVar, pct) {
    return '<div class="kpi" style="--kpi-color:var(' + (colorVar || "--accent") + ')">' +
      '<div class="kpi-label">' + esc(label) + "</div>" +
      '<div class="kpi-value">' + esc(value == null ? "–" : value) + "</div>" +
      '<div class="kpi-foot">' + (foot || "&nbsp;") + "</div>" +
      (pct != null ? '<div class="kpi-bar"><span style="width:' + Math.max(0, Math.min(100, pct)) + '%"></span></div>' : "") +
      "</div>";
  }

  /* ───────── Graph ───────── */
  var graphNodesDs = null;

  function renderGraph(artifacts) {
    var ph = $("graphPlaceholder");
    $("graphNetwork").classList.remove("active");
    $("graphNetwork").innerHTML = "";
    $("graphLegend").hidden = true;
    $("graphCount").hidden = true;
    if (graphNetworkInstance) { graphNetworkInstance.destroy(); graphNetworkInstance = null; }
    var url = artifacts["wavi-graph.json"];
    if (!url) { placeholderMsg(ph, "No graph yet", "Run wavi to see the graph."); return Promise.resolve(); }
    skeleton(ph, "Loading graph…");
    ph.classList.add("compact");

    return fetchJson(url).then(function (data) {
      var nodes = data.nodes || [], edges = data.edges || [];
      if (!nodes.length && !edges.length) { placeholderMsg(ph, "No graph data", "Nothing to draw for this folder."); return; }
      ph.style.display = "none";
      $("graphNetwork").classList.add("active");
      $("graphCount").textContent = nodes.length + " nodes · " + edges.length + " edges";
      $("graphCount").hidden = false;

      var fills = {
        lightyellow: { c: "#1d1f23", b: "#7fa6ef", n: "JavaScript" },
        lightgreen: { c: "#17191c", b: "#3e74d6", n: "Stylesheet" },
        lightblue: { c: "#1d1f23", b: "#9a9ea6", n: "TypeScript" },
        lightsalmon: { c: "#17191c", b: "#2f5aa8", n: "Page / HTML" },
        white: { c: "#1d1f23", b: "#9a9ea6", n: "JSON" }
      };
      var used = {};
      graphNodesDs = new vis.DataSet(nodes.map(function (n) {
        var label = n.name || n.path || String(n.id);
        if (label.length > 50) label = label.slice(-50);
        var f = fills[n.fill] || { c: "#17191c", b: "#7fa6ef", n: "Module" };
        used[f.n] = f;
        var tooltip = (n.path || n.name || String(n.id)) + (n.summary ? "\n" + n.summary : "");
        if (Array.isArray(n.capabilities) && n.capabilities.length) {
          tooltip += "\n" + n.capabilities.slice(0, 10).map(function (c) {
            return c.kind + (c.name ? " " + c.name : "") + (c.detail ? " — " + c.detail : "");
          }).join("\n");
        }
        return { id: n.id, label: label, title: tooltip, shape: "box", margin: 8, color: { background: f.c, border: f.b, highlight: { background: f.c, border: "#e7e8ea" }, hover: { background: f.c, border: "#e7e8ea" } } };
      }));
      var visEdges = new vis.DataSet(edges.map(function (e) {
        return { id: e.id, from: e.from, to: e.to, label: e.label || e.relationship, title: e.label || e.relationship };
      }));
      graphNetworkInstance = new vis.Network($("graphNetwork"), { nodes: graphNodesDs, edges: visEdges }, {
        nodes: { font: { size: 12, color: "#e7e8ea", face: "system-ui, Segoe UI, sans-serif" }, borderWidth: 1, borderWidthSelected: 2, scaling: { label: { enabled: false, drawThreshold: 2 } }, shapeProperties: { borderRadius: 6 } },
        edges: {
          arrows: { to: { scaleFactor: 0.6 } }, color: { color: "#4a5566", highlight: "#7fa6ef", hover: "#7fa6ef" },
          font: { size: 10, color: "#9a9ea6", strokeWidth: 0, align: "middle" }, smooth: { type: "continuous" }
        },
        physics: { enabled: true, stabilization: { iterations: 150 }, barnesHut: { springLength: 140, avoidOverlap: 0.3 } },
        interaction: { zoomView: true, dragView: true, hover: true, tooltipDelay: 100 }
      });
      graphPhysicsOn = true;
      $("graphPhysics").textContent = "Physics: on";
      graphNetworkInstance.once("stabilizationIterationsDone", function () { graphNetworkInstance.fit({ animation: { duration: 300 } }); });

      var lg = $("graphLegend");
      lg.innerHTML = Object.keys(used).map(function (k) {
        return '<span class="legend-item"><span class="swatch" style="--sw:' + used[k].b + '"></span>' + esc(k) + "</span>";
      }).join("") + '<span class="legend-item cell-muted">Arrows: dependency direction</span>';
      lg.hidden = false;
    }).catch(function () {
      placeholderMsg(ph, "Could not load graph", "The graph data could not be fetched.", true);
    });
  }

  $("graphZoomIn").addEventListener("click", function () {
    if (graphNetworkInstance) graphNetworkInstance.moveTo({ scale: Math.min(graphNetworkInstance.getScale() * 1.3, 5), animation: { duration: 150 } });
  });
  $("graphZoomOut").addEventListener("click", function () {
    if (graphNetworkInstance) graphNetworkInstance.moveTo({ scale: Math.max(graphNetworkInstance.getScale() / 1.3, 0.1), animation: { duration: 150 } });
  });
  $("graphFit").addEventListener("click", function () {
    if (graphNetworkInstance) graphNetworkInstance.fit({ animation: { duration: 300 } });
  });
  $("graphPhysics").addEventListener("click", function () {
    if (!graphNetworkInstance) return;
    graphPhysicsOn = !graphPhysicsOn;
    graphNetworkInstance.setOptions({ physics: { enabled: graphPhysicsOn } });
    this.textContent = "Physics: " + (graphPhysicsOn ? "on" : "off");
    this.setAttribute("aria-pressed", graphPhysicsOn);
  });
  $("graphSearch").addEventListener("input", function () {
    if (!graphNetworkInstance || !graphNodesDs) return;
    var q = this.value.trim().toLowerCase();
    if (!q) { graphNetworkInstance.unselectAll(); return; }
    var hits = graphNodesDs.get().filter(function (n) { return (n.label + " " + (n.title || "")).toLowerCase().indexOf(q) !== -1; }).map(function (n) { return n.id; });
    graphNetworkInstance.selectNodes(hits);
    if (hits.length) graphNetworkInstance.fit({ nodes: hits, animation: { duration: 250 } });
  });

  /* ───────── Data tab ───────── */
  function renderData(artifacts) {
    var cph = $("classesPlaceholder"), rph = $("relationsPlaceholder");
    $("classesCard").hidden = true; $("relationsCard").hidden = true;
    $("classesCount").textContent = "0"; $("relationsCount").textContent = "0";
    var out = { classes: [], relations: [] };

    var p1 = Promise.resolve();
    if (artifacts["data.json"]) {
      skeleton(cph, "Loading classes…");
      p1 = fetchJson(artifacts["data.json"]).then(function (tree) {
        var classes = [];
        (function walk(folder) {
          (folder.files || []).forEach(function (file) {
            (file.members || []).forEach(function (m) {
              classes.push({ key: m.key, name: m.name || "", type: m.type || "", file: file.path || "", properties: Array.isArray(m.properties) ? m.properties : [], methods: Array.isArray(m.methods) ? m.methods : [] });
            });
          });
          (folder.folders || []).forEach(walk);
        })(tree && tree.root ? tree.root : {});
        out.classes = classes;
        $("classesCount").textContent = classes.length;
        if (!classes.length) { placeholderBox(cph, "No classes", "No class-like members were found."); return; }
        cph.hidden = true; $("classesCard").hidden = false;
        function list(a) {
          if (!a.length) return '<span class="cell-muted">–</span>';
          return '<div class="cell-clamp" title="' + esc(a.join(", ")) + '"><span class="tag">' + a.length + "</span> " + esc(a.join(", ")) + "</div>";
        }
        var t = DataTable($("classesTableWrap"), [
          { key: "name", label: "Name", render: function (r) { return '<span class="cell-strong">' + esc(r.name) + "</span>"; } },
          { key: "type", label: "Type", render: function (r) { return r.type ? '<span class="tag">' + esc(r.type) + "</span>" : ""; } },
          { key: "file", label: "File", className: "mono", render: function (r) { return esc(r.file); } },
          { key: "properties", label: "Properties", sortValue: function (r) { return r.properties.length; }, render: function (r) { return list(r.properties); } },
          { key: "methods", label: "Methods", sortValue: function (r) { return r.methods.length; }, render: function (r) { return list(r.methods); } },
          { key: "key", label: "Key", className: "mono cell-muted", render: function (r) { return esc(r.key); } }
        ], classes, {
          sortKey: "name", sortDir: 1,
          searchText: function (r) { return [r.name, r.type, r.file, r.properties.join(" "), r.methods.join(" "), r.key].join(" "); },
          selectValue: function (r) { return r.type; }
        });
        bindFilters($("classesFilter"), $("classesTypeFilter"), t, Array.from(new Set(classes.map(function (c) { return c.type; }))).filter(Boolean).sort());
      }).catch(function () { placeholderBox(cph, "Could not load classes", "The data file could not be fetched.", true); });
    } else placeholderBox(cph, "No classes yet", "Run wavi to see classes.");

    var p2 = Promise.resolve();
    if (artifacts["relations.json"]) {
      skeleton(rph, "Loading relations…");
      p2 = fetchJson(artifacts["relations.json"]).then(function (relations) {
        out.relations = Array.isArray(relations) ? relations : [];
        $("relationsCount").textContent = out.relations.length;
        if (!out.relations.length) { placeholderBox(rph, "No relations", "No relations were found."); return; }
        rph.hidden = true; $("relationsCard").hidden = false;
        var t = DataTable($("relationsTableWrap"), [
          { key: "from", label: "From", className: "mono", render: function (r) { return esc(r.from); } },
          { key: "to", label: "To", className: "mono", render: function (r) { return esc(r.to); } },
          { key: "relationship", label: "Relationship", render: function (r) { return '<span class="tag">' + esc(r.relationship || "") + "</span>"; } },
          { key: "label", label: "Label", render: function (r) { return r.label != null ? esc(r.label) : '<span class="cell-muted">–</span>'; } }
        ], out.relations, {
          searchText: function (r) { return [r.from, r.to, r.relationship, r.label].join(" "); },
          selectValue: function (r) { return r.relationship; }
        });
        bindFilters($("relationsFilter"), $("relationsTypeFilter"), t, Array.from(new Set(out.relations.map(function (r) { return r.relationship; }))).filter(Boolean).sort());
      }).catch(function () { placeholderBox(rph, "Could not load relations", "The relations file could not be fetched.", true); });
    } else placeholderBox(rph, "No relations yet", "Run wavi to see relations.");

    return Promise.all([p1, p2]).then(function () { return out; });
  }

  /* ───────── Report / Recommendations ───────── */
  function renderMarkdown(url, ph, card, content, emptyTitle, emptyText) {
    card.hidden = true; content.innerHTML = "";
    if (!url) { placeholderBox(ph, emptyTitle, emptyText); return Promise.resolve(null); }
    skeleton(ph, "Loading…");
    return fetchText(url).then(function (md) {
      ph.hidden = true;
      content.innerHTML = window.marked ? marked.parse(md) : "<pre>" + esc(md) + "</pre>";
      card.hidden = false;
      return md;
    }).catch(function () {
      placeholderBox(ph, "Could not load", "The file could not be fetched.", true);
      return null;
    });
  }

  function parseFindings(md) {
    if (!md) return null;
    var total = null;
    var m = /Summary:\s*(\d+)\s*finding/i.exec(md);
    if (m) total = Number(m[1]);
    var rules = [];
    var parts = md.split(/^## /m).slice(1);
    parts.forEach(function (sec) {
      var title = sec.split("\n")[0].trim();
      if (/^Recommendation:/i.test(title)) return;
      var items = (sec.match(/^- /gm) || []).length;
      var top = (sec.match(/^- \*\*/gm) || []).length;
      var count = top || items;
      if (count) rules.push({ title: title, count: count });
    });
    if (total == null) total = rules.reduce(function (a, r) { return a + r.count; }, 0);
    return { total: total, rules: rules };
  }

  /* ───────── Overview ───────── */
  function barRows(items, valueKey) {
    var max = Math.max.apply(null, items.map(function (i) { return i[valueKey]; }).concat([1]));
    return '<div class="bars">' + items.map(function (it, idx) {
      return '<div class="bar-row"><span class="bar-label" title="' + esc(it.label) + '">' + esc(it.label) + '</span>' +
        '<span class="bar-track"><span style="width:' + (it[valueKey] / max * 100) + "%;--bar-color:" + (it.color || color(idx)) + '"></span></span>' +
        '<span class="bar-value">' + fmt(it[valueKey]) + "</span></div>";
    }).join("") + "</div>";
  }

  function renderOverview() {
    var empty = !model;
    $("overviewEmpty").hidden = !empty;
    $("overviewBody").hidden = empty;
    $("overviewStamp").hidden = empty;
    if (empty) return;

    var s = model.summary || {};
    var clusters = model.clusters || [];
    var f = model.findings;
    var nFiles = s.files != null ? s.files : null;
    var cyc = s.cycles || 0;
    var findingsFoot = f && f.rules.length ? f.rules.length + " rules triggered" : "";
    $("overviewSub").textContent = "Static architecture health for " + model.folder;
    $("overviewStamp").textContent = "Analyzed " + new Date(model.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    $("kpiGrid").innerHTML =
      kpi("Files", fmt(nFiles), s.entryPoints != null ? s.entryPoints + " entry point" + (s.entryPoints === 1 ? "" : "s") : "", "--c1") +
      kpi("Clusters", clusters.length || "–", s.spanningClusters != null ? s.spanningClusters + " span folders" : "", "--c3") +
      kpi("Modularity", s.modularity != null ? s.modularity : "–", modularityLabel(s.modularity), "--c2", s.modularity != null ? s.modularity * 100 : null) +
      kpi("Findings", f ? f.total : "–", f ? (f.total ? '<span class="chip chip-warn">' + esc(findingsFoot || "review") + "</span>" : '<span class="chip chip-success">clean</span>') : "", f && f.total ? "--c3" : "--c2") +
      kpi("Import cycles", cyc, cyc ? '<span class="chip chip-danger">review</span>' : '<span class="chip chip-success">none</span>', cyc ? "--c4" : "--c2") +
      kpi("Isolated files", s.isolated != null ? s.isolated : "–", "", "--c5") +
      kpi("Classes", fmt(model.classes.length), "", "--c6") +
      kpi("Relations", fmt(model.relations.length), "", "--c7");

    var sorted = clusters.map(function (c, i) { return { label: c.name, n: c.files ? c.files.length : 0, color: "var(--bar-silver)" }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 10);
    $("clusterBars").innerHTML = sorted.length ? barRows(sorted, "n") : '<div class="table-empty">No clusters.</div>';
    $("clusterBarMeta").textContent = clusters.length + " total";

    if (f && f.rules.length) {
      var rules = f.rules.map(function (r) { return { label: r.title, n: r.count, color: "var(--bar-navy)" }; }).sort(function (a, b) { return b.n - a.n; });
      $("findingBars").innerHTML = barRows(rules, "n");
      $("findingBarMeta").textContent = f.total + " total";
    } else {
      $("findingBars").innerHTML = '<div class="table-empty">' + (f ? "No findings. Nice." : "No recommendations loaded.") + "</div>";
      $("findingBarMeta").textContent = "";
    }
  }

  /* ───────── Orchestration ───────── */
  function renderAll(artifacts, folder) {
    var token = ++runToken;
    renderDiagram(artifacts);
    var recP = renderMarkdown(artifacts["recommendation.md"], $("recommendationsPlaceholder"), $("recommendationsCard"), $("recommendationsContent"), "No recommendations yet", "Run wavi to see recommendations.");
    var repP = renderMarkdown(artifacts["wavi-report.md"], $("reportPlaceholder"), $("reportCard"), $("reportContent"), "No report yet", "Run wavi to see the report.");
    var clP = renderClusters(artifacts);
    var gP = renderGraph(artifacts);
    var dP = renderData(artifacts);

    return Promise.all([clP, dP, recP, repP, gP]).then(function (r) {
      if (token !== runToken) return;
      var cl = r[0] || {};
      var findings = parseFindings(r[2]);
      model = { folder: folder, at: Date.now(), summary: cl.summary || {}, clusters: cl.clusters || [], classes: r[1].classes, relations: r[1].relations, findings: findings };
      $("crumbProject").textContent = (currentProject && currentProject.path === folder ? currentProject.name : baseName(folder)) || folder;
      $("crumbProject").title = folder;
      var badge = $("badgeFindings"), chip = $("findingsChip");
      if (findings && findings.total) {
        badge.textContent = findings.total; badge.hidden = false;
        chip.textContent = findings.total + " finding" + (findings.total === 1 ? "" : "s") + " · " + findings.rules.length + " rules"; chip.hidden = false;
      } else { badge.hidden = true; chip.hidden = true; }
      renderOverview();
    });
  }

  /* ───────── Run ───────── */
  function runAnalysis() {
    var path = folderInput.value && folderInput.value.trim();
    if (!path) {
      setStatus("error", "Enter a folder path");
      folderInput.focus();
      toast("Enter a folder path to analyze.", "error");
      return;
    }
    runBtn.disabled = true;
    setStatus("running");
    // Loading state for the overview while we wait.
    if (!model) {
      $("overviewEmpty").hidden = true;
      $("overviewBody").hidden = false;
      $("kpiGrid").innerHTML = new Array(9).join('<div class="kpi skeleton-tile"><div class="kpi-label"><span class="skeleton" style="width:50%"></span></div><div class="kpi-value skeleton"></div><div class="kpi-foot"><span class="skeleton" style="width:40%"></span></div></div>');
      $("clusterBars").innerHTML = '<div class="skeleton" style="height:80px"></div>';
      $("findingBars").innerHTML = '<div class="skeleton" style="height:80px"></div>';
    }

    fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath: path })
    })
      .then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) throw new Error(data.error || "Analysis failed");
          return data;
        });
      })
      .then(function (data) {
        if (data.ok && data.artifacts) {
          return renderAll(data.artifacts, path).then(function () {
            setStatus("success", "Analysis complete");
            toast("Analysis complete for " + (baseName(path) || path), "success");
          });
        }
        throw new Error(data.error || "Unknown error");
      })
      .catch(function (err) {
        setStatus("error", "Analysis failed");
        toast(err.message || "Request failed", "error");
        if (!model) {
          $("overviewBody").hidden = true;
          $("overviewEmpty").hidden = false;
          $("overviewEmpty").className = "state state-empty state-error";
          $("overviewEmpty").innerHTML = "<h2>Analysis failed</h2><p>" + esc(err.message || "Request failed") + '</p><button type="button" class="btn" id="retryBtn">Try again</button>';
          $("retryBtn").addEventListener("click", runAnalysis);
        }
      })
      .finally(function () { runBtn.disabled = false; });
  }

  $("runForm").addEventListener("submit", function (e) { e.preventDefault(); runAnalysis(); });
  $("emptyFocusBtn").addEventListener("click", function () { folderInput.focus(); });

  /* ───────── Projects ───────── */
  var PROJECT_KEY = "wavi.projectId";
  var projectsOverlay = $("projectsOverlay");
  var projectsBody = $("projectsBody");
  var projectsCache = [];

  function storeProjectId(id) {
    try { if (id) localStorage.setItem(PROJECT_KEY, id); else localStorage.removeItem(PROJECT_KEY); } catch (e) { /* ignore */ }
  }
  function storedProjectId() {
    try { return localStorage.getItem(PROJECT_KEY); } catch (e) { return null; }
  }
  function closeProjects() { projectsOverlay.hidden = true; browseBtn.focus(); }
  function projectsApi(method, url, body) {
    var opts = { method: method };
    if (body) { opts.headers = { "Content-Type": "application/json" }; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (r) {
      if (r.ok) return r.status === 204 ? null : r.json().catch(function () { return null; });
      return r.json().catch(function () { return {}; }).then(function (d) { throw new Error(d.error || ("Request failed (" + r.status + ")")); });
    });
  }
  function openProject(p) {
    currentProject = p;
    storeProjectId(p.id);
    folderInput.value = p.path;
    $("crumbProject").textContent = p.name || baseName(p.path);
    $("crumbProject").title = p.path;
    closeProjects();
    runAnalysis();
  }
  function renderProjectList() {
    var html = "";
    if (!projectsCache.length) {
      html += '<div class="state state-empty"><p>No projects yet. Add your first project below.</p></div>';
    } else {
      projectsCache.forEach(function (p, i) {
        html += '<div class="project-row"><div class="project-info"><span class="project-name">' + esc(p.name) +
          '</span><span class="project-path" title="' + esc(p.path) + '">' + esc(p.path) + '</span></div>' +
          '<span class="chip chip-neutral">' + (p.port ? "port " + esc(p.port) : "no port") + '</span>' +
          '<div class="project-actions"><button type="button" class="btn btn-sm btn-primary" data-act="open" data-i="' + i + '">Open</button>' +
          '<button type="button" class="btn btn-sm" data-act="edit" data-i="' + i + '">Edit</button>' +
          '<button type="button" class="btn btn-sm" data-act="remove" data-i="' + i + '">Remove</button></div></div>';
      });
    }
    html += '<div class="dialog-actions"><button type="button" class="btn" data-act="add">Add project</button></div>';
    projectsBody.innerHTML = html;
  }
  function loadProjects() {
    return fetch("/api/projects").then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (d) {
      projectsCache = (d && d.projects) || [];
      renderProjectList();
    }).catch(function () {
      projectsCache = [];
      projectsBody.innerHTML = '<div class="state state-empty state-error"><p>Projects API unavailable</p></div>';
    });
  }
  function showProjectForm(p) {
    var editing = !!p;
    projectsBody.innerHTML = '<form class="project-form" id="projectForm" autocomplete="off" novalidate>' +
      '<label>Name<input type="text" id="pfName" placeholder="Defaults to the folder name" value="' + esc(editing ? p.name : "") + '" /></label>' +
      '<label>Folder path<span class="field-row"><input type="text" id="pfPath" required spellcheck="false" value="' + esc(editing ? p.path : "") + '" />' +
      '<button type="button" class="btn" id="pfBrowse">Browse...</button></span></label>' +
      '<label>App port<input type="number" id="pfPort" min="1" max="65535" step="1" placeholder="auto" value="' + esc(editing && p.port ? p.port : "") + '" /></label>' +
      '<div class="state-error" id="pfError" role="alert" hidden></div>' +
      '<div class="dialog-actions"><button type="submit" class="btn btn-primary">Save</button>' +
      '<button type="button" class="btn" id="pfCancel">Cancel</button></div></form>';
    var errEl = $("pfError");
    $("pfPath").focus();
    $("pfCancel").addEventListener("click", loadProjects);
    $("pfBrowse").addEventListener("click", function () {
      if (window.electronAPI && window.electronAPI.selectFolder) {
        window.electronAPI.selectFolder().then(function (sel) {
          if (sel) $("pfPath").value = sel;
        }).catch(function (err) { toast("Could not open folder picker: " + (err.message || String(err)), "error"); });
      } else {
        $("pfPath").focus();
      }
    });
    $("projectForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var portRaw = $("pfPort").value.trim();
      var body = { name: $("pfName").value.trim(), path: $("pfPath").value.trim(), port: portRaw === "" ? null : Number(portRaw) };
      errEl.hidden = true;
      if (!body.path) { errEl.textContent = "Folder path is required."; errEl.hidden = false; return; }
      projectsApi(editing ? "PUT" : "POST", editing ? "/api/projects/" + encodeURIComponent(p.id) : "/api/projects", body).then(function (saved) {
        toast(editing ? "Project updated" : "Project added", "success");
        if (editing && currentProject && currentProject.id === p.id) {
          currentProject = saved && saved.id ? saved : Object.assign({}, currentProject, body);
        }
        return loadProjects();
      }).catch(function (err) {
        errEl.textContent = err.message || String(err);
        errEl.hidden = false;
      });
    });
  }
  function openProjects() {
    projectsOverlay.hidden = false;
    projectsBody.innerHTML = '<div class="state state-empty"><p>Loading…</p></div>';
    loadProjects();
  }
  projectsBody.addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn) return;
    var act = btn.getAttribute("data-act");
    var p = projectsCache[Number(btn.getAttribute("data-i"))];
    if (act === "add") showProjectForm(null);
    else if (act === "open" && p) openProject(p);
    else if (act === "edit" && p) showProjectForm(p);
    else if (act === "remove" && p) {
      if (!window.confirm("Remove project “" + p.name + "”? The folder itself is not touched.")) return;
      projectsApi("DELETE", "/api/projects/" + encodeURIComponent(p.id)).then(function () {
        if (currentProject && currentProject.id === p.id) { currentProject = null; storeProjectId(null); }
        toast("Project removed", "success");
        return loadProjects();
      }).catch(function (err) { toast(err.message || String(err), "error"); });
    }
  });
  projectsOverlay.addEventListener("click", function (e) { if (e.target === projectsOverlay) closeProjects(); });
  $("projectsClose").addEventListener("click", closeProjects);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !projectsOverlay.hidden) closeProjects();
  });
  if (browseBtn) browseBtn.addEventListener("click", openProjects);

  /* ───────── Runtime ───────── */
  var runtimePollTimer = null;
  function runtimeStopPoll() { if (runtimePollTimer) { clearInterval(runtimePollTimer); runtimePollTimer = null; } }
  function runtimeSetError(msg) {
    var el = $("runtimeError");
    if (!msg) { el.hidden = true; el.innerHTML = ""; return; }
    el.innerHTML = "<p>" + esc(msg) + "</p>";
    el.hidden = false;
  }
  function runtimeShown() {
    var has = !!(model && model.folder);
    $("runtimeNoFolder").hidden = has;
    $("runtimeBody").hidden = !has;
    var portEl = $("runtimePort");
    if (has && !portEl.value && currentProject && currentProject.port && currentProject.path === model.folder) portEl.value = currentProject.port;
    runtimeRefresh();
  }
  function runtimeNum(v) { return v == null ? "—" : esc(typeof v === "number" ? Math.round(v * 10) / 10 : v); }
  function runtimeRender(st) {
    var state = st.state || "idle";
    var running = state === "running";
    // The body is about the run, not the session: a run started outside this
    // session (API, or a previous session) still has live health to show,
    // even when no analysis was run here. Only when there is neither an open
    // project nor any run does the "No analysis yet" state apply.
    var hasProject = !!(model && model.folder);
    var hasRun = !!(st && st.folder);
    $("runtimeNoFolder").hidden = hasProject || hasRun;
    $("runtimeBody").hidden = !(hasProject || hasRun);
    var chip = $("runtimeState");
    chip.className = "chip " + (running ? "chip-success" : "chip-neutral");
    chip.textContent = running ? "Running" : state === "stopped" ? "Stopped" : "Idle";
    $("runtimeStart").disabled = running || !hasProject;
    $("runtimeStop").disabled = !running;
    runtimeSetError(st.error ? String(st.error) : "");
    var mismatchEl = $("runtimeMismatch");
    var norm = function (p) { return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase(); };
    if (st.folder && model && model.folder && norm(st.folder) !== norm(model.folder)) {
      mismatchEl.innerHTML = "<p>This run observes <span class=\"mono\">" + esc(st.folder) +
        "</span>, not the open project. Stop it before observing this project.</p>";
      mismatchEl.hidden = false;
    } else {
      mismatchEl.hidden = true;
      mismatchEl.innerHTML = "";
    }
    var rep = st.report;
    var routes = (rep && rep.routes) || [];
    var total = rep ? Number(rep.total) || 0 : 0;
    var errs = 0, p95 = 0;
    routes.forEach(function (r) {
      errs += Number(r.errors) || 0;
      if ((Number(r.p95Ms) || 0) > p95) p95 = Number(r.p95Ms) || 0;
    });
    $("runtimeKpis").innerHTML =
      kpi("Requests", fmt(total), "", "--c1") +
      kpi("Error rate", total ? (errs / total * 100).toFixed(1) + "%" : "0.0%", "", errs ? "--c4" : "--c2") +
      kpi("p95 latency", total ? Math.round(p95) + " ms" : "—", "", "--c3") +
      kpi("Unmatched", rep ? fmt(rep.unmatchedCount || 0) : 0, "", "--c5");
    $("runtimeRoutesMeta").textContent = routes.length ? routes.length + " route" + (routes.length === 1 ? "" : "s") : "";
    if (!routes.length) {
      $("runtimeRoutes").innerHTML = '<div class="table-empty">No requests yet. Open the app in its browser or send a request to it.</div>';
    } else {
      $("runtimeRoutes").innerHTML = "<table><thead><tr>" +
        ["Method", "Path", "Requests", "Errors", "Error %", "Avg ms", "p95 ms", "Handler"].map(function (h, i) {
          return '<th class="' + (i >= 2 && i <= 6 ? "num" : "") + '">' + esc(h) + "</th>";
        }).join("") + "</tr></thead><tbody>" + routes.map(function (r) {
          var h = r.handler;
          var handler = r.unmatched ? "—" : h && h.found ? esc(h.name + " — " + h.file + ":" + h.line) : "unresolved";
          var cnt = Number(r.count) || 0;
          var pct = cnt ? ((Number(r.errors) || 0) / cnt * 100).toFixed(1) + "%" : "0.0%";
          return "<tr><td>" + esc(r.method) + '</td><td class="mono">' + esc(r.path) +
            (r.unmatched ? ' <span class="chip chip-neutral">unmatched</span>' : "") + "</td>" +
            '<td class="num">' + runtimeNum(r.count) + '</td><td class="num">' + runtimeNum(r.errors) +
            '</td><td class="num">' + pct + '</td><td class="num">' + runtimeNum(r.avgMs) +
            '</td><td class="num">' + runtimeNum(r.p95Ms) + '</td><td class="mono">' + handler + "</td></tr>";
        }).join("") + "</tbody></table>";
    }
    var log = $("runtimeLog");
    log.textContent = (st.log || []).slice(-40).join("\n");
    log.scrollTop = log.scrollHeight;
    if (running) {
      if (!runtimePollTimer && currentTab === "runtime") runtimePollTimer = setInterval(runtimeRefresh, 2000);
    } else runtimeStopPoll();
  }
  var PROBLEM_KINDS = {
    "errors": "Errors", "exception": "Exception", "slow-route": "Slow route", "slow-step": "Slow step",
    "client-errors": "4xx", "swallowed-error": "Hidden error", "slowing-down": "Slowing down",
    "unhandled-rejection": "Unhandled"
  };
  function runtimeRenderProblems(data) {
    var card = $("runtimeProblemsCard");
    var body = $("runtimeProblems");
    var meta = $("runtimeProblemsMeta");
    var requests = data ? Number(data.requests) || 0 : 0;
    if (!data || requests === 0) { card.hidden = true; return; }
    var list = data.problems || [];
    card.hidden = false;
    meta.textContent = list.length + " issue" + (list.length === 1 ? "" : "s");
    if (!list.length) {
      body.innerHTML = '<div class="table-empty">No problems in ' + esc(fmt(requests)) + " request" + (requests === 1 ? "" : "s") +
        ". Error rate and latency are within normal range.</div>";
      return;
    }
    body.innerHTML = list.map(function (p) {
      var sev = p.severity === "high" ? "chip-danger" : "chip-warn";
      var loc = "";
      if (p.file) {
        loc = '<div class="problem-loc mono">' + esc(p.file + (p.line != null ? ":" + p.line : "") + (p.functionName ? " — " + p.functionName : "")) + "</div>";
      }
      var ids = (p.traceIds || []).slice(0, 3);
      var actions = ids.length ? '<div class="problem-actions">' + ids.map(function (id) {
        return '<button type="button" class="btn btn-sm" data-trace-id="' + esc(id) + '">Open trace</button>';
      }).join("") + "</div>" : "";
      return '<div class="problem-row"><div><span class="chip ' + sev + '">' + esc(p.severity === "high" ? "High" : "Medium") + "</span> " +
        '<span class="chip chip-neutral">' + esc(PROBLEM_KINDS[p.kind] || p.kind) + "</span> " +
        '<strong class="problem-title">' + esc(p.title) + "</strong></div>" +
        '<div class="problem-detail">' + esc(p.detail) + "</div>" + loc + actions + "</div>";
    }).join("");
  }
  $("runtimeProblems").addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("[data-trace-id]") : null;
    if (!btn) return;
    var id = btn.getAttribute("data-trace-id");
    switchTab("traces");
    tracesSelect(id);
  });
  function runtimeRefresh() {
    var problemsReq = fetch("/api/observe/problems").then(function (r) {
      return r.ok ? r.json() : null;
    }).catch(function () { return null; });
    return Promise.all([
      fetch("/api/observe/status").then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }),
      problemsReq
    ]).then(function (res) {
      if (currentTab === "runtime") {
        runtimeRender(res[0]);
        runtimeRenderProblems(res[1]);
      }
    }).catch(function () {
      runtimeStopPoll();
      if (currentTab === "runtime") runtimeSetError("Runtime API unavailable");
    });
  }
  function runtimePost(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) throw new Error(d.error || ("Request failed (" + r.status + ")"));
          return d;
        });
      });
  }
  $("runtimeStart").addEventListener("click", function () {
    if (!model || !model.folder) return;
    var body = { folder: model.folder };
    var raw = $("runtimePort").value.trim();
    var port = Number(raw);
    if (/^\d+$/.test(raw) && port >= 1 && port <= 65535) body.port = port;
    runtimeSetError("");
    runtimePost("/api/observe/start", body).then(runtimeRefresh).catch(function (e) {
      runtimeSetError(e.message || String(e));
    });
  });
  $("runtimeStop").addEventListener("click", function () {
    runtimeSetError("");
    runtimePost("/api/observe/stop").then(runtimeRefresh).catch(function (e) {
      runtimeSetError(e.message || String(e));
    });
  });

  /* ───────── Traces ───────── */
  var tracesPollTimer = null;
  var tracesSelectedId = null;
  var tracesSelectedStep = null;
  var tracesDetail = null;
  var tracesDetailToken = 0;
  var tracesCodeToken = 0;
  function tracesStopPoll() { if (tracesPollTimer) { clearInterval(tracesPollTimer); tracesPollTimer = null; } }
  function tracesSetError(msg) {
    var el = $("tracesError");
    if (!msg) { el.hidden = true; el.innerHTML = ""; return; }
    el.innerHTML = "<p>" + esc(msg) + "</p>";
    el.hidden = false;
  }
  function tracesStatusChip(status) {
    if (status == null) return '<span class="chip chip-neutral">—</span>';
    var cls = status >= 500 ? "chip-danger" : status >= 400 ? "chip-warn" : status >= 200 && status < 400 ? "chip-success" : "chip-neutral";
    return '<span class="chip ' + cls + '">' + esc(status) + "</span>";
  }
  function tracesMs(v) {
    var n = Number(v) || 0;
    return (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10) + " ms";
  }
  function tracesPct(v) { return Math.round(v * 10000) / 100; }
  function tracesShown() {
    tracesRefresh();
  }
  function tracesRender(st, list) {
    var state = (st && st.state) || "idle";
    var chip = $("tracesState");
    chip.className = "chip " + (state === "running" ? "chip-success" : "chip-neutral");
    chip.textContent = state === "running" ? "Running" : state === "stopped" ? "Stopped" : "Idle";
    tracesSetError("");
    $("tracesEmpty").hidden = list.length > 0;
    $("tracesBody").hidden = list.length === 0;
    $("tracesMeta").textContent = list.length ? list.length + " request" + (list.length === 1 ? "" : "s") : "";
    if (list.length) {
      var first = Infinity, last = 0;
      list.forEach(function (t) {
        var s = Number(t.startMs) || 0, e = s + (Number(t.durationMs) || 0);
        if (s < first) first = s;
        if (e > last) last = e;
      });
      var total = Math.max(last - first, 1);
      var box = $("tracesList");
      var prevTop = box.scrollTop;
      box.innerHTML = list.map(function (t) {
        var dur = Number(t.durationMs) || 0;
        var left = Math.min(((Number(t.startMs) || 0) - first) / total * 100, 99.4);
        var width = Math.min(Math.max(dur / total * 100, 0.6), 100 - left);
        var h = t.handler;
        var handler = h ? h.name + " — " + h.file + ":" + h.line : "";
        var sel = t.traceId === tracesSelectedId;
        return '<div class="trace-row' + (sel ? " selected" : "") + '" role="button" tabindex="0" data-id="' + esc(t.traceId) +
          '" aria-pressed="' + (sel ? "true" : "false") + '" title="' + esc(t.method + " " + t.path + " — " + tracesMs(dur)) + '">' +
          '<span class="mono">' + esc(t.method) + '</span><span class="mono t-path">' + esc(t.path) + "</span>" +
          tracesStatusChip(t.status) + '<span class="mono t-handler">' + esc(handler) + "</span>" +
          '<span class="trace-track"><span class="trace-bar' + (t.error ? " err" : "") + '" style="left:' + tracesPct(left / 100) +
          "%;width:" + tracesPct(width / 100) + '%"></span><span class="trace-dur' + (left > 70 ? " flip" : "") + '" style="left:' +
          (left > 70 ? tracesPct(left / 100) : tracesPct((left + width) / 100)) + '%">' + esc(tracesMs(dur)) + "</span></span>" +
          (t.errorMessage ? '<span class="t-err" title="' + esc(t.errorMessage) + '">' + esc(t.errorMessage) + "</span>" : "") + "</div>";
      }).join("");
      box.scrollTop = prevTop;
    }
  }
  function tracesRefresh() {
    return Promise.all([
      fetch("/api/observe/status").then(function (r) { return r.ok ? r.json() : { state: "idle" }; }).catch(function () { return { state: "idle" }; }),
      fetch("/api/observe/traces?limit=200").then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
    ]).then(function (res) {
      if (currentTab !== "traces") return;
      var st = res[0], list = (res[1] && res[1].traces) || [];
      tracesRender(st, list);
      if (st.state === "running") {
        if (!tracesPollTimer) tracesPollTimer = setInterval(tracesRefresh, 2000);
      } else tracesStopPoll();
    }).catch(function () {
      tracesStopPoll();
      if (currentTab === "traces") {
        $("tracesEmpty").hidden = true;
        $("tracesBody").hidden = true;
        tracesSetError("Traces API unavailable");
      }
    });
  }
  function tracesSelect(id) {
    tracesSelectedId = id;
    tracesSelectedStep = null;
    Array.prototype.forEach.call(document.querySelectorAll("#tracesList .trace-row"), function (row) {
      var on = row.getAttribute("data-id") === id;
      row.classList.toggle("selected", on);
      row.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var token = ++tracesDetailToken;
    $("traceDetail").hidden = false;
    $("traceSteps").innerHTML = '<div class="table-empty">Loading…</div>';
    $("traceException").hidden = true;
    $("traceCode").innerHTML = "";
    fetch("/api/observe/traces/" + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (d) {
      if (token !== tracesDetailToken) return;
      tracesDetail = d;
      tracesRenderDetail(d);
    }).catch(function () {
      if (token !== tracesDetailToken) return;
      $("traceSteps").innerHTML = '<div class="state state-error compact"><p>Traces API unavailable</p></div>';
    });
  }
  function tracesRenderDetail(d) {
    $("traceDetailTitle").textContent = d.method + " " + d.path;
    $("traceDetailChips").innerHTML = tracesStatusChip(d.status) + '<span class="chip chip-neutral">' + esc(tracesMs(d.durationMs)) + "</span>" +
      (d.error ? '<span class="chip chip-danger">error</span>' : "");
    tracesRenderException(d.exception);
    var spans = d.spans || [];
    var total = Math.max(Number(d.durationMs) || 0, 1);
    if (!spans.length) {
      $("traceSteps").innerHTML = '<div class="table-empty">No steps recorded for this request.</div>';
      $("traceCode").innerHTML = "";
      return;
    }
    $("traceSteps").innerHTML = spans.map(function (s, i) {
      var dur = Number(s.durationMs) || 0;
      var left = Math.min((Number(s.startMs) || 0) / total * 100, 99.4);
      var width = Math.min(Math.max(dur / total * 100, 0.6), 100 - left);
      var isErr = s.status === "ERROR" || !!s.error;
      var kind = s.kind_step || (s.kind === "SERVER" ? "request" : "step");
      var loc = s.file ? s.file + (s.line != null ? ":" + s.line : "") : "";
      return '<div class="step-row' + (isErr ? " is-error" : "") + '" role="button" tabindex="0" data-i="' + i + '" title="' + esc(s.name) + '">' +
        '<span class="step-main" style="padding-left:' + ((Number(s.depth) || 0) * 16) + 'px"><span class="chip ' +
        (kind === "error" ? "chip-danger" : "chip-neutral") + '">' + esc(kind) + '</span><span class="mono">' + esc(s.functionName || s.name) +
        '</span><span class="mono s-file">' + esc(loc) + "</span></span>" +
        '<span class="step-ms">' + esc(tracesMs(dur)) + "</span>" +
        '<span class="step-track"><span class="step-bar' + (isErr ? " err" : "") + '" style="left:' + tracesPct(left / 100) + "%;width:" +
        tracesPct(width / 100) + '%"></span></span>' +
        (s.error ? '<div class="step-err">' + esc(s.error) + "</div>" : "") + "</div>";
    }).join("");
    var firstIdx = -1;
    for (var k = 0; k < spans.length; k++) { if (spans[k].file) { firstIdx = k; break; } }
    if (firstIdx >= 0) tracesSelectStep(firstIdx);
    else $("traceCode").innerHTML = "";
  }
  function tracesRenderException(ex) {
    var box = $("traceException");
    if (!ex || !ex.message) { box.hidden = true; box.innerHTML = ""; return; }
    var at = ex.file ? ex.file + (ex.line != null ? ":" + ex.line : "") : "";
    box.innerHTML = '<div class="ex-head">' + (ex.type ? '<span class="chip chip-danger">' + esc(ex.type) + "</span>" : "") +
      '<span class="ex-msg">' + esc(ex.message) + "</span></div>" +
      (at ? '<div class="ex-at"><span>Thrown at</span><span class="ex-loc">' + esc(at) + '</span>' +
        '<button type="button" class="btn btn-sm" id="traceViewThrow">View code</button></div>' : "") +
      (ex.stacktrace ? '<details><summary>Stack trace</summary><pre class="ex-stack">' + esc(ex.stacktrace) + "</pre></details>" : "");
    box.hidden = false;
    var btn = $("traceViewThrow");
    if (btn) btn.addEventListener("click", function () {
      tracesSelectedStep = null;
      Array.prototype.forEach.call(document.querySelectorAll("#traceSteps .step-row"), function (row) { row.classList.remove("selected"); });
      tracesLoadCode(ex.file, ex.line);
    });
  }
  function tracesSelectStep(i) {
    if (!tracesDetail) return;
    var s = (tracesDetail.spans || [])[i];
    if (!s) return;
    tracesSelectedStep = i;
    Array.prototype.forEach.call(document.querySelectorAll("#traceSteps .step-row"), function (row) {
      row.classList.toggle("selected", Number(row.getAttribute("data-i")) === i);
    });
    tracesLoadCode(s.file, s.line);
  }
  /* Single-line JavaScript colouring for the code panel. Escapes every piece of
     text, so the output is safe to put in innerHTML. Block comments and strings
     that span lines are only coloured within their own line. */
  var JS_KEYWORDS = {};
  ("async await break case catch class const continue default delete do else export extends " +
    "finally for from function if import in instanceof let new of return static super switch " +
    "this throw try typeof var void while with yield null undefined true false").split(" ").forEach(function (k) { JS_KEYWORDS[k] = true; });
  function highlightJs(text) {
    var re = /(\/\/.*$)|(\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)/g;
    var out = "";
    var last = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      out += esc(text.slice(last, m.index));
      var t = m[0];
      var cls = null;
      if (m[1] || m[2]) cls = "com";
      else if (m[3]) cls = "str";
      else if (m[4]) cls = "num";
      else if (m[5]) cls = "fn";
      else if (JS_KEYWORDS[t]) cls = "kw";
      out += cls ? '<span class="tok-' + cls + '">' + esc(t) + "</span>" : esc(t);
      last = re.lastIndex;
    }
    return out + esc(text.slice(last));
  }
  function tracesLoadCode(file, line) {
    var s = { file: file, line: line };
    var box = $("traceCode");
    if (!s.file) { box.innerHTML = '<p class="traces-note">No source location recorded for this step.</p>'; return; }
    var token = ++tracesCodeToken;
    box.innerHTML = '<p class="traces-note">Loading source…</p>';
    var url = "/api/observe/source?file=" + encodeURIComponent(s.file) + "&line=" + encodeURIComponent(s.line == null ? 1 : s.line) + "&context=8";
    fetch(url).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error((d && d.error) || "This file is not inside the analysed project.");
        return d;
      });
    }).then(function (d) {
      if (token !== tracesCodeToken) return;
      var isJs = /\.(c|m)?[jt]sx?$/i.test(s.file);
      box.innerHTML = '<div class="traces-code-head"><span class="traces-code-path" id="traceCodePath"></span>' +
        '<button type="button" class="btn btn-sm" id="traceCopyPath">Copy path</button></div>' +
        '<pre class="code-block">' + (d.lines || []).map(function (l) {
          var body = isJs ? highlightJs(l.text) : esc(l.text);
          return '<div class="code-line' + (l.highlight ? " hl" : "") + '"><span class="code-n">' + esc(l.n) + '</span><span class="code-t">' + body + "</span></div>";
        }).join("") + "</pre>";
      $("traceCodePath").textContent = s.file + (s.line != null ? ":" + s.line : "");
      $("traceCopyPath").addEventListener("click", function () {
        if (!navigator.clipboard || !navigator.clipboard.writeText) { toast("Copy is not available here", "error"); return; }
        navigator.clipboard.writeText(s.file).then(function () { toast("Path copied"); }, function () { toast("Could not copy path", "error"); });
      });
    }).catch(function (e) {
      if (token !== tracesCodeToken) return;
      box.innerHTML = '<div class="state state-error compact"><p></p></div>';
      box.querySelector("p").textContent = e.message || "This file is not inside the analysed project.";
    });
  }
  function tracesActivate(e, selector, fn) {
    var row = e.target.closest ? e.target.closest(selector) : null;
    if (!row) return;
    if (e.type === "keydown") {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
    }
    fn(row);
  }
  ["click", "keydown"].forEach(function (type) {
    $("tracesList").addEventListener(type, function (e) {
      tracesActivate(e, ".trace-row", function (row) { tracesSelect(row.getAttribute("data-id")); });
    });
    $("traceSteps").addEventListener(type, function (e) {
      tracesActivate(e, ".step-row", function (row) { tracesSelectStep(Number(row.getAttribute("data-i"))); });
    });
  });
  $("tracesRefresh").addEventListener("click", tracesRefresh);
  $("tracesGoRuntime").addEventListener("click", function () { switchTab("runtime"); });

  /* ───────── Init ───────── */
  setStatus("idle");
  var initial = (location.hash || "").replace("#", "");
  if (initial && document.getElementById("panel-" + initial)) switchTab(initial, true);
  // Folder from ?folder= lets a link or script pre-fill the path.
  var qs = new URLSearchParams(location.search);
  if (qs.get("folder")) folderInput.value = qs.get("folder");
  else if (storedProjectId()) {
    fetch("/api/projects").then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      var id = storedProjectId();
      var p = d && d.projects && d.projects.filter(function (x) { return x.id === id; })[0];
      if (p && !folderInput.value) { currentProject = p; folderInput.value = p.path; }
    }).catch(function () { /* API unavailable: nothing to restore */ });
  }
})();
