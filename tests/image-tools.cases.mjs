import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export async function imageToolsCases({ cdp, evaluate, click, input, navigate, viewport, screenshot, noOverflow, until, temporary, downloads }) {
    const ready = () => until(() => evaluate('!document.querySelector("#save-image").disabled'), 'image editor result');
    const change = (id, value) => evaluate(`(() => {const el=document.getElementById(${JSON.stringify(id)});el.value=${JSON.stringify(String(value))};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    async function uploadTo(selector, files) {
        const doc = await cdp('DOM.getDocument');
        const node = await cdp('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
        await cdp('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
    }
    async function upload(files) {
        await uploadTo('#photo-input', files);
        await ready();
    }
    async function fixture(name, width, height, noisy = false) {
        const data = await evaluate(`(() => {const c=document.createElement('canvas');c.width=${width};c.height=${height};const x=c.getContext('2d');
            if(${noisy}) {const d=x.createImageData(c.width,c.height);let seed=7;for(let i=0;i<d.data.length;i+=4){for(let k=0;k<3;k++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;d.data[i+k]=seed>>>24;}d.data[i+3]=255;}x.putImageData(d,0,0);}
            else {for(const [color,sx,sy] of [['#ff0000',0,0],['#00ff00',1,0],['#0000ff',0,1],['#ffff00',1,1]]){x.fillStyle=color;x.fillRect(sx*c.width/2,sy*c.height/2,c.width/2,c.height/2);}}
            return c.toDataURL('image/png').split(',')[1];})()`);
        const file = path.join(temporary, name); await writeFile(file, Buffer.from(data, 'base64')); return file;
    }
    async function saved(name) {
        await click('#save-image');
        const file = path.join(downloads, name);
        await until(() => existsSync(file), 'download ' + name);
        return await readFile(file);
    }
    async function pixels(bytes, points, type = 'image/png') {
        return await evaluate(`(async()=>{const i=new Image();i.src='data:${type};base64,${bytes.toString('base64')}';await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);return {width:i.width,height:i.height,pixels:${JSON.stringify(points)}.map(([a,b])=>[...x.getImageData(a,b,1,1).data])};})()`);
    }
    async function rectangle(x1, y1, x2, y2) {
        const bounds = await evaluate(`(() => { const b=document.querySelector('#photo-canvas').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};})()`);
        const from = { x: bounds.x + bounds.w * x1, y: bounds.y + bounds.h * y1 }, to = { x: bounds.x + bounds.w * x2, y: bounds.y + bounds.h * y2 };
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from });
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...from });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...to });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...to });
    }
    async function point(x, y) {
        const bounds = await evaluate(`(() => { const b=document.querySelector('#photo-canvas').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};})()`);
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: bounds.x + bounds.w * x, y: bounds.y + bounds.h * y });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: bounds.x + bounds.w * x, y: bounds.y + bounds.h * y });
    }

    await viewport(1440);
    await navigate('tools/image-cropper/index.html');
    assert.equal(await evaluate('document.querySelector("#save-image").disabled'), true);
    const pattern = await fixture('crop-pattern.png', 96, 64);
    await upload([pattern]);
    for (const [id, value] of [['crop-x', 24], ['crop-width', 48], ['crop-y', 16], ['crop-height', 32]]) await input('#' + id, value);
    await click('#rotate-right'); await ready();
    assert.ok((await evaluate('document.querySelector("#result-extra").textContent')).includes('32 × 48'));
    const crop = await pixels(await saved('crop-pattern_32x48.png'), [[3, 3], [28, 3], [3, 44], [28, 44]]);
    assert.deepEqual(crop.pixels, [[0, 0, 255, 255], [255, 0, 0, 255], [255, 255, 0, 255], [0, 255, 0, 255]]);
    await click('#flip-x'); await ready();
    assert.equal(await evaluate('document.querySelector("#flip-x").getAttribute("aria-pressed")'), 'true');
    await click('#undo-edit'); await ready();
    assert.equal(await evaluate('document.querySelector("#flip-x").getAttribute("aria-pressed")'), 'false');
    await click('#redo-edit'); await ready();
    assert.equal(await evaluate('document.querySelector("#flip-x").getAttribute("aria-pressed")'), 'true');
    await click('#reset-edit'); await ready();
    await change('crop-ratio', '1'); await ready();
    assert.equal(await evaluate('document.querySelector("#crop-width").value'), '64');
    assert.equal(await evaluate('document.querySelector("#crop-height").value'), '64');
    await change('crop-ratio', 'free'); await click('#select-crop');
    await rectangle(0.1, 0.1, 0.7, 0.8); await ready();
    assert.ok(Number(await evaluate('document.querySelector("#crop-width").value')) < 96);
    await screenshot('crop-desktop');
    console.log('PASS: crop pixel coordinates, rotation pixels, flips, undo/redo, ratio presets, pointer crop.');

    await navigate('tools/image-compressor/index.html');
    const noise = await fixture('compress-noise.png', 256, 256, true);
    await upload([noise]);
    await change('output-format', 'image/png');
    await click('#auto-reduce'); await input('#target-kb', 1); await ready();
    assert.ok((await evaluate('document.querySelector("#result-extra").textContent')).includes('未達目標'));
    await click('#auto-reduce'); await ready();
    assert.equal((await evaluate('document.querySelector("#result-extra").textContent')).includes('未達目標'), false);
    const dimensions = await evaluate('document.querySelector("#result-extra").textContent.match(/(\\d+) × (\\d+)/).slice(1).map(Number)');
    const compressed = await saved(`compress-noise_${dimensions[0]}x${dimensions[1]}.png`);
    assert.ok(compressed.length <= 1024 && compressed.length > 0);
    const compressedPixels = await pixels(compressed, [[0, 0]]);
    assert.equal(compressedPixels.width, dimensions[0]); assert.equal(compressedPixels.height, dimensions[1]);
    await change('output-format', 'image/jpeg'); await input('#target-kb', 4); await ready();
    assert.ok((await evaluate('document.querySelector("#after-size").textContent')).endsWith('KB'));
    await screenshot('compressor-desktop');
    console.log('PASS: compression target, honest unmet target, automatic resizing, exact PNG byte limit, JPEG encoding.');

    await navigate('tools/image-blur/index.html');
    await upload([pattern]); await input('#blur-radius', 8); await ready();
    const whole = await pixels(await saved('crop-pattern_96x64.png'), [[47, 16], [48, 16]]);
    assert.ok(whole.pixels[0][0] > 30 && whole.pixels[0][1] > 30, 'Blur mixes the red/green boundary');
    await change('blur-mode', 'regions'); await ready();
    await click('#select-blur'); await rectangle(0.1, 0.05, 0.9, 0.45); await ready();
    assert.equal(await evaluate('document.querySelectorAll(".region-chip").length'), 1);
    const regionCanvas = await evaluate(`(async()=>{const C=await import('../../assets/image-tools/core.js');
        const c=C.canvasOf(96,64),x=c.getContext('2d');x.fillStyle='#f00';x.fillRect(0,0,48,64);x.fillStyle='#0f0';x.fillRect(48,0,48,64);
        const source={image:c,width:96,height:64}; const s=C.defaultState(96,64,'blur');s.blur.radius=8;s.blur.mode='regions';s.blur.regions=[{x:.1,y:0,w:.8,h:.4}];
        const a=C.render(source,s),ac=a.getContext('2d');const outside=[...ac.getImageData(20,50,1,1).data],inside=[...ac.getImageData(47,10,1,1).data];
        s.rotation=90;const b=C.render(source,s),bc=b.getContext('2d');const rotatedInside=[...bc.getImageData(53,47,1,1).data],rotatedOutside=[...bc.getImageData(13,20,1,1).data];
        C.release(c);C.release(a);C.release(b);return {outside,inside,rotatedInside,rotatedOutside};})()`);
    assert.deepEqual(regionCanvas.outside, [255, 0, 0, 255]); assert.deepEqual(regionCanvas.rotatedOutside, [255, 0, 0, 255]);
    assert.ok(regionCanvas.inside[1] > 30 && regionCanvas.rotatedInside[1] > 30, 'Local blur follows rotation');
    await click('.region-chip'); await ready(); assert.equal(await evaluate('document.querySelectorAll(".region-chip").length'), 0);
    await screenshot('blur-desktop');
    console.log('PASS: whole and selected-region blur, region deletion, unmodified outside pixels, region tracking through rotation.');

    await navigate('tools/chroma-key/index.html');
    await upload([pattern]);
    await input('#chroma-color', '#0000ff');
    await click('#pick-color'); await point(.75, .25);
    assert.equal(await evaluate('document.querySelector("#color-hex").value'), '#00FF00');
    await input('#tolerance', 5); await input('#softness', 0);
    const keyed = await pixels(await saved('crop-pattern_cutout.png'), [[72, 16], [24, 16]]);
    assert.equal(keyed.pixels[0][3], 0, 'Selected green becomes transparent');
    assert.equal(keyed.pixels[1][3], 255, 'Other colors stay opaque');
    await screenshot('chroma-key-desktop', true);
    console.log('PASS: chroma-key eyedropper, tolerance, transparent PNG, preserved foreground.');

    await navigate('tools/image-solid-color/index.html');
    const transparentData = await evaluate(`(() => {const c=document.createElement('canvas');c.width=40;c.height=20;const x=c.getContext('2d');x.clearRect(0,0,40,20);x.fillStyle='#f05a44';x.fillRect(0,0,20,20);return c.toDataURL('image/png').split(',')[1];})()`);
    const transparentShape = path.join(temporary, 'transparent-shape.png');
    await writeFile(transparentShape, Buffer.from(transparentData, 'base64'));
    await upload([transparentShape]);
    await input('#target-color', '#336699');
    const solid = await pixels(await saved('transparent-shape_solid.png'), [[5, 5], [30, 5]]);
    assert.deepEqual(solid.pixels[0], [51, 102, 153, 255], 'Visible pixels use the selected color');
    assert.equal(solid.pixels[1][3], 0, 'Transparency is preserved');
    await click('#preserve-alpha');
    await until(() => evaluate('document.querySelector("#photo-canvas").getContext("2d").getImageData(30,5,1,1).data[3] === 255'), 'opaque pixels');
    await screenshot('solid-color-desktop', true);
    console.log('PASS: solid-color replacement, exact selected RGB, preserved and opaque alpha modes.');

    await navigate('tools/image-compare/index.html');
    const comparisonImage = await fixture('comparison-noise.png', 48, 32, true);
    await uploadTo('#input-a', [pattern]);
    await uploadTo('#input-b', [comparisonImage]);
    await until(() => evaluate('!document.querySelector("#comparison-panel").hidden && document.querySelector("#image-a").complete && document.querySelector("#image-b").complete'), 'aligned comparison images');
    assert.ok((await evaluate('document.querySelector("#comparison-size").textContent')).includes('3 : 2'));
    await input('#comparison-slider', 25);
    assert.equal(await evaluate('document.querySelector("#comparison-stage").style.getPropertyValue("--split")'), '25%');
    const bounds = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
    const scrollPosition = () => evaluate(`(() => {
        const view = document.querySelector('#comparison-scroll');
        return { x: view.scrollLeft, y: view.scrollTop };
    })()`);
    const dragMouse = async (from, to) => {
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...from });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...to });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...to });
    };
    const fit = await bounds('#comparison-stage');
    const y = fit.top + fit.height / 2;
    await dragMouse({ x: fit.left + fit.width * .25, y }, { x: fit.left + fit.width * .5, y });
    const split = () => evaluate('Number(document.querySelector("#comparison-slider").value)');
    assert.ok(Math.abs(await split() - 50) < 1, 'Divider drag updates comparison');
    await click('#zoom-in');
    await click('#zoom-in');
    const enlarged = await bounds('#comparison-stage');
    assert.equal(await evaluate('document.querySelector("#zoom-reset").textContent'), '200%');
    assert.ok(Math.abs(enlarged.width - fit.width * 2) < 1 && Math.abs(enlarged.height - fit.height * 2) < 1, 'The whole canvas doubles in size');
    assert.deepEqual(await bounds('#image-a'), await bounds('#image-b'), 'Both images fill the enlarged canvas');
    const scrollBounds = await bounds('#comparison-scroll');
    const beforeDrag = await scrollPosition();
    const previousSplit = await split();
    const start = { x: scrollBounds.left + 100, y: scrollBounds.top + 100 };
    await dragMouse(start, { x: start.x - 60, y: start.y - 45 });
    const afterDrag = await scrollPosition();
    assert.ok(afterDrag.x > beforeDrag.x && afterDrag.y > beforeDrag.y, 'Dragging scrolls the whole canvas');
    assert.equal(await split(), previousSplit);
    await evaluate('document.querySelector("#comparison-scroll").scrollTo(1e6, 1e6)');
    const edges = await evaluate(`(() => {
        const view = document.querySelector('#comparison-scroll');
        const viewport = view.getBoundingClientRect();
        const canvas = document.querySelector('#comparison-stage').getBoundingClientRect();
        return { right: canvas.right - viewport.left - view.clientLeft - view.clientWidth,
            bottom: canvas.bottom - viewport.top - view.clientTop - view.clientHeight };
    })()`);
    assert.ok(edges.right < 2 && edges.bottom < 2, `The bottom right of the whole canvas is reachable: ${JSON.stringify(edges)}`);
    await click('#center-divider');
    const handle = await bounds('.divider-handle');
    const dividerPoint = { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 };
    await dragMouse(dividerPoint, { x: dividerPoint.x + enlarged.width * .1, y: dividerPoint.y });
    assert.ok(Math.abs(await split() - 60) < 1, 'Divider still moves on the scrolled canvas');
    const scrolled = await scrollPosition();
    await click('#swap-images');
    assert.ok((await evaluate('document.querySelector("#name-a").textContent')).includes('comparison-noise.png'));
    assert.deepEqual(await scrollPosition(), scrolled, 'Swapping preserves the zoomed view');
    await click('#zoom-reset');
    assert.deepEqual(await scrollPosition(), { x: 0, y: 0 });
    assert.equal((await bounds('#comparison-stage')).width, fit.width);
    const toolbar = await bounds('.comparison-toolbar');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', modifiers: 2, deltaX: 0, deltaY: -100, x: toolbar.left + 30, y: toolbar.top + 20 });
    await until(async () => (await bounds('#comparison-stage')).width > fit.width, 'Ctrl + wheel enlarges the canvas');
    const mismatchImage = await fixture('comparison-portrait.png', 32, 48);
    await uploadTo('#input-b', [mismatchImage]);
    await until(() => evaluate('document.querySelector("#comparison-panel").hidden && document.querySelector("#compare-status").classList.contains("error")'), 'comparison ratio mismatch');
    assert.ok((await evaluate('document.querySelector("#compare-status").textContent')).includes('比例不同'));
    await uploadTo('#input-b', [pattern]);
    await until(() => evaluate('!document.querySelector("#comparison-panel").hidden'), 'comparison ratio restored');
    await click('#zoom-in');
    await click('#zoom-in');
    await screenshot('image-compare-desktop', true);
    await viewport(320, 844);
    await noOverflow('zoomed comparison at 320');
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    const mobile = await evaluate(`(() => {
        const view = document.querySelector('#comparison-scroll');
        view.scrollIntoView({block:'center', behavior:'instant'});
        view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
        const {x,y,width,height} = view.getBoundingClientRect();
        return {x,y,width,height};
    })()`);
    const mobileBefore = await scrollPosition();
    const touch = (x, y) => [{ x: mobile.x + mobile.width * x, y: mobile.y + mobile.height * y }];
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch(.25, .5) });
    await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(.35, .5) });
    await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(.45, .5) });
    await until(async () => (await scrollPosition()).x < mobileBefore.x, 'touch scroll');
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await click('#center-divider');
    const mobileHandle = await bounds('.divider-handle');
    const mobileX = mobileHandle.left + mobileHandle.width / 2;
    const mobileY = mobileHandle.top + mobileHandle.height / 2;
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mobileX, y: mobileY }] });
    await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mobileX + 30, y: mobileY }] });
    await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mobileX + 45, y: mobileY }] });
    await until(async () => (await split()) > 55, 'zoomed touch divider drag');
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
    await screenshot('image-compare-mobile', true);
    await viewport(1440);
    console.log('PASS: whole-canvas zoom by button and Ctrl + wheel, scrollable edges, mouse and touch divider, swap and ratio validation.');

    await navigate('tools/perspective-correction/index.html');
    const targetQuad = [[244, 129], [597, 174], [551, 460], [205, 421]];
    const cardQuad = [[228, 181], [422, 42], [683, 311], [478, 493]];
    const sleeveQuad = [[241, 81], [557, 63], [561, 541], [253, 547]];
    const sleevedCardQuad = [[255, 81], [543, 64], [548, 541], [268, 547]];
    const backedCardQuad = [[113, 177], [290, 44], [544, 314], [352, 461]];
    const perspectiveFixtures = await evaluate(`(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 800; canvas.height = 600;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#666'; ctx.fillRect(0, 0, 800, 600);
        const flat = canvas.toDataURL().split(',')[1];
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 8; ctx.strokeRect(32, 25, 736, 550);
        const corners = ${JSON.stringify(targetQuad)};
        ctx.beginPath(); ctx.moveTo(...corners[0]);
        for (const corner of corners.slice(1)) ctx.lineTo(...corner);
        ctx.closePath(); ctx.fillStyle = '#dcd3c0'; ctx.fill();
        ctx.fillStyle = '#343435';
        for (let i = 0; i < 9; i++) ctx.fillRect(265, 224 + i * 17, i % 2 ? 200 : 260, 6);
        const target = canvas.toDataURL().split(',')[1];

        const cardCorners = ${JSON.stringify(cardQuad)};
        const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
        const at = (u, v) => mix(mix(cardCorners[0], cardCorners[1], u), mix(cardCorners[3], cardCorners[2], u), v);
        function fillPolygon(corners, color) {
            ctx.beginPath(); ctx.moveTo(...corners[0]);
            for (const point of corners.slice(1)) ctx.lineTo(...point);
            ctx.closePath(); ctx.fillStyle = color; ctx.fill();
        }
        function region(u, v, right, bottom, color) {
            fillPolygon([at(u, v), at(right, v), at(right, bottom), at(u, bottom)], color);
        }
        function card(missingRight, scale = 1) {
            canvas.width = 800 * scale; canvas.height = 600 * scale;
            ctx.scale(scale, scale);
            ctx.fillStyle = '#39261d'; ctx.fillRect(0, 0, 800, 600);
            region(-.37, -.16, 1.17, 1.13, '#916b49');
            if (scale > 1) region(.06, .998, .94, 1.004, '#c28142');
            ctx.save();
            ctx.beginPath(); ctx.moveTo(...mix(cardCorners[3], cardCorners[0], .5));
            for (const [i, corner] of cardCorners.entries()) ctx.arcTo(...corner, ...cardCorners[(i + 1) % 4], 12);
            ctx.closePath(); ctx.clip();
            // Several bands have almost the same grayscale luminance as the backing.
            const colors = ['#2b386a', '#4b75cf', '#ece1d2', '#3b2724', '#4b75cf', '#cebba6', '#3b2724', '#f2eadf', '#4b75cf'];
            for (const [i, color] of colors.entries()) region(-.01, i / colors.length, missingRight ? .79 : 1.01, (i + 1) / colors.length + .002, color);
            for (let i = 0; i < 22; i++) {
                const u = .09 + (i * 31 % 57) / 100;
                const v = .04 + (i * 43 % 82) / 100;
                region(u, v, u + .08, v + .036, i % 2 ? '#d5a997' : '#686174');
            }
            ctx.restore();
            return canvas.toDataURL().split(',')[1];
        }
        function sleeve(brightPlastic, darkRight = false) {
            canvas.width = 800; canvas.height = 600;
            ctx.fillStyle = '#272c32'; ctx.fillRect(0, 0, 800, 600);
            for (let i = 0; i < 90; i++) {
                ctx.fillStyle = i % 2 ? '#2c3037' : '#23292d';
                ctx.fillRect(i * 9, 0, 2, 600);
            }
            fillPolygon(${JSON.stringify(sleeveQuad)}, brightPlastic ? '#757e84' : '#3c464e');
            ctx.lineWidth = 1.5; ctx.strokeStyle = '#c3c9c9'; ctx.stroke();
            const corners = ${JSON.stringify(sleevedCardQuad)};
            fillPolygon(corners, brightPlastic ? '#a6a897' : '#d4cbb8');
            ctx.save(); ctx.clip();
            ctx.fillStyle = '#554245'; ctx.beginPath(); ctx.ellipse(414, 260, 102, 162, -.08, 0, 2 * Math.PI); ctx.fill();
            ctx.fillStyle = '#303844'; ctx.beginPath(); ctx.ellipse(400, 440, 116, 105, .13, 0, 2 * Math.PI); ctx.fill();
            if (darkRight) {
                ctx.fillStyle = '#525b63';
                ctx.fillRect(510, 337, 45, 210);
            }
            ctx.restore();
            return canvas.toDataURL().split(',')[1];
        }
        function backing() {
            canvas.width = 800; canvas.height = 600;
            ctx.fillStyle = '#30211a'; ctx.fillRect(0, 0, 800, 600);
            for (let i = 0; i < 130; i++) {
                ctx.strokeStyle = i % 2 ? '#38271c' : '#291a12';
                ctx.beginPath(); ctx.moveTo(0, i * 4.8); ctx.lineTo(800, i * 4.8 + 24 * Math.sin(i)); ctx.stroke();
            }
            fillPolygon([[-20, 155], [296, 23], [610, 316], [264, 584]], '#b98043');
            ctx.save(); ctx.clip();
            // A real backing can be printed and shaded on several sides of the card.
            const paper = ctx.createLinearGradient(85, 110, 520, 497);
            paper.addColorStop(0, '#3e3126');
            paper.addColorStop(.32, '#65503c');
            paper.addColorStop(.56, '#b98043');
            paper.addColorStop(1, '#dcad72');
            ctx.fillStyle = paper; ctx.fillRect(0, 0, 800, 600);
            ctx.restore();
            ctx.save(); ctx.translate(105, 147); ctx.rotate(-0.57);
            ctx.font = 'bold 24px sans-serif'; ctx.fillStyle = '#55402b'; ctx.fillText('PHOTO CARD', 0, 0);
            ctx.restore();
            const corners = ${JSON.stringify(backedCardQuad)};
            const atCard = (u, v) => mix(mix(corners[0], corners[1], u), mix(corners[3], corners[2], u), v);
            ctx.save();
            ctx.beginPath(); ctx.moveTo(...atCard(0, 0.5));
            for (const [i, corner] of corners.entries()) ctx.arcTo(...corner, ...corners[(i + 1) % 4], 9);
            ctx.closePath(); ctx.clip();
            for (const [i, color] of ['#395985', '#ccb9a8', '#704d42', '#e3d6c5', '#676060', '#d5d6d5', '#6466a3'].entries()) {
                const v = i / 7, next = (i + 1) / 7 + .002;
                fillPolygon([atCard(-.01, v), atCard(1.01, v), atCard(1.01, next), atCard(-.01, next)], color);
            }
            ctx.fillStyle = '#9c7463'; ctx.beginPath(); ctx.ellipse(302, 243, 95, 73, -.61, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
            return canvas.toDataURL().split(',')[1];
        }
        return { flat, target, multicolor: card(false), partial: card(true), highRes: card(false, 3),
            clearSleeve: sleeve(false), brightSleeve: sleeve(true), darkSleeve: sleeve(false, true), backedCard: backing() };
    })()`);
    const targetPhoto = path.join(temporary, 'perspective-target.png');
    const flatPhoto = path.join(temporary, 'perspective-flat.png');
    const multicolorCard = path.join(temporary, 'perspective-multicolor-card.png');
    const partialCard = path.join(temporary, 'perspective-partial-card.png');
    const highResCard = path.join(temporary, 'perspective-high-res-card.png');
    const clearSleeve = path.join(temporary, 'perspective-clear-sleeve.png');
    const brightSleeve = path.join(temporary, 'perspective-bright-sleeve.png');
    const darkSleeve = path.join(temporary, 'perspective-dark-sleeve.png');
    const backedCard = path.join(temporary, 'perspective-backed-card.png');
    await Promise.all([
        writeFile(targetPhoto, Buffer.from(perspectiveFixtures.target, 'base64')),
        writeFile(flatPhoto, Buffer.from(perspectiveFixtures.flat, 'base64')),
        writeFile(multicolorCard, Buffer.from(perspectiveFixtures.multicolor, 'base64')),
        writeFile(partialCard, Buffer.from(perspectiveFixtures.partial, 'base64')),
        writeFile(highResCard, Buffer.from(perspectiveFixtures.highRes, 'base64')),
        writeFile(clearSleeve, Buffer.from(perspectiveFixtures.clearSleeve, 'base64')),
        writeFile(brightSleeve, Buffer.from(perspectiveFixtures.brightSleeve, 'base64')),
        writeFile(darkSleeve, Buffer.from(perspectiveFixtures.darkSleeve, 'base64')),
        writeFile(backedCard, Buffer.from(perspectiveFixtures.backedCard, 'base64'))
    ]);
    await uploadTo('#uploadInput', [targetPhoto]);
    await until(() => evaluate('!document.querySelector("#resetBtn").disabled && document.querySelector("#editCanvas").width > 0'), 'perspective image');
    assert.equal(await evaluate('document.querySelector(".tool-intro h1").textContent'), '四點透視校正');
    assert.equal(await evaluate('document.querySelector("#autoDetectBtn").disabled'), true);
    async function movePerspectiveCorner(index, [x, y]) {
        const coordinates = await evaluate(`(() => {
            const canvas = document.querySelector('#editCanvas').getBoundingClientRect();
            function view(point) {
                const p = imageToScreen(point);
                return {x: p.x + canvas.left, y: p.y + canvas.top};
            }
            return {from: view(points[${index}]), to: view({x:${x},y:${y}})};
        })()`);
        await dragMouse(coordinates.from, coordinates.to);
    }
    const roughQuad = [[222, 112], [615, 162], [577, 478], [185, 438]];
    for (const [i, position] of roughQuad.entries()) await movePerspectiveCorner(i, position);
    assert.equal(await evaluate('document.querySelector("#autoDetectBtn").disabled'), false);
    await click('#zoomIn');
    await click('#autoDetectBtn');
    await until(() => evaluate('!document.querySelector("#autoDetectBtn").disabled'), 'local perspective edge fitting');
    assert.equal(await evaluate('document.querySelector("#zoomText").textContent'), '140%');
    const fittedCorners = await evaluate('points.map(p => [p.x, p.y])');
    for (const [i, [x, y]] of fittedCorners.entries()) {
        assert.ok(Math.hypot(x - targetQuad[i][0], y - targetQuad[i][1]) < 3, `Corner ${i + 1} should follow the user's target: ${JSON.stringify(fittedCorners)}`);
    }
    await screenshot('perspective-desktop', true);
    await click('#confirmBtn');
    await until(() => evaluate('getComputedStyle(document.querySelector("#resultPage")).display !== "none" && document.querySelector("#resultCanvas").width > 330'), 'rectified local selection');
    await click('#backBtn');
    const roughCard = [[214, 180], [421, 30], [697, 311], [480, 505]];
    async function refineCard(file, scale = 1, guide = roughCard) {
        const previousUrl = await evaluate('img.src');
        await uploadTo('#uploadInput', [file]);
        await until(() => evaluate(`img.src !== ${JSON.stringify(previousUrl)} && document.querySelector('#autoDetectBtn').disabled`), 'card loaded');
        for (const [i, [x, y]] of guide.entries()) await movePerspectiveCorner(i, [x * scale, y * scale]);
        const original = await evaluate('points');
        await click('#autoDetectBtn');
        await until(() => evaluate('!document.querySelector("#autoDetectBtn").disabled'), 'card edge fitting');
        return original;
    }
    await refineCard(multicolorCard);
    const fittedCard = await evaluate('points.map(p => [p.x, p.y])');
    for (const [i, [x, y]] of fittedCard.entries()) {
        assert.ok(Math.hypot(x - cardQuad[i][0], y - cardQuad[i][1]) < 4, `Card corner ${i + 1} should fit despite alternating colors: ${JSON.stringify(fittedCard)}`);
    }
    await screenshot('perspective-multicolor-preview', true);
    const originalCard = await refineCard(partialCard);
    const partialB = await evaluate('points');
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /只找到 3 條候選邊/);
    for (const i of [1, 2]) {
        const a = originalCard[1], b = originalCard[2], p = partialB[i];
        assert.ok(Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 0.01,
            'The edge without contrast stays on its original guide line');
    }
    assert.ok(Math.hypot(partialB[0].x - cardQuad[0][0], partialB[0].y - cardQuad[0][1]) < 4);
    await refineCard(highResCard, 3);
    const highResFit = await evaluate('points');
    for (const [i, {x, y}] of highResFit.entries()) {
        assert.ok(Math.hypot(x - cardQuad[i][0] * 3, y - cardQuad[i][1] * 3) < 4,
            `Native-resolution corner ${i + 1}: ${JSON.stringify(highResFit)}`);
    }
    await click('#confirmBtn');
    await until(() => evaluate('getComputedStyle(document.querySelector("#resultPage")).display !== "none"'), 'native-resolution perspective result');
    const [cardWidth, cardHeight] = await evaluate('[resultCanvas.width, resultCanvas.height]');
    assert.ok(cardWidth > 650 && cardHeight > 1000);
    const bottomRow = Array.from({ length: 19 }, (_, i) => [Math.round(cardWidth * (0.14 + i * 0.04)), cardHeight - 1]);
    const readResultPixels = positions => evaluate(`${JSON.stringify(positions)}.map(([x,y]) => [...resultCtx.getImageData(x,y,1,1).data])`);
    const cleanBorder = await readResultPixels(bottomRow);
    const cardBlue = [75, 117, 207, 255];
    for (const [i, pixel] of cleanBorder.entries()) {
        assert.ok(pixel.every((channel, j) => Math.abs(channel - cardBlue[j]) <= 6),
            `The corrected bottom edge should stay blue at x=${bottomRow[i][0]}: ${pixel}`);
    }
    const sampleColor = await readResultPixels([[140, 185]]);
    await click('#resultTrim summary');
    await click('#resultMagnify');
    assert.equal(await evaluate('resultCanvas.clientWidth'), cardWidth * 2);
    await input('#trimRight', 17);
    await input('#trimBottom', 9);
    await input('#trimLeft', 5);
    await input('#trimTop', 7);
    await input('#trimRadius', 12);
    assert.equal(await evaluate('resultCanvas.clientWidth'), (cardWidth - 22) * 2);
    await viewport(320, 844);
    await noOverflow('result trim at 320 px while magnified');
    await click('#downloadBtn');
    const correctedFile = path.join(downloads, 'perspective-corrected.png');
    await until(() => existsSync(correctedFile), 'perspective PNG download');
    const cropped = await pixels(await readFile(correctedFile), [[0, 0], [135, 178], [cardWidth - 23, cardHeight - 17]]);
    assert.equal(cropped.width, cardWidth - 22);
    assert.equal(cropped.height, cardHeight - 16);
    assert.equal(cropped.pixels[0][3], 0);
    assert.equal(cropped.pixels[2][3], 0);
    assert.deepEqual(cropped.pixels[1], sampleColor[0], 'Trim changes the PNG without resampling the interior');
    await click('#resetTrim');
    assert.deepEqual(await evaluate('[resultCanvas.width, resultCanvas.height]'), [cardWidth, cardHeight]);
    assert.deepEqual(await readResultPixels(bottomRow), cleanBorder, 'Reset restores the original corrected pixels');
    await viewport(1440);
    await click('#backBtn');
    async function assertSleevedCard() {
        const actual = await evaluate('points');
        for (const [i, {x, y}] of actual.entries()) {
            assert.ok(Math.hypot(x - sleevedCardQuad[i][0], y - sleevedCardQuad[i][1]) < 5,
                `The frame should follow the card inside the sleeve: ${JSON.stringify(actual)}`);
        }
        return actual;
    }
    await refineCard(clearSleeve, 1, sleeveQuad);
    await assertSleevedCard();
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /卡片內緣/);
    await screenshot('perspective-sleeve-preview', true);
    await refineCard(brightSleeve, 1, sleeveQuad);
    await click('#sleeveInner');
    await click('#autoDetectBtn');
    await until(() => evaluate('!document.querySelector("#autoDetectBtn").disabled'), 'explicit sleeve inner edge');
    const innerFrame = await assertSleevedCard();
    await click('#autoDetectBtn');
    await until(() => evaluate('!document.querySelector("#autoDetectBtn").disabled'), 'same sleeve refinement again');
    assert.deepEqual(await evaluate('points'), innerFrame, 'Repeated fitting reuses the rough frame');
    await click('#sleeveInner');
    await refineCard(darkSleeve, 1, [sleevedCardQuad[0], sleeveQuad[1], sleeveQuad[2], sleevedCardQuad[3]]);
    await assertSleevedCard();
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /卡片內緣/);
    await refineCard(backedCard, 1, [[105, 174], [296, 37], [606, 315], [363, 487]]);
    const backingFit = await evaluate('points');
    for (const [i, { x, y }] of backingFit.entries()) {
        assert.ok(Math.hypot(x - backedCardQuad[i][0], y - backedCardQuad[i][1]) < 5,
            `Corner ${i + 1} should stay on the card and exclude the backing: ${JSON.stringify(backingFit)}`);
    }
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /已調整四邊/);
    await screenshot('perspective-backed-card-preview', true);
    const between = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
    await movePerspectiveCorner(0, between(backedCardQuad[0], backedCardQuad[3], -.045));
    await movePerspectiveCorner(1, between(backedCardQuad[1], backedCardQuad[2], -.045));
    const shiftedFrame = await evaluate('points');
    async function markEdgePoint([x, y]) {
        const position = await evaluate(`(() => {
            const rect = canvas.getBoundingClientRect();
            const point = imageToScreen({x:${x}, y:${y}});
            return { x: point.x + rect.left, y: point.y + rect.top };
        })()`);
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position });
        assert.equal(await evaluate('loupe.style.display'), 'block');
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position });
    }
    await click('#edgeMode');
    const topFirst = between(backedCardQuad[0], backedCardQuad[1], .18);
    await markEdgePoint(topFirst);
    await markEdgePoint(topFirst);
    assert.match(await evaluate('edgeInstruction.textContent'), /兩點太近/);
    assert.deepEqual(await evaluate('points'), shiftedFrame);
    await markEdgePoint(between(backedCardQuad[0], backedCardQuad[1], .82));
    assert.match(await evaluate('edgeInstruction.textContent'), /已指定上邊/);
    const markedTop = await evaluate('points');
    assert.ok(Math.hypot(markedTop[0].x - shiftedFrame[0].x, markedTop[0].y - shiftedFrame[0].y) > 6);
    const distanceToLine = ({x, y}, [a, b], [c, d]) => Math.abs((c - a) * (y - b) - (d - b) * (x - a)) / Math.hypot(c - a, d - b);
    for (const i of [0, 1]) {
        assert.ok(distanceToLine(markedTop[i], backedCardQuad[0], backedCardQuad[1]) < 1.25);
        const a = shiftedFrame[i], b = shiftedFrame[i === 0 ? 3 : 2];
        assert.ok(distanceToLine(markedTop[i], [a.x, a.y], [b.x, b.y]) < .001, 'The corner stays on its neighboring side');
    }
    for (const i of [2, 3]) {
        assert.ok(Math.hypot(markedTop[i].x - shiftedFrame[i].x, markedTop[i].y - shiftedFrame[i].y) < .001);
    }
    await click('#edgeMode');
    await click('#autoDetectBtn');
    await until(() => evaluate('!document.querySelector("#autoDetectBtn").disabled'), 'auto fit around the specified edge');
    assert.ok(await evaluate(`(() => {
        const {a, b, c} = markedEdges.get(0);
        return points.slice(0, 2).every(p => Math.abs(a * p.x + b * p.y + c) < .001);
    })()`), 'Auto fit preserves the manually specified line');
    await viewport(320, 844);
    await click('#edgeMode');
    await noOverflow('straight-edge controls at 320 px');
    await viewport(1440);
    await until(() => evaluate('viewW > 1000 && Math.abs(viewH - stage.getBoundingClientRect().height) < 1'), 'desktop edge canvas resize');
    for (const i of [1, 2, 3]) {
        const a = backedCardQuad[i], b = backedCardQuad[(i + 1) % 4];
        await click(`[data-edge="${i}"]`);
        await markEdgePoint(between(a, b, .18));
        await markEdgePoint(between(a, b, .82));
    }
    const fourMarkedCorners = await evaluate('points');
    assert.equal(await evaluate('markedEdges.size'), 4);
    for (const [i, point] of fourMarkedCorners.entries()) {
        assert.ok(Math.hypot(point.x - backedCardQuad[i][0], point.y - backedCardQuad[i][1]) < 3,
            `Four selected lines should meet at the actual slanted corners: ${JSON.stringify(fourMarkedCorners)}`);
    }
    await screenshot('perspective-marked-edges', true);
    await click('#edgeMode');
    if (process.env.PERSPECTIVE_CARD_REGRESSION) {
        // An optional local original image regression. The photo itself is not stored in the repository.
        const realCard = path.resolve(process.env.PERSPECTIVE_CARD_REGRESSION);
        const expected = [[297, 348], [605, 121], [1044, 582], [706, 872]];
        for (const guide of [
            [[276, 345], [610, 109], [1126, 588], [714, 893]],
            [[293, 346], [615, 122], [1065, 579], [706, 886]]
        ]) {
            await evaluate('document.querySelector("#uploadInput").value = ""');
            await refineCard(realCard, 1, guide);
            const measured = await evaluate('points');
            for (const [i, { x, y }] of measured.entries()) {
                assert.ok(Math.hypot(x - expected[i][0], y - expected[i][1]) < 6,
                    `Original photo should use the print outline: ${JSON.stringify(measured)}`);
            }
            console.log('PASS: original photo automatic outline', JSON.stringify(measured));
        }
        await screenshot('perspective-original-photo-preview', true);
        await click('#confirmBtn');
        await until(() => evaluate('getComputedStyle(document.querySelector("#resultPage")).display !== "none"'), 'original card result');
        const result = await evaluate(`(() => {
            const width = resultCanvas.width, height = resultCanvas.height;
            const differences = [];
            for (let i = 1; i <= 15; i++) {
                const x = Math.round(width * (.08 + .84 * i / 16));
                const bottom = resultCtx.getImageData(x, height - 1, 1, 1).data;
                const inside = resultCtx.getImageData(x, height - 5, 1, 1).data;
                differences.push((Math.abs(bottom[0] - inside[0]) + Math.abs(bottom[1] - inside[1]) + Math.abs(bottom[2] - inside[2])) / 3);
            }
            return { differences, png: resultCanvas.toDataURL().split(',')[1] };
        })()`);
        assert.ok(result.differences.filter(value => value <= 24).length >= 13,
            `The original PNG bottom row should match the print interior: ${result.differences}`);
        await writeFile(path.join(temporary, 'perspective-original-photo-corrected.png'), Buffer.from(result.png, 'base64'));
        await click('#backBtn');
    }
    await click('#zoomIn');
    await uploadTo('#uploadInput', [flatPhoto]);
    await until(() => evaluate('img.src && zoom === 1 && document.querySelector("#autoDetectBtn").disabled'), 'new picture resets rough selection');
    await movePerspectiveCorner(0, [100, 95]);
    const flatGuide = await evaluate('points');
    await click('#autoDetectBtn');
    await until(() => evaluate('!document.querySelector("#autoDetectBtn").disabled'), 'perspective with no nearby edges');
    assert.deepEqual(await evaluate('points'), flatGuide, 'An unreliable detection keeps all four corners');
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /保留原框/);
    await click('#resetBtn');
    assert.equal(await evaluate('document.querySelector("#autoDetectBtn").disabled'), true);
    console.log('PASS: guided perspective fitting, exact two-point edge intersections, sleeve edges, trim, and PNG export.');

    await navigate('tools/quadrilateral-blur/index.html');
    await uploadTo('#fileInput', [pattern]);
    await until(() => evaluate('!document.querySelector("#addButton").disabled && !document.querySelector("#downloadButton").disabled'), 'quadrilateral blur image');
    await click('#addButton');
    assert.equal(await evaluate('document.querySelector("#deleteButton").disabled'), false);
    await screenshot('quadrilateral-blur-desktop', true);

    await navigate('tools/pixel-color-replacer/index.html');
    await uploadTo('#fileInput', [pattern]);
    await until(() => evaluate('document.querySelector("#canvas").width === 96'), 'pixel replacer image');
    const colorCanvas = await evaluate(`(() => {const b=document.querySelector('#canvas').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};})()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: colorCanvas.x + colorCanvas.w * .25, y: colorCanvas.y + colorCanvas.h * .25 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: colorCanvas.x + colorCanvas.w * .25, y: colorCanvas.y + colorCanvas.h * .25 });
    await until(() => evaluate('document.querySelector("#sourceHex").value === "#FF0000"'), 'pixel source color');
    await input('#sourceHex', '#0000FF');
    await until(() => evaluate('document.querySelector("#sourceColorInput").value === "#0000ff"'), 'manual source hex');
    await input('#sourceColorInput', '#ff0000');
    await until(() => evaluate('document.querySelector("#sourceHex").value === "#FF0000"'), 'manual source color');
    await input('#replacementColor', '#123456');
    await until(() => evaluate(`(() => {const d=document.querySelector('#canvas').getContext('2d').getImageData(10,10,1,1).data;return !document.querySelector('#downloadBtn').disabled && d[0]===18 && d[1]===52 && d[2]===86;})()`), 'pixel replacement');
    await click('#downloadBtn');
    const replacedPath = path.join(downloads, 'color-replaced.png');
    await until(() => existsSync(replacedPath), 'pixel replacement download');
    const replaced = await pixels(await readFile(replacedPath), [[10, 10], [70, 10]]);
    assert.deepEqual(replaced.pixels[0], [18, 52, 86, 255]);
    assert.deepEqual(replaced.pixels[1], [0, 255, 0, 255]);
    await click('#expandEnabled');
    await input('#expandRadius', '0.00');
    await until(() => evaluate(`(() => {const d=document.querySelector('#canvas').getContext('2d').getImageData(48,10,1,1).data;return document.querySelector('#expandSlider').min==='0' && d[0]===0 && d[1]===255 && d[2]===0;})()`), 'zero pixel expansion');
    await input('#expandRadius', '1.25');
    await until(() => evaluate(`(() => {const x=document.querySelector('#canvas').getContext('2d');const inner=[...x.getImageData(48,10,1,1).data],edge=[...x.getImageData(49,10,1,1).data];return document.querySelector('#expandRadius').value==='1.25' && inner[0]===18 && edge[0]===5 && edge[1]===204 && edge[2]===22;})()`), 'fractional pixel expansion');
    await screenshot('pixel-color-replacer-desktop', true);
    console.log('PASS: perspective upload, quadrilateral region creation, pixel color replacement/download, two-decimal expansion.');

    await navigate('tools/image-batch/index.html');
    const portrait = await fixture('portrait.png', 64, 96);
    const patternData = (await readFile(pattern)).toString('base64'), portraitData = (await readFile(portrait)).toString('base64');
    await evaluate(`(async()=>{const dt=new DataTransfer();for(const data of [${JSON.stringify(patternData)},${JSON.stringify(portraitData)}]){const b=await(await fetch('data:image/png;base64,'+data)).blob();dt.items.add(new File([b],'同名圖片.png',{type:'image/png'}));}dt.items.add(new File(['broken'],'broken.png',{type:'image/png'}));const e=document.querySelector('#photo-input');e.files=dt.files;e.dispatchEvent(new Event('change'));})()`);
    await ready(); assert.equal(await evaluate('document.querySelectorAll(".queue-row").length'), 2);
    assert.ok((await evaluate('document.querySelector("#photo-status").textContent')).includes('broken.png'));
    await click('#resize-enabled'); await click('#resize-lock');
    await input('#resize-width', 80); await input('#resize-height', 40); await change('output-format', 'image/png'); await ready();
    await click('#apply-all'); await click('#process-all');
    await until(() => evaluate('document.querySelector("#batch-status").textContent.includes("完成 2 / 2") && !document.querySelector("#save-zip").disabled'), 'batch completion');
    await click('#save-zip');
    const zipPath = path.join(downloads, 'toolbox-images.zip'); await until(() => existsSync(zipPath), 'ZIP file');
    const zip = JSON.parse(execFileSync('python', ['-c', 'import zipfile,json,sys,base64; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))', zipPath], { encoding: 'utf8', windowsHide: true }));
    assert.equal(Object.keys(zip).length, 2); assert.ok(Object.keys(zip).some(name => name.endsWith('_2.png')));
    for (const [name, encoded] of Object.entries(zip)) { assert.ok(name.startsWith('同名圖片')); const result = await pixels(Buffer.from(encoded, 'base64'), [[0, 0]]); assert.equal(result.width, 80); assert.equal(result.height, 40); }
    await until(() => evaluate('!document.querySelector(".queue-select").disabled'), 'ZIP UI unlocked');
    await click('.queue-row:nth-child(2) .queue-select'); await ready();
    await click('#resize-lock'); await input('#resize-width', 50); await ready();
    assert.equal(await evaluate('document.querySelector("#resize-height").value'), '75');
    await click('.queue-row:first-child .queue-select'); await ready();
    assert.equal(await evaluate('document.querySelector("#resize-width").value'), '80');
    await click('#apply-all');
    await evaluate('document.querySelector("#process-all").click(); document.querySelector("#cancel-batch").click();');
    await until(() => evaluate('document.querySelector("#batch-status").textContent.startsWith("已取消") && document.querySelector("#cancel-batch").hidden'), 'batch cancellation');
    await screenshot('batch-desktop', true);
    console.log('PASS: multi-file queue, corrupt-file recovery, applying settings, independent edits, aspect lock, cancellation, actual ZIP CRC/UTF-8/duplicate filenames.');

    await navigate('tools/image-editor/index.html'); await upload([pattern]);
    for (const [id, value] of [['crop-width', 72], ['crop-height', 48], ['crop-x', 12], ['crop-y', 8]]) await input('#' + id, value);
    await click('#rotate-right'); await click('[data-tab="resize"]');
    await click('#resize-enabled'); await click('#resize-lock'); await input('#resize-width', 200); await input('#resize-height', 100);
    await click('[data-tab="blur"]'); await input('#blur-radius', 4);
    await click('[data-tab="compress"]'); await change('output-format', 'image/jpeg'); await input('#target-kb', 8); await ready();
    const combined = await saved('crop-pattern_200x100.jpg');
    assert.ok(combined.length <= 8 * 1024);
    const composite = await pixels(combined, [[2, 2], [197, 2]], 'image/jpeg');
    assert.equal(composite.width, 200); assert.equal(composite.height, 100);
    assert.ok(composite.pixels[0][2] > composite.pixels[0][0], 'Crop/rotation survive resize and blur');
    assert.ok(composite.pixels[1][0] > composite.pixels[1][2]);
    await screenshot('integrated-desktop', true);
    await viewport(390, 844); await screenshot('integrated-mobile', true);
    await input('#target-kb', -1);
    await until(() => evaluate('!document.querySelector("#validation-error").hidden'), 'invalid target');
    assert.equal(await evaluate('document.querySelector("#save-image").disabled'), true);
    await input('#target-kb', 8); await ready();
    await click('#advanced-tab');
    await until(() => evaluate('document.querySelector("#advanced-frame").contentDocument?.title === "四點透視校正 — 萬能工具箱"'), 'integrated perspective tool');
    await click('[data-advanced-url*="quadrilateral-blur"]');
    await until(() => evaluate('document.querySelector("#advanced-frame").contentDocument?.title === "四點區域模糊 — 萬能工具箱"'), 'integrated quadrilateral tool');
    await click('[data-advanced-url*="chroma-key"]');
    await until(() => evaluate('document.querySelector("#advanced-frame").contentDocument?.title === "色度摳圖 — 萬能工具箱"'), 'integrated chroma-key tool');
    await click('[data-advanced-url*="image-solid-color"]');
    await until(() => evaluate('document.querySelector("#advanced-frame").contentDocument?.title === "圖片統一顏色 — 萬能工具箱"'), 'integrated solid-color tool');
    await click('[data-advanced-url*="image-compare"]');
    await until(() => evaluate('document.querySelector("#advanced-frame").contentDocument?.title === "圖片對比 — 萬能工具箱"'), 'integrated image comparison');
    await click('[data-advanced-url*="quadrilateral-blur"]');
    await until(() => evaluate('document.querySelector("#advanced-frame").contentDocument?.title === "四點區域模糊 — 萬能工具箱"'), 'integrated quadrilateral return');
    await screenshot('integrated-advanced-desktop', true);
    await click('[data-tab="crop"]');
    console.log('PASS: integrated crop → rotation → stretch → blur → compression, exact JPEG output, invalid settings recovery.');

    for (const route of ['image-compressor', 'image-blur', 'image-cropper', 'image-batch', 'image-editor', 'chroma-key', 'image-solid-color']) {
        await navigate(`tools/${route}/index.html`); await click('#demo-photo'); await ready();
        for (const width of [320, 390, 768, 900, 1440]) { await viewport(width); await noOverflow(route + ' at ' + width); }
        if (route === 'image-editor') {
            for (const tab of ['crop', 'resize', 'blur', 'compress']) { await click(`[data-tab="${tab}"]`); await viewport(320); await noOverflow('integrated tab ' + tab); }
            await click('#advanced-tab'); await viewport(320); await noOverflow('integrated advanced tools');
        }
    }
    for (const route of ['perspective-correction', 'quadrilateral-blur', 'pixel-color-replacer', 'image-compare']) {
        await navigate(`tools/${route}/index.html`);
        for (const width of [320, 390, 768, 900, 1440]) { await viewport(width); await noOverflow(route + ' at ' + width); }
    }
    console.log('PASS: all eleven image tools at 320/390/768/900/1440 px and all integrated tabs.');
}
