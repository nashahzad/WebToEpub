"use strict";

// Merge a partial WebToEpub export by source URL. Keep existing archive paths
// and spine IDs stable, including those of chapters being refreshed.
class LibraryChapterMerge { // eslint-disable-line no-unused-vars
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
        const chapters = new Map();
        let lastUrl;
        for (const ref of opf.querySelectorAll("spine itemref")) {
            const id = ref.getAttribute("idref");
            if (!/^xhtml\d+$/.test(id)) continue;
            const url = opf.getElementById("id." + id)?.textContent;
            const item = opf.getElementById(id);
            if (!url || !item) continue;
            // Older append-only updates can leave several copies of one chapter.
            // Keep each location and track the actual end of the spine separately.
            const sections = chapters.get(url) ?? [];
            sections.push({item, ref, href: item.getAttribute("href")});
            chapters.set(url, sections);
            lastUrl = url;
        }
        return {files, opf, ncx, nav, chapters, lastUrl};
    }

    static async merge(original, partial, selection) {
        const readers = [original, partial].map(blob => new zip.ZipReader(new zip.BlobReader(blob), {useWebWorkers: false}));
        try {
            const [book, incoming] = await Promise.all(readers.map(reader => this.read(reader)));
            return await this.combine(book, incoming, selection);
        } finally {
            await Promise.all(readers.map(reader => reader.close()));
        }
    }

    static async combine(book, incoming, {urls, chapters}) {
        const {opf, ncx, nav, files} = book;
        const changes = new Map();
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
            opf.querySelector("manifest").append(copy);
            const source = incoming.opf.getElementById("id." + item.id);
            if (source) {
                const clone = opf.importNode(source, true);
                clone.id = "id." + copy.id;
                opf.querySelector("metadata").append(clone);
            }
            return copy;
        };
        for (const item of incoming.opf.querySelectorAll("manifest item")) {
            const href = item.getAttribute("href");
            if (href.startsWith("Images/")) images.set(href, item);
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
        for (const url of urls) {
            const sections = incoming.chapters.get(url);
            if (!sections) throw new Error("Missing selected chapter in updated EPUB: " + url);
            const targets = book.chapters.get(url);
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
            const next = before.get(url);
            for (const fresh of sections) {
                const item = importItem(fresh.item, "xhtml", textIndex++);
                // The Library also reads the manifest in document order.
                if (next) next.item.before(item);
                const ref = opf.importNode(fresh.ref, true);
                ref.setAttribute("idref", item.id);
                opf.querySelector("spine").insertBefore(ref, next?.ref ?? null);
                const href = item.getAttribute("href");
                paths.set(fresh.href, [href]);
                this.updateNavigation(book, incoming, fresh.href, href, next?.href, true);
            }
            if (!next) lastUrl = url;
            added++;
        }

        const imagePaths = new Map();
        for (const [src, destinations] of paths) {
            const text = await incoming.files.get("OEBPS/" + src).getData(new zip.TextWriter());
            const updated = text.replace(/((?:href|src)=["'])(?:\.\.\/)?(Images\/[^"'#]+|Text\/[^"'#]+|[^"'/]+\.xhtml)(?=["'#])/g,
                (match, attr, href) => {
                    if (images.has(href)) {
                        if (!imagePaths.has(href)) {
                            const copy = importItem(images.get(href), "image", imageIndex++);
                            const path = copy.getAttribute("href");
                            imagePaths.set(href, path);
                            files.set("OEBPS/" + path, incoming.files.get("OEBPS/" + href));
                        }
                        return attr + "../" + imagePaths.get(href);
                    }
                    const path = paths.get(href) ?? paths.get("Text/" + href);
                    return path ? attr + "../" + path[0] : match;
                });
            for (const dest of destinations) changes.set("OEBPS/" + dest, updated);
        }
        let order = 0;
        for (const point of ncx.querySelectorAll("navPoint")) {
            point.setAttribute("playOrder", ++order);
        }
        const serializer = new XMLSerializer();
        changes.set("OEBPS/content.opf", serializer.serializeToString(opf));
        changes.set("OEBPS/toc.ncx", serializer.serializeToString(ncx));
        if (nav) changes.set("OEBPS/toc.xhtml", serializer.serializeToString(nav));
        const writer = new zip.ZipWriter(new zip.BlobWriter("application/epub+zip"), {useWebWorkers: false});
        await writer.add("mimetype", new zip.TextReader("application/epub+zip"), {level: 0});
        for (const [name, entry] of files) {
            if (name === "mimetype" || changes.has(name)) continue;
            const data = await entry.getData(new zip.BlobWriter());
            await writer.add(name, new zip.BlobReader(data), util.isPrecompressedImageFileName(name) ? {level: 0} : {});
        }
        for (const [name, text] of changes) {
            await writer.add(name, new zip.TextReader(text));
        }
        return {blob: await writer.close(), added, lastUrl};
    }

    static updateNavigation(book, incoming, src, dest, next, insert) {
        const find = (doc, tag, attr, path) => [...doc.getElementsByTagName(tag)]
            .filter(node => node.getAttribute(attr)?.split("#")[0] === path).pop();
        const pointFor = (doc, path) => find(doc, "content", "src", path)?.parentElement;
        const fresh = pointFor(incoming.ncx, src);
        const title = fresh?.querySelector("navLabel text")?.textContent;
        if (!title) throw new Error("Missing chapter title for " + src);
        const {ncx, nav} = book;
        if (!insert) {
            const label = pointFor(ncx, dest)?.querySelector("navLabel text");
            if (label) label.textContent = title;
            const link = nav && find(nav, "a", "href", dest);
            if (link) link.textContent = title;
            return;
        }
        const point = ncx.importNode(fresh, true);
        for (const child of point.querySelectorAll("navPoint")) child.remove();
        point.id = "updated-" + dest.slice(5, 9);
        point.querySelector("content").setAttribute("src", dest);
        const following = next && pointFor(ncx, next);
        if (following) following.before(point);
        else ncx.querySelector("navMap").append(point);
        if (nav) {
            const ns = nav.documentElement.namespaceURI;
            const li = nav.createElementNS(ns, "li");
            const link = nav.createElementNS(ns, "a");
            link.setAttribute("href", dest);
            link.textContent = title;
            li.append(link);
            const after = next && find(nav, "a", "href", next);
            if (after) after.parentElement.before(li);
            else nav.querySelector("nav ol").append(li);
        }
    }
}
