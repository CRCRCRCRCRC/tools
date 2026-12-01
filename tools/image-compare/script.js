import { openImage } from '../../assets/image-tools/core.js';

if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');

const $ = id => document.getElementById(id);
const slots = { a: null, b: null };
const panel = $('comparison-panel');
const scroll = $('comparison-scroll');
const stage = $('comparison-stage');
const slider = $('comparison-slider');
const zoomOut = $('zoom-out');
const zoomReset = $('zoom-reset');
const zoomIn = $('zoom-in');
const zoomLevels = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];
const maxZoom = zoomLevels.at(-1);
let zoom = 1;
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

function updateHandle() {
    const y = scroll.scrollTop + Math.min(scroll.clientHeight, stage.clientHeight) / 2;
    stage.style.setProperty('--handle-top', `${y}px`);
}

function setZoom(value) {
    const view = scroll.getBoundingClientRect();
    const left = view.left + scroll.clientLeft;
    const top = view.top + scroll.clientTop;
    const before = stage.getBoundingClientRect();
    // Keep the viewport's center in place while resizing the entire canvas.
    const x = (left + scroll.clientWidth / 2 - before.left) / before.width;
    const y = (top + scroll.clientHeight / 2 - before.top) / before.height;
    zoom = clamp(value, 1, maxZoom);
    stage.style.setProperty('--zoom', zoom);
    const isZoomed = zoom > 1;
    stage.classList.toggle('is-zoomed', isZoomed);
    scroll.tabIndex = isZoomed ? 0 : -1;
    if (isZoomed) {
        const after = stage.getBoundingClientRect();
        scroll.scrollBy(after.left + after.width * x - left - scroll.clientWidth / 2,
            after.top + after.height * y - top - scroll.clientHeight / 2);
    } else {
        scroll.scrollTo(0, 0);
    }
    updateHandle();
    zoomOut.disabled = !isZoomed;
    zoomIn.disabled = zoom === maxZoom;
    zoomReset.textContent = `${Math.round(zoom * 100)}%`;
    zoomReset.setAttribute('aria-label', `縮放 ${zoomReset.textContent}，重設縮放`);
}

function revealDivider() {
    const viewLeft = scroll.getBoundingClientRect().left + scroll.clientLeft;
    const bounds = stage.getBoundingClientRect();
    const x = bounds.left + bounds.width * Number(slider.value) / 100 - viewLeft;
    if (x < 26 || x > scroll.clientWidth - 26) scroll.scrollLeft += x - scroll.clientWidth / 2;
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
        panel.hidden = true;
        setStatus(slots.a || slots.b ? '再選擇另一張圖片。' : '');
        return;
    }
    if (!sameRatio(slots.a, slots.b)) {
        panel.hidden = true;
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
    stage.style.setProperty('--fit-width', `${68 * ratio}vh`);
    panel.hidden = false;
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
slider.addEventListener('input', () => { setSplit(slider.value); revealDivider(); });
$('center-divider').addEventListener('click', () => {
    setSplit(50);
    revealDivider();
    slider.focus({ preventScroll: true });
});
$('swap-images').addEventListener('click', () => {
    [slots.a, slots.b] = [slots.b, slots.a];
    updateComparison(false);
});
zoomOut.addEventListener('click', () => setZoom(zoomLevels.findLast(level => level < zoom)));
zoomIn.addEventListener('click', () => setZoom(zoomLevels.find(level => level > zoom)));
zoomReset.addEventListener('click', () => setZoom(1));

scroll.addEventListener('scroll', updateHandle);
new ResizeObserver(updateHandle).observe(scroll);

panel.addEventListener('wheel', event => {
    if (!event.ctrlKey || drag) return;
    event.preventDefault();
    const unit = [1, 16, scroll.clientHeight][event.deltaMode];
    setZoom(zoom * Math.exp(-event.deltaY * unit * 0.003));
}, { passive: false });

stage.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const bounds = stage.getBoundingClientRect();
    const onDivider = event.target.matches('.divider, .divider-handle');
    const panning = zoom > 1 && !onDivider;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: scroll.scrollLeft, top: scroll.scrollTop, panning };
    stage.setPointerCapture(event.pointerId);
    stage.classList.toggle('is-panning', panning);
    if (!panning && !onDivider) setSplit(100 * (event.clientX - bounds.left) / bounds.width);
    (panning ? scroll : slider).focus({ preventScroll: true });
});

stage.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (drag.panning) {
        scroll.scrollTo(drag.left + drag.x - event.clientX, drag.top + drag.y - event.clientY);
    } else {
        const bounds = stage.getBoundingClientRect();
        setSplit(100 * (event.clientX - bounds.left) / bounds.width);
    }
});

stage.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    stage.classList.remove('is-panning');
});

stage.addEventListener('dblclick', () => { if (zoom === 1) setSplit(50); });
window.addEventListener('pagehide', () => Object.values(slots).forEach(item => item && URL.revokeObjectURL(item.url)));
