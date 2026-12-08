(() => {
    'use strict';
    const {url, nonce} = __CONFIG__;
    if (window.top !== window || location.href !== url) return;

    const channel = window.chrome.webview;
    const sendRaw = channel.postMessage.bind(channel);
    const stringify = JSON.stringify;
    const parse = JSON.parse;
    const encode = new TextEncoder();
    const listeners = new Set();
    const isCurrentDocument = () => window.top === window && location.href === url;

    // CSP covers requests and workers. WebRTC and native file pickers can
    // operate outside the document request path.
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel',
        'showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
        Object.defineProperty(window, name, {value: undefined, writable: false, configurable: false});
    }
    Object.defineProperty(HTMLInputElement.prototype, 'showPicker', {value: undefined, writable: false, configurable: false});
    window.addEventListener('click', event => {
        if (event.composedPath().some(node => node instanceof HTMLInputElement && node.type === 'file')) event.preventDefault();
    }, true);

    function encodeJSON(value) {
        let nodes = 0;
        function copy(value, depth) {
            if (depth > 32 || ++nodes > 4096) throw new RangeError('message exceeds JSON limits');
            if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
            if (Array.isArray(value)) {
                if (value.length > 4096 - nodes) throw new RangeError('message exceeds JSON limits');
                const array = [];
                Object.setPrototypeOf(array, null);
                for (let i = 0; i < value.length; i++) array[i] = copy(value[i], depth + 1);
                return array;
            }
            if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError('message must be JSON data');
            const object = Object.create(null);
            for (const key of Object.keys(value)) object[key] = copy(value[key], depth + 1);
            return object;
        }
        const text = stringify(copy(value, 0));
        if (text.length > 65536 || encode.encode(text).length > 65536) throw new RangeError('message exceeds 64 KiB');
        return text;
    }

    function send(kind, json) {
        if (!isCurrentDocument()) throw new Error('trusted document has changed');
        const envelope = Object.create(null);
        envelope.kind = kind;
        envelope.nonce = nonce;
        envelope.json = json;
        sendRaw(stringify(envelope));
    }

    channel.addEventListener('message', event => {
        const envelope = event.data;
        if (!isCurrentDocument() || envelope?.nonce !== nonce || envelope.kind !== 'message' || typeof envelope.json !== 'string') return;
        if (envelope.json.length > 65536 || encode.encode(envelope.json).length > 65536) return;
        let value;
        try {
            value = parse(envelope.json);
            encodeJSON(value);
        } catch { return; }
        for (const listener of [...listeners]) {
            try { listener(value); } catch (error) { console.error(error); }
        }
    });

    Object.defineProperty(window, 'OpenDeskApp', {
        value: Object.freeze({
            postMessage(value) { send('message', encodeJSON(value)); },
            onMessage(listener) {
                if (typeof listener !== 'function') throw new TypeError('handler required');
                listeners.add(listener);
                return () => listeners.delete(listener);
            }
        }),
        writable: false,
        configurable: false
    });
    send('ready', 'null');
})();
