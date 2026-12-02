function refinePerspectiveQuad(image, guide) {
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
    const rough = guide.map(({ x, y }) => ({ x: (x - left) * scaleX, y: (y - top) * scaleY }));
    const radius = Math.max(4, Math.round(band * scale));
    const roughLines = rough.map((point, i) => perspectiveLine(point, rough[(i + 1) % 4]));
    const edges = rough.map((point, i) => findPerspectiveEdge(contrast, point, rough[(i + 1) % 4], radius));
    // Three nearby edges indicate a tight guide. A distant fourth edge may be the backing or a shadow.
    if (edges.filter(edge => edge && edge.distance < radius * 0.45).length >= 3) {
        for (const [i, edge] of edges.entries()) {
            if (edge && edge.distance > radius * 0.64) edges[i] = null;
        }
    }

    // Try combinations of supported edges, retaining the user's line on any unconfirmed side.
    let best = null;
    for (let mask = 1; mask < 16; mask++) {
        const selected = edges.filter((_, i) => mask & (1 << i));
        if (selected.some(edge => edge === null)) continue;
        const score = selected.reduce((total, edge) => total + edge.confidence, 0);
        if (best && score <= best.score) continue;
        const lines = roughLines.map((line, i) => mask & (1 << i) ? edges[i].line : line);
        const corners = intersectPerspectiveLines(lines, scaleX, scaleY, left, top);
        if (corners.some((point, i) => !point || point.x < -1 || point.x > image.naturalWidth ||
            point.y < -1 || point.y > image.naturalHeight || pointDistance(point, guide[i]) > band * 2.25)) continue;

        const bounded = corners.map(({ x, y }) => ({ x: clamp(x, 0, image.naturalWidth - 1), y: clamp(y, 0, image.naturalHeight - 1) }));
        const sameWinding = cross(bounded[0], bounded[1], bounded[2]) * cross(guide[0], guide[1], guide[2]) > 0;
        if (validQuad(bounded) && sameWinding) best = { points: bounded, edgeCount: selected.length, score };
    }
    return best;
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

function intersectPerspectiveLines(lines, scaleX, scaleY, left, top) {
    return lines.map((line, i) => {
        const previous = lines[(i + 3) % 4];
        const det = previous.a * line.b - line.a * previous.b;
        if (Math.abs(det) < 1e-6) return null;
        return {
            x: (previous.b * line.c - line.b * previous.c) / det / scaleX + left,
            y: (previous.c * line.a - line.c * previous.a) / det / scaleY + top
        };
    });
}

function findPerspectiveEdge(measureContrast, start, end, radius) {
    const length = pointDistance(start, end);
    if (length < 12) return null;
    const nx = (start.y - end.y) / length;
    const ny = (end.x - start.x) / length;
    const count = clamp(Math.round(length / 7), 18, 72);
    const profiles = [];

    // Collect contrast peaks along cross-sections of the rough side, away from its corners.
    for (let row = 0; row < count; row++) {
        const t = 0.10 + 0.80 * row / (count - 1);
        const x = start.x + (end.x - start.x) * t;
        const y = start.y + (end.y - start.y) * t;
        const contrast = [];
        for (let offset = -radius - 1; offset <= radius + 1; offset++) {
            const sampleX = x + nx * offset;
            const sampleY = y + ny * offset;
            const sharp = measureContrast(sampleX, sampleY, nx * 1.25, ny * 1.25);
            const wide = measureContrast(sampleX, sampleY, nx * 2.75, ny * 2.75);
            contrast.push(Math.max(sharp, (wide || 0) * 0.62));
        }
        const peaks = [];
        for (let i = 1; i < contrast.length - 1; i++) {
            const strength = contrast[i];
            const earlier = contrast[i - 1];
            const later = contrast[i + 1];
            if (!(strength >= 7 && strength > earlier && strength >= later)) continue;
            const shift = 0.5 * (earlier - later) / (earlier + later - 2 * strength);
            const offset = i - radius - 1 + shift;
            const rank = Math.min(strength, 48) * (1 - 0.45 * Math.abs(offset) / radius);
            peaks.push({ offset, strength, rank });
        }
        peaks.sort((a, b) => b.rank - a.rank);
        profiles.push({ t, peaks: peaks.slice(0, 7) });
    }

    const tolerance = clamp(length * 0.004, 1.5, 3);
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
                    const support = perspectiveEdgeSupport(profiles, offset, slope, tolerance);
                    if (support.matches.length < count * 0.57 || support.thirds.some(n => n < count * 0.13)) continue;
                    const distance = (Math.abs(offset) + Math.abs(offset + slope)) / (2 * radius);
                    const score = support.score - count * 0.55 * distance;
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
    if (Math.max(Math.abs(offset), Math.abs(offset + slope)) > radius + tolerance) return null;
    const p = { x: start.x + nx * offset, y: start.y + ny * offset };
    const q = { x: end.x + nx * (offset + slope), y: end.y + ny * (offset + slope) };
    const distance = (Math.abs(offset) + Math.abs(offset + slope)) / 2;
    return { line: perspectiveLine(p, q), confidence: best.score / count, distance };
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
