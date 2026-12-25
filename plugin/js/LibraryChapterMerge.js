"use strict";

// Merge a partial WebToEpub export by source URL. Keep existing archive paths
// and spine IDs stable, including those of chapters being refreshed.
class LibraryChapterMerge { // eslint-disable-line no-unused-vars
    static async writeMimetype(writer) {
        return writer.add("mimetype", new zip.TextReader("application/epub+zip"), {
            level: 0, extendedTimestamp: false, dataDescriptor: false
        });
    }

    static async copyEntry(writer, name, entry) {
        const store = util.isPrecompressedImageFileName(name);
        // Only stage one small raw entry at a time. Validate the ZIP metadata
        // needed by zip.js before handing the bytes to the destination writer.
        if (!entry.encrypted && entry.compressionMethod === 8 && !store &&
            entry.compressedSize > 0 && entry.compressedSize <= 256 * 1024 &&
            Number.isSafeInteger(entry.uncompressedSize) && entry.uncompressedSize >= 0 &&
            Number.isInteger(entry.signature) && entry.signature >= 0 && entry.signature <= 0xffffffff) {
            let compressed;
            try {
                compressed = await entry.getData(new zip.Uint8ArrayWriter(), {passThrough: true});
            } catch {
                // Retry through the normal reader when raw extraction fails.
            }
            if (compressed?.length === entry.compressedSize) {
                return writer.add(name, new zip.Uint8ArrayReader(compressed), {
                    passThrough: true,
                    compressionMethod: entry.compressionMethod,
                    uncompressedSize: entry.uncompressedSize,
                    signature: entry.signature
                });
            }
        }
        const data = await entry.getData(new zip.BlobWriter());
        return writer.add(name, new zip.BlobReader(data), store ? {level: 0} : {});
    }

    static imageKey(item, source, entry) {
        const extension = item.getAttribute("href").split(".").pop().toLowerCase();
        return JSON.stringify([extension, item.getAttribute("media-type"), source?.textContent,
            entry.uncompressedSize, entry.signature]);
    }

    static async sameImage(first, second) {
        // CRC and size shortlist candidates. Require matching bytes before reuse.
        if (!Number.isSafeInteger(first.uncompressedSize) || first.uncompressedSize > 256 * 1024 ||
            first.encrypted || second.encrypted) return false;
        try {
            const [left, right] = await Promise.all([first, second].map(
                entry => entry.getData(new zip.Uint8ArrayWriter(), {checkSignature: true})));
            return left.length === right.length && left.every((value, index) => value === right[index]);
        } catch {
            return false;
        }
    }

    static navigationByPath(doc, tag, attribute) {
        const paths = new Map();
        for (const node of doc?.getElementsByTagName(tag) ?? []) {
            const path = node.getAttribute(attribute)?.split("#")[0];
            if (path !== undefined) paths.set(path, node);
        }
        return paths;
    }

    static async read(reader) {
        const files = new Map((await reader.getEntries()).filter(e => !e.directory).map(e => [e.filename, e]));
        const readXml = async name => {
            const text = await files.get("OEBPS/" + name).getData(new zip.TextWriter());
            const doc = new DOMParser().parseFromString(text, "application/xml");
            if (doc.querySelector("parsererror")) {
                throw new Error("Cannot read " + name + " in the EPUB.");
            }
            return doc;
        };
        const opf = await readXml("content.opf");
        const ncx = await readXml("toc.ncx");
        const nav = files.has("OEBPS/toc.xhtml") ? await readXml("toc.xhtml") : null;
        const manifest = opf.querySelector("manifest");
        const metadata = opf.querySelector("metadata");
        const spine = opf.querySelector("spine");
        const items = new Map([...manifest.children].map(item => [item.id, item]));
        const sources = new Map([...metadata.children].filter(node => node.id).map(node => [node.id, node]));
        const points = this.navigationByPath(ncx, "content", "src");
        const links = this.navigationByPath(nav, "a", "href");
        const chapters = new Map();
        const chapterOrder = [];
        let lastUrl;
        for (const ref of spine.querySelectorAll("itemref")) {
            const id = ref.getAttribute("idref");
            if (!/^xhtml\d+$/.test(id)) continue;
            const url = sources.get("id." + id)?.textContent;
            const item = items.get(id);
            if (!item) continue;
            const section = {item, ref, href: item.getAttribute("href")};
            if (section.href === "Text/0000_Information.xhtml") continue;
            chapterOrder.push([url, [section]]);
            if (!url) continue;
            // Older append-only updates can leave several copies of one chapter.
            // Keep each location and track the actual end of the spine separately.
            const sections = chapters.get(url) ?? [];
            sections.push(section);
            chapters.set(url, sections);
            lastUrl = url;
        }
        return {files, opf, ncx, nav, manifest, metadata, spine, items, sources, points, links, chapters, chapterOrder, lastUrl};
    }

    static async merge(original, partial, selection = null) {
        const started = performance.now();
        const readers = [original, partial].map(blob => new zip.ZipReader(new zip.BlobReader(blob), {useWebWorkers: false}));
        try {
            const [book, incoming] = await Promise.all(readers.map(reader => this.read(reader)));
            const result = await this.combine(book, incoming, selection);
            console.debug("WebToEpub library merge completed in", Math.round(performance.now() - started), "ms");
            return result;
        } finally {
            await Promise.all(readers.map(reader => reader.close()));
        }
    }

    static async combine(book, incoming, selection) {
        const {opf, ncx, nav, files} = book;
        const {urls, chapters} = selection ?? {chapters: []};
        const images = new Map();
        const nextIndex = directory => {
            let index = 0;
            for (const name of files.keys()) {
                if (!name.startsWith(directory)) continue;
                const number = name.slice(directory.length, directory.length + 4);
                if (/^\d{4}$/.test(number)) index = Math.max(index, Number(number) + 1);
            }
            return index;
        };
        let textIndex = nextIndex("OEBPS/Text/");
        let imageIndex = nextIndex("OEBPS/Images/");
        const importItem = (item, prefix, index) => {
            if (!Number.isInteger(index) || index > 9999) throw new Error("Unsupported EPUB item number.");
            const number = util.zeroPad(index);
            const copy = opf.importNode(item, true);
            copy.id = prefix + number;
            copy.setAttribute("href", item.getAttribute("href").replace(/\/\d{4}/, "/" + number));
            book.manifest.append(copy);
            const source = incoming.sources.get("id." + item.id);
            if (source) {
                const clone = opf.importNode(source, true);
                clone.id = "id." + copy.id;
                book.metadata.append(clone);
            }
            return copy;
        };
        for (const item of incoming.items.values()) {
            const href = item.getAttribute("href");
            if (href?.startsWith("Images/")) images.set(href, item);
        }

        // Use the next saved chapter as an insertion anchor for gaps.
        const before = new Map();
        let anchor = null;
        for (const {sourceUrl} of [...chapters].reverse()) {
            if (book.chapters.has(sourceUrl)) anchor = book.chapters.get(sourceUrl)[0];
            else before.set(sourceUrl, anchor);
        }
        const paths = new Map();
        let added = 0;
        let lastUrl = book.lastUrl;
        const groups = selection ? [...urls].map(url => [url, incoming.chapters.get(url)]) : incoming.chapterOrder;
        for (const [url, sections] of groups) {
            if (!sections) throw new Error("Missing selected chapter in updated EPUB: " + url);
            const targets = selection && book.chapters.get(url);
            if (targets) {
                // Match multipart chapters in spine order. A single freshly fetched
                // chapter can refresh every saved copy without adding a spine entry.
                if (sections.length !== 1 && sections.length !== targets.length) {
                    throw new Error("Cannot match the updated chapter sections for " + url);
                }
                targets.forEach((target, index) => {
                    const fresh = sections.length === 1 ? sections[0] : sections[index];
                    if (nav && fresh.item.getAttribute("properties")?.includes("svg")) {
                        target.item.setAttribute("properties", "svg");
                    } else if (nav && target.item.getAttribute("properties") === "svg") {
                        target.item.removeAttribute("properties");
                    }
                    if (!paths.has(fresh.href)) paths.set(fresh.href, []);
                    paths.get(fresh.href).push(target.href);
                    this.updateNavigation(book, incoming, fresh.href, target.href, null, false);
                });
                continue;
            }
            const next = selection && before.get(url);
            for (const fresh of sections) {
                const item = importItem(fresh.item, "xhtml", textIndex++);
                // The Library also reads the manifest in document order.
                if (next) next.item.before(item);
                const ref = opf.importNode(fresh.ref, true);
                ref.setAttribute("idref", item.id);
                book.spine.insertBefore(ref, next?.ref ?? null);
                const href = item.getAttribute("href");
                paths.set(fresh.href, [href]);
                this.updateNavigation(book, incoming, fresh.href, href, next?.href, true);
            }
            if (!next) lastUrl = url;
            added++;
        }

        const writer = new zip.ZipWriter(new zip.BlobWriter("application/epub+zip"), {
            useWebWorkers: false, extendedTimestamp: false
        });
        await this.writeMimetype(writer);
        const updatedPaths = new Set([...paths.values()].flat());
        for (const [name, entry] of files) {
            if (name === "mimetype" || ["OEBPS/content.opf", "OEBPS/toc.ncx", "OEBPS/toc.xhtml"].includes(name) ||
                updatedPaths.has(name.slice(6))) continue;
            await this.copyEntry(writer, name, entry);
        }

        const candidates = new Map();
        for (const item of book.items.values()) {
            const href = item.getAttribute("href");
            const entry = href?.startsWith("Images/") && files.get("OEBPS/" + href);
            if (!entry) continue;
            const key = this.imageKey(item, book.sources.get("id." + item.id), entry);
            if (!candidates.has(key)) candidates.set(key, []);
            candidates.get(key).push(href);
        }
        const imagePaths = new Map();
        const linksPattern = /((?:href|src)=["'])(?:\.\.\/)?(Images\/[^"'#]+|Text\/[^"'#]+|[^"'/]+\.xhtml)(?=["'#])/g;
        for (const [src, destinations] of paths) {
            const text = await incoming.files.get("OEBPS/" + src).getData(new zip.TextWriter());
            for (const [, , href] of text.matchAll(linksPattern)) {
                if (!images.has(href) || imagePaths.has(href)) continue;
                const entry = incoming.files.get("OEBPS/" + href);
                if (!entry) throw new Error("Missing EPUB image: " + href);
                const item = images.get(href);
                const key = this.imageKey(item, incoming.sources.get("id." + item.id), entry);
                for (const candidate of candidates.get(key) ?? []) {
                    if (await this.sameImage(entry, files.get("OEBPS/" + candidate))) {
                        imagePaths.set(href, candidate);
                        break;
                    }
                }
                if (!imagePaths.has(href)) {
                    const copy = importItem(item, "image", imageIndex++);
                    const path = copy.getAttribute("href");
                    imagePaths.set(href, path);
                    files.set("OEBPS/" + path, entry);
                    await this.copyEntry(writer, "OEBPS/" + path, entry);
                    if (!candidates.has(key)) candidates.set(key, []);
                    candidates.get(key).push(path);
                }
            }
            const updated = text.replace(linksPattern, (match, attr, href) => {
                if (imagePaths.has(href)) return attr + "../" + imagePaths.get(href);
                const path = paths.get(href) ?? paths.get("Text/" + href);
                return path ? attr + "../" + path[0] : match;
            });
            for (const dest of destinations) await writer.add("OEBPS/" + dest, new zip.TextReader(updated));
        }
        let order = 0;
        for (const point of ncx.querySelectorAll("navPoint")) {
            point.setAttribute("playOrder", ++order);
        }
        const serializer = new XMLSerializer();
        await writer.add("OEBPS/content.opf", new zip.TextReader(serializer.serializeToString(opf)));
        await writer.add("OEBPS/toc.ncx", new zip.TextReader(serializer.serializeToString(ncx)));
        if (nav) await writer.add("OEBPS/toc.xhtml", new zip.TextReader(serializer.serializeToString(nav)));
        return {blob: await writer.close(), added, lastUrl, chapterUrls: Library.LibUrlsFromOpf(opf)};
    }

    static updateNavigation(book, incoming, src, dest, next, insert) {
        const fresh = incoming.points.get(src)?.parentElement;
        const title = fresh?.querySelector("navLabel text")?.textContent;
        if (title === undefined) throw new Error("Missing chapter title for " + src);
        const {ncx, nav} = book;
        if (!insert) {
            const label = book.points.get(dest)?.parentElement?.querySelector("navLabel text");
            if (label) label.textContent = title;
            const link = book.links.get(dest);
            if (link) link.textContent = title;
            return;
        }
        const point = ncx.importNode(fresh, true);
        for (const child of point.querySelectorAll("navPoint")) child.remove();
        point.id = "updated-" + dest.slice(5, 9);
        point.querySelector("content").setAttribute("src", dest);
        const following = book.points.get(next)?.parentElement;
        if (following) following.before(point);
        else ncx.querySelector("navMap").append(point);
        if (nav) {
            const ns = nav.documentElement.namespaceURI;
            const li = nav.createElementNS(ns, "li");
            const link = nav.createElementNS(ns, "a");
            link.setAttribute("href", dest);
            link.textContent = title;
            li.append(link);
            const after = book.links.get(next);
            if (after) after.parentElement.before(li);
            else nav.querySelector("nav ol").append(li);
        }
    }
}
