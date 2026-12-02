function refinePerspectiveQuad(image, guide, preferSleeveInner = false) {
    const horizontal = (pointDistance(guide[0], guide[1]) + pointDistance(guide[2], guide[3])) / 2;
    const vertical = (pointDistance(guide[1], guide[2]) + pointDistance(guide[3], guide[0])) / 2;
    const band = Math.max(5, Math.min(horizontal, vertical) * 0.16);
    const margin = Math.ceil(band * 1.5) + 4;
    const left = Math.max(0, Math.floor(Math.min(...guide.map(p => p.x))) - margin);
    const top = Math.max(0, Math.floor(Math.min(...guide.map(p => p.y))) - margin);
    const right = Math.min(image.naturalWidth, Math.ceil(Math.max(...guide.map(p => p.x))) + margin);
    const bottom = Math.min(image.naturalHeight, Math.ceil(Math.max(...guide.map(p => p.y))) + margin);
    const scale = Math.min(1, 1400 / Math.max(right - left, bottom - top));
    const analysis = document.createElement('canvas');
    analysis.width = Math.max(1, Math.round((right - left) * scale));
    analysis.height = Math.max(1, Math.round((bottom - top) * scale));
    const ctx = analysis.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, left, top, right - left, bottom - top, 0, 0, analysis.width, analysis.height);

    const { width, height } = analysis;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const contrast = makePerspectiveContrast(pixels, width, height);

    const scaleX = width / (right - left);
    const scaleY = height / (bottom - top);
    // Canvas coordinates describe pixel boundaries. The analysis buffer is indexed by pixel centers.
    const rough = guide.map(({ x, y }) => ({ x: (x - left) * scaleX - 0.5, y: (y - top) * scaleY - 0.5 }));
    const radius = Math.max(4, Math.round(band * scale));
    const roughLines = guide.map((point, i) => perspectiveLine(point, guide[(i + 1) % 4]));
    const winding = Math.sign(cross(guide[0], guide[1], guide[2]));
    const edges = rough.map((point, i) => findPerspectiveEdge(contrast, point, rough[(i + 1) % 4], radius, { sleeve: winding }));
    // Three nearby edges indicate a tight guide. A distant fourth edge may be the backing or a shadow.
    if (edges.filter(edge => edge && edge.distance < radius * 0.45).length >= 3) {
        for (const [i, edge] of edges.entries()) {
            if (edge && edge.distance > radius * 0.64) edges[i] = null;
        }
    }

    function sourceLine({ a, b, c }) {
        return { a: a * scaleX, b: b * scaleY, c: c - a * (left * scaleX + 0.5) - b * (top * scaleY + 0.5) };
    }
    function safeCorners(lines) {
        const corners = intersectPerspectiveLines(lines);
        if (corners.some((point, i) => !point || point.x < -1 || point.x > image.naturalWidth + 1 ||
            point.y < -1 || point.y > image.naturalHeight + 1 || pointDistance(point, guide[i]) > band * 2.25)) return null;
        const bounded = corners.map(({ x, y }) => ({ x: clamp(x, 0, image.naturalWidth), y: clamp(y, 0, image.naturalHeight) }));
        const sameWinding = cross(bounded[0], bounded[1], bounded[2]) * winding > 0;
        return validQuad(bounded) && sameWinding ? bounded : null;
    }

    // Try combinations of supported edges, retaining the user's line on any unconfirmed side.
    const sourceLines = edges.map(edge => edge ? sourceLine(edge.line) : null);
    let best = null;
    for (let mask = 1; mask < 16; mask++) {
        const selected = edges.filter((_, i) => mask & (1 << i));
        if (selected.some(edge => edge === null)) continue;
        const score = selected.reduce((total, edge) => total + edge.confidence, 0);
        if (best && score <= best.score) continue;
        const lines = roughLines.map((line, i) => mask & (1 << i) ? sourceLines[i] : line);
        const points = safeCorners(lines);
        if (points) best = { points, lines, mask, edgeCount: selected.length, score };
    }
    if (!best) return null;

    const innerSides = sleeveInnerSides(edges.map((edge, i) => best.mask & (1 << i) ? edge : null), preferSleeveInner);
    const innerLines = best.lines.map((line, i) => innerSides.has(i) ? sourceLine(edges[i].inner.line) : line);
    const innerPoints = innerSides.size ? safeCorners(innerLines) : null;
    const fittedPoints = innerPoints ?? best.points;
    const detailRadius = clamp(Math.ceil(2 / scale) + 2, 4, 12);
    const detailLines = best.lines.map((line, i) => {
        if (!(best.mask & (1 << i))) return line;
        const radius = innerPoints && innerSides.has(i)
            ? clamp(Math.floor(edges[i].inner.gap * 0.45 / scale), 2, detailRadius) : detailRadius;
        return refinePerspectiveLine(image, fittedPoints[i], fittedPoints[(i + 1) % 4], radius, winding);
    });
    return { points: safeCorners(detailLines) ?? fittedPoints, edgeCount: best.edgeCount,
        usedInner: Boolean(innerPoints) };
}

function sleeveInnerSides(edges, explicit) {
    const selected = new Set();
    if (explicit) {
        edges.forEach((edge, i) => { if (edge?.inner) selected.add(i); });
        return selected;
    }
    // Two matching parallel gaps distinguish a sleeve from a single close print detail.
    for (const i of [0, 1]) {
        const a = edges[i]?.inner;
        const b = edges[i + 2]?.inner;
        if (!a?.resemblesSleeve || !b?.resemblesSleeve) continue;
        if (Math.max(a.gap, b.gap) > Math.min(a.gap, b.gap) * 2.25) continue;
        selected.add(i);
        selected.add(i + 2);
    }
    return selected;
}

function makePerspectiveContrast(pixels, width, height) {
    const stride = width * 4;
    const before = new Float32Array(4);
    const after = new Float32Array(4);
    function sample(x, y, output) {
        const col = Math.floor(x);
        const row = Math.floor(y);
        if (col < 0 || col >= width - 1 || row < 0 || row >= height - 1) return false;
        const start = row * stride + col * 4;
        const dx = x - col;
        const dy = y - row;
        for (let channel = 0; channel < 4; channel++) {
            const i = start + channel;
            const upper = pixels[i] * (1 - dx) + pixels[i + 4] * dx;
            const lower = pixels[i + stride] * (1 - dx) + pixels[i + stride + 4] * dx;
            output[channel] = upper * (1 - dy) + lower * dy;
        }
        return true;
    }
    return (x, y, dx, dy) => {
        if (!sample(x - dx, y - dy, before) || !sample(x + dx, y + dy, after)) return NaN;
        const r = after[0] - before[0];
        const g = after[1] - before[1];
        const b = after[2] - before[2];
        const alpha = after[3] - before[3];
        return Math.sqrt((r * r + g * g + b * b + alpha * alpha) / 3);
    };
}

function perspectiveLine(p, q) {
    return { a: p.y - q.y, b: q.x - p.x, c: p.x * q.y - q.x * p.y };
}

function intersectPerspectiveLines(lines) {
    return lines.map((line, i) => {
        const previous = lines[(i + 3) % 4];
        const det = previous.a * line.b - line.a * previous.b;
        if (Math.abs(det) < 1e-6) return null;
        return {
            x: (previous.b * line.c - line.b * previous.c) / det,
            y: (previous.c * line.a - line.c * previous.a) / det
        };
    });
}

function refinePerspectiveLine(image, start, end, radius, winding) {
    const length = pointDistance(start, end);
    const tx = (end.x - start.x) / length;
    const ty = (end.y - start.y) / length;
    const nx = -ty;
    const ny = tx;
    const strip = document.createElement('canvas');
    strip.width = Math.max(12, Math.min(1024, Math.ceil(length)));
    strip.height = 2 * (radius + 4) + 1;
    const center = strip.height / 2;
    const along = strip.width / length;
    const ctx = strip.getContext('2d', { willReadFrequently: true });
    // Render only a narrow strip, at native resolution across the border.
    ctx.setTransform(tx * along, nx, ty * along, ny,
        -(tx * start.x + ty * start.y) * along,
        center - nx * start.x - ny * start.y);
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, strip.width, strip.height).data;
    const contrast = makePerspectiveContrast(pixels, strip.width, strip.height);
    const y = center - 0.5;
    const fit = findPerspectiveEdge(contrast, { x: -0.5, y }, { x: strip.width - 0.5, y }, radius, { inward: winding });

    // Keep bilinear samples on the card side of the antialiased boundary.
    const inset = winding * Math.min(1.25, length * 0.025);
    const near = (fit?.offset ?? 0) + inset;
    const far = near + (fit?.slope ?? 0);
    return perspectiveLine({ x: start.x + near * nx, y: start.y + near * ny },
        { x: end.x + far * nx, y: end.y + far * ny });
}

function findPerspectiveEdge(measureContrast, start, end, radius, { inward = 0, sleeve = 0 } = {}) {
    const length = pointDistance(start, end);
    if (length < 12) return null;
    const nx = (start.y - end.y) / length;
    const ny = (end.x - start.x) / length;
    const count = clamp(Math.round(length / 7), 18, 72);
    const profiles = [];
    const step = inward ? 0.5 : 1;
    const samples = Math.round(radius / step);
    const sharpDistance = inward ? 0.85 : 1.25;

    // Collect contrast peaks along cross-sections of the rough side, away from its corners.
    for (let row = 0; row < count; row++) {
        const t = 0.10 + 0.80 * row / (count - 1);
        const x = start.x + (end.x - start.x) * t;
        const y = start.y + (end.y - start.y) * t;
        const contrast = [];
        for (let i = -samples - 1; i <= samples + 1; i++) {
            const offset = i * step;
            const sampleX = x + nx * offset;
            const sampleY = y + ny * offset;
            const sharp = measureContrast(sampleX, sampleY, nx * sharpDistance, ny * sharpDistance);
            const wide = inward ? 0 : measureContrast(sampleX, sampleY, nx * 2.75, ny * 2.75);
            contrast.push(Math.max(sharp, (wide || 0) * 0.62));
        }
        const peaks = [];
        for (let i = 1; i < contrast.length - 1; i++) {
            const strength = contrast[i];
            const earlier = contrast[i - 1];
            const later = contrast[i + 1];
            if (!(strength >= 7 && strength > earlier && strength >= later)) continue;
            const shift = 0.5 * (earlier - later) / (earlier + later - 2 * strength);
            const offset = (i - samples - 1 + shift) * step;
            const rank = Math.min(strength, 48) * (1 - 0.45 * Math.abs(offset) / radius);
            peaks.push({ offset, strength, rank });
        }
        peaks.sort((a, b) => b.rank - a.rank);
        profiles.push({ t, peaks: peaks.slice(0, 7) });
    }

    const tolerance = inward ? 1.1 : clamp(length * 0.004, 1.5, 3);
    function withLine(fit) {
        const { offset, slope } = fit;
        const p = { x: start.x + nx * offset, y: start.y + ny * offset };
        const q = { x: end.x + nx * (offset + slope), y: end.y + ny * (offset + slope) };
        return { ...fit, line: perspectiveLine(p, q) };
    }

    const fit = fitPerspectiveProfiles(profiles, radius, tolerance, inward);
    if (!fit) return null;
    const edge = withLine(fit);
    if (!sleeve) return edge;

    const minGap = Math.max(2.75, radius * 0.10);
    const maxGap = radius * 0.60;
    function insideOuter(offset, slope) {
        const near = sleeve * (offset - fit.offset);
        const far = sleeve * (offset + slope - fit.offset - fit.slope);
        return Math.min(near, far) >= minGap * 0.65 && Math.max(near, far) <= maxGap &&
            (near + far) / 2 >= minGap && Math.abs(near - far) <= Math.max(3, (near + far) * 0.30);
    }
    const inner = fitPerspectiveProfiles(profiles, radius, tolerance, 0, insideOuter);
    if (inner) {
        const gap = sleeve * (inner.offset + inner.slope / 2 - fit.offset - fit.slope / 2);
        let strongerInside = 0;
        for (let i = 0; i < 11; i++) {
            const t = 0.15 + 0.07 * i;
            const x = start.x + (end.x - start.x) * t;
            const y = start.y + (end.y - start.y) * t;
            const outerOffset = fit.offset + fit.slope * t;
            const innerOffset = inner.offset + inner.slope * t;
            const span = 0.30 * Math.abs(innerOffset - outerOffset);
            const outside = measureContrast(x + nx * outerOffset, y + ny * outerOffset, nx * span, ny * span);
            const inside = measureContrast(x + nx * innerOffset, y + ny * innerOffset, nx * span, ny * span);
            if (inside > Math.max(12, outside * 1.15 + 5)) strongerInside++;
        }
        edge.inner = { ...withLine(inner), gap, resemblesSleeve: strongerInside >= 6 };
    }
    return edge;
}

function fitPerspectiveProfiles(profiles, radius, tolerance, inward, accepts = () => true) {
    const count = profiles.length;
    let best = null;
    const stride = Math.max(1, Math.floor(count / 18));
    // Photo borders can alternate between light-on-dark and dark-on-light along the same line.
    for (let i = 0; i < count / 3; i += stride) {
        for (let j = count - 1; j >= count * 2 / 3; j -= stride) {
            const first = profiles[i];
            const last = profiles[j];
            for (const a of first.peaks) {
                for (const b of last.peaks) {
                    const slope = (b.offset - a.offset) / (last.t - first.t);
                    const offset = a.offset - slope * first.t;
                    if (Math.max(Math.abs(offset), Math.abs(offset + slope)) > radius + tolerance) continue;
                    if (!accepts(offset, slope)) continue;
                    const support = perspectiveEdgeSupport(profiles, offset, slope, tolerance);
                    if (support.matches.length < count * 0.57 || support.thirds.some(n => n < count * 0.13)) continue;
                    const distance = (Math.abs(offset) + Math.abs(offset + slope)) / (2 * radius);
                    const inside = inward * (offset + slope / 2) / radius;
                    const score = support.score + count * (inward ? 0.28 * inside - 0.20 * distance : -0.55 * distance);
                    if (!best || score > best.score) best = { score, matches: support.matches };
                }
            }
        }
    }
    if (!best) return null;

    // Fit to the supported peaks for a less noisy intersection at each corner.
    let sumT = 0;
    let sumD = 0;
    let sumTT = 0;
    let sumTD = 0;
    const n = best.matches.length;
    for (const { t, offset } of best.matches) {
        sumT += t;
        sumD += offset;
        sumTT += t * t;
        sumTD += t * offset;
    }
    const slope = (n * sumTD - sumT * sumD) / (n * sumTT - sumT * sumT);
    const offset = (sumD - slope * sumT) / n;
    if (Math.max(Math.abs(offset), Math.abs(offset + slope)) > radius + tolerance || !accepts(offset, slope)) return null;
    const distance = (Math.abs(offset) + Math.abs(offset + slope)) / 2;
    return { confidence: best.score / count, distance, offset, slope };
}

function perspectiveEdgeSupport(profiles, offset, slope, tolerance) {
    const matches = [];
    const thirds = [0, 0, 0];
    let score = 0;
    profiles.forEach(({ t, peaks }, i) => {
        const expected = offset + slope * t;
        let nearest = null;
        let error = tolerance;
        for (const peak of peaks) {
            const distance = Math.abs(peak.offset - expected);
            if (distance < error) {
                nearest = peak;
                error = distance;
            }
        }
        if (!nearest) return;
        matches.push({ t, offset: nearest.offset });
        thirds[Math.floor(i * 3 / profiles.length)]++;
        score += 1 + 0.18 * Math.min(nearest.strength / 50, 1) - 0.25 * error / tolerance;
    });
    return { matches, thirds, score };
}
