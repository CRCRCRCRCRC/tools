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
    const luminance = new Float32Array(width * height);
    for (let i = 0; i < luminance.length; i++) {
        const j = i * 4;
        const alpha = pixels[j + 3] / 255;
        luminance[i] = alpha * (pixels[j] * 0.299 + pixels[j + 1] * 0.587 + pixels[j + 2] * 0.114) + 255 * (1 - alpha);
    }
    function sample(x, y) {
        const col = Math.floor(x);
        const row = Math.floor(y);
        if (col < 0 || col + 1 >= width || row < 0 || row + 1 >= height) return NaN;
        const index = row * width + col;
        const dx = x - col;
        const dy = y - row;
        const upper = luminance[index] * (1 - dx) + luminance[index + 1] * dx;
        const lower = luminance[index + width] * (1 - dx) + luminance[index + width + 1] * dx;
        return upper * (1 - dy) + lower * dy;
    }

    const scaleX = width / (right - left);
    const scaleY = height / (bottom - top);
    const rough = guide.map(({ x, y }) => ({ x: (x - left) * scaleX, y: (y - top) * scaleY }));
    const radius = Math.max(4, Math.round(band * scale));
    const lines = rough.map((point, i) => findPerspectiveEdge(sample, point, rough[(i + 1) % 4], radius));
    if (lines.some(line => !line)) return null;

    const corners = lines.map((line, i) => {
        const previous = lines[(i + 3) % 4];
        const det = previous.a * line.b - line.a * previous.b;
        if (Math.abs(det) < 1e-6) return null;
        return {
            x: (previous.b * line.c - line.b * previous.c) / det / scaleX + left,
            y: (previous.c * line.a - line.c * previous.a) / det / scaleY + top
        };
    });
    if (corners.some((point, i) => !point || point.x < -1 || point.x > image.naturalWidth ||
        point.y < -1 || point.y > image.naturalHeight || pointDistance(point, guide[i]) > band * 2.25)) return null;

    const bounded = corners.map(({ x, y }) => ({ x: clamp(x, 0, image.naturalWidth - 1), y: clamp(y, 0, image.naturalHeight - 1) }));
    const sameWinding = cross(bounded[0], bounded[1], bounded[2]) * cross(guide[0], guide[1], guide[2]) > 0;
    return validQuad(bounded) && sameWinding ? bounded : null;
}

function findPerspectiveEdge(sample, start, end, radius) {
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
            const before = sample(x + nx * (offset - 1.25), y + ny * (offset - 1.25));
            const after = sample(x + nx * (offset + 1.25), y + ny * (offset + 1.25));
            contrast.push(after - before);
        }
        const peaks = [];
        for (let i = 1; i < contrast.length - 1; i++) {
            const strength = Math.abs(contrast[i]);
            const earlier = Math.abs(contrast[i - 1]);
            const later = Math.abs(contrast[i + 1]);
            if (!(strength >= 9 && strength > earlier && strength >= later)) continue;
            const shift = 0.5 * (earlier - later) / (earlier + later - 2 * strength);
            peaks.push({ offset: i - radius - 1 + shift, strength, sign: Math.sign(contrast[i]) });
        }
        peaks.sort((a, b) => b.strength - a.strength);
        profiles.push({ t, peaks: peaks.slice(0, 5) });
    }

    const tolerance = clamp(length * 0.004, 1.5, 3);
    let best = null;
    const stride = Math.max(1, Math.floor(count / 18));
    // Use matching transitions from opposite thirds to propose a line, then score its full length.
    for (let i = 0; i < count / 3; i += stride) {
        for (let j = count - 1; j >= count * 2 / 3; j -= stride) {
            const first = profiles[i];
            const last = profiles[j];
            for (const a of first.peaks) {
                for (const b of last.peaks) {
                    if (a.sign !== b.sign) continue;
                    const slope = (b.offset - a.offset) / (last.t - first.t);
                    const offset = a.offset - slope * first.t;
                    if (Math.max(Math.abs(offset), Math.abs(offset + slope)) > radius + tolerance) continue;
                    const support = perspectiveEdgeSupport(profiles, offset, slope, a.sign, tolerance);
                    if (support.matches.length < count * 0.62 || support.thirds.some(n => n < count * 0.15)) continue;
                    const distance = (Math.abs(offset) + Math.abs(offset + slope)) / (2 * radius);
                    const score = support.score - count * 0.38 * distance;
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
    return { a: p.y - q.y, b: q.x - p.x, c: p.x * q.y - q.x * p.y };
}

function perspectiveEdgeSupport(profiles, offset, slope, sign, tolerance) {
    const matches = [];
    const thirds = [0, 0, 0];
    let score = 0;
    profiles.forEach(({ t, peaks }, i) => {
        const expected = offset + slope * t;
        let nearest = null;
        let error = tolerance;
        for (const peak of peaks) {
            const distance = Math.abs(peak.offset - expected);
            if (peak.sign === sign && distance < error) {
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
