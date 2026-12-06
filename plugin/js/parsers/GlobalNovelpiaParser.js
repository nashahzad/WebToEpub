"use strict";

parserFactory.register("global.novelpia.com", () => new GlobalNovelpiaParser());

class GlobalNovelpiaParser extends Parser {
    constructor() {
        super();
        this.minimumThrottle = 3000;
    }

    async getChapterUrls(dom) {
        const rows = 9999;
        const sort = "ASC";
        const regex = /\/novel\/(\d+)/;
        const novelIdMatch = dom.baseURI.match(regex);
        if (!novelIdMatch) {
            throw new Error("GlobalNovelpiaParser: could not extract novel id from URL: " + dom.baseURI);
        }
        const novelId = novelIdMatch[1];
        const apiUrl = `https://api-global.novelpia.com/v1/novel/episode/cursor-list?novel_no=${novelId}&rows=${rows}&sort=${sort}`;
        console.log("GlobalNovelpiaParser.getChapterUrls", { novelId, apiUrl });
        try {
            const response = (await HttpClient.fetchJson(apiUrl)).json;
            const data = response.result.list;
            return data.map(chapter => {
                return {
                    sourceUrl: `https://global.novelpia.com/viewer/${chapter.episode_no}`,
                    title: chapter.epi_num + " - " + chapter.epi_title
                };
            });
        } catch (error) {
            console.error("GlobalNovelpiaParser.getChapterUrls error", error);
            ErrorLog.showErrorMessage(error);
        }
    }

    findContent(dom) {
        return Parser.findConstructedContent(dom);
    }

    extractTitleImpl(dom) {
        return dom.querySelector(".nv-tit");
    }

    extractAuthor(dom) {
        let authorLabel = dom.querySelector(".info-author");
        return authorLabel?.textContent ?? super.extractAuthor(dom);
    }

    extractLanguage(dom) {
        return dom.querySelector("html").getAttribute("lang");
    }

    extractSubject(dom) {
        let tags = [...dom.querySelectorAll(".nv-tag")];
        return tags.map(e => e.textContent.trim()).join(", ");
    }

    extractDescription(dom) {
        return dom.querySelector(".synopsis-text").textContent.trim();
    }

    findChapterTitle(dom) {
        return dom.querySelector(".in-ch-txt");
    }

    findCoverImageUrl(dom) {
        return util.getFirstImgSrc(dom, ".cover-box");
    }

    async fetchChapter(url) {
        console.log("GlobalNovelpiaParser.fetchChapter start", url);
        let dom = (await HttpClient.fetchHtml(url)).responseXML;
        console.log("GlobalNovelpiaParser.fetchChapter fetched DOM", url, dom.documentElement.nodeName);
        let chapNumber = dom.querySelector("span.in-chapter-number")?.textContent;
        let chapTitle = dom.querySelector("span.in-chapter-title")?.textContent;
        console.log("GlobalNovelpiaParser.fetchChapter chapter metadata", { chapNumber, chapTitle });
        let token = this.findChapterContentToken(dom);
        let contentUrl = `https://api-global.novelpia.com/v1/novel/episode/content?_t=${token}`;
        console.log("GlobalNovelpiaParser.fetchChapter content URL", contentUrl);
        let contentJson = (await HttpClient.fetchJson(contentUrl)).json;
        console.log("GlobalNovelpiaParser.fetchChapter content JSON received", contentJson?.result?.data ? true : false);
        let signedKey = GlobalNovelpiaParser.findSignedKey(dom);
        return this.jsonToHtml(url, contentJson.result.data, chapNumber + " - " + chapTitle, signedKey);
    }

    // Images on pv-gn.novelpia.com are CloudFront-signed. The viewer page's
    // __NUXT_DATA__ (devalue format: object values are indexes into the array)
    // carries the signature, which the site JS copies into cookies.
    static findSignedKey(dom) {
        try {
            let data = JSON.parse(dom.querySelector("script#__NUXT_DATA__")?.textContent);
            let holder = data.find(item => item?.["CloudFront-Policy"] !== undefined);
            let key = {
                Policy: data[holder["CloudFront-Policy"]],
                Signature: data[holder["CloudFront-Signature"]],
                "Key-Pair-Id": data[holder["CloudFront-Key-Pair-Id"]]
            };
            return Object.values(key).every(v => typeof v === "string" && v !== "") ? key : null;
        } catch {
            return null;
        }
    }

    static signImageUrls(html, signedKey) {
        if (!signedKey) {
            return html;
        }
        let query = Object.entries(signedKey)
            .map(([name, value]) => name + "=" + encodeURIComponent(value))
            .join("&amp;");
        return html.replace(/(?:https:)?\/\/pv-gn\.novelpia\.com\/[^\s"'<>?]+/g,
            imageUrl => (imageUrl.startsWith("//") ? "https:" : "") + imageUrl + "?" + query);
    }

    findChapterContentToken(dom) {
        let regex = new RegExp("eyJhb[^\"]*");
        let scriptHtml = dom.querySelector("script#__NUXT_DATA__")?.outerHTML;
        if (!scriptHtml) {
            let matchingScript = [...dom.querySelectorAll("script")].find(script => regex.test(script.outerHTML));
            scriptHtml = matchingScript?.outerHTML;
        }
        let tokenMatch = scriptHtml?.match(regex);
        let chapToken = tokenMatch?.[0];
        if (!chapToken) {
            console.error("GlobalNovelpiaParser.findChapterContentToken failed", { scriptHtml });
            throw new Error("GlobalNovelpiaParser: could not find chapter content token");
        }
        console.log("GlobalNovelpiaParser.findChapterContentToken token", chapToken.substring(0, 32) + "...");
        return chapToken;
    }

    jsonToHtml(pageUrl, data, title, signedKey) {
        let newDoc = Parser.makeEmptyDocForContent(pageUrl);
        let header = newDoc.dom.createElement("h1");
        header.textContent = title;
        newDoc.content.appendChild(header);
        let fragments = Object.keys(data)
            .filter(k => k.startsWith("epi_content"))
            .map(k => data[k]);
        let html = GlobalNovelpiaParser.signImageUrls(fragments.join(""), signedKey);
        let content = util.sanitize("<div>" + html + "</div>");
        util.moveChildElements(content.body, newDoc.content);
        return newDoc.dom;
    }

    removeUnwantedElementsFromContentElement(element) {
        util.removeChildElementsMatchingSelector(element, ".next-epi-btn");
        super.removeUnwantedElementsFromContentElement(element);
    }

    getInformationEpubItemChildNodes(dom) {
        return [...dom.querySelectorAll(".nv-synopsis")];
    }

    cleanInformationNode(node) {
        // Only remove children if node is an Element (supports querySelectorAll)
        if (node && typeof node.querySelectorAll === 'function') {
            util.removeChildElementsMatchingSelector(node, "button");
        }
        return node;
    }
}
