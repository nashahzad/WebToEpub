"use strict";

class LibraryBlobStore { // eslint-disable-line no-unused-vars
    static open() {
        if (this.connection) {
            return this.connection;
        }

        const connection = new Promise((resolve, reject) => {
            const request = indexedDB.open("WebToEpubLibrary", 1);
            let blocked = false;
            request.onupgradeneeded = () => request.result.createObjectStore("epubs");
            request.onerror = () => reject(request.error);
            request.onblocked = () => {
                blocked = true;
                reject(new Error("The EPUB library database is blocked by another connection."));
            };
            request.onsuccess = () => {
                const database = request.result;
                if (blocked) {
                    database.close();
                    return;
                }

                const forgetConnection = () => {
                    if (this.connection === connection) {
                        this.connection = undefined;
                    }
                };
                database.onclose = forgetConnection;
                database.onversionchange = () => {
                    database.close();
                    forgetConnection();
                };
                resolve(database);
            };
        });

        this.connection = connection;
        connection.catch(() => {
            if (this.connection === connection) {
                this.connection = undefined;
            }
        });
        return connection;
    }

    static async transaction(mode, operation) {
        const connection = this.open();
        const database = await connection;
        const options = mode === "readwrite" ? {durability: "strict"} : {};
        let transaction;
        try {
            transaction = database.transaction("epubs", mode, options);
        } catch (error) {
            if (error.name !== "InvalidStateError") {
                throw error;
            }
            if (this.connection === connection) {
                this.connection = undefined;
            }
            database.close();
            transaction = (await this.open()).transaction("epubs", mode, options);
        }

        return new Promise((resolve, reject) => {
            let request;
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error ?? request?.error
                ?? new Error("The EPUB library database transaction was aborted."));
            try {
                request = operation(transaction.objectStore("epubs"));
            } catch (error) {
                transaction.abort();
                reject(error);
            }
        });
    }

    static put(key, blob) {
        return this.transaction("readwrite", store => store.put(blob, key));
    }

    static get(key) {
        return this.transaction("readonly", store => store.get(key));
    }

    static remove(key) {
        return this.transaction("readwrite", store => store.delete(key));
    }

    static clear() {
        return this.transaction("readwrite", store => store.clear());
    }

    static async verify(key, blob) {
        const storedBlob = await this.get(key);
        const mismatch = new Error("The EPUB stored in the library does not match the original.");
        if (!(storedBlob instanceof Blob) || storedBlob.size !== blob.size) {
            throw mismatch;
        }

        const chunkSize = 1024 * 1024;
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            const end = offset + chunkSize;
            const [storedBytes, originalBytes] = await Promise.all([
                storedBlob.slice(offset, end).arrayBuffer(),
                blob.slice(offset, end).arrayBuffer()
            ]);
            const original = new Uint8Array(originalBytes);
            const copy = new Uint8Array(storedBytes);
            for (let i = 0; i < copy.length; ++i) {
                if (copy[i] !== original[i]) throw mismatch;
            }
        }
    }
}
