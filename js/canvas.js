(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const NODE_W = 220;
  const NODE_H = 88;
  const MIN_ZOOM = 0.35;
  const MAX_ZOOM = 1.85;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatGold(amount, currency) {
    return `${Number(amount || 0).toLocaleString()} ${currency || 'gp'}`;
  }

  function createCanvasController(containerEl, callbacks) {
    const viewport = containerEl;
    const stageEl = viewport.querySelector('#canvas-stage');
    const edgesSvg = viewport.querySelector('#canvas-edges');
    const nodesLayer = viewport.querySelector('#canvas-nodes');
    const zoomReadout = document.getElementById('zoom-readout');

    let tx = 0;
    let ty = 0;
    let scale = 1;

    let currentState = null;
    let currentEval = null;
    let selectedNodeId = null;
    let hoveredNodeId = null;
    let isDmView = false;
    let canDragNodes = false;

    // Pan state
    let isPanning = false;
    let panStartX = 0;
    let panStartY = 0;
    let panOriginTx = 0;
    let panOriginTy = 0;

    // Node drag state (DM mode)
    let draggingNodeId = null;
    let dragStartClientX = 0;
    let dragStartClientY = 0;
    let dragNodeStartX = 0;
    let dragNodeStartY = 0;
    let dragMoved = false;
    let dragPreviewX = 0;
    let dragPreviewY = 0;

    // Pinch zoom state
    const activePointers = new Map();
    let lastPinchDist = null;

    function applyTransform() {
      stageEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
      const gridStep = Math.max(12, ((currentState && currentState.gridSize) || 40) * scale);
      viewport.style.backgroundSize = `${gridStep}px ${gridStep}px`;
      viewport.style.backgroundPosition = `${tx % gridStep}px ${ty % gridStep}px`;
      if (zoomReadout) {
        zoomReadout.textContent = `${Math.round(scale * 100)}%`;
      }
    }

    function fitToView(animate) {
      if (!currentState || !currentEval) return;
      const visibleNodes = currentState.nodes.filter((n) => {
        const ev = currentEval.evaluatedMap.get(n.id);
        return ev && !ev.isHiddenForViewer;
      });

      const rect = viewport.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      if (visibleNodes.length === 0) {
        tx = rect.width / 2;
        ty = rect.height / 2;
        scale = 1;
        applyTransform();
        return;
      }

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      visibleNodes.forEach((n) => {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + NODE_W);
        maxY = Math.max(maxY, n.y + NODE_H);
      });

      const pad = 96;
      const contentW = Math.max(1, maxX - minX);
      const contentH = Math.max(1, maxY - minY);
      const availW = Math.max(200, rect.width - pad * 2);
      const availH = Math.max(200, rect.height - pad * 2);

      const targetScale = Math.max(MIN_ZOOM, Math.min(1.08, Math.min(availW / contentW, availH / contentH)));
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;

      if (animate) {
        stageEl.classList.add('is-animating');
        global.setTimeout(() => stageEl.classList.remove('is-animating'), 240);
      }

      scale = targetScale;
      tx = rect.width / 2 - centerX * scale;
      ty = rect.height / 2 - centerY * scale;
      applyTransform();
    }

    function focusNode(nodeId) {
      if (!currentState) return;
      const node = currentState.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const rect = viewport.getBoundingClientRect();
      stageEl.classList.add('is-animating');
      global.setTimeout(() => stageEl.classList.remove('is-animating'), 240);
      const targetScale = Math.max(scale, 0.9);
      scale = Math.min(MAX_ZOOM, targetScale);
      tx = rect.width / 2 - (node.x + NODE_W / 2) * scale;
      ty = rect.height / 2 - (node.y + NODE_H / 2) * scale;
      applyTransform();
    }

    function zoomBy(factor, clientX, clientY) {
      const rect = viewport.getBoundingClientRect();
      const cx = clientX !== undefined ? clientX - rect.left : rect.width / 2;
      const cy = clientY !== undefined ? clientY - rect.top : rect.height / 2;

      const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, scale * factor));
      if (nextScale === scale) return;

      const worldX = (cx - tx) / scale;
      const worldY = (cy - ty) / scale;
      scale = nextScale;
      tx = cx - worldX * scale;
      ty = cy - worldY * scale;
      applyTransform();
    }

    function getNodePos(node) {
      if (draggingNodeId === node.id) {
        return { x: dragPreviewX, y: dragPreviewY };
      }
      return { x: node.x, y: node.y };
    }

    function computeEdgePath(fromNode, toNode) {
      const a = getNodePos(fromNode);
      const b = getNodePos(toNode);
      const ax = a.x + NODE_W / 2;
      const ay = a.y + NODE_H / 2;
      const bx = b.x + NODE_W / 2;
      const by = b.y + NODE_H / 2;

      const dx = bx - ax;
      const dy = by - ay;

      let sx, sy, ex, ey, c1x, c1y, c2x, c2y;

      if (Math.abs(dx) > Math.abs(dy) * 1.45) {
        // Horizontal flow
        if (dx >= 0) {
          sx = a.x + NODE_W;
          sy = ay;
          ex = b.x;
          ey = by;
        } else {
          sx = a.x;
          sy = ay;
          ex = b.x + NODE_W;
          ey = by;
        }
        const curve = Math.max(44, Math.abs(ex - sx) * 0.45);
        c1x = sx + (dx >= 0 ? curve : -curve);
        c1y = sy;
        c2x = ex + (dx >= 0 ? -curve : curve);
        c2y = ey;
      } else {
        // Vertical flow (standard top-to-bottom or bottom-to-top)
        if (dy >= 0) {
          sx = ax;
          sy = a.y + NODE_H;
          ex = bx;
          ey = b.y;
        } else {
          sx = ax;
          sy = a.y;
          ex = bx;
          ey = b.y + NODE_H;
        }
        const curve = Math.max(40, Math.abs(ey - sy) * 0.48);
        c1x = sx;
        c1y = sy + (dy >= 0 ? curve : -curve);
        c2x = ex;
        c2y = ey + (dy >= 0 ? -curve : curve);
      }

      // Cubic Bezier midpoint at t = 0.5
      const midX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex;
      const midY = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey;

      return {
        d: `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`,
        midX,
        midY,
      };
    }

    function renderEdges() {
      if (!currentState || !currentEval) {
        edgesSvg.innerHTML = '';
        return;
      }

      const activeFocusId = hoveredNodeId || selectedNodeId;
      const parts = [];

      // Mutual exclusion links
      currentEval.exclusionLinks.forEach((link) => {
        const aNode = currentEval.nodeMap.get(link.aId);
        const bNode = currentEval.nodeMap.get(link.bId);
        if (!aNode || !bNode) return;
        const a = getNodePos(aNode);
        const b = getNodePos(bNode);
        const ax = a.x + NODE_W / 2;
        const ay = a.y + NODE_H / 2;
        const bx = b.x + NODE_W / 2;
        const by = b.y + NODE_H / 2;
        const midX = (ax + bx) / 2;
        const midY = (ay + by) / 2;
        const isHighlighted =
          activeFocusId === link.aId || activeFocusId === link.bId;

        parts.push(
          `<g class="edge-exclusion ${link.resolved ? 'is-resolved' : ''} ${
            isHighlighted ? 'is-highlighted' : ''
          }">` +
            `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" />` +
            `<rect x="${midX - 18}" y="${midY - 10}" width="36" height="20" rx="6" class="edge-badge-bg edge-badge-bg--exclusive" />` +
            `<text x="${midX}" y="${midY + 3.5}" text-anchor="middle" class="edge-badge-text edge-badge-text--exclusive">OR</text>` +
            `</g>`
        );
      });

      // Prerequisite edges
      currentEval.edges.forEach((edge) => {
        const fromNode = currentEval.nodeMap.get(edge.fromId);
        const toNode = currentEval.nodeMap.get(edge.toId);
        if (!fromNode || !toNode) return;

        const geom = computeEdgePath(fromNode, toNode);
        const isConnected =
          activeFocusId && (edge.fromId === activeFocusId || edge.toId === activeFocusId);
        const isDimmed = activeFocusId && !isConnected;

        const cls = [
          'edge-group',
          `edge--${edge.state}`,
          edge.mode === 'any' ? 'edge--any' : '',
          isConnected ? 'is-highlighted' : '',
          isDimmed ? 'is-dimmed' : '',
        ]
          .filter(Boolean)
          .join(' ');

        let badge = '';
        if (edge.minLevel > 1) {
          const text = `Lv ${edge.minLevel}+`;
          badge =
            `<rect x="${geom.midX - 22}" y="${geom.midY - 10}" width="44" height="20" rx="6" class="edge-badge-bg" />` +
            `<text x="${geom.midX}" y="${geom.midY + 3.5}" text-anchor="middle" class="edge-badge-text">${text}</text>`;
        } else if (edge.mode === 'any') {
          badge =
            `<rect x="${geom.midX - 18}" y="${geom.midY - 9}" width="36" height="18" rx="5" class="edge-badge-bg" />` +
            `<text x="${geom.midX}" y="${geom.midY + 3.5}" text-anchor="middle" class="edge-badge-text">ANY</text>`;
        }

        parts.push(`<g class="${cls}"><path d="${geom.d}" class="edge-path" />${badge}</g>`);
      });

      edgesSvg.innerHTML = parts.join('');
    }

    function renderNodes() {
      if (!currentState || !currentEval) {
        nodesLayer.innerHTML = '';
        return;
      }

      const currency = currentState.currencyName || 'gp';
      const htmlParts = [];

      currentState.nodes.forEach((node) => {
        const ev = currentEval.evaluatedMap.get(node.id);
        if (!ev || ev.isHiddenForViewer) return;

        const pos = getNodePos(node);
        const isSelected = selectedNodeId === node.id;
        const isDragging = draggingNodeId === node.id;
        const isMystery = ev.isMysteryForViewer;

        const statusClass = isMystery ? 'node--mystery' : `node--${ev.status}`;
        const dmHiddenClass =
          isDmView && ev.rawVisibility === 'hidden' && ev.currentLevel === 0
            ? 'node--dm-hidden'
            : '';
        const dmMysteryClass =
          isDmView && ev.rawVisibility === 'mystery' && ev.currentLevel === 0
            ? 'node--dm-mystery'
            : '';

        const classes = [
          'skill-node',
          statusClass,
          dmHiddenClass,
          dmMysteryClass,
          isSelected ? 'is-selected' : '',
          isDragging ? 'is-dragging' : '',
          canDragNodes ? 'is-draggable' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const displayName = isMystery ? 'Unknown Upgrade' : node.name;
        const displayIcon = isMystery ? ST.Icons.render('circle-help', 20) : ST.Icons.render(node.icon, 20);

        let rankBadge = `${ev.currentLevel}/${ev.maxLevel}`;
        if (isMystery) {
          rankBadge = '???';
        } else if (ev.status === 'maxed') {
          rankBadge = 'MAX';
        } else if (ev.status === 'excluded') {
          rankBadge = 'LOCKED';
        }

        let sublineHtml = '';
        if (isMystery) {
          sublineHtml = `<span class="node-subline node-subline--muted">Meet prerequisites to reveal</span>`;
        } else if (ev.status === 'maxed') {
          const lastLvl = node.levels[ev.maxLevel - 1];
          sublineHtml = `<span class="node-subline node-subline--maxed">${escapeHtml(
            lastLvl.title || `Level ${ev.maxLevel}`
          )}</span>`;
        } else if (ev.status === 'excluded') {
          sublineHtml = `<span class="node-subline node-subline--excluded">Mutually excluded</span>`;
        } else if (ev.nextLevel) {
          const costClass = ev.canAffordNext && (ev.prereqsMet || ev.currentLevel > 0)
            ? 'node-cost--affordable'
            : 'node-cost--muted';
          const nextTitle = ev.nextLevel.title ? ` · ${escapeHtml(ev.nextLevel.title)}` : '';
          sublineHtml = `<span class="node-subline"><span class="node-cost ${costClass}">${escapeHtml(
            formatGold(ev.nextCost, currency)
          )}</span><span class="node-next-title">${nextTitle}</span></span>`;
        }

        // Segmented progress bar
        const segments = [];
        for (let i = 0; i < ev.maxLevel; i++) {
          const filled = !isMystery && i < ev.currentLevel;
          segments.push(`<span class="node-seg ${filled ? 'is-filled' : ''}"></span>`);
        }

        // DM / Admin visibility pill
        let dmTag = '';
        if (isDmView && ev.rawVisibility !== 'visible' && ev.currentLevel === 0) {
          dmTag = `<span class="node-dm-vis">${
            ev.rawVisibility === 'hidden' ? 'HIDDEN' : 'MYSTERY'
          }</span>`;
        }

        const dragCoords = isDragging
          ? `<span class="node-drag-coords">${Math.round(pos.x)}, ${Math.round(pos.y)}</span>`
          : '';

        htmlParts.push(`
          <div
            class="${classes}"
            data-node-id="${escapeHtml(node.id)}"
            style="transform: translate3d(${pos.x}px, ${pos.y}px, 0); width:${NODE_W}px; height:${NODE_H}px;"
            role="button"
            tabindex="0"
            aria-label="${escapeHtml(displayName)}"
          >
            ${dmTag}
            ${dragCoords}
            <div class="node-top">
              <div class="node-icon-ring">${displayIcon}</div>
              <div class="node-meta">
                <div class="node-title-row">
                  <span class="node-name">${escapeHtml(displayName)}</span>
                  <span class="node-rank-pill">${escapeHtml(rankBadge)}</span>
                </div>
                ${sublineHtml}
              </div>
            </div>
            <div class="node-progress-bar">${segments.join('')}</div>
          </div>
        `);
      });

      nodesLayer.innerHTML = htmlParts.join('');
    }

    function render(state, evalResult, opts) {
      currentState = state;
      currentEval = evalResult;
      if (opts) {
        if ('selectedNodeId' in opts) selectedNodeId = opts.selectedNodeId;
        if ('isDmView' in opts) isDmView = Boolean(opts.isDmView);
        if ('canDragNodes' in opts) canDragNodes = Boolean(opts.canDragNodes);
      }
      renderEdges();
      renderNodes();
      applyTransform();
    }

    // Pointer Events for Pan, Pinch-Zoom, and DM Node Dragging
    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        isPanning = false;
        draggingNodeId = null;
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        return;
      }

      const nodeEl = e.target.closest('.skill-node');
      if (nodeEl) {
        const nodeId = nodeEl.getAttribute('data-node-id');
        if (canDragNodes && currentState) {
          const node = currentState.nodes.find((n) => n.id === nodeId);
          if (node) {
            draggingNodeId = nodeId;
            dragStartClientX = e.clientX;
            dragStartClientY = e.clientY;
            dragNodeStartX = node.x;
            dragNodeStartY = node.y;
            dragPreviewX = node.x;
            dragPreviewY = node.y;
            dragMoved = false;
            viewport.setPointerCapture(e.pointerId);
          }
        }
        return;
      }

      // Start background pan
      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panOriginTx = tx;
      panOriginTy = ty;
      viewport.classList.add('is-panning');
      viewport.setPointerCapture(e.pointerId);
    });

    viewport.addEventListener('pointermove', (e) => {
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (activePointers.size === 2 && lastPinchDist !== null) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (dist > 0 && lastPinchDist > 0) {
          const midX = (pts[0].x + pts[1].x) / 2;
          const midY = (pts[0].y + pts[1].y) / 2;
          zoomBy(dist / lastPinchDist, midX, midY);
        }
        lastPinchDist = dist;
        return;
      }

      if (draggingNodeId && currentState) {
        const dxScreen = e.clientX - dragStartClientX;
        const dyScreen = e.clientY - dragStartClientY;
        if (!dragMoved && Math.hypot(dxScreen, dyScreen) < 5) return;
        dragMoved = true;

        const rawX = dragNodeStartX + dxScreen / scale;
        const rawY = dragNodeStartY + dyScreen / scale;
        const grid = (currentState && currentState.gridSize) || 40;
        if (e.altKey) {
          dragPreviewX = Math.round(rawX);
          dragPreviewY = Math.round(rawY);
        } else {
          dragPreviewX = Math.round(rawX / grid) * grid;
          dragPreviewY = Math.round(rawY / grid) * grid;
        }

        renderEdges();
        renderNodes();
        return;
      }

      if (isPanning) {
        tx = panOriginTx + (e.clientX - panStartX);
        ty = panOriginTy + (e.clientY - panStartY);
        applyTransform();
      }
    });

    function endPointer(e) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) {
        lastPinchDist = null;
      }

      if (draggingNodeId) {
        const droppedId = draggingNodeId;
        const didMove = dragMoved;
        const finalX = dragPreviewX;
        const finalY = dragPreviewY;
        draggingNodeId = null;
        dragMoved = false;

        if (didMove && (finalX !== dragNodeStartX || finalY !== dragNodeStartY)) {
          if (callbacks && callbacks.onNodeMove) {
            callbacks.onNodeMove(droppedId, finalX, finalY);
          }
        } else {
          if (callbacks && callbacks.onNodeSelect) {
            callbacks.onNodeSelect(droppedId);
          }
        }
        return;
      }

      if (isPanning) {
        const movedDist = Math.hypot(e.clientX - panStartX, e.clientY - panStartY);
        isPanning = false;
        viewport.classList.remove('is-panning');
        if (movedDist < 4 && !e.target.closest('.skill-node')) {
          if (callbacks && callbacks.onBackgroundClick) {
            callbacks.onBackgroundClick();
          }
        }
      }
    }

    viewport.addEventListener('pointerup', endPointer);
    viewport.addEventListener('pointercancel', endPointer);

    // Click handler when dragging is disabled (and keyboard Enter/Space)
    nodesLayer.addEventListener('click', (e) => {
      if (canDragNodes) return; // Handled on pointerup to distinguish click vs drag
      const nodeEl = e.target.closest('.skill-node');
      if (!nodeEl) return;
      const nodeId = nodeEl.getAttribute('data-node-id');
      if (nodeId && callbacks && callbacks.onNodeSelect) {
        callbacks.onNodeSelect(nodeId);
      }
    });

    nodesLayer.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const nodeEl = e.target.closest('.skill-node');
      if (!nodeEl) return;
      e.preventDefault();
      const nodeId = nodeEl.getAttribute('data-node-id');
      if (nodeId && callbacks && callbacks.onNodeSelect) {
        callbacks.onNodeSelect(nodeId);
      }
    });

    // Hover edge highlighting
    nodesLayer.addEventListener('pointerover', (e) => {
      const nodeEl = e.target.closest('.skill-node');
      const nextHover = nodeEl ? nodeEl.getAttribute('data-node-id') : null;
      if (nextHover !== hoveredNodeId) {
        hoveredNodeId = nextHover;
        renderEdges();
      }
    });

    nodesLayer.addEventListener('pointerout', (e) => {
      const related = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.skill-node');
      if (!related && hoveredNodeId !== null) {
        hoveredNodeId = null;
        renderEdges();
      }
    });

    // Wheel zoom toward cursor
    viewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        zoomBy(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    // Double-click empty canvas in Admin mode to create a new node at cursor
    viewport.addEventListener('dblclick', (e) => {
      if (!canDragNodes) return;
      if (e.target.closest('.skill-node')) return;
      const rect = viewport.getBoundingClientRect();
      const worldX = (e.clientX - rect.left - tx) / scale - NODE_W / 2;
      const worldY = (e.clientY - rect.top - ty) / scale - NODE_H / 2;
      if (callbacks && callbacks.onCanvasDoubleClick) {
        callbacks.onCanvasDoubleClick(worldX, worldY);
      }
    });

    function getViewportCenterWorld() {
      const rect = viewport.getBoundingClientRect();
      const cx = rect.width ? rect.width / 2 : 400;
      const cy = rect.height ? rect.height / 2 : 300;
      return {
        x: (cx - tx) / scale - NODE_W / 2,
        y: (cy - ty) / scale - NODE_H / 2,
      };
    }

    return {
      render,
      fitToView,
      focusNode,
      getViewportCenterWorld,
      zoomIn: () => zoomBy(1.18),
      zoomOut: () => zoomBy(1 / 1.18),
      resetZoom: () => fitToView(true),
    };
  }

  ST.createCanvasController = createCanvasController;
})(window);
