(function (global) {
  'use strict';

  const ST = (global.SkillTree = global.SkillTree || {});

  const MIN_ZOOM = 0.35;
  const MAX_ZOOM = 1.85;

  function createCanvasController(containerEl, callbacks) {
    const NODE_W = ST.NODE_W || 220;
    const NODE_H = ST.NODE_H || 88;
    const { escapeHtml, formatGold } = ST.Util;

    const viewport = containerEl;
    const stageEl = viewport.querySelector('#canvas-stage');
    const edgesSvg = viewport.querySelector('#canvas-edges');
    const nodesLayer = viewport.querySelector('#canvas-nodes');
    const zoomReadout = document.getElementById('zoom-readout');

    let tx = 0;
    let ty = 0;
    let scale = 1;
    let animTimer = null;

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

    // Node drag state (Admin mode)
    let draggingNodeId = null;
    let dragStartClientX = 0;
    let dragStartClientY = 0;
    let dragNodeStartX = 0;
    let dragNodeStartY = 0;
    let dragMoved = false;
    let dragPreviewX = 0;
    let dragPreviewY = 0;

    // Pinch zoom state (tracks only captured viewport pointers)
    const activePointers = new Map();
    let lastPinchDist = null;

    function cancelAnimation() {
      if (animTimer) {
        global.clearTimeout(animTimer);
        animTimer = null;
      }
      stageEl.classList.remove('is-animating');
    }

    function startAnimation() {
      cancelAnimation();
      stageEl.classList.add('is-animating');
      animTimer = global.setTimeout(() => {
        stageEl.classList.remove('is-animating');
        animTimer = null;
      }, 240);
    }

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

      if (animate) startAnimation();
      else cancelAnimation();

      scale = Math.max(
        MIN_ZOOM,
        Math.min(1.08, Math.min(availW / contentW, availH / contentH))
      );
      tx = rect.width / 2 - ((minX + maxX) / 2) * scale;
      ty = rect.height / 2 - ((minY + maxY) / 2) * scale;
      applyTransform();
    }

    function focusNode(nodeId) {
      if (!currentState) return;
      const node = currentState.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const rect = viewport.getBoundingClientRect();
      startAnimation();
      scale = Math.min(MAX_ZOOM, Math.max(scale, 0.9));
      tx = rect.width / 2 - (node.x + NODE_W / 2) * scale;
      ty = rect.height / 2 - (node.y + NODE_H / 2) * scale;
      applyTransform();
    }

    function zoomBy(factor, clientX, clientY) {
      cancelAnimation();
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

    // ---- Edge Routing & Obstacle / Crossing Avoidance ----
    function rectHitsPoint(box, x, y, pad) {
      return (
        x >= box.x - pad &&
        x <= box.x + NODE_W + pad &&
        y >= box.y - pad &&
        y <= box.y + NODE_H + pad
      );
    }

    function segmentHitsBox(x1, y1, x2, y2, box, pad) {
      const left = box.x - pad;
      const right = box.x + NODE_W + pad;
      const top = box.y - pad;
      const bottom = box.y + NODE_H + pad;
      if (
        Math.max(x1, x2) < left ||
        Math.min(x1, x2) > right ||
        Math.max(y1, y2) < top ||
        Math.min(y1, y2) > bottom
      ) {
        return false;
      }
      if (Math.abs(x1 - x2) < 0.5 || Math.abs(y1 - y2) < 0.5) return true;
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const x = x1 + (x2 - x1) * t;
        const y = y1 + (y2 - y1) * t;
        if (x >= left && x <= right && y >= top && y <= bottom) return true;
      }
      return false;
    }

    function bezierHitsObstacles(sx, sy, c1x, c1y, c2x, c2y, ex, ey, obstacles, pad) {
      if (!obstacles.length) return false;
      for (let i = 1; i < 28; i++) {
        const t = i / 28;
        const mt = 1 - t;
        const x =
          mt * mt * mt * sx + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * ex;
        const y =
          mt * mt * mt * sy + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey;
        for (let j = 0; j < obstacles.length; j++) {
          if (rectHitsPoint(obstacles[j], x, y, pad)) return true;
        }
      }
      return false;
    }

    function buildRoundedPolyline(rawPoints, radius) {
      const pts = [];
      for (let i = 0; i < rawPoints.length; i++) {
        const p = rawPoints[i];
        if (pts.length > 0 && Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y) < 1) {
          continue;
        }
        pts.push(p);
      }

      const cleaned = [];
      for (let i = 0; i < pts.length; i++) {
        if (cleaned.length >= 2) {
          const a = cleaned[cleaned.length - 2];
          const b = cleaned[cleaned.length - 1];
          const c = pts[i];
          if (
            (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) ||
            (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5)
          ) {
            cleaned[cleaned.length - 1] = c;
            continue;
          }
        }
        cleaned.push(pts[i]);
      }

      if (cleaned.length < 2) return '';
      if (cleaned.length === 2) {
        return `M ${cleaned[0].x} ${cleaned[0].y} L ${cleaned[1].x} ${cleaned[1].y}`;
      }

      let d = `M ${cleaned[0].x} ${cleaned[0].y}`;
      for (let i = 1; i < cleaned.length - 1; i++) {
        const prev = cleaned[i - 1];
        const curr = cleaned[i];
        const next = cleaned[i + 1];
        const v1x = curr.x - prev.x;
        const v1y = curr.y - prev.y;
        const v2x = next.x - curr.x;
        const v2y = next.y - curr.y;
        const len1 = Math.hypot(v1x, v1y);
        const len2 = Math.hypot(v2x, v2y);
        if (len1 < 0.5 || len2 < 0.5) continue;
        const r = Math.min(radius, len1 / 2, len2 / 2);

        const p1x = curr.x - (v1x / len1) * r;
        const p1y = curr.y - (v1y / len1) * r;
        const p2x = curr.x + (v2x / len2) * r;
        const p2y = curr.y + (v2y / len2) * r;
        d += ` L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`;
      }
      const last = cleaned[cleaned.length - 1];
      return `${d} L ${last.x} ${last.y}`;
    }

    function buildTopArch(a, b, offset, radius) {
      const ax = a.x + NODE_W / 2;
      const bx = b.x + NODE_W / 2;
      const topY = Math.min(a.y, b.y) - offset;
      return {
        d: buildRoundedPolyline(
          [
            { x: ax, y: a.y },
            { x: ax, y: topY },
            { x: bx, y: topY },
            { x: bx, y: b.y },
          ],
          radius
        ),
        midX: (ax + bx) / 2,
        midY: topY,
      };
    }

    function polylineHitsObstacles(pts, obstacles, pad) {
      for (let i = 0; i < pts.length - 1; i++) {
        for (let j = 0; j < obstacles.length; j++) {
          if (segmentHitsBox(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, obstacles[j], pad)) {
            return true;
          }
        }
      }
      return false;
    }

    function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
      if (
        (Math.abs(ax - cx) < 1 && Math.abs(ay - cy) < 1) ||
        (Math.abs(ax - dx) < 1 && Math.abs(ay - dy) < 1) ||
        (Math.abs(bx - cx) < 1 && Math.abs(by - cy) < 1) ||
        (Math.abs(bx - dx) < 1 && Math.abs(by - dy) < 1)
      ) {
        return false;
      }
      const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
      const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
      const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      return (
        ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
      );
    }

    function countPolylineCrossings(pts, existingSegments) {
      if (!existingSegments.length) return 0;
      let count = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        for (let j = 0; j < existingSegments.length; j++) {
          const s = existingSegments[j];
          if (segmentsIntersect(a.x, a.y, b.x, b.y, s.x1, s.y1, s.x2, s.y2)) count++;
        }
      }
      return count;
    }

    function routeAroundObstacles(
      fromBox,
      toBox,
      sx,
      sy,
      ex,
      ey,
      isDown,
      obstacles,
      laneUsage,
      routedSegments
    ) {
      const pad = 6;
      const dir = isDown ? 1 : -1;
      const stub = Math.min(26, Math.max(8, Math.abs(ey - sy) / 2 - 4));
      const y1 = sy + dir * stub;
      const y2 = ey - dir * stub;
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);

      const midObs = [];
      let allMinX = Math.min(fromBox.x, toBox.x);
      let allMaxX = Math.max(fromBox.x + NODE_W, toBox.x + NODE_W);
      let midMinX = Infinity;
      let midMaxX = -Infinity;

      for (let i = 0; i < obstacles.length; i++) {
        const b = obstacles[i];
        if (b.x < allMinX) allMinX = b.x;
        if (b.x + NODE_W > allMaxX) allMaxX = b.x + NODE_W;
        if (b.y + NODE_H + pad >= minY && b.y - pad <= maxY) {
          midObs.push(b);
          if (b.x < midMinX) midMinX = b.x;
          if (b.x + NODE_W > midMaxX) midMaxX = b.x + NODE_W;
        }
      }

      const candidateXs = new Set([sx, ex, (sx + ex) / 2, allMinX - 42, allMaxX + 42]);
      midObs.sort((a, b) => a.x - b.x);
      for (let i = 0; i < midObs.length; i++) {
        candidateXs.add(midObs[i].x - 28);
        candidateXs.add(midObs[i].x + NODE_W + 28);
        if (i > 0) {
          const gapLeft = midObs[i - 1].x + NODE_W;
          const gapRight = midObs[i].x;
          if (gapRight - gapLeft >= 14) candidateXs.add((gapLeft + gapRight) / 2);
        }
      }
      if (midObs.length > 0) {
        candidateXs.add(midMinX - 34);
        candidateXs.add(midMaxX + 34);
      }

      let bestPts = null;
      let bestScore = Infinity;
      let bestLaneKey = null;

      candidateXs.forEach((rawLaneX) => {
        const laneKey = Math.round(rawLaneX / 16) * 16;
        const usedCount = laneUsage.get(laneKey) || 0;
        const stagger =
          usedCount === 0 ? 0 : (usedCount % 2 === 1 ? 1 : -1) * Math.ceil(usedCount / 2) * 10;
        const laneX = rawLaneX + stagger;

        const pts = [
          { x: sx, y: sy },
          { x: sx, y: y1 },
          { x: laneX, y: y1 },
          { x: laneX, y: y2 },
          { x: ex, y: y2 },
          { x: ex, y: ey },
        ];

        if (!polylineHitsObstacles(pts, obstacles, pad)) {
          const crossings = countPolylineCrossings(pts, routedSegments);
          const score =
            crossings * 10000 +
            Math.abs(laneX - sx) +
            Math.abs(y2 - y1) +
            Math.abs(ex - laneX) +
            usedCount * 18;
          if (score < bestScore) {
            bestScore = score;
            bestPts = pts;
            bestLaneKey = laneKey;
          }
        }
      });

      if (!bestPts) {
        const midX = (sx + ex) / 2;
        const safeLeft = allMinX - 44;
        const safeRight = allMaxX + 44;
        const rawLane = Math.abs(midX - safeLeft) <= Math.abs(midX - safeRight) ? safeLeft : safeRight;
        const laneKey = Math.round(rawLane / 16) * 16;
        const usedCount = laneUsage.get(laneKey) || 0;
        const laneX = rawLane + (rawLane === safeLeft ? -1 : 1) * usedCount * 10;
        bestLaneKey = laneKey;
        bestPts = [
          { x: sx, y: sy },
          { x: sx, y: y1 },
          { x: laneX, y: y1 },
          { x: laneX, y: y2 },
          { x: ex, y: y2 },
          { x: ex, y: ey },
        ];
      }

      if (bestLaneKey !== null) {
        laneUsage.set(bestLaneKey, (laneUsage.get(bestLaneKey) || 0) + 1);
      }

      for (let i = 0; i < bestPts.length - 1; i++) {
        routedSegments.push({
          x1: bestPts[i].x,
          y1: bestPts[i].y,
          x2: bestPts[i + 1].x,
          y2: bestPts[i + 1].y,
        });
      }

      return {
        d: buildRoundedPolyline(bestPts, 14),
        midX: bestPts[2].x,
        midY: (bestPts[2].y + bestPts[3].y) / 2,
      };
    }

    function computeEdgePath(fromNode, toNode, visibleBoxes, laneUsage, routedSegments) {
      const a = getNodePos(fromNode);
      const b = getNodePos(toNode);
      const ax = a.x + NODE_W / 2;
      const ay = a.y + NODE_H / 2;
      const bx = b.x + NODE_W / 2;
      const by = b.y + NODE_H / 2;
      const dx = bx - ax;
      const dy = by - ay;

      const obstacles = visibleBoxes.filter(
        (item) => item.id !== fromNode.id && item.id !== toNode.id
      );

      // Side ports only when nodes sit on roughly the same row
      if (Math.abs(dy) < NODE_H + 16) {
        const isRight = dx >= 0;
        const sx = isRight ? a.x + NODE_W : a.x;
        const ex = isRight ? b.x : b.x + NODE_W;
        const curve = Math.max(36, Math.abs(ex - sx) * 0.42);
        const c1x = sx + (isRight ? curve : -curve);
        const c2x = ex + (isRight ? -curve : curve);

        if (!bezierHitsObstacles(sx, ay, c1x, ay, c2x, by, ex, by, obstacles, 8)) {
          routedSegments.push({ x1: sx, y1: ay, x2: ex, y2: by });
          return {
            d: `M ${sx} ${ay} C ${c1x} ${ay}, ${c2x} ${by}, ${ex} ${by}`,
            midX: 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex,
            midY: (ay + by) / 2,
          };
        }
        return buildTopArch(a, b, 32, 14);
      }

      const isDown = dy >= 0;
      const sx = ax;
      const sy = isDown ? a.y + NODE_H : a.y;
      const ex = bx;
      const ey = isDown ? b.y : b.y + NODE_H;
      const curve = Math.max(40, Math.abs(ey - sy) * 0.48);
      const c1y = sy + (isDown ? curve : -curve);
      const c2y = ey + (isDown ? -curve : curve);

      if (!bezierHitsObstacles(sx, sy, sx, c1y, ex, c2y, ex, ey, obstacles, 6)) {
        routedSegments.push({ x1: sx, y1: sy, x2: ex, y2: ey });
        return {
          d: `M ${sx} ${sy} C ${sx} ${c1y}, ${ex} ${c2y}, ${ex} ${ey}`,
          midX: (sx + ex) / 2,
          midY: 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey,
        };
      }

      return routeAroundObstacles(
        a,
        b,
        sx,
        sy,
        ex,
        ey,
        isDown,
        obstacles,
        laneUsage,
        routedSegments
      );
    }

    function computeExclusionPath(aNode, bNode, visibleBoxes) {
      const a = getNodePos(aNode);
      const b = getNodePos(bNode);
      const left = a.x <= b.x ? a : b;
      const right = a.x <= b.x ? b : a;
      const obstacles = visibleBoxes.filter(
        (item) => item.id !== aNode.id && item.id !== bNode.id
      );

      if (Math.abs(left.y - right.y) < NODE_H * 0.6 && right.x >= left.x + NODE_W + 20) {
        const sx = left.x + NODE_W;
        const sy = left.y + NODE_H / 2;
        const ex = right.x;
        const ey = right.y + NODE_H / 2;
        if (!polylineHitsObstacles([{ x: sx, y: sy }, { x: ex, y: ey }], obstacles, 6)) {
          return { d: `M ${sx} ${sy} L ${ex} ${ey}`, midX: (sx + ex) / 2, midY: (sy + ey) / 2 };
        }
      }

      return buildTopArch(left, right, 28, 12);
    }

    function updateEdgeHighlights() {
      const activeFocusId = hoveredNodeId || selectedNodeId;
      edgesSvg.querySelectorAll('.edge-group').forEach((g) => {
        const isConn =
          Boolean(activeFocusId) &&
          (g.getAttribute('data-from') === activeFocusId ||
            g.getAttribute('data-to') === activeFocusId);
        g.classList.toggle('is-highlighted', isConn);
        g.classList.toggle('is-dimmed', Boolean(activeFocusId) && !isConn);
      });
      edgesSvg.querySelectorAll('.edge-exclusion').forEach((g) => {
        const isConn =
          Boolean(activeFocusId) &&
          (g.getAttribute('data-from') === activeFocusId ||
            g.getAttribute('data-to') === activeFocusId);
        g.classList.toggle('is-highlighted', isConn);
      });
    }

    function renderEdges() {
      if (!currentState || !currentEval) {
        edgesSvg.innerHTML = '';
        return;
      }

      const parts = [];
      const visibleBoxes = [];
      currentState.nodes.forEach((n) => {
        const ev = currentEval.evaluatedMap.get(n.id);
        if (!ev || ev.isHiddenForViewer) return;
        const pos = getNodePos(n);
        visibleBoxes.push({ id: n.id, x: pos.x, y: pos.y });
      });

      const laneUsage = new Map();
      const routedSegments = [];

      // Mutual exclusion links
      currentEval.exclusionLinks.forEach((link) => {
        const aNode = currentEval.nodeMap.get(link.aId);
        const bNode = currentEval.nodeMap.get(link.bId);
        if (!aNode || !bNode) return;
        const geom = computeExclusionPath(aNode, bNode, visibleBoxes);

        parts.push(
          `<g class="edge-exclusion" data-from="${escapeHtml(link.aId)}" data-to="${escapeHtml(
            link.bId
          )}">` +
            `<path d="${geom.d}" />` +
            `<rect x="${geom.midX - 18}" y="${geom.midY - 10}" width="36" height="20" rx="6" class="edge-badge-bg edge-badge-bg--exclusive" />` +
            `<text x="${geom.midX}" y="${geom.midY + 3.5}" text-anchor="middle" class="edge-badge-text edge-badge-text--exclusive">OR</text>` +
            `</g>`
        );
      });

      // Prerequisite edges (shorter direct edges first so bypasses avoid crossing them)
      const sortedEdges = currentEval.edges.slice().sort((e1, e2) => {
        const f1 = currentEval.nodeMap.get(e1.fromId);
        const t1 = currentEval.nodeMap.get(e1.toId);
        const f2 = currentEval.nodeMap.get(e2.fromId);
        const t2 = currentEval.nodeMap.get(e2.toId);
        const d1 = f1 && t1 ? Math.abs(getNodePos(t1).y - getNodePos(f1).y) : 0;
        const d2 = f2 && t2 ? Math.abs(getNodePos(t2).y - getNodePos(f2).y) : 0;
        return d1 - d2;
      });

      sortedEdges.forEach((edge) => {
        const fromNode = currentEval.nodeMap.get(edge.fromId);
        const toNode = currentEval.nodeMap.get(edge.toId);
        if (!fromNode || !toNode) return;

        const geom = computeEdgePath(fromNode, toNode, visibleBoxes, laneUsage, routedSegments);
        const cls = ['edge-group', `edge--${edge.state}`, edge.mode === 'any' ? 'edge--any' : '']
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

        parts.push(
          `<g class="${cls}" data-from="${escapeHtml(edge.fromId)}" data-to="${escapeHtml(
            edge.toId
          )}"><path d="${geom.d}" class="edge-path" />${badge}</g>`
        );
      });

      edgesSvg.innerHTML = parts.join('');
      updateEdgeHighlights();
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

        const classes = [
          'skill-node',
          isMystery ? 'node--mystery' : `node--${ev.status}`,
          isDmView && ev.rawVisibility === 'hidden' ? 'node--dm-hidden' : '',
          isSelected ? 'is-selected' : '',
          isDragging ? 'is-dragging' : '',
          canDragNodes ? 'is-draggable' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const displayName = isMystery ? '???' : node.name;
        const displayIcon = isMystery
          ? ST.Icons.render('circle-question-mark', 20)
          : ST.Icons.render(node.icon, 20);

        let rankBadge = `${ev.currentLevel}/${ev.maxLevel}`;
        if (isMystery) rankBadge = '???';
        else if (ev.status === 'maxed') rankBadge = 'MAX';
        else if (ev.status === 'excluded') rankBadge = 'LOCKED';

        let sublineHtml = '';
        if (isMystery) {
          const hint = node.revealRequirement || 'Undiscovered upgrade';
          sublineHtml = `<span class="node-subline node-subline--muted">${escapeHtml(hint)}</span>`;
        } else if (ev.status === 'maxed') {
          sublineHtml = `<span class="node-subline node-subline--maxed">Level ${ev.maxLevel}</span>`;
        } else if (ev.status === 'excluded') {
          sublineHtml = `<span class="node-subline node-subline--excluded">Mutually excluded</span>`;
        } else if (ev.nextLevel) {
          const costClass =
            ev.canAffordNext && (ev.prereqsMet || ev.currentLevel > 0)
              ? 'node-cost--affordable'
              : 'node-cost--muted';
          sublineHtml = `<span class="node-subline"><span class="node-cost ${costClass}">${escapeHtml(
            formatGold(ev.nextCost, currency)
          )}</span></span>`;
        }

        const segments = [];
        for (let i = 0; i < ev.maxLevel; i++) {
          segments.push(`<span class="node-seg ${!isMystery && i < ev.currentLevel ? 'is-filled' : ''}"></span>`);
        }

        const dmTag =
          isDmView && ev.rawVisibility !== 'visible'
            ? `<span class="node-dm-vis">${
                ev.rawVisibility === 'hidden' ? 'HIDDEN' : 'MYSTERY'
              }</span>`
            : '';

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

    // ---- Pointer Events: Pan, Pinch-Zoom, and Admin Node Dragging ----
    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      cancelAnimation();

      const nodeEl = e.target.closest('.skill-node');
      if (nodeEl && !canDragNodes && activePointers.size === 0) {
        // Non-draggable node tap/click: let native click fire without capturing pointer
        return;
      }

      viewport.setPointerCapture(e.pointerId);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        const wasDragging = Boolean(draggingNodeId);
        isPanning = false;
        draggingNodeId = null;
        dragMoved = false;
        viewport.classList.remove('is-panning');
        if (wasDragging) {
          renderEdges();
          renderNodes();
        }
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        return;
      }

      if (nodeEl && canDragNodes && currentState) {
        const nodeId = nodeEl.getAttribute('data-node-id');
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
        }
        return;
      }

      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panOriginTx = tx;
      panOriginTy = ty;
      viewport.classList.add('is-panning');
    });

    viewport.addEventListener('pointermove', (e) => {
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (activePointers.size === 2 && lastPinchDist !== null) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (dist > 0 && lastPinchDist > 0) {
          zoomBy(dist / lastPinchDist, (pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
        }
        lastPinchDist = dist;
        return;
      }

      if (draggingNodeId && currentState) {
        const dxScreen = e.clientX - dragStartClientX;
        const dyScreen = e.clientY - dragStartClientY;
        if (!dragMoved && Math.hypot(dxScreen, dyScreen) < 5) return;

        const rawX = dragNodeStartX + dxScreen / scale;
        const rawY = dragNodeStartY + dyScreen / scale;
        const grid = currentState.gridSize || 40;
        const nextX = e.altKey ? Math.round(rawX) : Math.round(rawX / grid) * grid;
        const nextY = e.altKey ? Math.round(rawY) : Math.round(rawY / grid) * grid;

        if (dragMoved && nextX === dragPreviewX && nextY === dragPreviewY) return;
        dragMoved = true;
        dragPreviewX = nextX;
        dragPreviewY = nextY;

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

    function finishPointer(e, isCancel) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) lastPinchDist = null;

      if (draggingNodeId) {
        const droppedId = draggingNodeId;
        const didMove = dragMoved;
        const finalX = dragPreviewX;
        const finalY = dragPreviewY;
        draggingNodeId = null;
        dragMoved = false;

        if (isCancel) {
          renderEdges();
          renderNodes();
          return;
        }

        if (didMove) {
          if (finalX !== dragNodeStartX || finalY !== dragNodeStartY) {
            if (callbacks && callbacks.onNodeMove) {
              callbacks.onNodeMove(droppedId, finalX, finalY);
            }
          }
          // Always clear drag badge/class even if dropped back on the start cell or save declined
          renderEdges();
          renderNodes();
        } else if (callbacks && callbacks.onNodeSelect) {
          callbacks.onNodeSelect(droppedId);
        }
        return;
      }

      if (isPanning) {
        const movedDist = Math.hypot(e.clientX - panStartX, e.clientY - panStartY);
        isPanning = false;
        viewport.classList.remove('is-panning');
        if (!isCancel && movedDist < 4 && !e.target.closest('.skill-node')) {
          if (callbacks && callbacks.onBackgroundClick) {
            callbacks.onBackgroundClick();
          }
        }
      }
    }

    viewport.addEventListener('pointerup', (e) => finishPointer(e, false));
    viewport.addEventListener('pointercancel', (e) => finishPointer(e, true));

    // Native click when node dragging is disabled (Player / DM mode)
    nodesLayer.addEventListener('click', (e) => {
      if (canDragNodes) return;
      const nodeEl = e.target.closest('.skill-node');
      if (!nodeEl) return;
      const nodeId = nodeEl.getAttribute('data-node-id');
      if (nodeId && callbacks && callbacks.onNodeSelect) {
        callbacks.onNodeSelect(nodeId);
      }
    });

    // Hover edge highlighting (CSS class toggle only — no geometry recalculation)
    nodesLayer.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      const nodeEl = e.target.closest('.skill-node');
      const nextHover = nodeEl ? nodeEl.getAttribute('data-node-id') : null;
      if (nextHover !== hoveredNodeId) {
        hoveredNodeId = nextHover;
        updateEdgeHighlights();
      }
    });

    nodesLayer.addEventListener('pointerout', (e) => {
      if (e.pointerType === 'touch') return;
      const related =
        e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.skill-node');
      if (!related && hoveredNodeId !== null) {
        hoveredNodeId = null;
        updateEdgeHighlights();
      }
    });

    // Wheel zoom toward cursor
    viewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY);
      },
      { passive: false }
    );

    // Double-click empty canvas in Admin mode to create a new node at cursor
    viewport.addEventListener('dblclick', (e) => {
      if (!canDragNodes || e.target.closest('.skill-node')) return;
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
    };
  }

  ST.createCanvasController = createCanvasController;
})(window);
