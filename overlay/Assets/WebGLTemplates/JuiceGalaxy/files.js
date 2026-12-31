var gameFiles = (function () {
	var CHUNK = 1 << 20, manifest = GAME_FILES;
	var parts = manifest.parts;
	var progress = { loaded: 0, total: 0 };
	parts.forEach(function (part) { progress.total += part[1]; });

	var db = new Promise(function (resolve) {
		var request = indexedDB.open('juice-galaxy-files', 1);
		request.onupgradeneeded = function () { request.result.createObjectStore('parts'); };
		request.onsuccess = function () { resolve(request.result); };
		request.onerror = request.onblocked = function () { resolve(null); };
		setTimeout(resolve, 5000, null);
	}).catch(function () { return null; });

	function stored(mode, action) {
		return db.then(function (db) {
			return new Promise(function (resolve, reject) {
				var transaction = db.transaction('parts', mode), request = action(transaction.objectStore('parts'));
				transaction.oncomplete = function () { resolve(request.result); };
				transaction.onabort = transaction.onerror = function () { reject(transaction.error); };
			});
		});
	}

	function find(name) { return stored('readonly', function (store) { return store.get(name); }); }
	function keep(name, blob) {
		return stored('readwrite', function (store) { return store.put(blob, name); })
			.then(function () { return find(name); })
			.then(function (copy) { return copy || blob; }, function () { return blob; });
	}

	function download(part) {
		return fetch('game/' + part[0]).then(function (response) {
			if (!response.ok) throw new Error(part[0] + ': HTTP ' + response.status);
			var reader = response.body.getReader(), chunks = [];
			return reader.read().then(function next(chunk) {
				if (chunk.done) return new Blob(chunks);
				chunks.push(chunk.value);
				progress.loaded += chunk.value.length;
				return reader.read().then(next);
			});
		});
	}
	var worker, waiting = [];
	function startWorker() {
		return fetch('brotli.js').then(function (response) { return response.text(); }).then(function (code) {
			code += '\nonmessage = function (e) { var data = new FileReaderSync().readAsArrayBuffer(e.data);'
				+ ' postMessage(new Blob([require("decompress.js")(new Uint8Array(data))])); };';
			var worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
			worker.onmessage = function (e) { waiting.shift().resolve(e.data); };
			worker.onerror = function () { waiting.shift().reject(new Error('could not unpack the game files')); };
			return worker;
		});
	}
	function unpack(packed) {
		try {
			return new Response(packed.stream().pipeThrough(new DecompressionStream('brotli'))).blob();
		} catch (e) { }
		worker = worker || startWorker();
		return worker.then(function (worker) {
			return new Promise(function (resolve, reject) {
				waiting.push({ resolve: resolve, reject: reject });
				worker.postMessage(packed);
			});
		});
	}

	function get(part) {
		return find(part[0]).catch(function () { }).then(function (blob) {
			if (blob && blob.size === part[2]) { progress.loaded += part[1]; return blob; }
			return download(part)
				.then(function (packed) { return part[3] ? unpack(packed) : packed; })
				.then(function (blob) {
					if (blob.size !== part[2]) throw new Error('a game file did not arrive in one piece');
					return keep(part[0], blob);
				});
		});
	}

	stored('readwrite', function (store) {
		var keys = store.getAllKeys();
		keys.onsuccess = function () {
			keys.result.forEach(function (key) { if (!parts.some(function (p) { return p[0] === key; })) store.delete(key); });
		};
		return keys;
	}).catch(function () { });
	try { indexedDB.deleteDatabase('UnityCache'); } catch (e) { }

	var next = 0, done = parts.map(function () {
		var part = {};
		part.blob = new Promise(function (resolve, reject) { part.resolve = resolve; part.reject = reject; });
		return part;
	});
	function run() {
		if (next === parts.length) return;
		var i = next++;
		get(parts[i]).then(done[i].resolve, done[i].reject).then(run);
	}
	for (var i = 0; i < 4; i++) run();

	function ranges(from, to) {
		var begin = 0, found = [];
		parts.forEach(function (part, i) {
			var first = Math.max(from, begin), last = Math.min(to, begin + part[2]);
			if (first < last) found.push({ part: done[i], at: first - begin, size: last - first, to: first - from });
			begin += part[2];
		});
		return found;
	}
	function file(entry) {
		var at = entry[1], size = entry[2];
		return Promise.all(ranges(at, at + size).map(function (range) {
			var part = range.part;
			return part.blob.then(function (blob) { part.url = part.url || URL.createObjectURL(blob); });
		})).then(function () { return { at: at, size: size }; });
	}
	function header(at, size) { return 'bytes=' + at + '-' + (at + size - 1); }

	function read(file, from, to, bytes, offset) {
		ranges(file.at + from, file.at + to).forEach(function (range) {
			for (var done = 0; done < range.size; done += CHUNK) {
				var size = Math.min(CHUNK, range.size - done), request = new XMLHttpRequest();
				request.open('GET', range.part.url, false);
				request.setRequestHeader('Range', header(range.at + done, size));
				request.overrideMimeType('text/plain; charset=x-user-defined');
				request.send();
				var text = request.responseText, skip = request.status === 206 ? 0 : range.at + done, start = offset + range.to + done;
				for (var i = 0; i < size; i++) bytes[start + i] = text.charCodeAt(skip + i);
			}
		});
		return bytes;
	}

	function load(file, from, to) {
		return Promise.all(ranges(file.at + from, file.at + to).map(function (range) {
			return fetch(range.part.url, { headers: { Range: header(range.at, range.size) } }).then(function (response) {
				return response.arrayBuffer().then(function (data) {
					return new Uint8Array(data, response.status === 206 ? 0 : range.at, range.size);
				});
			});
		})).then(function (found) {
			if (found.length === 1) return found[0];
			var bytes = new Uint8Array(to - from), at = 0;
			found.forEach(function (data) { bytes.set(data, at); at += data.length; });
			return bytes;
		});
	}

	function stream(file) {
		var left = ranges(file.at, file.at + file.size);
		return new ReadableStream({ pull: function (controller) {
			var range = left.shift();
			if (!range) return controller.close();
			return range.part.blob.then(function (blob) { return blob.arrayBuffer(); }).then(function (data) {
				controller.enqueue(new Uint8Array(data, range.at, range.size));
			});
		} });
	}

	return {
		silent: !!manifest.silent,
		progress: progress,
		read: read,
		load: load,
		code: file(manifest.code).then(function (file) { return new Response(stream(file)).blob(); }),
		wasm: file(manifest.wasm).then(function (file) {
			return new Response(stream(file), { headers: { 'Content-Type': 'application/wasm' } });
		}),
		all: Promise.all(manifest.files.map(function (entry) {
			return file(entry).then(function (file) { return [entry[0], file]; });
		})).then(function (files) {
			document.dispatchEvent(new Event('gamefiles'));
			if (worker) worker.then(function (worker) { worker.terminate(); });
			return files;
		})
	};
})();
