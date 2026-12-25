/*
    Fetches the image files
*/

"use strict";

/** class that handles image tags 
 * urlIndex - track URLs associated with an ImageInfo
 * bitmapIndex - hashes of the image bitmaps, to allow us to eliminate duplicate images
 * imagesToFetch - images that need to be fetched from internet
 * imagesToPack - images to pack into epub
*/
class ImageCollector {
    constructor() {
        this.reset();
        this.userPreferences = null;
    }

    // An "image collector" with no images
    // used by parsers for source with no images.
    static StubCollector() {
        return {
            coverImageInfo: null,
            imagesToPackInEpub: function() { return []; }
        };
    }

    reset() {
        this.imageInfoList = [];
        this.urlIndex = new Map();
        this.urlsByImageIndex = new Map();
        this.bitmapIndex = new Map();
        this.directImageRequests = new Map();
        this.compressedImages = { entries: new Map(), bytes: 0 };
        this.imagesToFetch = [];
        this.imagesToPack = [];
        this.coverImageInfo = null;
    }

    copyState(otherImageCollector) {
        this.imageInfoList = otherImageCollector.imageInfoList;
        this.urlIndex = otherImageCollector.urlIndex;
        this.urlsByImageIndex = otherImageCollector.urlsByImageIndex;
        this.bitmapIndex = otherImageCollector.bitmapIndex;
        this.directImageRequests = otherImageCollector.directImageRequests;
        this.compressedImages = otherImageCollector.compressedImages;
        this.imagesToFetch = otherImageCollector.imagesToFetch;
        this.imagesToPack = otherImageCollector.imagesToPack;
        this.coverImageInfo = otherImageCollector.coverImageInfo;
        this.userPreferences = otherImageCollector.userPreferences;
    }

    addImageInfo(wrappingUrl, sourceUrl, dataOrigFileUrl, fetchFirst) {
        let imageInfo = null;
        let index = this.urlIndex.get(sourceUrl);
        if (index === undefined) {
            index = this.urlIndex.get(wrappingUrl);
        }
        if (index === undefined) {
            index = this.urlIndex.get(dataOrigFileUrl);
        }
        if (index !== undefined) {
            imageInfo = this.imageInfoList[index];
        } else {
            index = this.imageInfoList.length;
            imageInfo = new ImageInfo(wrappingUrl, index, sourceUrl, dataOrigFileUrl);
            this.imageInfoList.push(imageInfo);
            if (fetchFirst) {
                this.imagesToFetch = [imageInfo].concat(this.imagesToFetch);
            } else {
                this.imagesToFetch.push(imageInfo);
            }
        }           
        this.indexImageUrl(wrappingUrl, index);
        this.indexImageUrl(sourceUrl, index);
        if (dataOrigFileUrl != null) {
            this.indexImageUrl(dataOrigFileUrl, index);
        }
        return imageInfo;
    }

    setCoverImageUrl(url) {
        // Note, this can be called in two cases.
        // 1. Baka-Tsuki, where images have already been loaded, so image may already be present
        // 2. Other Parsers, so image is not present.
        if (!util.isNullOrEmpty(url)) {
            let info = this.imageInfoByUrl(url);
            if (info === null) {
                info = this.addImageInfo(url, url, null, true);
            }
            info.isCover = true;
            this.coverImageInfo = info;
        }
    }

    imageInfoByUrl(url) {
        let index = this.urlIndex.get(url);
        return (index === undefined) ? null : this.imageInfoList[index];
    }

    indexImageUrl(url, index) {
        let previous = this.urlIndex.get(url);
        if (previous !== index) {
            this.urlsByImageIndex.get(previous)?.delete(url);
            this.urlIndex.set(url, index);
        }
        if (!this.urlsByImageIndex.has(index)) {
            this.urlsByImageIndex.set(index, new Set());
        }
        this.urlsByImageIndex.get(index).add(url);
    }

    onUserPreferencesUpdate(userPreferences) {
        this.userPreferences = userPreferences;
    }

    numberOfImagesToFetch() {
        return this.imagesToFetch.length;
    }

    async fetchImages(progressIndicator, parentPageUrl) {
        for (let imageInfo of this.imagesToFetch) {
            if (!imageInfo.queuedForFetch) {
                imageInfo.queuedForFetch = true;
                await this.fetchImage(imageInfo, progressIndicator, parentPageUrl);
            }
        }
        this.imagesToFetch = [];
    }

    /**
    * @private
    */
    addToPackList(imageInfo, hash = ImageCollector.calculateHash(imageInfo.arraybuffer)) {
        let matches = this.bitmapIndex.get(hash) ?? [];
        let existing = this.findPackedImage(imageInfo, matches);
        if (existing != null) {
            return this.reuseImage(imageInfo, existing);
        }
        matches.push(imageInfo);
        this.bitmapIndex.set(hash, matches);
        this.imagesToPack.push(imageInfo);
        return imageInfo;
    }

    findPackedImage(imageInfo, matches = []) {
        return matches.find(other => other.mediaType === imageInfo.mediaType &&
            ImageCollector.equalImageBytes(other.arraybuffer, imageInfo.arraybuffer));
    }

    reuseImage(imageInfo, existing) {
        if (imageInfo !== existing) {
            // Pawchive's custom fetch can set these two aliases directly.
            for (let url of [this.initialUrlToTry(imageInfo), imageInfo.sourceUrl]) {
                if (this.urlIndex.get(url) === imageInfo.index) {
                    this.indexImageUrl(url, imageInfo.index);
                }
            }
            let aliases = this.urlsByImageIndex.get(imageInfo.index) ?? [];
            for (let url of aliases) {
                if (this.urlIndex.get(url) === imageInfo.index) {
                    this.indexImageUrl(url, existing.index);
                }
            }
            this.urlsByImageIndex.delete(imageInfo.index);
            imageInfo.arraybuffer = existing.arraybuffer;
            imageInfo.width = existing.width;
            imageInfo.height = existing.height;
            imageInfo.mediaType = existing.mediaType;
            if (this.coverImageInfo === imageInfo) {
                existing.isCover = true;
                this.coverImageInfo = existing;
            }
        }
        return existing;
    }

    static equalImageBytes(left, right) {
        if (left === right) {
            return true;
        }
        if (left.byteLength !== right.byteLength) {
            return false;
        }
        let leftBytes = new Uint8Array(left);
        let rightBytes = new Uint8Array(right);
        for (let i = 0; i < leftBytes.length; ++i) {
            if (leftBytes[i] !== rightBytes[i]) {
                return false;
            }
        }
        return true;
    }

    /**
    * @private
    */
    static calculateHash(arraybuffer) {
        let hash = 0;
        let byteArray = new Uint8Array(arraybuffer);
        if (byteArray.length !== 0) {
            for (let i = 0; i < byteArray.length; ++i) {
                hash = ((hash << 5) - hash) + byteArray[i];
                hash |= 0;
            }
        }
        return ImageCollector.toHex(byteArray.length) + ImageCollector.toHex(hash);
    }

    
    /** Convert integer to 8 character Hex value
    * @private
    */
    static toHex(i) {
        let s = "00000000" + i.toString(16);
        return s.substring(s.length - 8);
    }

    /*
    *  Hook point for Baka-Tsuki to select image to fetch
    */
    selectImageUrlFromHtmlImagesPage(html) {  // eslint-disable-line no-unused-vars
        return null;
    }


    // get URL of page that holds all copies of this image
    extractWrappingUrl(element) {
        if (element.tagName.toLowerCase() === "img") {
            return element.src;
        }
        return (element.tagName.toLowerCase() === "a") ? element.href : element.getElementsByTagName("a")[0].href;
    }

    makeImageTagReplacer(element) {
        let wrappingElement = this.findImageWrappingElement(element);
        let wrappingUrl = this.extractWrappingUrl(wrappingElement);
        return new ImageTagReplacer(wrappingElement, wrappingUrl, this.userPreferences);
    }

    findImageWrappingElement(element) {
        // find "highest" element that is wrapping an image element
        let link = this.findWrappingLink(element);
        if (link === null || ImageCollector.isProfileLink(link)) {
            // Keep support and social links clickable, but index the image by its own URL.
            return element;
        }
        let parent = link;
        while (parent != null) {
            if (this.isImageWrapperElement(parent)) {
                return parent;
            }
            parent = parent.parentElement;
        }

        // assume all images are wrapped in at least a href
        return link;
    }

    static isProfileLink(link) {
        const host = link.hostname?.toLowerCase().replace(/\.$/, "");
        if (!host || /\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(link.pathname)) {
            return false;
        }
        // Match site frontends only. Media subdomains can serve extensionless images.
        return /^(?:(?:www|m|mobile)\.)?(?:ko-fi\.com|patreon\.com|buymeacoffee\.com|paypal\.me|twitter\.com|x\.com|facebook\.com|instagram\.com|discord\.gg|discord\.com|t\.me|youtube\.com|youtu\.be)$/.test(host);
    }

    findWrappingLink(element) {
        let link = element.parentElement;
        while (link !== null) {
            if (link.tagName.toLowerCase() === "a") {
                return link;
            }
            link = link.parentElement;
        }
        return link;
    }

    isImageWrapperElement(element) {
        return ((element.tagName.toLowerCase() === "div") &&
            ((element.className === "thumb tright") || (element.className === "floatright") ||
            (element.className === "thumb") || (element.className === "floatleft")));
    }

    findImagesUsedInDocument(content) {
        for (let imageElement of content.querySelectorAll("img")) {
            this.fixLazyLoadImageSource(imageElement);
            let src = this.findHighestResImage(imageElement);
            let wrappingElement = this.findImageWrappingElement(imageElement);
            let wrappingUrl = this.extractWrappingUrl(wrappingElement);
            let existing = this.imageInfoByUrl(wrappingUrl);
            if (existing == null) {
                let dataOrigFileUrl = this.findDataOrigFileUrl(imageElement, wrappingUrl);
                this.addImageInfo(wrappingUrl, src, dataOrigFileUrl, false);
            } else {
                existing.isOutsideGallery = true;
            }
        }
    }

    findHighestResImage(img) {
        let srcset = img.getAttribute("srcset");
        if (srcset != null) {
            let src = this.findHighestResInSrcset(srcset);
            if (src != null) {
                img.src = src;
            }
        }
        return img.src;
    }

    findHighestResInSrcset(srcset) {
        let max = -1;
        let url = null;
        let pairs = srcset.split(",")
            .map(o => o.trim().split(" "))
            .filter(o => (o.length == 2) && o[0].startsWith("http"));
        for (let pair of pairs) {
            let size = parseInt(pair[1]);
            if (max < size) {
                max = size;
                url = pair[0];
            }
        }
        return url;
    }

    fixLazyLoadImageSource(img) {
        for (let attrib of ["data-lazy-srcset", "data-srcset"]) {
            let lazySrcset = img.getAttribute(attrib);
            if (lazySrcset != null) {
                img.setAttribute("srcset", lazySrcset);
                break;
            }
        }

        for (let attrib of ["data-lazy-src", "data-src"]) {
            let lazySrc = img.getAttribute(attrib);
            if (lazySrc != null) {
                img.src = lazySrc;
                break;
            }
        }
        return img.src;
    }

    findDataOrigFileUrl(imageElement, wrappingUrl) {
        let dataOrigFile = imageElement.getAttribute("data-orig-file");
        if ((dataOrigFile != null) && (dataOrigFile != imageElement.src)
            && (dataOrigFile != wrappingUrl)) {
            let baseUrl = imageElement.ownerDocument.baseURI;
            return util.resolveRelativeUrl(baseUrl, dataOrigFile);
        }
        return null;
    }
    
    /**  Update image tags, point to image file in epub
    * @param {element} element containing <img> tags to update
    */
    replaceImageTags(element) {
        let converters = [];
        for (let currentNode of element.querySelectorAll("img")) {
            converters.push(this.makeImageTagReplacer(currentNode));
        }
        converters.forEach(c => c.replaceTag(this.imageInfoByUrl(c.wrappingUrl)));
    }

    getImageDimensions(imageInfo) {
        return new Promise((resolve, reject) => { // eslint-disable-line no-unused-vars
            let img = new Image();
            let options = {type: imageInfo.mediaType};
            let blob = new Blob([new Uint8Array(imageInfo.arraybuffer)], options);
            let dataUrl = URL.createObjectURL(blob);
            img.onload = function() {
                imageInfo.height = img.height;
                imageInfo.width = img.width;
                URL.revokeObjectURL(dataUrl);
                resolve(img);
            };
            img.onerror = function() {
                // If the image gives an error then set a general height and width
                imageInfo.height = 1200;
                imageInfo.width = 1600;
                URL.revokeObjectURL(dataUrl);
                reject(img);
            };
            // start downloading image after event handlers are set
            img.src = dataUrl;
        });
    }

    isAnimatedImage(imageInfo) {
        const animatedTypes = ["image/gif", "image/png", "image/webp"];

        if (animatedTypes.includes(imageInfo.mediaType))
        {
            const maxScanBytes = 65536; 
            const buffer = imageInfo.arraybuffer;
            const scanLimit = Math.min(buffer.byteLength, maxScanBytes);
            const view = new DataView(buffer, 0, scanLimit);
            const limit = Math.max(0, view.byteLength - 4);

            try {
                for (let i = 0; i < limit; i++) {
                    const current32 = view.getUint32(i, false);

                    if ((imageInfo.mediaType == "image/webp" && (current32 === 0x414E494D || current32 === 0x414E4D46))
                        || (imageInfo.mediaType == "image/png" && current32 === 0x6163544C)
                        || (imageInfo.mediaType == "image/gif" && (current32 >>> 8) === 0x21F904)
                    ) return true;
                }
            }
            catch (e) {
                console.error("Binary animation detection exception:", e);
            }
        }
        return false;
    }

    skipAnimated(imageInfo) {
        if (this.userPreferences.compressImagesAnimated.value) return false;
        return this.isAnimatedImage(imageInfo);
    }

    runCompression(imageInfo, img) {
        return new Promise((resolve, reject) => {
            if (this.userPreferences.compressImages.value && !this.skipAnimated(imageInfo)) 
            {
                let outputType = "image/jpeg";
                switch (this.userPreferences.compressImagesType.value) {
                    case "auto":
                        outputType = util.detectMimeType(imageInfo.getBase64(25));
                        break;
                    case "webp":
                        outputType = "image/webp";
                        break;
                    case "png":
                        outputType = "image/png";
                        break;
                    case "jpg":
                    default:
                        outputType = "image/jpeg";
                        break;
                }

                if (imageInfo.isCover && this.userPreferences.compressImagesJpgCover.value)
                {
                    outputType = "image/jpeg";
                }
                let c = document.createElement("canvas");
                let ctx = c.getContext("2d");
                let maxResolution = this.userPreferences.compressImagesMaxResolution.value;            
                if (imageInfo.height > maxResolution || imageInfo.width > maxResolution)
                {
                    if (imageInfo.height > imageInfo.width)
                    {
                        c.height = maxResolution;
                        c.width = Math.max(1, Math.round((imageInfo.width * 1.0) / ((imageInfo.height * 1.0)/maxResolution)));
                    }
                    else
                    {
                        c.width = maxResolution;
                        c.height = Math.max(1, Math.round((imageInfo.height * 1.0) / ((imageInfo.width * 1.0)/maxResolution)));
                    }
                }
                else
                {
                    c.height = imageInfo.height;
                    c.width = imageInfo.width;
                }
                ctx.drawImage(img, 0, 0, c.width, c.height);
                c.toBlob(async (cBlob) => {
                    try {
                        imageInfo.height = c.height;
                        imageInfo.width = c.width;
                        imageInfo.mediaType = outputType;
                        imageInfo.arraybuffer = await cBlob.arrayBuffer();
                        resolve();
                    } catch (e) {
                        reject();
                    }
                }, outputType, 0.9);
            }
            else
            {
                resolve();
            }
        });
    }

    async fetchImage(imageInfo, progressIndicator, parentPageUrl) {
        try
        {
            let initialUrl = this.initialUrlToTry(imageInfo);
            this.indexImageUrl(initialUrl, imageInfo.index);
            let compressionKey = this.imageCompressionKey(imageInfo);
            let requestKey = JSON.stringify([initialUrl, compressionKey]);
            let cached = this.directImageRequests.get(requestKey);
            if (cached != null) {
                imageInfo.sourceUrl = cached.sourceUrl;
                this.reuseImage(imageInfo, cached.packed);
                progressIndicator();
                return;
            }
            let fetchOptions = {errorHandler: new FetchImageErrorHandler(parentPageUrl) };
            let xhr = await HttpClient.wrapFetch(initialUrl, fetchOptions);
            let directImage = !xhr.isHtml();
            xhr = await this.findImageFileUrl(xhr, imageInfo, imageInfo.dataOrigFileUrl, fetchOptions);
            imageInfo.mediaType = xhr.contentType;
            imageInfo.arraybuffer = xhr.arrayBuffer;
            this.fixupInvalidMediaType(imageInfo);
            let packed = await this.processImage(imageInfo, compressionKey);
            if (directImage) {
                this.directImageRequests.set(requestKey, {packed, sourceUrl: imageInfo.sourceUrl});
            }
            progressIndicator();
        }
        catch (error)
        {
            // ToDo, implement error handler.
            this.imagesToPack.push(imageInfo);
            ErrorLog.log(error);
        }
    }

    imageCompressionKey(imageInfo) {
        let preferences = this.userPreferences;
        if (!preferences.compressImages.value) {
            return "";
        }
        return JSON.stringify([
            preferences.compressImagesAnimated.value,
            preferences.compressImagesType.value,
            preferences.compressImagesMaxResolution.value,
            imageInfo.isCover && preferences.compressImagesJpgCover.value
        ]);
    }

    async processImage(imageInfo, compressionKey) {
        let original = imageInfo.arraybuffer;
        let hash = ImageCollector.calculateHash(original);
        let cacheKey = JSON.stringify([hash, imageInfo.mediaType, compressionKey]);
        let cached = this.compressedImages.entries.get(cacheKey);
        if (cached != null && ImageCollector.equalImageBytes(cached.original, original)) {
            return this.reuseImage(imageInfo, cached.packed);
        }
        if (compressionKey === "") {
            let packed = this.findPackedImage(imageInfo, this.bitmapIndex.get(hash));
            if (packed != null) {
                return this.reuseImage(imageInfo, packed);
            }
        }

        let img = await this.getImageDimensions(imageInfo);
        await this.runCompression(imageInfo, img);
        let packed = this.addToPackList(imageInfo, imageInfo.arraybuffer === original ? hash : undefined);
        if (compressionKey !== "") {
            this.cacheCompressedImage(cacheKey, original, packed);
        }
        return packed;
    }

    cacheCompressedImage(key, original, packed) {
        const maxBytes = 32 * 1024 * 1024;
        const maxEntries = 128;
        if (original.byteLength > maxBytes) {
            return;
        }
        let cache = this.compressedImages;
        cache.bytes -= cache.entries.get(key)?.original.byteLength ?? 0;
        cache.entries.delete(key);
        while (cache.bytes + original.byteLength > maxBytes || cache.entries.size >= maxEntries) {
            let oldest = cache.entries.keys().next().value;
            cache.bytes -= cache.entries.get(oldest).original.byteLength;
            cache.entries.delete(oldest);
        }
        cache.entries.set(key, {original, packed});
        cache.bytes += original.byteLength;
    }

    fixupInvalidMediaType(imageInfo) {
        // Trust the actual bytes over the server's Content-Type. Some CDNs (e.g. Royal
        // Road) return a wrong type (image/png for a JPEG), producing an invalid EPUB
        // image that readers reject. Fall back to the header/extension only when the
        // bytes are an unrecognised format.
        let detected = util.detectMimeType(imageInfo.getBase64(25));
        if (detected != null) {
            imageInfo.mediaType = detected;
            return;
        }
        if (!imageInfo.mediaType?.startsWith("image")) {
            let path = new URL(imageInfo.sourceUrl).pathname;
            let index = path.lastIndexOf(".");
            let format = (index < 0)
                ? "jpeg"
                : path.substring(index + 1);
            imageInfo.mediaType = "image/" + format;
        }
    }

    async findImageFileUrl(xhr, imageInfo, dataOrigFileUrl, fetchOptions) {
        // with Baka-Tsuki, the link wrapping the image will return an HTML
        // page with a set of images.  We need to pick the desired image
        if (xhr.isHtml()) {
            // find URL of wanted image file on html page
            // if we can't find one, just use the original image.
            let temp = this.selectImageUrlFromImagePage(xhr.responseXML);
            if (temp == null) {
                if (dataOrigFileUrl != null) {
                    return await this.findImageFileUrlUsingDataOrigFileUrl(imageInfo, fetchOptions);
                }
                const page = fetchOptions?.errorHandler?.parentPageUrl;
                const warning = UIText.Error.gotHtmlExpectedImageWarning(xhr.responseXML.baseURI);
                temp = ImageCollector.removeSizeParamsFromWordPressQuery(imageInfo.sourceUrl);
                this.indexImageUrl(temp, imageInfo.index);
                const fallback = await HttpClient.wrapFetch(temp, fetchOptions);
                if (fallback.isHtml()) {
                    throw new Error(UIText.Error.imageFetchFailed(temp, page, "Expected an image but received HTML"));
                }
                console.warn(warning, {chapterUrl: page, imageUrl: temp});
                if (!this.libraryDownload && !this.userPreferences?.disableImageResError?.value) {
                    ErrorLog.log(warning);
                }
                return fallback;
            }
            temp = ImageCollector.removeSizeParamsFromWordPressQuery(temp);
            this.indexImageUrl(temp, imageInfo.index);
            return HttpClient.wrapFetch(temp, fetchOptions);
        } else {
            // page wasn't HTML, so assume is actual image
            imageInfo.sourceUrl = xhr.response.url;
            this.indexImageUrl(xhr.response.url, imageInfo.index);
            return xhr;
        }
    }

    async findImageFileUrlUsingDataOrigFileUrl(imageInfo, fetchOptions) {
        let xhr = await HttpClient.wrapFetch(imageInfo.dataOrigFileUrl, fetchOptions);
        return await this.findImageFileUrl(xhr, imageInfo, null, fetchOptions);
    }
    
    imagesToPackInEpub() {
        return this.imagesToPack;
    }

    /*
    *  Hook point to allow picking between high and low res images.
    */
    initialUrlToTry(imageInfo) {
        let urlToTry = imageInfo.sourceUrl;
        if (!util.isNullOrEmpty(imageInfo.wrappingUrl)
            && ImageCollector.isFetchableUrl(imageInfo.wrappingUrl)
            && !ImageCollector.urlHasFragment(imageInfo.wrappingUrl)) {
            urlToTry = imageInfo.wrappingUrl;
        }
        return ImageCollector.removeSizeParamsFromWordPressQuery(urlToTry);
    }

    static urlHasFragment(url) {
        try {
            return !util.isNullOrEmpty(new URL(url).hash);
        } catch (error) {
            return false;
        }
    }

    // links wrapping images can be things like "javascript:void(0)" that
    // aren't actually fetchable URLs
    static isFetchableUrl(url) {
        try {
            return ["http:", "https:"].includes(new URL(url).protocol);
        } catch (error) {
            return false;
        }
    }

    static removeSizeParamsFromWordPressQuery(originalUrl) {
        let url;
        try {
            url = new URL(originalUrl);
        } catch (error) {
            return originalUrl;
        }
        let searchParams = url.searchParams;
        if (ImageCollector.isWordPressHostedFile(url.hostname) &&
            ["w", "h", "resize"].some(name => searchParams.has(name)) &&
            !Array.from(searchParams.keys()).some(name => /sig|token|auth|policy|credential|expires|key|hdnts|hdnea/i.test(name))) {
            ImageCollector.removeSizeParamsFromSearch(searchParams);
            return url.toString();
        } else {
            return originalUrl;
        }
    }

    static isWordPressHostedFile(hostname) {
        return hostname.endsWith("files.wordpress.com") || hostname.endsWith(".wp.com");
    }

    static removeSizeParamsFromSearch(searchParams) {
        searchParams.delete("w");
        searchParams.delete("h");
        searchParams.delete("resize");
    }

    /**
    *  Derived classes will override
    *  Base version tells user there's a problem
    */
    selectImageUrlFromImagePage(dom) {
        // try MediaWiki format
        let div = dom.querySelector("div.fullMedia");
        if (div !== null) {
            let link = div.querySelector("a");
            return (link === null) ? null : link.href;
        }
        return null;
    }

    async preprocessImageTags(content, parentPageUrl) {
        if (this.userPreferences.skipImages.value) {
            util.removeChildElementsMatchingSelector(content, "img, image");
            return content;
        } else {
            return await ImageCollector.replaceHyperlinksToImagesWithImages(content, parentPageUrl);
        }
    }

    static async replaceHyperlinksToImagesWithImages(content, parentPageUrl) {
        let toReplace = util.getElements(content, "a", ImageCollector.isHyperlinkToImage);
        for (let hyperlink of toReplace.filter(h => !ImageCollector.linkContainsImageTag(h))) {
            ImageCollector.replaceHyperlinkWithImg(hyperlink);
        }
        return await Imgur.expandGalleries(content, parentPageUrl);
    }

    /** @private */
    static isHyperlinkToImage(hyperlink) {
        let extension = ImageCollector.getExtensionFromUrlFilename(hyperlink);
        return extension === "png" ||
        extension === "jpg" ||
        extension === "jpeg" ||
        extension === "gif" ||
        extension === "svg";
    }

    /** @private */
    static getExtensionFromUrlFilename(hyperlink) {
        let split = util.extractFilename(hyperlink).split(".");
        return (split.length < 2) ? "" : split[split.length - 1];
    }

    /** @private */
    static linkContainsImageTag(hyperlink) {
        return (hyperlink.querySelector("img") !== null);
    }

    /** @private */
    static replaceHyperlinkWithImg(hyperlink) {
        let img = hyperlink.ownerDocument.createElement("img");
        img.src = hyperlink.href;
        hyperlink.replaceWith(img);
    }
}

//==============================================================

class VariableSizeImageCollector extends ImageCollector { // eslint-disable-line no-unused-vars
    constructor() {
        super();
    }

    onUserPreferencesUpdate(userPreferences) {
        super.onUserPreferencesUpdate(userPreferences);
        if (userPreferences.highestResolutionImages.value) {
            this.initialUrlToTry = (imageInfo) => imageInfo.wrappingUrl;
        } else {
            this.initialUrlToTry = (imageInfo) => imageInfo.sourceUrl;
        }
    }
}

//==============================================================

/** Class to replace an <img> tag. */
class ImageTagReplacer {
    /**
     * Record details of element to replace
     * @param {element} wrappingElement the outermost parent element of the <img> tag to remove.
     * @param {string} wrappingUrl url of image being replaced
     * @param {userPreferences} userPreferences - user's configuration options
     */
    constructor(wrappingElement, wrappingUrl, userPreferences) {
        this.wrappingElement = wrappingElement;
        this.wrappingUrl = wrappingUrl;
        this.userPreferences = userPreferences;
    }

    /**
     * @param {imageInfo} imageInfo to use to construct replacement tag
     */
    replaceTag(imageInfo) {
        // replace tag with nested <img> tag, with new <img> tag
        let parent = this.wrappingElement.parentElement;
        if ((imageInfo != null) && (parent != null)) {
            if (this.isDuplicateImageToRemove(imageInfo)) {
                this.wrappingElement.remove();
            } else {
                this.insertImageInLegalParent(parent, imageInfo);
            }
        }
    }

    /** @private */
    insertImageInLegalParent(parent, imageInfo) {
        if (this.isImageInline(imageInfo)) {
            this.insertInlineImageInLegalParent(imageInfo);
        } else {
            this.insertBlockImageInLegalParent(parent, imageInfo);
        }
    }

    /** @private */
    isImageInline(imageInfo) {
        const MAX_INLINE_IMAGE_HEIGHT = 200;
        let parent = this.wrappingElement;
        while ((parent != null) && util.isInlineElement(parent)) {
            parent = parent.parentNode;
        }
        return this.isParagraph(parent) &&
            !util.isNullOrEmpty(parent.textContent) &&
            (imageInfo.height <= MAX_INLINE_IMAGE_HEIGHT);
    }

    /** @private */
    isParagraph(element) {
        return (element != null) && (element.tagName.toLowerCase() === "p");
    }

    /** @private */
    insertInlineImageInLegalParent(imageInfo) {
        let newImage = imageInfo.createImgImageElement("span");
        this.wrappingElement.replaceWith(newImage);
    }

    /** @private */
    insertBlockImageInLegalParent(parent, imageInfo) {
        // Under XHTML, <div> not allowed to be a child of a <p> element, (or <i>, <u>, <s> etc.)
        let nodeAfter = this.wrappingElement;
        while (util.isInlineElement(parent) && (parent.parentNode != null)) {
            nodeAfter = parent;
            parent = parent.parentNode;
        }
        if (this.isParagraph(parent)) {
            nodeAfter = parent;
        }
        let newImage = imageInfo.createImageElement(this.userPreferences);
        nodeAfter.parentNode.insertBefore(newImage, nodeAfter);
        util.removeHeightAndWidthStyleFromParents(newImage);
        this.copyCaption(newImage, this.wrappingElement);
        this.wrappingElement.remove();
    }

    copyCaption(newImage, oldWrapper) {
        let thumbCaption = oldWrapper.querySelector("div.thumbcaption");
        if (thumbCaption != null) {
            for (let magnify of thumbCaption.querySelectorAll("div.magnify")) {
                magnify.remove();
            }
            if (!util.isNullOrEmpty(thumbCaption.textContent)) {
                newImage.appendChild(thumbCaption);
            }
        }
    }

    /**
     * @private
     */
    isDuplicateImageToRemove(imageInfo) {
        return this.userPreferences.removeDuplicateImages.value && 
            this.isElementInImageGallery() && (imageInfo.isOutsideGallery || imageInfo.isCover);
    }

    /**
     * @private
     */
    isElementInImageGallery() {
        return (this.wrappingElement.className === "thumb");
    }
}
