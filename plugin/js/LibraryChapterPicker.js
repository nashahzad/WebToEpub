// Ai generated + GPT-5.6
"use strict";

let libraryChapterPickerDialogCounter = 0;

class LibraryChapterPicker { // eslint-disable-line no-unused-vars
    /**
     * Show a chapter picker for a library update.
     *
     * @param {Array<Object>} chapters parser.state.webPages values
     * @param {Set<string>} storedUrls URLs already present in the library
     * @returns {Promise<Array<Object>|null>} selected chapters, or null on cancel
     */
    static async choose(chapters, storedUrls, newBook = false) {
        if (!Array.isArray(chapters) || chapters.length === 0) {
            return [];
        }

        const savedUrls = storedUrls instanceof Set ? storedUrls : new Set();
        const dialog = document.createElement("dialog");
        dialog.className = "libraryPicker";
        const dialogNumber = ++libraryChapterPickerDialogCounter;
        const titleId = "library-chapter-picker-title-" + dialogNumber;
        const title = document.createElement("h2");
        title.id = titleId;
        title.textContent = newBook ? "Choose chapters to add to Library" : "Choose chapters";
        dialog.setAttribute("aria-labelledby", titleId);

        const form = document.createElement("form");
        form.method = "dialog";

        const description = document.createElement("p");
        description.textContent = "Changing either endpoint selects only that range, including both ends. Adjust individual checkboxes below." +
            (newBook ? " Only checked chapters will be added." : " Saved chapters are refreshed in place. Unchecked chapters stay in the book.");
        form.appendChild(description);

        const rangeFieldset = document.createElement("fieldset");
        const rangeLegend = document.createElement("legend");
        rangeLegend.textContent = "Chapter range";
        rangeFieldset.appendChild(rangeLegend);

        const fromLabel = document.createElement("label");
        fromLabel.textContent = "From ";
        const fromSelect = document.createElement("select");
        fromSelect.setAttribute("aria-label", "From chapter");
        fromLabel.appendChild(fromSelect);

        const throughLabel = document.createElement("label");
        throughLabel.textContent = " Through ";
        const throughSelect = document.createElement("select");
        throughSelect.setAttribute("aria-label", "Through chapter");
        throughLabel.appendChild(throughSelect);

        // Display newest first, but keep option values and checkboxes in reading order.
        for (let index = chapters.length - 1; index >= 0; index--) {
            const chapterTitle = LibraryChapterPicker.chapterTitle(chapters[index], index);
            const fromOption = document.createElement("option");
            fromOption.value = String(index);
            fromOption.textContent = chapterTitle;
            fromSelect.appendChild(fromOption);

            const throughOption = document.createElement("option");
            throughOption.value = String(index);
            throughOption.textContent = chapterTitle;
            throughSelect.appendChild(throughOption);
        }

        const selectRangeButton = document.createElement("button");
        selectRangeButton.type = "button";
        selectRangeButton.textContent = "Clear selection";
        rangeFieldset.append(fromLabel, throughLabel, selectRangeButton);
        form.appendChild(rangeFieldset);

        const chapterFieldset = document.createElement("fieldset");
        const chapterLegend = document.createElement("legend");
        chapterLegend.textContent = "Chapters to include";
        chapterFieldset.appendChild(chapterLegend);
        const checkboxes = [];

        for (let index = chapters.length - 1; index >= 0; index--) {
            const chapter = chapters[index];
            const label = document.createElement("label");
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = String(index);
            checkbox.checked = !savedUrls.has(chapter.sourceUrl) && (chapter.isIncludeable ?? true);
            checkbox.setAttribute("aria-label", LibraryChapterPicker.chapterTitle(chapter, index));

            const chapterText = document.createElement("span");
            chapterText.textContent = " " + LibraryChapterPicker.chapterTitle(chapter, index) + " ";
            const state = document.createElement("span");
            state.textContent = savedUrls.has(chapter.sourceUrl) ? "Saved" : "New";
            state.setAttribute("aria-label", state.textContent);
            label.append(checkbox, chapterText, state);
            chapterFieldset.appendChild(label);
            checkboxes[index] = checkbox;
        }
        form.appendChild(chapterFieldset);
        chapterFieldset.className = "chapterChoices";
        const firstChecked = checkboxes.findIndex(box => box.checked);
        fromSelect.value = String(firstChecked);
        throughSelect.value = String(checkboxes.map(box => box.checked).lastIndexOf(true));

        const actions = document.createElement("div");
        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.textContent = "Cancel";
        const confirmButton = document.createElement("button");
        confirmButton.type = "button";
        confirmButton.textContent = "Confirm";
        actions.append(cancelButton, confirmButton);
        form.appendChild(actions);
        dialog.append(title, form);

        document.body.appendChild(dialog);
        const close = (selection) => {
            if (dialog.parentNode) {
                dialog.parentNode.removeChild(dialog);
            }
            return selection;
        };

        return new Promise((resolve) => {
            let settled = false;
            const finish = (selection) => {
                if (settled) return;
                settled = true;
                resolve(close(selection));
            };

            const updateCount = () => {
                const count = checkboxes.filter(box => box.checked).length;
                confirmButton.disabled = !count;
                confirmButton.textContent = (newBook ? "Add to Library (" : "Update selected (") + count + ")";
            };
            const applyRange = () => {
                const first = Number(fromSelect.value);
                const last = Number(throughSelect.value);
                checkboxes.forEach((box, index) => {
                    box.checked = first <= index && index <= last;
                });
                chapterFieldset.scrollTop = checkboxes[last].parentElement.offsetTop - chapterFieldset.offsetTop;
                updateCount();
            };
            fromSelect.onchange = () => {
                if (!throughSelect.value || Number(throughSelect.value) < Number(fromSelect.value)) throughSelect.value = fromSelect.value;
                applyRange();
            };
            throughSelect.onchange = () => {
                if (!fromSelect.value || Number(fromSelect.value) > Number(throughSelect.value)) fromSelect.value = throughSelect.value;
                applyRange();
            };
            chapterFieldset.onchange = updateCount;
            updateCount();
            selectRangeButton.addEventListener("click", () => {
                fromSelect.selectedIndex = throughSelect.selectedIndex = -1;
                checkboxes.forEach(box => box.checked = false);
                updateCount();
            });
            cancelButton.addEventListener("click", () => finish(null));
            confirmButton.addEventListener("click", () => {
                const selected = [];
                for (let index = 0; index < chapters.length; index++) {
                    if (checkboxes[index].checked) selected.push(chapters[index]);
                }
                finish(selected);
            });
            dialog.addEventListener("cancel", (event) => {
                event.preventDefault();
                finish(null);
            });
            dialog.addEventListener("close", () => finish(null));

            if (typeof dialog.showModal === "function") {
                dialog.showModal();
            } else {
                dialog.setAttribute("open", "");
            }
            fromSelect.focus();
        });
    }

    static chapterTitle(chapter, index) {
        return String(chapter?.title ?? "Chapter " + (index + 1));
    }
}
