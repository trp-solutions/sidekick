const path = require('node:path');
const { validateOverlays } = require('./overlays');
const { runs, encodeOverlays } = require('./device-overlays');
class OverlayRenderer {
    async render(value) {
        const overlays = validateOverlays(value);
        if (!overlays.length) return null;
        const key = JSON.stringify(overlays);
        if (key === this.key) return this.layer;
        if (!this.window || this.window.isDestroyed()) {
            const { BrowserWindow } = require('electron');
            this.window = new BrowserWindow({ width: 160, height: 160, show: false,
                webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
            this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
            this.window.webContents.on('will-navigate', event => event.preventDefault());
            this.loaded = this.window.loadFile(path.join(__dirname, '../overlay.html'));
        }
        await this.loaded;
        const pixels = await this.window.webContents.executeJavaScript(`window.renderOverlays(${key})`);
        this.layer = Buffer.from(pixels);
        this.key = key;
        return this.layer;
    }
    async prepare(value, serverTime, receivedAt) {
        const overlays = validateOverlays(value);
        const signature = JSON.stringify(overlays);
        if (this.deviceKey !== signature) {
            const assets = [];
            for (const overlay of overlays) {
                if (overlay.type === 'text') {
                    const pixels = await this.render([overlay]);
                    assets.push({ overlay, runs: runs(pixels, 4) });
                } else {
                    // Initialize the sandboxed renderer before requesting glyphs.
                    await this.render([{ type: 'text', text: ' ', fontSize: overlay.fontSize }]);
                    this.glyphCache ||= new Map();
                    let atlas = this.glyphCache.get(overlay.fontSize);
                    if (!atlas) {
                        const bitmap = await this.window.webContents.executeJavaScript(`window.renderTimerGlyphs(${overlay.fontSize})`);
                        atlas = { height: bitmap.height, glyphs: bitmap.glyphs.map(glyph => ({ width: glyph.width, runs: runs(Buffer.from(glyph.alpha), 1) })) };
                        this.glyphCache.set(overlay.fontSize, atlas);
                    }
                    assets.push({ overlay, ...atlas });
                }
            }
            this.deviceAssets = assets;
            this.deviceKey = signature;
        }
        const assets = this.deviceAssets;
        // Values are anchored at transmission time, including time spent uploading.
        return { signature, packet: () => encodeOverlays(assets, serverTime, receivedAt) };
    }
    close() { this.window?.destroy(); this.window = null; this.key = null; this.layer = null; }
}
module.exports = { OverlayRenderer };
