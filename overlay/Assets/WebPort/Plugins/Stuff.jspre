Module['preRun'] = Module['preRun'] || [];
Module['preRun'].push(function () {
	var AHEAD = 1 << 18;

	Module['jgReads'] = [];
	function read(file, from, to, bytes, offset) {
		if (bytes.buffer === HEAP8.buffer) {
			Module['jgReads'].push({ file: file, from: from, size: to - from, pointer: offset });
			if (Module['jgReads'].length > 8) Module['jgReads'].shift();
		}
		return gameFiles.read(file, from, to, bytes, offset);
	}

	function mount(path, file) {
		FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
		FS.writeFile(path, new Uint8Array(0));
		var node = FS.lookupPath(path).node, size = file.size, start = 0, ahead = null;
		node.usedBytes = size;
		Object.defineProperty(node, 'contents', { get: function () { return read(file, 0, size, new Uint8Array(size), 0); }, set: function () { } });
		node.stream_ops = Object.assign({}, node.stream_ops, {
			read: function (stream, buffer, offset, length, position) {
				length = Math.min(length, size - position);
				if (length <= 0) return 0;
				if (length >= AHEAD) {
					ahead = null;
					read(file, position, position + length, buffer, offset);
				} else {
					if (!ahead || position < start || position + length > start + ahead.length) {
						start = position;
						ahead = read(file, start, Math.min(start + AHEAD, size), new Uint8Array(Math.min(AHEAD, size - start)), 0);
					}
					buffer.set(ahead.subarray(position - start, position - start + length), offset);
				}
				return length;
			}
		});
	}

	addRunDependency('files');
	gameFiles.all.then(function (files) {
		FS.mkdirTree('/game/Juice Galaxy_Data');
		files.forEach(function (file) { mount(file[0], file[1]); });
		removeRunDependency('files');
	});
});
(function () {
	var gl = WebGL2RenderingContext.prototype, bound = null;
	var bind = gl.bindRenderbuffer, storage = gl.renderbufferStorage, attach = gl.framebufferRenderbuffer;
	gl.bindRenderbuffer = function (target, buffer) { bound = buffer; bind.call(this, target, buffer); };
	gl.renderbufferStorage = function (target, format, width, height) {
		if (format === this.RGBA4) bound.unused = true;
		else storage.call(this, target, format, width, height);
	};
	gl.framebufferRenderbuffer = function (target, attachment, kind, buffer) {
		if (!buffer || !buffer.unused) attach.call(this, target, attachment, kind, buffer);
	};
})();
