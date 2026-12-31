mergeInto(LibraryManager.library, {
	$jgSync: { busy: false, again: false, run: function () {
		if (jgSync.busy) { jgSync.again = true; return; }
		jgSync.busy = true;
		FS.syncfs(false, function (err) {
			jgSync.busy = false;
			if (err) console.error('Could not store save data:', err);
			if (jgSync.again) { jgSync.again = false; jgSync.run(); }
		});
	} },

	JGSyncFiles__deps: ['$jgSync'],
	JGSyncFiles: function () { jgSync.run(); },

	JGWeakDevice: function () { return window.weakDevice ? 1 : 0; },

	JGBlobUrl: function (pathPtr) {
		var path = UTF8ToString(pathPtr);
		Module.jgBlobUrls = Module.jgBlobUrls || {};
		if (!Module.jgBlobUrls[path]) {
			Module.jgBlobUrls[path] = URL.createObjectURL(new Blob([FS.readFile(path)]));
		}
		var url = Module.jgBlobUrls[path];
		var size = lengthBytesUTF8(url) + 1;
		var buffer = _malloc(size);
		stringToUTF8(url, buffer, size);
		return buffer;
	},

	JGPickFile__deps: ['$jgSync'],
	JGPickFile: function (receiverPtr, directoryPtr, acceptPtr) {
		var receiver = UTF8ToString(receiverPtr);
		var directory = UTF8ToString(directoryPtr);
		var input = document.createElement('input');
		input.type = 'file';
		input.accept = UTF8ToString(acceptPtr);
		input.onchange = function () {
			var file = input.files[0];
			if (!file) return;
			file.arrayBuffer().then(function (data) {
				var path = directory + '/' + file.name.replace(/[^\w.\- ]/g, '_');
				FS.mkdirTree(directory);
				FS.writeFile(path, new Uint8Array(data));
				jgSync.run();
				SendMessage(receiver, 'OnPicked', path);
			});
		};
		input.click();
	},

	JGDownload: function (pathPtr) {
		var path = UTF8ToString(pathPtr);
		var link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([FS.readFile(path)], { type: 'application/json' }));
		link.download = path.slice(path.lastIndexOf('/') + 1);
		link.click();
		setTimeout(function () { URL.revokeObjectURL(link.href); }, 60000);
	},

	JGAlert: function (messagePtr) {
		var message = UTF8ToString(messagePtr);
		setTimeout(function () { alert(message); }, 0);
	}
});
