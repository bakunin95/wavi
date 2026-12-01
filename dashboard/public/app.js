(function () {
  var folderInput = document.getElementById("folderPath");
  var runBtn = document.getElementById("runBtn");
  var browseBtn = document.getElementById("browseBtn");
  var runStatus = document.getElementById("runStatus");

  var tabButtons = document.querySelectorAll(".tab[data-tab]");
  var panels = document.querySelectorAll(".panel");

  var graphNetworkInstance = null;

  var diagramPlaceholder = document.getElementById("diagramPlaceholder");
  var diagramMermaid = document.getElementById("diagramMermaid");
  var diagramSvg = document.getElementById("diagramSvg");
  var diagramViewer = document.getElementById("diagramViewer");
  var graphPlaceholder = document.getElementById("graphPlaceholder");
  var graphNetwork = document.getElementById("graphNetwork");
  var classesPlaceholder = document.getElementById("classesPlaceholder");
  var classesTableWrap = document.getElementById("classesTableWrap");
  var relationsPlaceholder = document.getElementById("relationsPlaceholder");
  var relationsTableWrap = document.getElementById("relationsTableWrap");
  var reportPlaceholder = document.getElementById("reportPlaceholder");
  var reportContent = document.getElementById("reportContent");
  var recommendationsPlaceholder = document.getElementById("recommendationsPlaceholder");
  var recommendationsContent = document.getElementById("recommendationsContent");

  var dataTabButtons = document.querySelectorAll(".data-tab[data-data-tab]");
  var dataClasses = document.getElementById("dataClasses");
  var dataRelations = document.getElementById("dataRelations");

  var currentArtifacts = null;

  if (window.electronAPI && window.electronAPI.isElectron) {
    var folderHint = document.getElementById("folderHint");
    if (folderHint) {
      folderHint.textContent = "Click Select folder to choose a folder from your computer. Analysis runs locally.";
    }
    if (browseBtn) browseBtn.textContent = "Select folder";
  }

  function setStatus(msg, isError) {
    runStatus.textContent = msg || "";
    runStatus.className = "status" + (isError ? " error" : msg ? " success" : "");
  }

  function switchTab(tabId) {
    tabButtons.forEach(function (btn) {
      var id = btn.getAttribute("data-tab");
      var isActive = id === tabId;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    panels.forEach(function (panel) {
      var id = panel.id.replace("panel-", "");
      var isActive = id === tabId;
      panel.classList.toggle("active", isActive);
      panel.hidden = !isActive;
    });
  }

  tabButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchTab(btn.getAttribute("data-tab"));
    });
  });

  dataTabButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var tab = btn.getAttribute("data-data-tab");
      dataTabButtons.forEach(function (b) {
        b.classList.toggle("active", b.getAttribute("data-data-tab") === tab);
      });
      dataClasses.classList.toggle("active", tab === "classes");
      dataClasses.hidden = tab !== "classes";
      dataRelations.classList.toggle("active", tab === "relations");
      dataRelations.hidden = tab !== "relations";
    });
  });

  function initMermaidDark() {
    if (window.mermaid && typeof mermaid.initialize === "function") {
      mermaid.initialize({
        startOnLoad: false,
        theme: "dark",
        themeVariables: {
          primaryColor: "#1c1c24",
          primaryTextColor: "#e6e6eb",
          primaryBorderColor: "#2a2a34",
          lineColor: "#6c9eff",
          secondaryColor: "#16161c",
          tertiaryColor: "#0f0f12"
        }
      });
    }
  }

  function renderDiagram(artifacts) {
    // The HTML viewer (zoom, pan, fit) is the main view; the raw Mermaid below is the fallback.
    if (artifacts["wavi.html"]) {
      diagramPlaceholder.style.display = "none";
      diagramMermaid.classList.remove("active");
      diagramSvg.classList.remove("active");
      diagramViewer.src = artifacts["wavi.html"];
      diagramViewer.classList.add("active");
      return;
    }
    diagramViewer.classList.remove("active");
    diagramPlaceholder.classList.remove("active");
    diagramMermaid.classList.remove("active");
    diagramSvg.classList.remove("active");
    diagramPlaceholder.style.display = "block";

    var mermaidUrl = artifacts["wavi.mmd"];
    var svgUrl = artifacts["wavi.svg"];
    if (mermaidUrl) {
      diagramPlaceholder.style.display = "none";
      fetch(mermaidUrl)
        .then(function (r) {
          return r.text();
        })
        .then(function (mmd) {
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
              diagramPlaceholder.style.display = "block";
              diagramPlaceholder.textContent = "Mermaid render error: " + (e.message || String(e));
            }
          }
        })
        .catch(function () {
          diagramPlaceholder.style.display = "block";
          diagramPlaceholder.textContent = "Could not load Mermaid source.";
        });
    }
    if (svgUrl) {
      fetch(svgUrl)
        .then(function (r) {
          return r.text();
        })
        .then(function (svgText) {
          diagramSvg.innerHTML = svgText;
          diagramSvg.classList.add("active");
          diagramPlaceholder.style.display = "none";
        })
        .catch(function () {});
    }
  }

  function renderGraph(artifacts) {
    graphPlaceholder.style.display = "block";
    graphNetwork.classList.remove("active");
    graphNetwork.innerHTML = "";

    var graphUrl = artifacts["wavi-graph.json"];
    if (!graphUrl) return;

    fetch(graphUrl)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        var nodes = data.nodes || [];
        var edges = data.edges || [];
        if (nodes.length === 0 && edges.length === 0) {
          graphPlaceholder.textContent = "No graph data.";
          return;
        }
        graphPlaceholder.style.display = "none";
        graphNetwork.classList.add("active");

        var darkNodeColors = { lightyellow: "#5c5c2e", lightgreen: "#2e5c3a", lightblue: "#2e4a5c", lightsalmon: "#5c3a2e", white: "#3a3a44" };
        var visNodes = new vis.DataSet(
          nodes.map(function (n) {
            var label = n.name || n.path || String(n.id);
            if (label.length > 50) label = label.slice(-50);
            var color = darkNodeColors[n.fill] || "#3a4a6c";
            var tooltip = (n.path || n.name || String(n.id)) + (n.summary ? "\n" + n.summary : "");
            if (Array.isArray(n.capabilities) && n.capabilities.length) {
              tooltip += "\n" + n.capabilities.slice(0, 10).map(function (c) {
                return c.kind + (c.name ? " " + c.name : "") + (c.detail ? " — " + c.detail : "");
              }).join("\n");
            }
            return { id: n.id, label: label, title: tooltip, color: color, border: "#4a5568" };
          })
        );
        var visEdges = new vis.DataSet(
          edges.map(function (e) {
            return {
              id: e.id,
              from: e.from,
              to: e.to,
              label: e.label || e.relationship,
              title: e.label || e.relationship
            };
          })
        );
        var container = graphNetwork;
        var netData = { nodes: visNodes, edges: visEdges };
        var options = {
          nodes: {
            font: { size: 12, color: "#e6e6eb" },
            borderWidth: 1,
            borderWidthSelected: 2
          },
          edges: { arrows: "to", color: { color: "#4a5568" } },
          physics: { enabled: true },
          interaction: {
            zoomView: true,
            dragView: true,
            hover: true,
            tooltipDelay: 100
          }
        };
        graphNetworkInstance = new vis.Network(container, netData, options);
      })
      .catch(function () {
        graphPlaceholder.textContent = "Could not load graph.";
      });
  }

  function renderData(artifacts) {
    classesPlaceholder.style.display = "block";
    classesTableWrap.innerHTML = "";
    relationsPlaceholder.style.display = "block";
    relationsTableWrap.innerHTML = "";

    var dataUrl = artifacts["data.json"];
    var relationsUrl = artifacts["relations.json"];
    if (dataUrl) {
      fetch(dataUrl)
        .then(function (r) {
          return r.json();
        })
        .then(function (tree) {
          var classes = [];
          function walk(folder) {
            (folder.files || []).forEach(function (file) {
              (file.members || []).forEach(function (m) {
                classes.push({
                  key: m.key,
                  name: m.name,
                  type: m.type,
                  file: file.path,
                  properties: m.properties,
                  methods: m.methods
                });
              });
            });
            (folder.folders || []).forEach(walk);
          }
          if (tree && tree.root) {
            walk(tree.root);
          }
          if (classes.length === 0) {
            classesPlaceholder.textContent = "No classes.";
            return;
          }
          classesPlaceholder.style.display = "none";
          var table = document.createElement("table");
          table.innerHTML =
            "<thead><tr><th>Key</th><th>Name</th><th>Type</th><th>File</th><th>Properties</th><th>Methods</th></tr></thead><tbody></tbody>";
          var tbody = table.querySelector("tbody");
          classes.forEach(function (c) {
            var props = Array.isArray(c.properties) ? c.properties.join(", ") : "";
            var methods = Array.isArray(c.methods) ? c.methods.join(", ") : "";
            var row = document.createElement("tr");
            row.innerHTML =
              "<td>" +
              escapeHtml(String(c.key)) +
              "</td><td>" +
              escapeHtml(c.name || "") +
              "</td><td>" +
              escapeHtml(c.type || "") +
              "</td><td class=\"cell-pre\">" +
              escapeHtml(c.file || "") +
              "</td><td class=\"cell-pre\">" +
              escapeHtml(props) +
              "</td><td class=\"cell-pre\">" +
              escapeHtml(methods) +
              "</td>";
            tbody.appendChild(row);
          });
          classesTableWrap.appendChild(table);
        })
        .catch(function () {
          classesPlaceholder.textContent = "Could not load classes.";
        });
    }
    if (relationsUrl) {
      fetch(relationsUrl)
        .then(function (r) {
          return r.json();
        })
        .then(function (relations) {
          if (!Array.isArray(relations) || relations.length === 0) {
            relationsPlaceholder.textContent = "No relations.";
            return;
          }
          relationsPlaceholder.style.display = "none";
          var table = document.createElement("table");
          table.innerHTML =
            "<thead><tr><th>From</th><th>To</th><th>Relationship</th><th>Label</th></tr></thead><tbody></tbody>";
          var tbody = table.querySelector("tbody");
          relations.forEach(function (r) {
            var row = document.createElement("tr");
            row.innerHTML =
              "<td>" +
              escapeHtml(String(r.from)) +
              "</td><td>" +
              escapeHtml(String(r.to)) +
              "</td><td>" +
              escapeHtml(r.relationship || "") +
              "</td><td>" +
              escapeHtml(r.label != null ? String(r.label) : "") +
              "</td>";
            tbody.appendChild(row);
          });
          relationsTableWrap.appendChild(table);
        })
        .catch(function () {
          relationsPlaceholder.textContent = "Could not load relations.";
        });
    }
  }

  function escapeHtml(s) {
    var div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  function renderReport(artifacts) {
    if (!reportPlaceholder || !reportContent) return;
    reportPlaceholder.style.display = "block";
    reportContent.classList.remove("active");
    reportContent.innerHTML = "";

    var url = artifacts["wavi-report.md"];
    if (!url) return;

    fetch(url)
      .then(function (r) {
        return r.text();
      })
      .then(function (md) {
        reportPlaceholder.style.display = "none";
        if (window.marked) {
          reportContent.innerHTML = marked.parse(md);
        } else {
          reportContent.textContent = md;
        }
        reportContent.classList.add("active");
      })
      .catch(function () {
        reportPlaceholder.textContent = "Could not load the report.";
      });
  }

  function renderRecommendations(artifacts) {
    recommendationsPlaceholder.style.display = "block";
    recommendationsContent.classList.remove("active");
    recommendationsContent.innerHTML = "";

    var url = artifacts["recommendation.md"];
    if (!url) return;

    fetch(url)
      .then(function (r) {
        return r.text();
      })
      .then(function (md) {
        recommendationsPlaceholder.style.display = "none";
        if (window.marked) {
          recommendationsContent.innerHTML = marked.parse(md);
        } else {
          recommendationsContent.textContent = md;
        }
        recommendationsContent.classList.add("active");
      })
      .catch(function () {
        recommendationsPlaceholder.textContent = "Could not load recommendations.";
      });
  }

  function renderAll(artifacts) {
    currentArtifacts = artifacts;
    renderDiagram(artifacts);
    renderGraph(artifacts);
    renderData(artifacts);
    renderReport(artifacts);
    renderRecommendations(artifacts);
  }

  if (browseBtn) {
    browseBtn.addEventListener("click", function () {
      if (window.electronAPI && window.electronAPI.selectFolder) {
        window.electronAPI.selectFolder().then(function (selectedPath) {
          if (selectedPath) {
            folderInput.value = selectedPath;
            setStatus("Folder selected. Running wavi…", false);
            runBtn.click();
          }
        }).catch(function (err) {
          setStatus("Could not open folder picker: " + (err.message || String(err)), true);
        });
        return;
      }
      if (typeof showDirectoryPicker !== "undefined") {
        showDirectoryPicker()
          .then(function (handle) {
            setStatus("Folder \u201c" + handle.name + "\u201d selected. Paste its full path above and click Run wavi.", false);
            folderInput.placeholder = "Paste path for: " + handle.name;
            folderInput.focus();
          })
          .catch(function (err) {
            if (err.name !== "AbortError") {
              setStatus("Could not open folder picker: " + (err.message || String(err)), true);
            }
          });
      } else {
        folderInput.focus();
        setStatus("Folder picker not supported in this browser. Run the desktop app: wavi -g", false);
      }
    });
  }

  var graphZoomIn = document.getElementById("graphZoomIn");
  var graphZoomOut = document.getElementById("graphZoomOut");
  var graphFit = document.getElementById("graphFit");
  if (graphZoomIn) {
    graphZoomIn.addEventListener("click", function () {
      if (graphNetworkInstance) {
        var scale = graphNetworkInstance.getScale();
        graphNetworkInstance.moveTo({ scale: Math.min(scale * 1.3, 5) });
      }
    });
  }
  if (graphZoomOut) {
    graphZoomOut.addEventListener("click", function () {
      if (graphNetworkInstance) {
        var scale = graphNetworkInstance.getScale();
        graphNetworkInstance.moveTo({ scale: Math.max(scale / 1.3, 0.2) });
      }
    });
  }
  if (graphFit) {
    graphFit.addEventListener("click", function () {
      if (graphNetworkInstance) {
        graphNetworkInstance.fit({ animation: { duration: 300 } });
      }
    });
  }

  runBtn.addEventListener("click", function () {
    var path = folderInput.value && folderInput.value.trim();
    if (!path) {
      setStatus("Enter a folder path.", true);
      return;
    }
    runBtn.disabled = true;
    setStatus("Running wavi…");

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
          setStatus("Done. View artifacts in the tabs below.");
          renderAll(data.artifacts);
        } else {
          setStatus(data.error || "Unknown error", true);
        }
      })
      .catch(function (err) {
        setStatus(err.message || "Request failed", true);
      })
      .finally(function () {
        runBtn.disabled = false;
      });
  });
})();
