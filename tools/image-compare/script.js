import { openImage } from '../../assets/image-tools/core.js';

if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');

const $ = id => document.getElementById(id);
const slots = { a: null, b: null };
const stage = $('comparison-stage');
const slider = $('comparison-slider');
const zoomOut = $('zoom-out');
const zoomReset = $('zoom-reset');
const zoomIn = $('zoom-in');
const zoomLevels = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];
const maxZoom = zoomLevels.at(-1);
let zoom = 1;
let panX = 0;
let panY = 0;
let drag = null;

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function gcd(a, b) {
    while (b) [a, b] = [b, a % b];
    return a;
}

function ratioText(item) {
    const divisor = gcd(item.width, item.height);
    return `${item.width / divisor} : ${item.height / divisor}`;
}

function sameRatio(a, b) {
    return a.width * b.height === b.width * a.height;
}

function setStatus(message = '', error = false) {
    $('compare-status').textContent = message;
    $('compare-status').classList.toggle('error', error);
}

function setSplit(value) {
    slider.value = clamp(Number(value), 0, 100);
    const split = Number(slider.value);
    stage.style.setProperty('--split', `${split}%`);
    $('split-value').value = `${split}%`;
}

function setPan(x, y) {
    // Pan in viewport fractions so both images stay aligned across resizes.
    const limit = (zoom - 1) / 2;
    panX = clamp(x, -limit, limit);
    panY = clamp(y, -limit, limit);
    stage.style.setProperty('--pan-x', `${panX * 100}%`);
    stage.style.setProperty('--pan-y', `${panY * 100}%`);
}

function setZoom(value, anchorX = 0, anchorY = 0) {
    const next = clamp(value, 1, maxZoom);
    const scale = next / zoom;
    zoom = next;
    setPan(anchorX + (panX - anchorX) * scale, anchorY + (panY - anchorY) * scale);
    stage.style.setProperty('--zoom', zoom);
    const isZoomed = zoom > 1;
    stage.classList.toggle('is-zoomed', isZoomed);
    stage.tabIndex = isZoomed ? 0 : -1;
    $('pan-help').hidden = !isZoomed;
    if (isZoomed) stage.setAttribute('aria-describedby', 'pan-help');
    else stage.removeAttribute('aria-describedby');
    zoomOut.disabled = !isZoomed;
    zoomIn.disabled = zoom === maxZoom;
    zoomReset.textContent = `${Math.round(zoom * 100)}%`;
    zoomReset.setAttribute('aria-label', `縮放 ${zoomReset.textContent}，重設縮放`);
}

function updateSlot(slot) {
    const item = slots[slot];
    const info = $(`info-${slot}`);
    const button = $(`choose-${slot}`);
    if (!item) {
        info.textContent = '尚未選擇';
        button.lastChild.textContent = '選擇圖片';
        return;
    }
    info.textContent = `${item.file.name} · ${item.width} × ${item.height} · ${ratioText(item)}`;
    info.title = item.file.name;
    button.lastChild.textContent = '更換圖片';
}

function updateComparison(resetView = true) {
    updateSlot('a');
    updateSlot('b');
    if (!slots.a || !slots.b) {
        $('comparison-panel').hidden = true;
        setStatus(slots.a || slots.b ? '再選擇另一張圖片。' : '');
        return;
    }
    if (!sameRatio(slots.a, slots.b)) {
        $('comparison-panel').hidden = true;
        setStatus(`圖片比例不同：${ratioText(slots.a)} 與 ${ratioText(slots.b)}。`, true);
        return;
    }
    $('image-a').src = slots.a.url;
    $('image-b').src = slots.b.url;
    $('name-a').textContent = `A · ${slots.a.file.name}`;
    $('name-b').textContent = `B · ${slots.b.file.name}`;
    $('comparison-size').textContent = `${ratioText(slots.a)} · 自動對齊`;
    const ratio = slots.a.width / slots.a.height;
    stage.style.aspectRatio = `${slots.a.width} / ${slots.a.height}`;
    stage.style.maxWidth = ratio < 1 ? `${70 * ratio}vh` : 'none';
    $('comparison-panel').hidden = false;
    if (resetView) {
        setSplit(50);
        setZoom(1);
    }
    setStatus('兩張圖片已對齊。');
}

async function loadFile(slot, file) {
    if (!file) return;
    try {
        setStatus('讀取圖片中…');
        const opened = await openImage(file);
        opened.close();
        const item = { file, width: opened.width, height: opened.height, url: URL.createObjectURL(file) };
        if (slots[slot]) URL.revokeObjectURL(slots[slot].url);
        slots[slot] = item;
        updateComparison();
    } catch (error) {
        setStatus(error.message || '無法讀取圖片。', true);
    }
}

for (const slot of ['a', 'b']) {
    const input = $(`input-${slot}`);
    const card = $(`drop-${slot}`);
    $(`choose-${slot}`).addEventListener('click', () => input.click());
    input.addEventListener('change', event => { loadFile(slot, event.target.files[0]); event.target.value = ''; });
    card.addEventListener('dragover', event => { event.preventDefault(); card.classList.add('drag-over'); });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', event => { event.preventDefault(); card.classList.remove('drag-over'); loadFile(slot, event.dataTransfer.files[0]); });
}

document.addEventListener('dragover', event => { if ([...event.dataTransfer.types].includes('Files')) event.preventDefault(); });
document.addEventListener('drop', event => { if ([...event.dataTransfer.types].includes('Files')) event.preventDefault(); });
slider.addEventListener('input', () => setSplit(slider.value));
$('center-divider').addEventListener('click', () => { setSplit(50); slider.focus(); });
$('swap-images').addEventListener('click', () => {
    [slots.a, slots.b] = [slots.b, slots.a];
    updateComparison(false);
});
zoomOut.addEventListener('click', () => setZoom(zoomLevels.findLast(level => level < zoom)));
zoomIn.addEventListener('click', () => setZoom(zoomLevels.find(level => level > zoom)));
zoomReset.addEventListener('click', () => setZoom(1));

stage.addEventListener('wheel', event => {
    if (!event.ctrlKey || drag) return;
    event.preventDefault();
    const bounds = stage.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    const unit = [1, 16, bounds.height][event.deltaMode];
    setZoom(zoom * Math.exp(-event.deltaY * unit * 0.003), x, y);
}, { passive: false });

stage.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const bounds = stage.getBoundingClientRect();
    const onDivider = event.target.matches('.divider, .divider-handle');
    const panning = zoom > 1 && !onDivider;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, panX, panY, panning };
    stage.setPointerCapture(event.pointerId);
    stage.classList.toggle('is-panning', panning);
    if (!panning && !onDivider) setSplit(100 * (event.clientX - bounds.left) / bounds.width);
    (panning ? stage : slider).focus({ preventScroll: true });
});

stage.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const bounds = stage.getBoundingClientRect();
    if (drag.panning) {
        setPan(drag.panX + (event.clientX - drag.x) / bounds.width,
            drag.panY + (event.clientY - drag.y) / bounds.height);
    } else {
        setSplit(100 * (event.clientX - bounds.left) / bounds.width);
    }
});

stage.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    stage.classList.remove('is-panning');
});

const panKeys = { ArrowLeft: [0.08, 0], ArrowRight: [-0.08, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] };
stage.addEventListener('keydown', event => {
    if (event.target !== stage || zoom === 1 || !Object.hasOwn(panKeys, event.key)) return;
    event.preventDefault();
    const [x, y] = panKeys[event.key];
    setPan(panX + x, panY + y);
});

stage.addEventListener('dblclick', () => { if (zoom === 1) setSplit(50); });
window.addEventListener('pagehide', () => Object.values(slots).forEach(item => item && URL.revokeObjectURL(item.url)));
