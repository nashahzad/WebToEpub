/*
  Library class to save Epubs from stories which are ongoing
*/
"use strict";


class Library { // eslint-disable-line no-unused-vars
    constructor() {
    }
    
    onUserPreferencesUpdate(userPreferences) {
        Library.userPreferences = userPreferences;
    }
    
    async LibAddToLibrary(AddEpub, fileName, startingUrlInput, overwriteExisting, backgroundDownload, selection) {
        Library.userPreferences.readingList.addEpub(document.getElementById("startingUrlInput").value);
        let LibidURL = await Library.LibFindStoryId(startingUrlInput);
        if (selection && LibidURL !== selection.id) {
            throw new Error("The library book changed. Please select it again.");
        }
        if (LibidURL == -1) {
            await Library.LibHandleUpdate(-1, AddEpub, startingUrlInput, fileName.replace(".epub", ""), LibidURL);
            if (selection) {
                Library.userPreferences.readingList.setEpub(startingUrlInput, [...selection.urls].pop());
            }
            if (document.getElementById("LibDownloadEpubAfterUpdateCheckbox").checked) {
                return Download.save(AddEpub, fileName.trim(), overwriteExisting, backgroundDownload);
            } else {
                return new Promise((resolve) => {resolve();});
            }
        }

        let PreviousEpubBlob = await Library.LibGetEpubBlob(LibidURL);
        let MergedEpub;
        if (selection) {
            let result = await LibraryChapterMerge.merge(PreviousEpubBlob, AddEpub, selection);
            MergedEpub = result.blob;
            await Library.LibHandleUpdate(-1, MergedEpub, startingUrlInput,
                await Library.LibGetFromStorage("LibFilename" + LibidURL), LibidURL, result.added, result.chapterUrls);
            Library.LibSavedStatus(LibidURL, result.added, selection.urls.size - result.added);
            Library.userPreferences.readingList.setEpub(startingUrlInput, result.lastUrl);
        } else {
            MergedEpub = await Library.LibMergeEpub(PreviousEpubBlob, AddEpub, LibidURL);
        }
        if (document.getElementById("LibDownloadEpubAfterUpdateCheckbox").checked) {
            await Library.LibSetStorageOrThrow({["LibNewChapterCount" + LibidURL]: 0}, "download count");
            if (document.getElementById("LibNewChapterCount" + LibidURL)) Library.LibRenderCount(LibidURL, 0);
            fileName = EpubPacker.addExtensionIfMissing(await Library.LibGetFromStorage("LibFilename" + LibidURL));
            if (Download.isFileNameIllegalOnWindows(fileName)) {
                ErrorLog.showErrorMessage(UIText.Error.errorIllegalFileName(fileName, Download.illegalWindowsFileNameChars));
                return;
            }
            return Download.save(MergedEpub, fileName.trim(), overwriteExisting, backgroundDownload);
        } else {
            return new Promise((resolve) => {resolve();});
        }
    }

    static async LibMergeEpub(PreviousEpubBlob, AddEpubBlob, LibidURL) {
        const {blob, added, chapterUrls} = await LibraryChapterMerge.merge(PreviousEpubBlob, AddEpubBlob);
        await Library.LibHandleUpdate(-1, blob, await Library.LibGetFromStorage("LibStoryURL" + LibidURL),
            await Library.LibGetFromStorage("LibFilename" + LibidURL), LibidURL, added, chapterUrls);
        Library.LibSavedStatus(LibidURL, added, 0);
        return blob;
    }

    static async LibSaveCoverImgInStorage(idfromepub, epubBlob) {
        let EpubZip;
        try {
            if (await Library.LibGetFromStorage("LibCover" + idfromepub) != null) {
                return;
            }
            let EpubReader = new zip.BlobReader(epubBlob);
            EpubZip = new zip.ZipReader(EpubReader, {useWebWorkers: false});
            let EpubContent =  await EpubZip.getEntries();
            EpubContent = EpubContent.filter(a => a.directory == false);

            const coverEntry = EpubContent.find(a => a.filename === "OEBPS/Text/Cover.xhtml");
            if (!coverEntry) throw new Error("No cover available");
            let Coverxml = await coverEntry.getData(new zip.TextWriter());
            let CoverimgPath = "OEBPS"+Coverxml.match(/"..\/Images\/000.+?"/)[0].replace(/"../,"").replace("\"","");
            let Coverimage = await EpubContent.filter( a => a.filename == CoverimgPath)[0].getData(new zip.Data64URIWriter());

            let CoverFiletype = CoverimgPath.split(".")[1];
            if (CoverFiletype == "svg") {
                CoverFiletype = "svg+xml";
            }
            let Cover = Coverimage.replace("data:;base64,", "data:image/"+CoverFiletype+";base64,");
            return new Promise((resolve) => {
                chrome.storage.local.set({
                    ["LibCover" + idfromepub]: Cover
                }, resolve);
            });
        } catch (e) {
            console.error("LibSaveCoverImgInStorage failed for id", idfromepub, e);
            let no_cover_svg = "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPCFET0NUWVBFIHN2ZyBQVUJMSUMgIi0vL1czQy8vRFREIFNWRyAxLjEvL0VOIiAiaHR0cDovL3d3dy53My5vcmcvR3JhcGhpY3MvU1ZHLzEuMS9EVEQvc3ZnMTEuZHRkIj4KPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB2ZXJzaW9uPSIxLjEiIHdpZHRoPSIxNjFweCIgaGVpZ2h0PSIxODFweCIgdmlld0JveD0iLTAuNSAtMC41IDE2MSAxODEiIHN0eWxlPSJiYWNrZ3JvdW5kLWNvbG9yOiByZ2IoMjU1LCAyNTUsIDI1NSk7Ij48ZGVmcy8+PGc+PHJlY3QgeD0iMCIgeT0iMy4yNCIgd2lkdGg9IjE2MCIgaGVpZ2h0PSIxNzMuNTIiIGZpbGw9InJnYigyNTUsIDI1NSwgMjU1KSIgc3Ryb2tlPSJyZ2IoMCwgMCwgMCkiIHBvaW50ZXItZXZlbnRzPSJhbGwiLz48cmVjdCB4PSI0Mi4wNyIgeT0iMzMuMjkiIHdpZHRoPSI3NS44NyIgaGVpZ2h0PSI3NS4xMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJyZ2IoMCwgMCwgMCkiIHN0cm9rZS13aWR0aD0iNC41MSIgcG9pbnRlci1ldmVudHM9ImFsbCIvPjxlbGxpcHNlIGN4PSI2Ni4xIiBjeT0iNTEuMzEiIHJ4PSI2LjAwOTM4OTY3MTM2MTUwMiIgcnk9IjYuMDA5Mzg5NjcxMzYxNTAyIiBmaWxsPSJub25lIiBzdHJva2U9InJnYigwLCAwLCAwKSIgc3Ryb2tlLXdpZHRoPSI0LjUxIiBwb2ludGVyLWV2ZW50cz0iYWxsIi8+PHBhdGggZD0iTSA0Mi4wNyA5MC4zOCBMIDU3LjA5IDcwLjg1IEwgNzIuMTEgOTcuODkgTCA5MS42NCA1Mi44MiBMIDExNy45MyAxMDAuODkiIGZpbGw9Im5vbmUiIHN0cm9rZT0icmdiKDAsIDAsIDApIiBzdHJva2Utd2lkdGg9IjQuNTEiIHN0cm9rZS1taXRlcmxpbWl0PSIxMCIgcG9pbnRlci1ldmVudHM9ImFsbCIvPjxnIGZpbGw9IiMwMDAwMDAiIGZvbnQtZmFtaWx5PSJBcmlhbCxIZWx2ZXRpY2EiIGZvbnQtd2VpZ2h0PSJib2xkIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LXNpemU9IjIyLjUzNTIxMTI2NzYwNTYzMnB4Ij48dGV4dCB4PSI3OS41IiB5PSIxNDUuNzQiPk5vIGltYWdlPC90ZXh0PjwvZz48ZyBmaWxsPSIjMDAwMDAwIiBmb250LWZhbWlseT0iQXJpYWwsSGVsdmV0aWNhIiBmb250LXdlaWdodD0iYm9sZCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1zaXplPSIyMi41MzUyMTEyNjc2MDU2MzJweCI+PHRleHQgeD0iNzkuNSIgeT0iMTYzLjk5Ij5hdmFpbGFibGU8L3RleHQ+PC9nPjwvZz48L3N2Zz4=";
            return new Promise((resolve) => {
                chrome.storage.local.set({
                    ["LibCover" + idfromepub]: no_cover_svg
                }, resolve);
            });
        } finally {
            await EpubZip?.close();
        }
    }

    static async Libdeleteall() {
        Library.LibShowLoadingText();
        let CurrentLibStoryIds = await Library.LibGetStorageIDs();
        let CurrentLibStoryURLKeys = CurrentLibStoryIds.map(a => "LibStoryURL" + a);
        let CurrentLibStoryURLs = await Library.LibGetFromStorageArray(CurrentLibStoryURLKeys);
        for (let i = 0; i < CurrentLibStoryURLKeys.length; i++) {
            Library.userPreferences.readingList.tryDeleteEpubAndSave(CurrentLibStoryURLs[CurrentLibStoryURLKeys[i]]);
        }
        try {
            await Library.LibWithEpubLock("add", async () => {
                await chrome.storage.local.clear();
                await LibraryBlobStore.clear();
            });
        } catch (error) {
            ErrorLog.showErrorMessage(error);
        } finally {
            await Library.LibRenderSavedEpubs();
        }
    }

    static async LibChangeOrder(libepubid, change) {
        let LibArray = [];
        LibArray = await Library.LibGetFromStorage("LibArray");
        for (let i = 0; i < LibArray.length; i++) {
            if (LibArray[i] == libepubid) {
                if (i+change < 0 || i+change >= LibArray.length) {
                    return;
                }
                let temp1 = LibArray[i];
                LibArray[i] = LibArray[i+change];
                LibArray[i+change] = temp1;
                break;
            }
        }
        chrome.storage.local.set({
            ["LibArray"]: LibArray
        });
        Library.LibRenderSavedEpubs();
    }

    static LibChangeOrderUp(objbtn) {
        Library.LibChangeOrder(objbtn.dataset.libepubid, -1);
    }

    static LibChangeOrderDown(objbtn) {
        Library.LibChangeOrder(objbtn.dataset.libepubid, 1);
    }

    static async LibCreateStorageIDs(AppendID) {
        let LibArray = [];
        if (AppendID == undefined) {
            const keys = chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() : undefined;
            const all = keys ?? await Library.LibGetAllLibStorageKeys("Lib");
            LibArray = [...new Set(all.filter(key => /^Lib(Epub|BlobRef)\d+$/.test(key))
                .map(key => key.replace(/^Lib(Epub|BlobRef)/, "")))];
        } else {
            LibArray = await Library.LibGetFromStorage("LibArray");
            if (LibArray.filter(a => a == AppendID).length > 0) {
                return;
            }
            LibArray.push(AppendID);
        }
        await Library.LibSetStorageOrThrow({LibArray}, "library IDs");
    }

    static async LibRemoveStorageIDs(RemoveID) {
        let LibArray = await Library.LibGetFromStorage("LibArray");
        if (LibArray == undefined) {
            await Library.LibCreateStorageIDs();
            return Library.LibGetStorageIDs();
        }
        LibArray = LibArray.filter(a => a != RemoveID);
        await Library.LibSetStorageOrThrow({LibArray}, "library IDs");
    }

    static async LibGetStorageIDs() {
        let LibArray = await Library.LibGetFromStorage("LibArray");
        if (LibArray == undefined) {
            await Library.LibCreateStorageIDs();
            return Library.LibGetStorageIDs();
        }
        return LibArray;
    }

    static async LibRenderSavedEpubs() {
        let LibArray = await Library.LibGetStorageIDs();
        const lazy = typeof IntersectionObserver !== "undefined";
        let storedValues = await Library.LibGetFromStorageArray(
            LibArray.flatMap(id => ["LibNewChapterCount" + id, "LibStoryURL" + id, "LibFilename" + id,
                ...(lazy ? [] : ["LibCover" + id])]));
        Library.coverObserver?.disconnect();
        if (lazy) {
            Library.coverObserver = new IntersectionObserver(async (entries, observer) => {
                const visible = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);
                if (!visible.length) return;
                visible.forEach(img => observer.unobserve(img));
                try {
                    const covers = await Library.LibGetFromStorageArray(visible.map(img => img.id));
                    for (const img of visible) {
                        if (img.isConnected && covers[img.id]) img.src = covers[img.id];
                    }
                } catch (error) {
                    console.warn("Could not load library covers", error);
                }
            }, {rootMargin: "400px"});
        }
        let ShowAdvancedOptions = document.getElementById("LibShowAdvancedOptionsCheckbox").checked;
        let ShowCompactView = document.getElementById("LibShowCompactViewCheckbox").checked;
        let CurrentLibKeys = LibArray;
        let LibRenderResult = document.getElementById("LibRenderResult");
        let LibRenderString = "";
        let LibTemplateDeleteEpub = document.getElementById("LibTemplateDeleteEpub").innerHTML;
        let LibTemplateSearchNewChapter = document.getElementById("LibTemplateSearchNewChapter").innerHTML;
        let LibTemplateUpdateNewChapter = document.getElementById("LibTemplateUpdateNewChapter").innerHTML;
        let LibTemplateDownload = document.getElementById("LibTemplateDownload").innerHTML;
        let LibTemplateURL = document.getElementById("LibTemplateURL").innerHTML;
        let LibTemplateFilename = document.getElementById("LibTemplateFilename").innerHTML;
        let LibTemplateMergeUploadButton = "";
        let LibTemplateEditMetadataButton = "";
        let LibTemplateOpenURLButton = "";

        LibRenderString += "<div class='LibDivRenderWraper'>";
        document.getElementById("LibShowCompactViewRow").hidden = !ShowAdvancedOptions;
        document.getElementById("LibDownloadEpubAfterUpdateRow").hidden = !ShowAdvancedOptions;
        if (ShowAdvancedOptions) {
            LibTemplateMergeUploadButton = document.getElementById("LibTemplateMergeUploadButton").innerHTML;
            LibTemplateEditMetadataButton = document.getElementById("LibTemplateEditMetadataButton").innerHTML;
            LibTemplateOpenURLButton = document.getElementById("LibTemplateOpenURLButton").innerHTML;
            LibRenderString += LibraryStoragePanel.markup;
            LibRenderString += "<button id='libdeleteall'>"+document.getElementById("LibTemplateClearLibrary").innerHTML+"</button>";
            LibRenderString += "<button id='libexportall'>"+document.getElementById("LibTemplateExportLibrary").innerHTML+"</button>";
            LibRenderString += "<label data-libbuttonid='LibImportLibraryButton' data-libepubid='' id='LibImportLibraryLabel' for='LibImportLibraryFile' style='cursor: pointer;'>";
            LibRenderString += "<button id='LibImportLibraryButton' style='pointer-events: none;'>"+document.getElementById("LibTemplateImportEpubButton").innerHTML+"</button></label>";
            LibRenderString += "<input type='file' data-libepubid='LibImportLibrary' id='LibImportLibraryFile' hidden>";
            LibRenderString += "<br>";
            LibRenderString += "<p>"+document.getElementById("LibTemplateUploadEpubFileLabel").innerHTML+"</p>";
            LibRenderString += "<label data-libbuttonid='LibUploadEpubButton' data-libepubid='' id='LibUploadEpubLabel' for='LibEpubNewUploadFile' style='cursor: pointer;'>";
            LibRenderString += "<button id='LibUploadEpubButton' style='pointer-events: none;'>"+document.getElementById("LibTemplateUploadEpubButton").innerHTML+"</button></label>";
            LibRenderString += "<input type='file' data-libepubid='LibEpubNew' id='LibEpubNewUploadFile' hidden>";
            LibRenderString += "<br>";
            LibRenderString += "<textarea id='LibAddListToLibraryInput' type='text'>Add one novel per line</textarea>";
            LibRenderString += "<br>";
            LibRenderString += "<button id='LibAddListToLibraryButton'>"+document.getElementById("LibTemplateAddListToLibrary").innerHTML+"</button>";
            LibRenderString += "<button id='LibAddListToLibraryButtonPaused'>"+document.getElementById("LibTemplateAddListToLibraryPaused").innerHTML+"</button>";
            
        }
        LibRenderString += "<div class='libraryToolbar'><strong>" + document.getElementById("hiddenBibButton").textContent + " (" + CurrentLibKeys.length + ")</strong>";
        LibRenderString += "<button id='libupdateall'>"+document.getElementById("LibTemplateUpdateAll").innerHTML+"</button>";
        LibRenderString += "</div>";
        if ( ShowCompactView && !ShowAdvancedOptions) {
            LibRenderString += "<table>";
            LibRenderString += "<tbody>";
            let column = 5;
            for (let i = 0; i < CurrentLibKeys.length; i = i + column) {
                LibRenderString += "<tr>";
                for (let j = i; j < CurrentLibKeys.length && j < column + i; j++) {
                    LibRenderString += "<td style='height: 1.2em;'>";
                    LibRenderString += "<div style='display:flex; justify-content: center;'>";
                    LibRenderString += "<span id='LibNewChapterCount"+CurrentLibKeys[j]+"'></span>";
                    LibRenderString += "</div>";
                    LibRenderString += "</td>";
                }
                LibRenderString += "</tr>";
                LibRenderString += "<tr>";
                for (let j = i; j < CurrentLibKeys.length && j < column + i; j++) {
                    LibRenderString += "<td>";
                    LibRenderString += "<img data-libepubid="+CurrentLibKeys[j]+" class='LibCoverCompact' id='LibCover"+CurrentLibKeys[j]+"'>";
                    LibRenderString += "</td>";
                }
                LibRenderString += "</tr>";
            }
            LibRenderString += "</tbody>";
            LibRenderString += "</table>";
            LibRenderString += "</div>";
            Library.AppendHtmlInDiv(LibRenderString, LibRenderResult, "LibDivRenderWraper");
            document.getElementById("libupdateall").addEventListener("click", function() {Library.Libupdateall();});
            for (const id of CurrentLibKeys) Library.LibPopulateCover(id, storedValues);
        } else {
            for (const id of CurrentLibKeys) {
                const button = (action, label) => `<button data-libepubid="${id}" id="${action}${id}">${label}</button>`;
                LibRenderString += `<article class="libraryBook">
                    <img class="LibCover" id="LibCover${id}" alt="">
                    <div class="libraryDetails">
                        <div class="libraryHeading">
                            <h3 id="LibTitle${id}"></h3>
                            <span id="LibNewChapterCount${id}"></span>
                        </div>
                        <div role="status" id="LibStatus${id}" hidden></div>
                        <div class="libraryActions">
                            ${button("LibUpdateNewChapter", LibTemplateUpdateNewChapter)}
                            ${button("LibChooseChapters", "Choose chapters…")}
                            ${button("LibDownload", LibTemplateDownload)}
                            ${button("LibDeleteEpub", LibTemplateDeleteEpub)}
                        </div>`;
                if (ShowAdvancedOptions) {
                    LibRenderString += `<div class="libraryActions">
                        ${button("LibChangeOrderUp", "↑")}
                        ${button("LibChangeOrderDown", "↓")}
                        <label id="LibMergeUploadLabel${id}" data-libbuttonid="LibMergeUploadButton" data-libepubid="${id}" for="LibMergeUpload${id}">
                            <button id="LibMergeUploadButton${id}" style="pointer-events: none;">${LibTemplateMergeUploadButton}</button>
                        </label>
                        <input type="file" data-libepubid="${id}" id="LibMergeUpload${id}" hidden>
                        ${button("LibSearchNewChapter", LibTemplateSearchNewChapter)}
                        ${button("LibEditMetadata", LibTemplateEditMetadataButton)}
                    </div>`;
                }
                LibRenderString += `<div class="libraryFields">
                    <label for="LibStoryURL${id}">${LibTemplateURL}</label>
                    <div class="libraryUrl">
                        <input data-libepubid="${id}" id="LibStoryURL${id}" type="url">
                        ${ShowAdvancedOptions ? button("LibOpenURL", LibTemplateOpenURLButton) : ""}
                    </div>
                    <div class="libraryWarning" id="LibURLWarning${id}"></div>
                    <label for="LibFilename${id}">${LibTemplateFilename}</label>
                    <input id="LibFilename${id}" data-libepubid="${id}" type="text">
                </div></div></article>`;
                if (ShowAdvancedOptions) {
                    LibRenderString += `<div id="LibRenderMetadata${id}"></div>`;
                }
            }
            LibRenderString += "</div>";
            Library.AppendHtmlInDiv(LibRenderString, LibRenderResult, "LibDivRenderWraper");
            document.getElementById("libupdateall").addEventListener("click", function() {Library.Libupdateall();});
            if (ShowAdvancedOptions) {
                document.getElementById("libdeleteall").addEventListener("click", function() {Library.Libdeleteall();});
                document.getElementById("libexportall").addEventListener("click", function() {Library.Libexportall();});
                new LibraryStoragePanel(document.getElementById("libStoragePanel")).connect();
                document.getElementById("LibImportLibraryLabel").addEventListener("mouseover", function() {Library.LibMouseoverButtonUpload(this);});
                document.getElementById("LibImportLibraryLabel").addEventListener("mouseout", function() {Library.LibMouseoutButtonUpload(this);});
                document.getElementById("LibImportLibraryFile").addEventListener("change", function() {Library.LibHandelImport(this);});
                document.getElementById("LibUploadEpubLabel").addEventListener("mouseover", function() {Library.LibMouseoverButtonUpload(this);});
                document.getElementById("LibUploadEpubLabel").addEventListener("mouseout", function() {Library.LibMouseoutButtonUpload(this);});
                document.getElementById("LibEpubNewUploadFile").addEventListener("change", function() {
                    Library.LibHandleUpdate(this, -1, "", "", -1).catch(error => ErrorLog.showErrorMessage(error));
                });
                document.getElementById("LibAddListToLibraryButton").addEventListener("click", function() {Library.LibAddListToLibrary();});
                document.getElementById("LibAddListToLibraryButtonPaused").addEventListener("click", function() {Library.LibAddListToLibraryPaused();});
            }
            for (let i = 0; i < CurrentLibKeys.length; i++) {
                Library.LibPopulateCover(CurrentLibKeys[i], storedValues);
                document.getElementById("LibStoryURL"+CurrentLibKeys[i]).value = storedValues["LibStoryURL"+CurrentLibKeys[i]];
                const filename = document.getElementById("LibFilename"+CurrentLibKeys[i]);
                filename.value = storedValues["LibFilename"+CurrentLibKeys[i]] ?? "";
                Library.LibShowTitle(filename);
            }
        }
        Library.LibBindCards(LibRenderResult.firstElementChild);
    }

    static LibStatus(id, message, saved = false) {
        const status = document.getElementById("LibStatus" + id);
        if (!status) return;
        status.dataset.saved = String(saved);
        status.textContent = message;
        status.hidden = !message;
    }

    static LibSavedStatus(id, added, refreshed) {
        Library.LibStatus(id, `Saved to library · ${added} added · ${refreshed} refreshed`, true);
    }

    static async LibRunUpdate(action) {
        const id = action.bookId;
        Library.LibStatus(id, "Fetching chapters…");
        try {
            await main.fetchContentAndPackEpub.call(action);
        } finally {
            if (document.getElementById("LibStatus" + id)?.dataset.saved !== "true") {
                Library.LibStatus(id, "Update incomplete · Save could not be confirmed");
            }
        }
    }

    static LibRenderCount(id, count) {
        const badge = document.getElementById("LibNewChapterCount" + id);
        badge.replaceChildren();
        if (count > 0) {
            const span = document.createElement("span");
            span.className = "newChapterWraper";
            span.textContent = count + document.getElementById("LibTemplateNewChapter").textContent;
            if (document.getElementById("LibStatus" + id)) span.textContent += " since last download";
            span.title = "Chapters already saved in the library since the last EPUB download";
            badge.append(span);
        }
    }

    static LibPopulateCover(id, values) {
        const img = document.getElementById("LibCover" + id);
        img.loading = "lazy";
        Library.coverObserver?.observe(img);
        if (values["LibCover" + id]) img.src = values["LibCover" + id];
        Library.LibRenderCount(id, Number(values["LibNewChapterCount" + id]));
    }

    static LibBindCards(root) {
        const actions = new Map([
            ["LibDeleteEpub", Library.LibDeleteEpub], ["LibUpdateNewChapter", Library.LibUpdateNewChapter],
            ["LibChooseChapters", el => Library.LibChooseChapters(el.dataset.libepubid)],
            ["LibDownload", Library.LibDownload], ["LibCover", Library.LibDownload],
            ["LibChangeOrderUp", Library.LibChangeOrderUp], ["LibChangeOrderDown", Library.LibChangeOrderDown],
            ["LibSearchNewChapter", Library.LibSearchNewChapter], ["LibEditMetadata", Library.LibEditMetadata],
            ["LibOpenURL", Library.LibOpenURL]
        ]);
        root.addEventListener("click", async event => {
            const el = event.target.closest("button[data-libepubid], img.LibCoverCompact");
            if (!el) return;
            const action = actions.get(el.id.replace(/\d+$/, ""));
            if (!action) return;
            root.inert = true;
            try {
                await action(el);
            } catch (error) {
                ErrorLog.showErrorMessage(error);
            } finally {
                root.inert = false;
            }
        });
        root.addEventListener("change", ({target}) => {
            if (/^LibMergeUpload\d+$/.test(target.id)) Library.LibMergeUpload(target).catch(error => ErrorLog.showErrorMessage(error));
            if (/^Lib(StoryURL|Filename)\d+$/.test(target.id)) Library.LibSaveTextURLChange(target);
        });
        for (const [event, handler] of [["focusin", Library.LibShowTextURLWarning], ["focusout", Library.LibHideTextURLWarning]]) {
            root.addEventListener(event, ({target}) => {
                if (/^LibStoryURL\d+$/.test(target.id)) handler(target);
            });
        }
    }

    static LibMouseoverButtonUpload(objbtn) {
        let i,j, sel = /button:hover/, aProperties = [];
        for (i = 0; i < document.styleSheets.length; ++i) {
            if (document.styleSheets[i]. cssRules !== null) {
                for (j = 0; j < document.styleSheets[i].cssRules.length; ++j) {    
                    if (sel.test(document.styleSheets[i].cssRules[j].selectorText)) {
                        aProperties.push(document.styleSheets[i].cssRules[j].style.cssText);
                    }
                }
            }
        }
        aProperties.push("pointer-events: none;");
        document.getElementById(objbtn.dataset.libbuttonid+objbtn.dataset.libepubid).style.cssText = aProperties.join(" ");
    }

    static LibMouseoutButtonUpload(objbtn) {
        document.getElementById(objbtn.dataset.libbuttonid+objbtn.dataset.libepubid).style.cssText ="pointer-events: none;";
    }
    
    static async LibBytesInUse() {
        return new Promise((resolve) => {
            chrome.storage.local.getBytesInUse(null, function(BytesInUse) {
                resolve(Library.LibCalcBytesToReadable(BytesInUse) + "Bytes");
            });
        });
    }

    static LibCalcBytesToReadable(bytes) {
        let units = ["", "K", "M", "G", "T", "P", "E", "Z", "Y"];
        let l = 0, n = parseInt(bytes, 10) || 0;
        while (n >= 1024 && ++l) {
            n = n/1024;
        }
        return (n.toFixed(n < 10 && l > 0 ? 1 : 0) + " " + units[l]);
    }

    static LibMergeUploadButton(objbtn) {
        document.getElementById("LibMergeUpload"+objbtn.dataset.libepubid).click();
    }
    
    static async LibMergeUpload(objbtn) {
        let PreviousEpubBlob = await Library.LibGetEpubBlob(objbtn.dataset.libepubid);
        let AddEpubBlob = objbtn.files[0];
        await Library.LibMergeEpub(PreviousEpubBlob, AddEpubBlob, objbtn.dataset.libepubid);
        let LibStoryURL = await Library.LibGetFromStorage("LibStoryURL" + objbtn.dataset.libepubid);
        let SourceChapterList = await Library.LibGetSourceChapterList(LibStoryURL);
        if (SourceChapterList == null) {
            return;
        }
        Library.userPreferences.readingList.setEpub(LibStoryURL, SourceChapterList[SourceChapterList.length-1]);
    }
    
    static async LibEditMetadata(objbtn) {
        let LibTemplateMetadataSave = document.getElementById("LibTemplateMetadataSave").innerHTML;
        let LibTemplateMetadataTitle = document.getElementById("LibTemplateMetadataTitle").innerHTML;
        let LibTemplateMetadataAuthor = document.getElementById("LibTemplateMetadataAuthor").innerHTML;
        let LibTemplateMetadataLanguage = document.getElementById("LibTemplateMetadataLanguage").innerHTML;
        let LibTemplateMetadataSubject = document.getElementById("LibTemplateMetadataSubject").innerHTML;
        let LibTemplateMetadataDescription = document.getElementById("LibTemplateMetadataDescription").innerHTML;
        let LibTemplateMetadataPublisher = document.getElementById("LibTemplateMetadataPublisher").innerHTML;
        let LibTemplateMetadataCoverImageUrl = document.getElementById("LibTemplateMetadataCoverImageUrl").innerHTML;
        let LibRenderResult = document.getElementById("LibRenderMetadata" + objbtn.dataset.libepubid);
        let LibMetadata = await Library.LibGetMetadata(objbtn.dataset.libepubid);
        let LibRenderString = "";
        LibRenderString += "<div class='LibDivRenderWraper'>";
        LibRenderString += "<table>";
        LibRenderString += "<tbody>";
        LibRenderString += "<tr id='LibRenderMetadataSave"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td></td>";
        LibRenderString += "<td></td>";
        LibRenderString += "<td>";
        LibRenderString += "<button data-libepubid="+objbtn.dataset.libepubid+" id='LibMetadataSave"+objbtn.dataset.libepubid+"'>"+LibTemplateMetadataSave+"</button>";
        LibRenderString += "</td>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibRenderMetadataTitle"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td>"+LibTemplateMetadataTitle+"</td>";
        LibRenderString += "<td colspan='2'><input id='LibTitleInput"+objbtn.dataset.libepubid+"' type='text'></input></td>";
        LibRenderString += "</tr>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibTemplateMetadataAuthor"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td>"+LibTemplateMetadataAuthor+"</td>";
        LibRenderString += "<td colspan='2'><input id='LibAuthorInput"+objbtn.dataset.libepubid+"' type='text'></input></td>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibTemplateMetadataLanguage"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td>"+LibTemplateMetadataLanguage+"</td>";
        LibRenderString += "<td colspan='2'><input id='LibLanguageInput"+objbtn.dataset.libepubid+"' type='text'></input></td>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibRenderMetadataSubject"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td>"+LibTemplateMetadataSubject+"</td>";
        LibRenderString += "<td colspan='2'><textarea rows='2' cols='60' id='LibSubjectInput"+objbtn.dataset.libepubid+"' type='text' name='subjectInput'></textarea></td>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibRenderMetadataDescription" + objbtn.dataset.libepubid + "'>";
        LibRenderString += "<td>"+LibTemplateMetadataDescription+"</td>";
        LibRenderString += "<td colspan='2'><textarea  rows='2' cols='60' id='LibDescriptionInput"+objbtn.dataset.libepubid+"' type='text' name='descriptionInput'></textarea></td>";
        LibRenderString += "</tr>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibTemplateMetadataPublisher"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td>"+LibTemplateMetadataPublisher+"</td>";
        LibRenderString += "<td colspan='2'><input id='LibPublisherInput"+objbtn.dataset.libepubid+"' type='text'></input></td>";
        LibRenderString += "</tr>";
        LibRenderString += "<tr id='LibRenderMetadataCoverImageUrl"+objbtn.dataset.libepubid+"'>";
        LibRenderString += "<td>"+LibTemplateMetadataCoverImageUrl+"</td>";
        LibRenderString += "<td colspan='2'><input id='LibCoverImageUrlInput"+objbtn.dataset.libepubid+"' type='url' placeholder='https://...'></input></td>";
        LibRenderString += "</tr>";
        LibRenderString += "</tbody>";
        LibRenderString += "</table>";
        LibRenderString += "</div>";
        Library.AppendHtmlInDiv(LibRenderString, LibRenderResult, "LibDivRenderWraper");
        document.getElementById("LibTitleInput"+objbtn.dataset.libepubid).value = LibMetadata[0];
        document.getElementById("LibAuthorInput"+objbtn.dataset.libepubid).value = LibMetadata[1];
        document.getElementById("LibLanguageInput"+objbtn.dataset.libepubid).value = LibMetadata[2];
        document.getElementById("LibSubjectInput"+objbtn.dataset.libepubid).value = LibMetadata[3];
        document.getElementById("LibDescriptionInput"+objbtn.dataset.libepubid).value = LibMetadata[4];
        document.getElementById("LibPublisherInput"+objbtn.dataset.libepubid).value = LibMetadata[5];
        document.getElementById("LibMetadataSave"+objbtn.dataset.libepubid).addEventListener("click", function() {Library.LibSaveMetadataChange(this);});
    }

    static async LibOpenURL(objbtn) {
        let StoryURL = await Library.LibGetFromStorage("LibStoryURL"+objbtn.dataset.libepubid);
        if (StoryURL != null) {
            chrome.tabs.create({ url: StoryURL});
        }
    }

    static async LibSaveMetadataChange(obj) {
        let LibTitleInput = document.getElementById("LibTitleInput"+obj.dataset.libepubid).value;
        let LibAuthorInput = document.getElementById("LibAuthorInput"+obj.dataset.libepubid).value;
        let LibLanguageInput = document.getElementById("LibLanguageInput"+obj.dataset.libepubid).value;
        let LibSubjectInput = document.getElementById("LibSubjectInput"+obj.dataset.libepubid).value;
        let LibDescriptionInput = document.getElementById("LibDescriptionInput"+obj.dataset.libepubid).value;
        let LibPublisherInput = document.getElementById("LibPublisherInput"+obj.dataset.libepubid).value;
        let LibCoverImageUrlInput = document.getElementById("LibCoverImageUrlInput"+obj.dataset.libepubid).value;
        Library.LibShowLoadingText();

        let newCoverBlob = null;
        let newCoverMimeType = null;

        // Update cover image in storage if a new URL was provided
        if (LibCoverImageUrlInput.trim() !== "") {
            try {
                let response = await fetch(LibCoverImageUrlInput);
                newCoverBlob = await response.blob();
                newCoverMimeType = newCoverBlob.type;
                let reader = new FileReader();
                let coverDataUrl = await new Promise((resolve, reject) => {
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = reject;
                    reader.readAsDataURL(newCoverBlob);
                });
                chrome.storage.local.set({
                    ["LibCover" + obj.dataset.libepubid]: coverDataUrl
                });
            } catch {
                // If fetching the image fails, continue with the metadata save
                newCoverBlob = null;
            }
        }

        let LibDateCreated = new EpubPacker().getDateForMetaData();
        try {
            let EpubReader = new zip.BlobReader(await Library.LibGetEpubBlob(obj.dataset.libepubid));
            let EpubZipRead = new zip.ZipReader(EpubReader, {useWebWorkers: false});
            let EpubContent =  await EpubZipRead.getEntries();
            EpubContent = EpubContent.filter(a => a.directory == false);
            let opfFile = await EpubContent.filter(a => a.filename == "OEBPS/content.opf")[0].getData(new zip.TextWriter());

            // Handle new cover embedding in EPUB
            let oldCoverimgPath = null;
            let newCoverimgPath = null;
            let coverXhtmlFile = EpubContent.filter(a => a.filename == "OEBPS/Text/Cover.xhtml");
            
            if (newCoverBlob != null) {
                let extension = "jpg";
                if (newCoverMimeType && newCoverMimeType.includes("png")) {
                    extension = "png";
                } else if (newCoverMimeType && newCoverMimeType.includes("gif")) {
                    extension = "gif";
                } else if (newCoverMimeType && newCoverMimeType.includes("webp")) {
                    extension = "webp";
                }

                if (coverXhtmlFile.length > 0) {
                    try {
                        let Coverxml = await coverXhtmlFile[0].getData(new zip.TextWriter());
                        let match = Coverxml.match(/"..\/Images\/000.+?"/);
                        if (match) {
                            oldCoverimgPath = "OEBPS" + match[0].replace(/"../, "").replace("\"", "");
                            let baseName = oldCoverimgPath.substring(0, oldCoverimgPath.lastIndexOf("."));
                            newCoverimgPath = baseName + "." + extension;
    
                            let oldHref = oldCoverimgPath.replace("OEBPS/", "");
                            let newHref = newCoverimgPath.replace("OEBPS/", "");
                            
                            // Update OPF
                            let itemRegexStr = "<item[^>]+href=\"" + oldHref.replace(/\./g, "\\.") + "\"[^>]*>";
                            let itemRegex = new RegExp(itemRegexStr, "g");
                            let itemMatch = opfFile.match(itemRegex);
                            if (itemMatch) {
                                let oldItem = itemMatch[0];
                                let newItem = oldItem.replace(oldHref, newHref);
                                if (newCoverMimeType) {
                                    newItem = newItem.replace(/media-type="[^"]+"/, "media-type=\"" + newCoverMimeType + "\"");
                                }
                                opfFile = opfFile.replace(oldItem, newItem);
                            }
                            
                            // Update Cover.xhtml
                            let oldSrc = oldHref.replace("Images/", "../Images/");
                            let newSrc = newHref.replace("Images/", "../Images/");
                            coverXhtmlFile[0].newXmlData = Coverxml.replace(oldSrc, newSrc);
                        }
                    } catch (e) {
                        // Ignore if cover modification fails
                        oldCoverimgPath = null;
                        newCoverimgPath = null;
                    }
                } else {
                    // EPUB had no cover previously, inject one
                    newCoverimgPath = "OEBPS/Images/0000_cover." + extension;
                    
                    let newManifestItems = `\n<item id="cover" href="Text/Cover.xhtml" media-type="application/xhtml+xml"/>\n<item id="cover_img" href="Images/0000_cover.${extension}" media-type="${newCoverMimeType || "image/jpeg"}"/>\n`;
                    opfFile = opfFile.replace("<manifest>", "<manifest>" + newManifestItems);
                    
                    opfFile = opfFile.replace(/<spine[^>]*>/, "$&\n<itemref idref=\"cover\"/>\n");
                    
                    if (opfFile.includes("<guide>")) {
                        opfFile = opfFile.replace("<guide>", "<guide>\n<reference href=\"Text/Cover.xhtml\" title=\"Cover\" type=\"cover\"/>\n");
                    } else {
                        opfFile = opfFile.replace("</package>", "<guide>\n<reference href=\"Text/Cover.xhtml\" title=\"Cover\" type=\"cover\"/>\n</guide>\n</package>");
                    }
                    
                    opfFile = opfFile.replace(/<metadata[^>]*>/, "$&\n<meta name=\"cover\" content=\"cover_img\"/>\n");
                    
                    let newCoverxml = `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">\n<head>\n  <title>Cover</title>\n</head>\n<body>\n  <div style="text-align: center; padding: 0pt; margin: 0pt;">\n    <img src="../Images/0000_cover.${extension}" alt="Cover" />\n  </div>\n</body>\n</html>`;
                    
                    coverXhtmlFile = [{
                        filename: "OEBPS/Text/Cover.xhtml",
                        newXmlData: newCoverxml
                    }];
                }
            }
            
            let EpubWriter = new zip.BlobWriter("application/epub+zip");
            let EpubZipWrite = new zip.ZipWriter(EpubWriter,{useWebWorkers: false,compressionMethod: 8});
            //Copy Epub in NewEpub
            for (let element of EpubContent.filter(a => a.filename != "OEBPS/content.opf")) {
                if (oldCoverimgPath != null && element.filename === oldCoverimgPath) {
                    continue; // Skip old image
                }
                if (newCoverBlob != null && element.filename === "OEBPS/Text/Cover.xhtml") {
                    // Original cover existed, skip adding it here (we add the modified one below)
                    continue;
                }
                EpubZipWrite.add(element.filename, new zip.BlobReader(await element.getData(new zip.BlobWriter())));
            }
            
            if (newCoverBlob != null && newCoverimgPath != null) {
                EpubZipWrite.add(newCoverimgPath, new zip.BlobReader(newCoverBlob));
            }
            if (newCoverBlob != null && coverXhtmlFile.length > 0 && coverXhtmlFile[0].newXmlData) {
                EpubZipWrite.add(coverXhtmlFile[0].filename, new zip.TextReader(coverXhtmlFile[0].newXmlData));
            }
            
            let regex1 = opfFile.match(new RegExp("<dc:title>.+?</dc:creator>", "gs"));
            if ( regex1 == null) {
                ErrorLog.showErrorMessage(UIText.Error.errorEditMetadata);
                return;
            }
            let LibSaveMetadataString = "";
            LibSaveMetadataString += "<dc:title>"+LibTitleInput+"</dc:title>";
            LibSaveMetadataString += "<dc:language>"+LibLanguageInput+"</dc:language>";
            LibSaveMetadataString += "<dc:date>"+LibDateCreated+"</dc:date>";
            LibSaveMetadataString += "<dc:subject>"+LibSubjectInput+"</dc:subject>";
            LibSaveMetadataString += "<dc:description>"+LibDescriptionInput+"</dc:description>";
            LibSaveMetadataString += "<dc:creator opf:file-as=\""+LibAuthorInput+"\" opf:role=\"aut\">"+LibAuthorInput+"</dc:creator>";
            LibSaveMetadataString += "<dc:publisher>"+LibPublisherInput+"</dc:publisher>";

            opfFile = opfFile.replace(new RegExp("<dc:title>.+?</dc:creator>", "gs"), LibSaveMetadataString);

            EpubZipWrite.add("OEBPS/content.opf", new zip.TextReader(opfFile));
            let content = await EpubZipWrite.close();
            await Library.LibHandleUpdate(-1, content, await Library.LibGetFromStorage("LibStoryURL"+obj.dataset.libepubid), await Library.LibGetFromStorage("LibFilename"+obj.dataset.libepubid), obj.dataset.libepubid);
        } catch {
            ErrorLog.showErrorMessage(UIText.Error.errorEditMetadata);
            return;
        }
    }
    
    static async LibGetMetadata(libepubid) {
        let LibMetadata = [];
        try {
            let EpubReader = new zip.BlobReader(await Library.LibGetEpubBlob(libepubid));
            let EpubZip = new zip.ZipReader(EpubReader, {useWebWorkers: false});
            let EpubContent =  await EpubZip.getEntries();
            let opfFile = await EpubContent.filter(a => a.filename == "OEBPS/content.opf")[0].getData(new zip.TextWriter());
            
            let LibMetadataTags = ["dc:title", "dc:creator", "dc:language", "dc:subject", "dc:description", "dc:publisher"];
            let opfFileMatch;
            LibMetadataTags.forEach((element, index) => {
                LibMetadata[index] = "";
                if (( opfFileMatch = opfFile.match(new RegExp("<"+element+".*?>.*?</"+element+">", "gs"))) != null) {
                    LibMetadata[index] = opfFileMatch[0].replace(new RegExp("<"+element+".*?>"),"").replace(new RegExp("</"+element+">"),"");
                }
            });
            return LibMetadata;
        } catch {
            return LibMetadata;
        }
    }

    static LibShowLoadingText() {
        let LibRenderResult = document.getElementById("LibRenderResult");
        let LibRenderString = "";
        LibRenderString += "<div class='LibDivRenderWraper'>";
        LibRenderString += "<div class='warning'>";
        LibRenderString += document.getElementById("LibTemplateWarningInProgress").innerHTML;
        LibRenderString += "</div>";
        LibRenderString += "</div>";
        Library.AppendHtmlInDiv(LibRenderString, LibRenderResult, "LibDivRenderWraper");
    }

    static async LibHandleUpdate(objbtn, Blobdata, StoryURL, Filename, Id, NewChapterCount, chapterUrls) {
        if (Id == -1) {
            return Library.LibWithEpubLock("add", () =>
                Library.LibSaveBook(objbtn, Blobdata, StoryURL, Filename, Id, NewChapterCount, chapterUrls));
        }
        return Library.LibSaveBook(objbtn, Blobdata, StoryURL, Filename, Id, NewChapterCount, chapterUrls);
    }

    static async LibSaveBook(objbtn, Blobdata, StoryURL, Filename, Id, NewChapterCount, chapterUrls) {
        if (objbtn != -1) {
            Blobdata = objbtn.files[0];
            Filename = Blobdata.name.replace(".epub", "");
        }
        if (NewChapterCount == null) {
            NewChapterCount = 0;
        }
        let manualUpload = false;
        let id = Id;
        let newIds;
        if (-1 == id) {
            let CurrentLibStoryIds = await Library.LibGetStorageIDs();
            let HighestLibEpub = 0;
            CurrentLibStoryIds.forEach(element => {
                if (parseInt(element)>=HighestLibEpub) {
                    HighestLibEpub = parseInt(element)+1;
                }
            });
            id = HighestLibEpub;
            newIds = [...CurrentLibStoryIds, id];
            if (StoryURL == "") {
                StoryURL = await Library.LibGetSourceURL(Blobdata);
                manualUpload = true;
            }
        }
        let StorageNewChapterCount = await Library.LibGetFromStorage("LibNewChapterCount" + id);
        let IntStorageNewChapterCount = parseInt(StorageNewChapterCount || "0");
        const TotalNewChapterCount = NewChapterCount + Math.max(0, IntStorageNewChapterCount);

        const started = performance.now();
        // Derive the index from the actual EPUB, including skipped or split chapters.
        if (!chapterUrls) {
            try {
                chapterUrls = await Library.LibExtractChapterUrls(Blobdata);
            } catch (error) {
                console.warn("EPUB chapter index unavailable", error);
            }
        }
        await Library.LibStoreEpubBlob(id, Blobdata, {
            ...(newIds ? {LibArray: newIds} : {}),
            ["LibChapterIndex" + id]: chapterUrls ?? null,
            ["LibStoryURL" + id]: StoryURL,
            ["LibFilename" + id]: Filename,
            ["LibNewChapterCount" + id]: TotalNewChapterCount
        });
        Library.batchIds?.set(StoryURL, String(id));
        await Library.LibSaveCoverImgInStorage(id, Blobdata);
        console.debug("WebToEpub save including index and cover (ms)", performance.now() - started);
        if (manualUpload && chapterUrls?.length) {
            Library.userPreferences.readingList.setEpub(StoryURL, chapterUrls.at(-1));
        }
        // "Update all" renders the library once when it finishes instead of after every book
        if (!Library.LibBatchUpdateInProgress && !document.getElementById("hiddenBibSection").hidden) {
            const badge = document.getElementById("LibNewChapterCount" + id);
            if (badge && objbtn === -1 && Id != -1) {
                Library.LibRenderCount(id, TotalNewChapterCount);
            } else {
                await Library.LibRenderSavedEpubs();
            }
        }
    }

    static async LibGetSourceURL(EpubBlob) {
        try {
            let EpubReader = new zip.BlobReader(EpubBlob);
            let EpubZip = new zip.ZipReader(EpubReader, {useWebWorkers: false});
            let EpubContent =  await EpubZip.getEntries();
            let opfFile = await EpubContent.filter(a => a.filename == "OEBPS/content.opf")[0].getData(new zip.TextWriter());
            return (opfFile.match(/<dc:identifier id="BookId" opf:scheme="URI">.+?<\/dc:identifier>/)[0].replace(/<dc:identifier id="BookId" opf:scheme="URI">/,"").replace(/<\/dc:identifier>/,""));
        } catch {
            return "Paste URL here!";
        }
    }

    static LibBase64ToBytes(base64) {
        let byteString = atob(base64);
        let bytes = new Uint8Array(byteString.length);
        for (let i = 0; i < byteString.length; i++) {
            bytes[i] = byteString.charCodeAt(i);
        }
        return bytes;
    }

    static async LibConvertDataUrlToBlob(DataUrl) {
        let retblob;
        console.log("LibConvertDataUrlToBlob: input length", DataUrl?.length);
        try {
            var dataString = DataUrl.slice(("data:application/epub+zip;base64,").length);
            retblob = new Blob([Library.LibBase64ToBytes(dataString)], { type: "application/epub+zip" });
            console.log("LibConvertDataUrlToBlob: fast path blob size", retblob.size);
        } catch (e) {
            //In case the Epub is too big atob() fails and this messy method works with bigger files.
            console.warn("LibConvertDataUrlToBlob: fast path failed, falling back to zip.js re-encode", e);
            let Base64EpubReader = await new zip.Data64URIReader(DataUrl);
            let Base64EpubZip = new zip.ZipReader(Base64EpubReader, {useWebWorkers: false});
            
            let Base64EpubContent = await Base64EpubZip.getEntries();
            Base64EpubContent = Base64EpubContent.filter(a => a.directory == false);

            let BlobEpubWriter = new zip.BlobWriter("application/epub+zip");
            let BlobEpubZip = new zip.ZipWriter(BlobEpubWriter,{useWebWorkers: false,compressionMethod: 8});
            //Copy Base64Epub in BlobEpub
            for (let element of Base64EpubContent) {
                if (element.filename == "mimetype") {
                    BlobEpubZip.add(element.filename, new zip.TextReader(await element.getData(new zip.TextWriter())), {compressionMethod: 0});
                    continue;
                }
                BlobEpubZip.add(element.filename, new zip.BlobReader(await element.getData(new zip.BlobWriter())));
            }
            retblob = await BlobEpubZip.close();
            console.log("LibConvertDataUrlToBlob: fallback path blob size", retblob.size);
        }
        return retblob;
    }

    
    static async LibDeleteEpub(objbtn) {
        const id = objbtn.dataset.libepubid;
        await Library.LibWithEpubLock("add", async () => {
            await Library.LibDeleteEpubData(id);
            await Library.LibRemoveStorageIDs(id);
        });
        Library.userPreferences.readingList.tryDeleteEpubAndSave(document.getElementById("LibStoryURL" + objbtn.dataset.libepubid).value);
        Library.LibRenderSavedEpubs();
    }

    static async LibSelectChapters(parser, id) {
        const chapters = [...parser.state.webPages.values()];
        const saved = id === -1 ? [] : await Library.LibReadChapterUrls(id);
        const selected = await LibraryChapterPicker.choose(chapters, new Set(saved), id === -1);
        if (!selected?.length) return null;
        const urls = new Set(selected.map(c => c.sourceUrl));
        for (const chapter of chapters) {
            chapter.isIncludeable = urls.has(chapter.sourceUrl);
            if (chapter.row) ChapterUrlsUI.setRowCheckboxState(chapter.row, chapter.isIncludeable);
        }
        return {id, urls, chapters};
    }

    static async LibChooseChapters(id) {
        Library.LibClearFields();
        Library.LibStatus(id, "");
        try {
            let url = await Library.LibGetFromStorage("LibStoryURL" + id);
            document.getElementById("startingUrlInput").value = url;
            let action = {dataset: {libclick: "yes"}, bookId: id};
            await main.onLoadAndAnalyseButtonClick.call(action);
            let parser = main.getCurrentParser();
            if (!parser?.state.webPages.size) {
                return;
            }
            action.selection = await Library.LibSelectChapters(parser, id);
            if (!action.selection) return;
            await Library.LibRunUpdate(action);
        } catch (error) {
            ErrorLog.showErrorMessage(error);
        } finally {
            window.workInProgress = false;
            Library.LibClearFields();
        }
    }

    static async LibUpdateNewChapter(objbtn) {
        let LibGetURL = ["LibStoryURL" + objbtn.dataset.libepubid];
        Library.LibClearFields();
        let obj = {};
        obj.bookId = objbtn.dataset.libepubid;
        Library.LibStatus(obj.bookId, "");
        obj.dataset = {};
        obj.dataset.libclick = "yes";
        document.getElementById("startingUrlInput").value = await Library.LibGetFromStorage(LibGetURL);
        await main.onLoadAndAnalyseButtonClick.call(obj);
        try {
            const parser = main.getCurrentParser();
            if (!parser?.state.webPages.size) {
                Library.LibStatus(obj.bookId, "Could not load the chapter list");
                return;
            }
            if (![...parser.state.webPages.values()].some(c => c.isIncludeable)) {
                Library.LibStatus(obj.bookId, "No new chapters selected for download");
                return;
            }
            await Library.LibRunUpdate(obj);
        } catch (error) {
            ErrorLog.showErrorMessage(error);
        } finally {
            window.workInProgress = false;
            Library.LibClearFields();
        }
    }

    static LibSearchNewChapter(objbtn) {
        let LibGetURL = ["LibStoryURL" + objbtn.dataset.libepubid];
        chrome.storage.local.get(LibGetURL, function(items) {
            Library.LibClearFields();
            document.getElementById("startingUrlInput").value = items[LibGetURL];
            //document.getElementById("libinvisbutton").click();
            // load page via XmlHTTPRequest
            main.onLoadAndAnalyseButtonClick().then(function() {
            },function(e) {
                ErrorLog.showErrorMessage(e);
            });
        });
    }

    static LibDownload(objbtn) {
        let LibGetFileAndName = ["LibFilename" + objbtn.dataset.libepubid];
        chrome.storage.local.get(LibGetFileAndName, async function(items) {
            let userPreferences = UserPreferences.readFromLocalStorage();
            let overwriteExisting = userPreferences.overwriteExistingEpub.value;
            let backgroundDownload = userPreferences.noDownloadPopup.value;
            let LibRemove = ["LibNewChapterCount" + objbtn.dataset.libepubid];
            chrome.storage.local.remove(LibRemove);
            document.getElementById("LibNewChapterCount"+objbtn.dataset.libepubid).innerHTML = "";
            let blobdata = await Library.LibGetEpubBlob(objbtn.dataset.libepubid);
            return Download.save(blobdata, (items["LibFilename" + objbtn.dataset.libepubid] + ".epub").trim(), overwriteExisting, backgroundDownload);
        });
    }

    static LibClearFields() {
        main.resetUI();
    }
    
    static async Libupdateall(links = null, firstOnly = false) {
        if (Library.LibBatchUpdateInProgress) return;
        const root = document.getElementById("LibRenderResult");
        root.inert = true;
        const issues = [];
        const previous = ErrorLog.SuppressErrorLog;
        ErrorLog.SuppressErrorLog = true;
        Library.LibBatchUpdateInProgress = true;
        try {
            const ids = await Library.LibGetStorageIDs();
            const values = await Library.LibGetFromStorageArray(ids.map(id => "LibStoryURL" + id));
            Library.batchIds = new Map(ids.map(id => [values["LibStoryURL" + id], String(id)]));
            const action = {dataset: {libclick: "yes", libsuppressErrorLog: true}};
            for (const url of links ?? ids.map(id => values["LibStoryURL" + id])) {
                Library.LibClearFields();
                document.getElementById("startingUrlInput").value = url;
                ErrorLog.clearHistory();
                try {
                    await main.onLoadAndAnalyseButtonClick.call(action);
                    const parser = main.getCurrentParser();
                    if (!parser?.state.webPages.size) {
                        if (parser) await parser.rateLimitDelay();
                        throw new Error("Could not load chapter list");
                    }
                    if (firstOnly) {
                        let first = true;
                        for (const page of parser.state.webPages.values()) {
                            page.isIncludeable = first;
                            first = false;
                        }
                    }
                    if (![...parser.state.webPages.values()].some(c => c.isIncludeable)) {
                        await parser.rateLimitDelay();
                        continue;
                    }
                    await main.fetchContentAndPackEpub.call(action);
                    if (ErrorLog.dumpHistory()) issues.push(url + " — " + ErrorLog.dumpHistory());
                } catch (error) {
                    issues.push(url + " — " + error.message);
                    window.workInProgress = false;
                }
            }
        } finally {
            Library.batchIds = null;
            Library.LibBatchUpdateInProgress = false;
            ErrorLog.SuppressErrorLog = previous;
            Library.LibClearFields();
            root.inert = false;
            await Library.LibRenderSavedEpubs();
        }
        if (issues.length) ErrorLog.showErrorMessage("Library update issues\n" + issues.join("\n"));
    }
    
    static getURLsFromList() {
        let inputvalue = document.getElementById("LibAddListToLibraryInput").value;
        let lines = inputvalue.split("\n");
        lines = lines.filter(a => a.trim() != "").map(a => a.trim()).filter(a => URL.canParse(a));
        return lines;
    }
    
    static LibAddListToLibrary() {
        return Library.Libupdateall(Library.getURLsFromList());
    }

    static LibAddListToLibraryPaused() {
        return Library.Libupdateall(Library.getURLsFromList(), true);
    }
    
    static async Libexportall() {
        Library.LibShowLoadingText();
        try {
            const ids = await Library.LibGetStorageIDs();
            const stories = await Library.LibGetFromStorageArray(ids.map(id => "LibStoryURL" + id));
            const storyUrls = new Set(Object.values(stories));
            const readingList = new ReadingList();
            readingList.readFromLocalStorage();
            const fileReadingList = { ReadingList: JSON.parse(readingList.toJson()) };
            fileReadingList.ReadingList.epubs = fileReadingList.ReadingList.epubs.filter(epub => storyUrls.has(epub.toc));
            const zipWriter = new zip.ZipWriter(new zip.BlobWriter("application/zip"), { useWebWorkers: false });

            await zipWriter.add("LibraryVersion.txt", new zip.TextReader("2"));
            await zipWriter.add("LibraryCountEntries.txt", new zip.TextReader(String(ids.length)));
            ProgressBar.setMax(ids.length);
            for (let i = 0; i < ids.length; i++) {
                ProgressBar.setValue(i);
                const id = ids[i];
                const prefix = "Library/" + i + "/";
                const metadata = await Library.LibGetFromStorageArray(
                    ["LibCover", "LibFilename", "LibNewChapterCount"].map(key => key + id));
                await zipWriter.add(prefix + "LibCover", new zip.TextReader(metadata["LibCover" + id] ?? ""));
                await zipWriter.add(prefix + "LibEpub", new zip.BlobReader(await Library.LibGetEpubExportBlob(id)));
                await zipWriter.add(prefix + "LibFilename", new zip.TextReader(metadata["LibFilename" + id]));
                await zipWriter.add(prefix + "LibStoryURL", new zip.TextReader(stories["LibStoryURL" + id]));
                await zipWriter.add(prefix + "LibNewChapterCount",
                    new zip.TextReader(String(metadata["LibNewChapterCount" + id] ?? "0")));
            }
            await zipWriter.add("ReadingList.json", new zip.TextReader(JSON.stringify(fileReadingList)));
            await Download.save(await zipWriter.close(), "Libraryexport.zip");
            ProgressBar.setValue(ids.length);
        } catch (error) {
            ErrorLog.showErrorMessage(error);
        } finally {
            Library.LibRenderSavedEpubs();
        }
    }

    static async LibHandelImport(objbtn) {
        const file = objbtn.files[0];
        if (!file) {
            return;
        }
        Library.LibShowLoadingText();
        try {
            if (/\.zip$/i.test(file.name)) {
                await Library.LibWithEpubLock("add", () => Library.LibFileReaderloadImport(file));
            } else {
                const json = JSON.parse(await file.text());
                await Library.LibWithEpubLock("add", () => Library.LibFileReaderloadImportLegacy(json));
            }
        } catch (error) {
            ErrorLog.showErrorMessage(error);
        } finally {
            Library.LibRenderSavedEpubs();
        }
    }

    static LibNextImportId(ids) {
        return ids.reduce((next, id) => Math.max(next, Number(id) + 1), 0);
    }

    static async LibFileReaderloadImport(blob) {
        const zipReader = new zip.ZipReader(new zip.BlobReader(blob), { useWebWorkers: false });
        try {
            const entries = new Map((await zipReader.getEntries()).map(entry => [entry.filename, entry]));
            const text = (path) => entries.get(path)?.getData(new zip.TextWriter());
            const version = await text("LibraryVersion.txt");
            if (version == null) {
                throw new Error("Missing library export version");
            }

            const count = Number(await text("LibraryCountEntries.txt"));
            const readingList = JSON.parse(await text("ReadingList.json"));
            const ids = await Library.LibGetStorageIDs();
            let id = Library.LibNextImportId(ids);
            ProgressBar.setMax(count);
            for (let i = 0; i < count; i++) {
                ProgressBar.setValue(i);
                const prefix = "Library/" + i + "/";
                const metadata = {
                    LibArray: [...ids, id],
                    ["LibCover" + id]: await text(prefix + "LibCover"),
                    ["LibFilename" + id]: await text(prefix + "LibFilename"),
                    ["LibStoryURL" + id]: await text(prefix + "LibStoryURL"),
                    ["LibNewChapterCount" + id]: await text(prefix + "LibNewChapterCount") ?? "0"
                };
                const epubEntry = entries.get(prefix + "LibEpub");
                if (!epubEntry) {
                    throw new Error("Missing EPUB in library export entry " + i);
                }
                const dataUrl = await epubEntry.getData(new zip.BlobWriter());
                await Library.LibSetEpubExportBlob(id, dataUrl, metadata);
                ids.push(id++);
            }
            ProgressBar.setValue(count);
            Library.userPreferences.loadReadingListFromJson(readingList);
        } finally {
            await zipReader.close();
        }
    }

    static async LibFileReaderloadImportLegacy(json) {
        const ids = await Library.LibGetStorageIDs();
        let id = Library.LibNextImportId(ids);
        for (const book of json.Library) {
            await Library.LibSetEpubData(id, book.LibEpub, {
                LibArray: [...ids, id],
                ["LibStoryURL" + id]: book.LibStoryURL,
                ["LibCover" + id]: book.LibCover,
                ["LibFilename" + id]: book.LibFilename
            });
            ids.push(id++);
        }
        Library.userPreferences.loadReadingListFromJson(json);
    }
    static LibShowTitle(input) {
        document.getElementById("LibTitle" + input.dataset.libepubid).textContent = input.value.replaceAll("_", " ");
    }

    static LibSaveTextURLChange(obj) {
        if (obj.id.startsWith("LibFilename")) Library.LibShowTitle(obj);
        let LibGetFileAndName = obj.id;
        chrome.storage.local.set({
            [LibGetFileAndName]: obj.value
        });
    }

    static LibShowTextURLWarning(obj) {
        let LibTemplateWarningURLChange = document.getElementById("LibTemplateWarningURLChange").innerHTML;
        let LibWarningElement = document.getElementById("LibURLWarning"+obj.dataset.libepubid);
        LibWarningElement.textContent = LibTemplateWarningURLChange;
    }

    static LibHideTextURLWarning(obj) {
        document.getElementById("LibURLWarning"+obj.dataset.libepubid).textContent = "";
    }

    static async LibGetAllLibStorageKeys(Substring, AllStorageKeysList) {
        return new Promise((resolve) => {
            if (AllStorageKeysList == undefined) {
                chrome.storage.local.get(null, function(items) {
                    let AllStorageKeys = Object.keys(items);
                    let AllLibStorageKeys = [];
                    for (let i = 0, end = AllStorageKeys.length; i < end; i++) {
                        if (AllStorageKeys[i].includes(Substring)) {
                            AllLibStorageKeys.push(AllStorageKeys[i]);
                        }   
                    }
                    resolve(AllLibStorageKeys);
                });
            } else {
                let AllLibStorageKeys = [];
                for (let i = 0, end = AllStorageKeysList.length; i < end; i++) {
                    if (AllStorageKeysList[i].includes(Substring)) {
                        AllLibStorageKeys.push(AllStorageKeysList[i]);
                    }   
                }
                resolve(AllLibStorageKeys);
            }
        });
    }

    static async LibGetFromStorageArray(keys) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.get(keys, (items) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else {
                    resolve(items);
                }
            });
        });
    }

    static async LibGetFromStorage(key) {
        return (await Library.LibGetFromStorageArray(key))[key];
    }

    static LibBatchUpdateInProgress = false;
    static LIB_EPUB_CHUNK_MARKER_PREFIX = "LIBCHUNKED:";
    static LIB_EPUB_DATA_URL_PREFIX = "data:application/epub+zip;base64,";
    static LIB_EPUB_BLOB_CHUNK_BYTES = 3 * 1000 * 1000;
    static LIB_EPUB_CHUNK_SIZE = 4 * 1000 * 1000;
    static LibEpubLocks = new Map();

    static async LibWithEpubLock(id, action) {
        const name = "WebToEpub library book " + id;
        if (navigator.locks) {
            return navigator.locks.request(name, action);
        }

        const pending = Library.LibEpubLocks.get(name) ?? Promise.resolve();
        const result = pending.then(action);
        const settled = result.catch(() => {});
        Library.LibEpubLocks.set(name, settled);
        try {
            return await result;
        } finally {
            if (Library.LibEpubLocks.get(name) === settled) {
                Library.LibEpubLocks.delete(name);
            }
        }
    }

    static LibEpubChunkKeys(id, marker) {
        if (typeof marker !== "string" || !marker.startsWith(Library.LIB_EPUB_CHUNK_MARKER_PREFIX)) {
            return [];
        }
        const descriptor = marker.slice(Library.LIB_EPUB_CHUNK_MARKER_PREFIX.length);
        const match = /^(?:([a-f0-9-]+):)?([1-9][0-9]*)$/.exec(descriptor);
        if (!match || !Number.isSafeInteger(Number(match[2]))) {
            throw new Error("Invalid library EPUB marker for book " + id);
        }
        const prefix = "LibChunk" + id + "_" + (match[1] ? match[1] + "_" : "");
        return Array.from({ length: Number(match[2]) }, (_, index) => prefix + index);
    }

    static LibSetStorageOrThrow(items, context) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.set(items, () => {
                if (chrome.runtime.lastError) {
                    reject(new Error("Could not save " + context + ": " + chrome.runtime.lastError.message));
                } else {
                    resolve();
                }
            });
        });
    }

    static LibRemoveStorageOrThrow(keys) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.remove(keys, () => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else {
                    resolve();
                }
            });
        });
    }

    static async LibRecoverEpubWrite(id, marker, journal) {
        if (!journal) {
            return;
        }
        // The marker points to a complete book. If the new marker never became
        // active, only the staged chunks can be discarded.
        const obsolete = (marker ?? null) === journal.next ? journal.previous : journal.next;
        const keys = Library.LibEpubChunkKeys(id, obsolete);
        if (keys.length) {
            await Library.LibRemoveStorageOrThrow(keys);
        }
        await Library.LibRemoveStorageOrThrow("LibPending" + id);
    }

    // The active reference and chapter metadata are published together. Until then
    // a reader sees the previous generation. Legacy EPUBs stay untouched as backups.
    static async LibBlobReference(id, readOnly = false) {
        const refKey = "LibBlobRef" + id;
        const journalKey = "LibBlobPending" + id;
        const state = await Library.LibGetFromStorageArray([refKey, journalKey]);
        const ref = state[refKey];
        if (ref && (ref.version !== 1 || !ref.key?.startsWith(id + ":"))) {
            throw new Error("Unsupported IndexedDB reference for book " + id);
        }
        const journal = state[journalKey];
        if (journal && !readOnly) {
            const obsolete = (ref?.key ?? null) === journal.next ? journal.previous : journal.next;
            if (obsolete && obsolete !== ref?.key) await LibraryBlobStore.remove(obsolete);
            await Library.LibRemoveStorageOrThrow(journalKey);
        }
        return ref;
    }

    static async LibPublishBlob(id, blob, previous, metadata, migrated = false) {
        if (!(blob instanceof Blob) || !blob.size) throw new Error("Empty EPUB for book " + id);
        const key = id + ":" + crypto.randomUUID();
        const journalKey = "LibBlobPending" + id;
        await Library.LibSetStorageOrThrow({
            [journalKey]: {next: key, previous: previous?.key ?? null}
        }, journalKey);
        try {
            await LibraryBlobStore.put(key, blob);
            await LibraryBlobStore.verify(key, blob);
            await Library.LibSetStorageOrThrow({
                ...metadata,
                ["LibBlobRef" + id]: {version: 1, key, size: blob.size, migrated}
            }, "EPUB pointer for " + id);
        } finally {
            // Re-read the committed pointer even if publication reported an error.
            await Library.LibBlobReference(id).catch(error => console.warn("Deferred EPUB cleanup", error));
        }
    }

    static LibStoreEpubBlob(id, blob, metadata) {
        return Library.LibWithEpubLock(id, async () => {
            const ref = await Library.LibBlobReference(id);
            // A stale library list must never cause an add/import to overwrite
            // an unlisted book. A normal update does not publish a new ID list.
            if (metadata?.LibArray && (ref || await Library.LibGetFromStorage("LibEpub" + id) != null)) {
                throw new Error("Library book " + id + " already exists. No book was overwritten.");
            }
            await Library.LibPublishBlob(id, blob, ref, {["LibChapterIndex" + id]: null, ...metadata});
        });
    }

    static LibSetEpubData(id, dataUrlString, metadata) {
        if (!dataUrlString) throw new Error("Missing EPUB data for book " + id);
        return Library.LibSetEpubExportBlob(id, new Blob([dataUrlString]), metadata);
    }

    static LibBlobSliceToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.onabort = () => reject(new Error("Could not encode library EPUB"));
            reader.readAsDataURL(blob);
        });
    }

    static async LibReadLegacyBlob(id, snapshot) {
        const epubKey = "LibEpub" + id;
        const journalKey = "LibPending" + id;
        const stored = snapshot ?? await Library.LibGetFromStorageArray([epubKey, journalKey]);
        const marker = stored[epubKey];
        await Library.LibRecoverEpubWrite(id, marker, stored[journalKey]).catch(console.warn);
        if (typeof marker !== "string") throw new Error("No saved EPUB for book " + id);
        const keys = Library.LibEpubChunkKeys(id, marker);
        const parts = [];
        for (const key of keys) {
            const chunk = await Library.LibGetFromStorage(key);
            if (!chunk) throw new Error("Missing library EPUB chunk " + key);
            parts.push(new Blob([Library.LibDecodeEpubChunk(chunk)]));
        }
        if (!keys.length) {
            const size = Library.LIB_EPUB_CHUNK_SIZE;
            for (let i = marker.indexOf(",") + 1; i < marker.length; i += size) {
                parts.push(new Blob([Library.LibDecodeEpubChunk(marker.slice(i, i + size))]));
            }
        }
        return new Blob(parts, {type: "application/epub+zip"});
    }

    static async LibGetEpubExportBlob(id) {
        // Keep the version 2 backup representation readable by previous releases.
        const blob = await Library.LibGetEpubBlob(id);
        const parts = [Library.LIB_EPUB_DATA_URL_PREFIX];
        const size = Library.LIB_EPUB_BLOB_CHUNK_BYTES;
        for (let i = 0; i < blob.size; i += size) {
            const encoded = await Library.LibBlobSliceToBase64(blob.slice(i, i + size));
            parts.push(new Blob([encoded.slice(encoded.indexOf(",") + 1)]));
        }
        return new Blob(parts);
    }

    static async LibSetEpubExportBlob(id, blob, metadata) {
        const header = await blob.slice(0, 256).text();
        const start = header.indexOf(",") + 1;
        if (!header || (header.startsWith("data:") && !start)) throw new Error("Missing EPUB data for book " + id);
        const size = Library.LIB_EPUB_CHUNK_SIZE;
        const parts = [];
        for (let i = start; i < blob.size; i += size) {
            const encoded = await blob.slice(i, i + size).text();
            parts.push(new Blob([Library.LibDecodeEpubChunk(encoded)]));
        }
        await Library.LibStoreEpubBlob(id, new Blob(parts, {type: "application/epub+zip"}), metadata);
    }

    static LibGetEpubBlob(id, consume = blob => blob, requireMigration = false) {
        return Library.LibWithEpubLock(id, async () => {
            let ref;
            try {
                ref = await Library.LibBlobReference(id);
            } catch (error) {
                if (requireMigration) throw error;
                // A cleanup failure must not prevent reading the active copy.
                ref = await Library.LibBlobReference(id, true);
                if (!ref || ref.migrated) return consume(await Library.LibReadLegacyBlob(id));
            }
            if (ref) {
                try {
                    const blob = await LibraryBlobStore.get(ref.key);
                    if (blob?.size !== ref.size) throw new Error("Missing or incomplete IndexedDB book " + id);
                    return consume(blob);
                } catch (error) {
                    // An updated book may have chapters absent from the original.
                    // Never silently substitute an older edition.
                    if (!ref.migrated) throw error;
                }
            }
            const original = await Library.LibReadLegacyBlob(id);
            try {
                await Library.LibPublishBlob(id, original, ref, {}, true);
            } catch (error) {
                if (requireMigration) throw error;
                console.warn("Using original library EPUB", id, error);
            }
            return consume(original);
        });
    }

    static async LibMigrateBooks() {
        const result = document.getElementById("libMigrationStatus");
        const root = document.getElementById("LibRenderResult");
        root.inert = true;
        const failed = [];
        try {
            const ids = await Library.LibGetStorageIDs();
            let done = 0;
            for (const id of ids) {
                result.textContent = " Checking " + (++done) + " of " + ids.length;
                try {
                    await Library.LibGetEpubBlob(id, () => undefined, true);
                } catch (error) {
                    failed.push(id + " — " + error.message);
                }
            }
            result.textContent = " " + (done - failed.length) + " of " + done + " in IndexedDB. Originals retained.";
            result.dispatchEvent(new Event("migrationcomplete"));
            if (failed.length) ErrorLog.showErrorMessage("Could not copy books\n" + failed.join("\n"));
        } catch (error) {
            ErrorLog.showErrorMessage(error);
        } finally {
            root.inert = false;
        }
    }

    static LibDecodeEpubChunk(chunk) {
        return Uint8Array.fromBase64 ? Uint8Array.fromBase64(chunk) : Library.LibBase64ToBytes(chunk);
    }

    static async LibDeleteEpubData(id) {
        return Library.LibWithEpubLock(id, async () => {
            const ref = await Library.LibBlobReference(id);
            const epubKey = "LibEpub" + id;
            const journalKey = "LibPending" + id;
            const stored = await Library.LibGetFromStorageArray([epubKey, journalKey]);
            const marker = stored[epubKey];
            await Library.LibRecoverEpubWrite(id, marker, stored[journalKey]);
            const chunkKeys = Library.LibEpubChunkKeys(id, marker);
            if (chunkKeys.length) {
                await Library.LibSetStorageOrThrow({ [journalKey]: { next: null, previous: marker } }, journalKey);
            }
            if (ref) {
                await Library.LibSetStorageOrThrow({
                    ["LibBlobPending" + id]: {next: null, previous: ref.key}
                }, "delete book " + id);
            }
            await Library.LibRemoveStorageOrThrow([epubKey, "LibChapterIndex" + id, "LibBlobRef" + id,
                "LibStoryURL" + id, "LibFilename" + id, "LibCover" + id, "LibNewChapterCount" + id]);
            if (ref) await Library.LibBlobReference(id);
            if (chunkKeys.length) {
                await Library.LibRecoverEpubWrite(id, null, { next: null, previous: marker });
            }
        });
    }
    static AppendHtmlInDiv(HTMLstring, DivObjectInject, DivClassWraper ) {
        let parsed = util.sanitize(HTMLstring);
        let tags = parsed.getElementsByClassName(DivClassWraper);
        DivObjectInject.innerHTML = "";
        for (let  tag of tags) {
            DivObjectInject.appendChild(tag);
        }
    }

    static async LibFindStoryId(url) {
        if (Library.batchIds) return Library.batchIds.get(url) ?? -1;
        let CurrentLibStoryIds = await Library.LibGetStorageIDs();
        let CurrentLibStoryURLKeys = CurrentLibStoryIds.map(a => "LibStoryURL" + a);
        let CurrentLibStoryURLs = await Library.LibGetFromStorageArray(CurrentLibStoryURLKeys);
        let LibidURL = -1;
        for (let i = 0; i < CurrentLibStoryURLKeys.length; i++) {
            if (CurrentLibStoryURLs[CurrentLibStoryURLKeys[i]] == url) {
                LibidURL = CurrentLibStoryURLKeys[i].replace("LibStoryURL","");
                continue;
            }
        }
        return LibidURL;
    }

    static async LibGetSourceChapterList(url) {
        const id = await Library.LibFindStoryId(url);
        return id === -1 ? null : Library.LibReadChapterUrls(id);
    }

    static async LibReadChapterUrls(LibidURL) {
        const key = "LibChapterIndex" + LibidURL;
        const cached = await Library.LibGetFromStorage(key);
        if (Array.isArray(cached)) return cached;
        // Keep the lazy index rebuild under the same lock as the payload read.
        return Library.LibGetEpubBlob(LibidURL, async blob => {
            const urls = await Library.LibExtractChapterUrls(blob);
            await Library.LibSetStorageOrThrow({[key]: urls}, key).catch(error => console.warn(error));
            return urls;
        });
    }

    static async LibExtractChapterUrls(blob) {
        const reader = new zip.ZipReader(new zip.BlobReader(blob), {useWebWorkers: false});
        try {
            const entry = (await reader.getEntries()).find(e => e.filename === "OEBPS/content.opf");
            const xml = await entry.getData(new zip.TextWriter());
            return Library.LibUrlsFromOpf(new DOMParser().parseFromString(xml, "application/xml"));
        } finally {
            await reader.close();
        }
    }

    static LibUrlsFromOpf(opf) {
        return [...opf.querySelectorAll("spine itemref")].map(ref => ref.getAttribute("idref"))
            .filter(id => /^xhtml\d+$/.test(id))
            .map(id => opf.getElementById("id." + id)?.textContent).filter(Boolean);
    }
}
