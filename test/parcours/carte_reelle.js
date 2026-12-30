// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Parcours : « vraie carte » dans la page. Une liaison WebSocket vers ws://carte-reelle/ parle au firmware compilé pour le
// navigateur (simulee/). Comme une carte sous tension : sa mémoire vive reste quand le logiciel se déconnecte ; elle
// redémarre avec sa mémoire enregistrée, et la liaison tombe.
(() => {
    const Vrai = window.WebSocket;
    const carte = (window.__carteReelle = {
        dossier: null,
        eeprom: null,
        uid: [1, 2, 3],
        worker: null,
        redemarrages: 0,
    });
    let client = null;
    let file = Promise.resolve();
    const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

    async function allumer() {
        if (carte.worker) {
            return;
        }
        const w = (carte.worker = new Worker(new URL(`${carte.dossier}carte_worker.js`, location.href)));
        let repond = false;
        let prete;
        const demarree = new Promise((r) => (prete = r));
        w.onmessage = (e) => {
            const m = e.data;
            if (m?.type === "prete") {
                prete();
            } else if (m?.type === "sortie" && m.port === 0) {
                repond = true;
                if (carte.essai) {
                    return;
                }
                // un morceau après l'autre : le logiciel lit chaque Blob en différé, l'ordre pourrait changer
                const c = client;
                file = file.then(() => c?.onmessage?.({ data: new Blob([m.octets]) })).catch(() => {});
            } else if (m?.type === "redemarrage") {
                carte.eeprom = m.eeprom;
                carte.redemarrages++;
                w.terminate();
                carte.worker = null;
                const c = client;
                client = null;
                setTimeout(() => c?.fermer(), 30);
            }
        };
        w.postMessage({ type: "demarrer", eeprom: carte.eeprom?.slice() ?? null, uid: carte.uid });
        await demarree;
        carte.essai = true;
        for (let i = 0; i < 100 && !repond; i++) {
            w.postMessage({ type: "entree", octets: Uint8Array.from([0x24, 0x4d, 0x3c, 0, 1, 1]) });
            await attendre(100);
        }
        await attendre(200);
        carte.essai = false;
    }

    // coupure franche (câble débranché) : la carte perd son alimentation
    carte.debrancher = () => {
        carte.worker?.terminate();
        carte.worker = null;
        const c = client;
        client = null;
        c?.fermer();
    };

    class Liaison {
        constructor() {
            this.readyState = 0;
            this.binaryType = "blob";
            allumer().then(() => {
                if (this.readyState === 0) {
                    client = this;
                    this.readyState = 1;
                    this.onopen?.({});
                }
            });
        }
        send(data) {
            const octets = new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength).slice();
            carte.worker?.postMessage({ type: "entree", octets });
        }
        fermer() {
            if (this.readyState !== 3) {
                this.readyState = 3;
                this.onclose?.({ code: 1000, wasClean: true });
            }
        }
        close() {
            if (client === this) {
                client = null;
            }
            setTimeout(() => this.fermer(), 0);
        }
        addEventListener(type, f) {
            this[`on${type}`] = f;
        }
        removeEventListener() {}
    }
    window.WebSocket = new Proxy(Vrai, {
        construct: (T, args) => (String(args[0]).startsWith("ws://carte-reelle") ? new Liaison() : new T(...args)),
    });
})();
