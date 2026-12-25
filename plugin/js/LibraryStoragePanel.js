"use strict";

class LibraryStoragePanel { // eslint-disable-line no-unused-vars
    static markup = `<div id="libStoragePanel">
        <h3>Storage management</h3>
        <div class="libraryStorageStats">
            <div>IndexedDB EPUBs<strong id="libBlobSize">…</strong></div>
            <div>Original copies<strong id="libOriginalSize">…</strong></div>
            <div>Reclaimable<strong id="libSavings">Verify first</strong></div>
        </div>
        <p>Only byte-identical originals can be removed. Updated books keep their older copies.</p>
        <div class="libraryActions">
            <button id="libMigrateBooks">Copy books to IndexedDB</button>
            <button id="libVerifyBooks">Verify migration</button>
            <button id="libRemoveOriginals" disabled>Remove verified original copies</button>
        </div>
        <div id="libMigrationStatus" role="status"></div>
        <div id="libStorageStatus" role="status"></div>
        <ul hidden></ul>
    </div>`;

    constructor(root) {
        this.root = root;
        this.status = root.querySelector("#libStorageStatus");
        this.remove = root.querySelector("#libRemoveOriginals");
        this.candidates = new Map();
    }

    connect() {
        this.root.querySelector("#libMigrateBooks").onclick = () => Library.LibMigrateBooks();
        this.root.querySelector("#libMigrationStatus").addEventListener("migrationcomplete", () => this.scan());
        this.root.querySelector("#libVerifyBooks").onclick = () => this.scan(true);
        this.remove.onclick = () => this.cleanup();
        this.scan();
    }

    static bytes(value) {
        if (value < 1024) return value + " B";
        const power = Math.min(3, Math.floor(Math.log2(value) / 10));
        return (value / 1024 ** power).toFixed(2) + [" B", " KiB", " MiB", " GiB"][power];
    }

    static async checkArchive(blob) {
        const reader = new zip.ZipReader(new zip.BlobReader(blob), {useWebWorkers: false});
        try {
            const entries = await reader.getEntries();
            const opf = entries.find(entry => entry.filename === "OEBPS/content.opf");
            if (!opf) throw new Error("Missing EPUB manifest");
            const xml = await opf.getData(new zip.TextWriter(), {checkSignature: true});
            const doc = new DOMParser().parseFromString(xml, "application/xml");
            if (doc.querySelector("parsererror") || !doc.querySelector("spine itemref")) {
                throw new Error("Invalid EPUB reading order");
            }
            for (const entry of entries) {
                if (!entry.directory && entry !== opf) {
                    await entry.getData(new zip.BlobWriter(), {checkSignature: true});
                }
            }
        } finally {
            await reader.close();
        }
    }

    // Never use LibGetEpubBlob here. Its automatic migration and fallback
    // could make the legacy copy appear to be a successful IndexedDB read.
    static async inspect(id, verify, expected) {
        const state = await Library.LibGetFromStorageArray(["LibEpub" + id, "LibPending" + id, "LibBlobPending" + id]);
        const marker = state["LibEpub" + id];
        const keys = marker == null ? [] : ["LibEpub" + id, ...Library.LibEpubChunkKeys(id, marker)];
        const bytes = keys.length ? await chrome.storage.local.getBytesInUse(keys) : 0;
        const ref = await Library.LibBlobReference(id, true);
        const blob = ref && await LibraryBlobStore.get(ref.key);
        const result = {bytes, size: blob?.size ?? 0};
        if (!verify) return result;
        try {
            if (state["LibPending" + id] || state["LibBlobPending" + id]) throw new Error("Pending storage operation");
            if (!ref) throw new Error("Not migrated");
            if (!blob?.size || blob.size !== ref.size) throw new Error("Missing or incomplete IndexedDB copy");
            if (expected && (expected.key !== ref.key || expected.bytes !== bytes)) throw new Error("Book changed since verification");
            await LibraryStoragePanel.checkArchive(blob);
            result.readable = true;
            if (keys.length) {
                const original = await Library.LibReadLegacyBlob(id, state);
                if (original.size !== blob.size) throw new Error("Different edition. Original retained.");
                await LibraryBlobStore.verify(ref.key, original);
                result.key = ref.key;
                if (expected) {
                    // Delete the legacy marker and its own chunks in a single call.
                    await Library.LibRemoveStorageOrThrow(keys);
                }
            }
        } catch (error) {
            result.issue = error.message;
        }
        return result;
    }

    showIssues(issues) {
        const list = this.root.querySelector("ul");
        list.replaceChildren();
        for (const message of issues) {
            const item = document.createElement("li");
            item.textContent = message;
            list.append(item);
        }
        list.hidden = !issues.length;
    }

    async scan(verify = false, summary = "", issues = []) {
        const run = this.run = Symbol();
        this.candidates.clear();
        this.remove.disabled = true;
        this.root.querySelector("#libSavings").textContent = "Verify first";
        this.showIssues([]);
        this.status.textContent = "Checking storage…";
        if (verify || summary) this.root.querySelector("#libMigrationStatus").textContent = "";
        let stored = 0, originals = 0, savings = 0, readable = 0;
        try {
            const ids = await Library.LibGetStorageIDs();
            const names = await Library.LibGetFromStorageArray(ids.map(id => "LibFilename" + id));
            for (const [index, id] of ids.entries()) {
                if (this.run !== run || !this.root.isConnected) return;
                if (verify) this.status.textContent = "Verifying " + (index + 1) + " of " + ids.length;
                try {
                    const book = await Library.LibWithEpubLock(id, () => LibraryStoragePanel.inspect(id, verify));
                    if (this.run !== run) return;
                    stored += book.size;
                    originals += book.bytes;
                    if (book.readable) readable++;
                    if (book.issue) issues.push((names["LibFilename" + id] || id) + " — " + book.issue);
                    if (book.key) {
                        this.candidates.set(id, book);
                        savings += book.bytes;
                    }
                } catch (error) {
                    issues.push((names["LibFilename" + id] || id) + " — " + error.message);
                }
            }
            if (this.run !== run) return;
            this.root.querySelector("#libBlobSize").textContent = LibraryStoragePanel.bytes(stored);
            this.root.querySelector("#libOriginalSize").textContent = LibraryStoragePanel.bytes(originals);
            if (verify) {
                this.root.querySelector("#libSavings").textContent = LibraryStoragePanel.bytes(savings);
                this.status.textContent = readable + " of " + ids.length + " readable in IndexedDB. Identical originals: " + this.candidates.size + ".";
                this.remove.disabled = !this.candidates.size;
            } else {
                this.status.textContent = summary;
            }
            this.showIssues(issues);
        } catch (error) {
            this.status.textContent = error.message;
        }
    }

    async cleanup() {
        const count = this.candidates.size;
        const space = this.root.querySelector("#libSavings").textContent;
        if (!count || !confirm("Remove " + count + " verified original " + (count === 1 ? "copy" : "copies") +
            " (about " + space + ")?\n\nThis cannot be undone. IndexedDB books, covers and reading progress will stay. Books that changed will be skipped.")) return;
        this.root.inert = true;
        this.remove.disabled = true;
        const issues = [];
        let removed = 0, bytes = 0, index = 0;
        try {
            for (const [id, expected] of this.candidates) {
                if (!this.root.isConnected) break;
                this.status.textContent = "Rechecking " + (++index) + " of " + count;
                try {
                    const result = await Library.LibWithEpubLock(id, () => LibraryStoragePanel.inspect(id, true, expected));
                    if (!result.key || result.issue) throw new Error(result.issue || "Original unavailable");
                    removed++;
                    bytes += result.bytes;
                } catch (error) {
                    issues.push("Book " + id + " — " + error.message);
                }
            }
        } finally {
            this.root.inert = false;
            await this.scan(false, "Originals removed: " + removed + ". Reclaimed " + LibraryStoragePanel.bytes(bytes) + ".", issues);
        }
    }
}
