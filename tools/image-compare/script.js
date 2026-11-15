import { openImage } from '../../assets/image-tools/core.js';

if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');

const $ = id => document.getElementById(id);
const slots = { a: null, b: null };
const stage = $('comparison-stage');
const slider = $('comparison-slider');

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
    const split = Math.min(100, Math.max(0, Number(value)));
    slider.value = split;
    stage.style.setProperty('--split', `${split}%`);
    $('split-value').value = `${Number(split.toFixed(1))}%`;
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

function updateComparison() {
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
    setSplit(50);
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
    updateComparison();
});
stage.addEventListener('dblclick', () => setSplit(50));
window.addEventListener('pagehide', () => Object.values(slots).forEach(item => item && URL.revokeObjectURL(item.url)));
