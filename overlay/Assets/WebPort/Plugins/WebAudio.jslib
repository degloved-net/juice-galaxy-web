mergeInto(LibraryManager.library, {
	$jgAudio__deps: ['$WEBAudio', '$jsAudioCreateChannel', '$jsAudioCreateUncompressedSoundClip', '$jsAudioCreateUncompressedSoundClipFromCompressedAudio', '$jsAudioCreateCompressedSoundClip', '$jgLong'],
	$jgAudio__postset: 'jgAudio.patch();',
	$jgAudio: {
		MONO: Math.SQRT1_2,
		REVERBS: { zone: 0.0087509, bath: 0.026915, underwater: 0.010691, nightmare: 0.047834 },
		lastPitched: null,
		window: null,

		patch: function () {
			var createChannel = jsAudioCreateChannel;
			jsAudioCreateChannel = function (callback, userData) { jgAudio.init(); return jgAudio.extendChannel(createChannel(callback, userData)); };
			var createUncompressed = jsAudioCreateUncompressedSoundClip;
			jsAudioCreateUncompressedSoundClip = function (buffer, error) {
				var clip = createUncompressed(buffer, error);
				clip.createSourceNode = function () { return jgAudio.createSource(clip); };
				return clip;
			};
			var createWhole = jsAudioCreateUncompressedSoundClipFromCompressedAudio;
			jsAudioCreateUncompressedSoundClipFromCompressedAudio = jsAudioCreateCompressedSoundClip = function (data) {
				var clip = jgLong.open(data);
				if (!clip) return createWhole(data);
				clip.createSourceNode = function () { return jgAudio.createSource(clip); };
				return clip;
			};
		},

		init: function () {
			var ctx = WEBAudio.audioContext;
			if (jgAudio.bus) return;
			function gain(value) { var g = ctx.createGain(); g.gain.value = value; return g; }
			var speakers = gain(gameFiles.silent ? 0 : 1);
			speakers.connect(ctx.destination);
			function mono() { var g = gain(1); g.channelCount = 1; g.channelCountMode = 'explicit'; return g; }
			function reverb(name, input) {
				var level = gain(0);
				if (gameFiles.silent) return level;
				var convolver = ctx.createConvolver();
				convolver.normalize = false;
				fetch('reverb/' + name + '.flac').then(function (r) { return r.arrayBuffer(); })
					.then(function (data) { return ctx.decodeAudioData(data); })
					.then(function (buffer) { convolver.buffer = buffer; })
					.catch(function (error) { console.error('Could not load reverb ' + name, error); });
				var fixed = gain(jgAudio.REVERBS[name]);
				input.connect(level); level.connect(convolver); convolver.connect(fixed); fixed.connect(speakers);
				return level;
			}
			function lowPass(q) {
				var f = ctx.createBiquadFilter();
				f.type = 'lowpass'; f.Q.value = 20 * Math.log10(q);
				return f;
			}
			var bus = jgAudio.bus = { listener: gain(1), plain: gain(1), filtered: gain(0), direct: gain(1), send: mono(), listenerMono: mono() };
			bus.direct.connect(speakers);
			bus.listener.connect(bus.plain); bus.plain.connect(speakers);
			bus.lowA = lowPass(0.5411961); bus.lowB = lowPass(1.3065630);
			bus.listener.connect(bus.lowA); bus.lowA.connect(bus.lowB); bus.lowB.connect(bus.filtered); bus.filtered.connect(speakers);
			bus.listener.connect(bus.listenerMono);
			bus.zone = reverb('zone', bus.send);
			bus.bath = reverb('bath', bus.send);
			bus.underwater = reverb('underwater', bus.listenerMono);
			bus.nightmare = reverb('nightmare', bus.listenerMono);
		},

		piece: function (clip, index, ready) {
			if (clip.pieces) return jgLong.piece(clip, index, ready);
			if (clip.buffer) return clip.whole = clip.whole || { pcm: clip.buffer, from: 0 };
			if (ready) {
				var timer = setInterval(function () {
					if (clip.buffer) ready();
					if (clip.buffer || clip.error) clearInterval(timer);
				}, 5);
			}
			return null;
		},

		backwards: function (piece) {
			if (!piece.reversed) {
				var pcm = piece.pcm;
				piece.reversed = WEBAudio.audioContext.createBuffer(pcm.numberOfChannels, pcm.length, pcm.sampleRate);
				for (var i = 0; i < pcm.numberOfChannels; i++) {
					piece.reversed.getChannelData(i).set(pcm.getChannelData(i).slice().reverse());
				}
			}
			return piece.reversed;
		},

		createSource: function (clip) {
			var ctx = WEBAudio.audioContext, out = ctx.createGain(), FADE = 0.005;
			var voice = null, next = null, timer = 0, rate = 1, position = 0, since = 0;
			var plans = 0, started = false, paused = false, done = false, decoding = false, loop = false, loopStart = 0, loopEnd = 0;
			var source = {
				buffer: clip.buffer,
				onended: null,
				connect: function (target) { out.connect(target); },
				disconnect: function () { out.disconnect(); },
				monoClip: function () { return clip.pieces ? clip.channels === 1 : clip.buffer ? clip.buffer.numberOfChannels === 1 : undefined; }
			};

			function length() { return clip.pieces ? clip.duration : clip.buffer ? clip.buffer.duration : Infinity; }
			function first() { return loop && loopEnd > loopStart ? loopStart : 0; }
			function last() { return loop && loopEnd > loopStart ? Math.min(loopEnd, length()) : length(); }
			function now() {
				if (!started || paused || decoding || ctx.currentTime < since) return position;
				var t = position + (ctx.currentTime - since) * rate, a = first(), b = last();
				if (loop && b < Infinity && (t >= b || t < a) && b > a) t = a + ((t - a) % (b - a) + (b - a)) % (b - a);
				return t;
			}
			function hold() {
				if (next && ctx.currentTime >= next.at) takeOver();
				position = now(); since = Math.max(since, ctx.currentTime);
			}
			function indexAt(t) {
				if (!clip.pieces) return 0;
				t /= clip.step;
				return Math.max(0, Math.min(clip.pieces.length - 1, rate < 0 ? Math.ceil(t - 1e-6) - 1 : Math.floor(t + 1e-6)));
			}
			function drop(v) {
				v.node.onended = null;
				try { v.node.stop(); } catch (e) { }
				v.node.disconnect(); v.gain.disconnect();
				v.node.buffer = null;
				v.piece.users--;
				if (v.piece.gone) jgLong.free(v.piece);
			}
			function silence() {
				clearTimeout(timer);
				if (voice) drop(voice);
				if (next) drop(next);
				voice = next = null;
			}
			function finish() {
				if (done) return;
				done = true;
				silence();
				if (source.onended) source.onended();
			}
			function start(piece, at, when) {
				function whole(t) { return Math.round(t * ctx.sampleRate) / ctx.sampleRate; }
				if (clip.pieces) when = whole(when);
				var v = { node: ctx.createBufferSource(), gain: ctx.createGain(), piece: piece, index: indexAt(at), at: when, position: at };
				v.node.buffer = rate < 0 ? jgAudio.backwards(piece) : piece.pcm;
				v.node.playbackRate.value = Math.abs(rate);
				piece.users = (piece.users || 0) + 1;
				v.node.connect(v.gain); v.gain.connect(out);
				var offset = clip.pieces ? whole(at - piece.from) : at - piece.from;
				v.node.start(when, Math.max(0, rate < 0 ? piece.pcm.duration - offset : offset));
				return v;
			}
			function play() {
				if (!started || paused || done || voice) return;
				var at = now(), piece = jgAudio.piece(clip, indexAt(at), play);
				if (!piece) { position = at; decoding = true; return; }
				if (decoding) { decoding = false; since = Math.max(since, ctx.currentTime); }
				if (!loop && (at > length() || at < 0 || (rate < 0 && at <= 0))) { setTimeout(finish, 0); return; }
				position = at;
				since = Math.max(since, ctx.currentTime);
				voice = start(piece, at, since);
				if (clip.pieces) return plan();
				applyLoop();
				voice.node.onended = finish;
			}
			function plan() {
				var i = voice.index, end, then;
				plans++;
				if (rate < 0) {
					end = then = Math.max(i * clip.step, first());
					if (loop && end <= first()) then = last();
				} else {
					end = then = Math.min((i + 1) * clip.step, last());
					if (loop && end >= last()) then = first();
				}
				var ends = !loop && (rate < 0 ? end <= 0 : end >= length());
				var at = rate ? since + (end - position) / rate : Infinity;
				if (at === Infinity) return;
				if (ends) {
					voice.node.stop(Math.max(at, ctx.currentTime));
					voice.node.onended = finish;
					return;
				}
				jgAudio.piece(clip, indexAt(then));
				later(at - 1.5, function () { follow(at, then, then !== end); });
			}
			function later(time, action) {
				clearTimeout(timer);
				timer = setTimeout(function () {
					if (ctx.currentTime < time) later(time, action);
					else action();
				}, Math.max(1, (time - ctx.currentTime) * 1000));
			}
			function follow(at, then, jump) {
				var current = voice, mine = plans, piece = jgAudio.piece(clip, indexAt(then), function () { if (voice === current && !next && plans === mine) follow(at, then, jump); });
				if (!piece) return;
				at = Math.max(at, ctx.currentTime);
				next = start(piece, then, at);
				if (jump) {
					voice.node.stop(at);
				} else {
					next.gain.gain.setValueAtTime(0, at);
					next.gain.gain.linearRampToValueAtTime(1, at + FADE);
					voice.gain.gain.setValueAtTime(1, at);
					voice.gain.gain.linearRampToValueAtTime(0, at + FADE);
					voice.node.stop(at + FADE);
				}
				later(at + FADE, function () { takeOver(); plan(); });
			}
			function takeOver() {
				drop(voice);
				voice = next; next = null;
				position = voice.position; since = voice.at;
			}
			function replan() {
				if (!voice || !clip.pieces) return;
				clearTimeout(timer);
				voice.node.onended = null;
				voice.node.stop(ctx.currentTime + 1e4);
				if (next) {
					drop(next);
					next = null;
					voice.gain.gain.cancelScheduledValues(0);
					voice.gain.gain.value = 1;
				}
				plan();
			}
			function applyLoop() {
				if (!voice || clip.pieces) return;
				var node = voice.node;
				node.loop = loop;
				if (loopEnd > loopStart) {
					node.loopStart = rate < 0 ? Math.max(0, node.buffer.duration - loopEnd) : loopStart;
					node.loopEnd = rate < 0 ? node.buffer.duration - loopStart : loopEnd;
				}
			}
			function looped(change) { hold(); change(); applyLoop(); replan(); }

			Object.defineProperties(source, {
				loop: { get: function () { return loop; }, set: function (v) { looped(function () { loop = !!v; }); } },
				loopStart: { get: function () { return loopStart; }, set: function (v) { looped(function () { loopStart = v; }); } },
				loopEnd: { get: function () { return loopEnd; }, set: function (v) { looped(function () { loopEnd = v; }); } },
				paused: { get: function () { return paused; } }
			});
			source.playbackRate = { get value() { return rate; }, set value(v) { source.setPitch(v); } };
			source.estimatePlaybackPosition = now;
			source.start = function (when, offset) {
				position = offset || 0;
				since = Math.max(when || 0, ctx.currentTime);
				started = true;
				Promise.resolve().then(play);
			};
			source.setPitch = function (v) {
				if (v === rate || !isFinite(v)) return;
				hold();
				var turned = (v < 0) !== (rate < 0);
				rate = v;
				if (turned) { silence(); play(); return; }
				if (voice) voice.node.playbackRate.value = Math.abs(v);
				replan();
			};
			source.pause = function () { if (!paused) { hold(); paused = true; silence(); } };
			source.resume = function () { if (paused) { paused = false; since = ctx.currentTime; play(); } };
			source.stop = function (when) {
				var wait = (when || 0) - ctx.currentTime;
				if (wait > 0.004) setTimeout(finish, wait * 1000);
				else { done = true; silence(); }
			};
			return source;
		},

		extendChannel: function (channel) {
			var ctx = WEBAudio.audioContext;
			channel.level = ctx.createGain();
			channel.bypassListener = channel.bypassZone = channel.echo = false;
			channel.setupPanning = function () {
				this.source.disconnect(); this.panner.disconnect(); this.level.disconnect(); this.gain.disconnect();
				if (this.threeD) { this.source.connect(this.panner); this.panner.connect(this.gain); }
				else { this.source.connect(this.level); this.level.connect(this.gain); this.balance(); }
				this.route();
			};
			channel.balance = function () {
				var self = this, mono = this.source.monoClip();
				if (mono === undefined) { setTimeout(function () { if (self.source) self.balance(); }, 5); return; }
				this.level.gain.value = mono ? jgAudio.MONO : 1;
			};
			channel.route = function () {
				var bus = jgAudio.bus;
				this.gain.disconnect();
				if (this.analyser) this.gain.connect(this.splitter);
				var out = this.gain;
				if (this.echo) {
					if (!this.delay) {
						this.delay = ctx.createDelay(1); this.delay.delayTime.value = 0.5;
						this.wet = ctx.createGain(); this.wet.gain.value = 0.59;
						this.mix = ctx.createGain();
						this.delay.connect(this.wet); this.wet.connect(this.mix);
					}
					this.mix.disconnect();
					this.gain.connect(this.delay); this.gain.connect(this.mix);
					out = this.mix;
				}
				out.connect(this.bypassListener ? bus.direct : bus.listener);
				if (!this.bypassZone) out.connect(bus.send);
			};
			channel.isPaused = function () { return !this.source || this.source.paused; };
			channel.pause = function () { if (this.source) this.source.pause(); };
			channel.resume = function () { if (this.source) this.source.resume(); };
			channel.isStopped = function () { return !this.source || !!this.source.isStopped; };
			channel.disconnectSource = function () {
				if (!this.source) return;
				this.source.onended = null;
				this.source.stop(0);
				this.source.disconnect();
				delete this.source;
			};
			var setPitch = channel.setPitch, release = channel.release, playSoundClip = channel.playSoundClip;
			channel.reverse = 0;
			channel.setPitch = function (pitch) { jgAudio.lastPitched = this; if (!this.reverse) setPitch.call(this, pitch); };
			channel.setReverse = function (pitch) {
				if (this.reverse === pitch) return;
				this.reverse = pitch;
				setPitch.call(this, pitch || 1);
			};
			channel.playSoundClip = function (clip, time, offset) {
				this.bypassListener = this.bypassZone = this.echo = false;
				this.reverse = 0;
				playSoundClip.call(this, clip, time, offset);
			};
			channel.release = function () {
				release.call(this);
				[this.level, this.splitter, this.analyser, this.delay, this.wet, this.mix].forEach(function (n) { if (n) n.disconnect(); });
			};
			return channel;
		},

		spectrum: function (channel, out, count) {
			var ctx = WEBAudio.audioContext, size = count * 2, i, k;
			if (!channel.analyser || channel.analyser.fftSize !== size) {
				if (channel.analyser) channel.analyser.disconnect();
				channel.splitter = channel.splitter || ctx.createChannelSplitter(2);
				channel.analyser = ctx.createAnalyser();
				channel.analyser.fftSize = size;
				channel.splitter.connect(channel.analyser, 0);
				channel.gain.connect(channel.splitter);
			}
			var t = jgAudio.window;
			if (!t || t.size !== size) {
				t = jgAudio.window = { size: size, time: new Float32Array(size), shape: new Float32Array(size), cos: new Float32Array(size), sin: new Float32Array(size) };
				for (i = 0; i < size; i++) {
					t.shape[i] = (1 - Math.abs((i - (size - 1) / 2) / ((size - 1) / 2))) * 2.5657 / size;
					t.cos[i] = Math.cos(2 * Math.PI * i / size); t.sin[i] = Math.sin(2 * Math.PI * i / size);
				}
			}
			channel.analyser.getFloatTimeDomainData(t.time);
			for (i = 0; i < size; i++) t.time[i] *= t.shape[i];
			for (k = 0; k < count; k++) {
				var re = 0, im = 0;
				for (i = 0; i < size; i++) {
					var p = (i * k) % size;
					re += t.time[i] * t.cos[p]; im += t.time[i] * t.sin[p];
				}
				HEAPF32[out + k] = Math.sqrt(re * re + im * im);
			}
		}
	},

	$jgLong__deps: ['$WEBAudio'],
	$jgLong: {
		FRAMES: 294, WARM: 147, LIMIT: 48e6,
		cached: [],

		open: function (data) {
			var clip, ctx = WEBAudio.audioContext;
			try { clip = jgLong.parse(new Uint8Array(data)); } catch (e) { }
			if (clip && gameFiles.silent) return jgLong.silence(clip);
			if (!clip || clip.sizes.length < jgLong.FRAMES || (ctx.sampleRate !== 48000 && ctx.sampleRate !== clip.rate)) return null;
			var scale = ctx.sampleRate / clip.rate;
			clip.load = jgLong.source(data);
			clip.duration = clip.samples / clip.rate;
			clip.step = jgLong.FRAMES * 1024 / clip.rate;
			clip.pieces = new Array(Math.ceil(clip.duration / clip.step));
			clip.url = 'pieces';
			clip.getLength = function () { return Math.round(clip.samples * scale); };
			clip.getFrequency = function () { return ctx.sampleRate; };
			clip.getNumberOfChannels = function () { return clip.channels; };
			clip.getData = function () { return 0; };
			clip.release = function () {
				clip.load = null;
				jgLong.cached.filter(function (p) { return p.clip === clip; }).forEach(jgLong.evict);
			};
			return clip;
		},

		silence: function (clip) {
			var ctx = WEBAudio.audioContext, RATE = 8000, scale = ctx.sampleRate / clip.rate;
			clip.duration = clip.samples / clip.rate;
			clip.step = jgLong.FRAMES * 1024 / clip.rate;
			var long = clip.duration > clip.step, buffer = ctx.createBuffer(1, Math.ceil(RATE * (long ? clip.step + 1 : clip.duration)), RATE);
			if (long) {
				clip.pieces = new Array(Math.ceil(clip.duration / clip.step));
				clip.silent = buffer;
				clip.url = 'pieces';
			} else {
				clip.buffer = buffer;
			}
			clip.getLength = function () { return Math.round(clip.samples * scale); };
			clip.getFrequency = function () { return ctx.sampleRate; };
			clip.getNumberOfChannels = function () { return clip.channels; };
			clip.getData = function () { return 0; };
			clip.release = function () { };
			return clip;
		},

		source: function (data) {
			var bytes = new Uint8Array(data), reads = Module['jgReads'] || [];
			for (var i = reads.length - 1; i >= 0; i--) {
				var read = reads[i], there = HEAPU8.subarray(read.pointer, read.pointer + bytes.length);
				if (read.size !== bytes.length) continue;
				for (var k = 0; k < bytes.length && there[k] === bytes[k]; k += 97);
				if (k >= bytes.length) return function (from, to) { return gameFiles.load(read.file, read.from + from, read.from + to); };
			}
			var blob = new Blob([data]);
			return function (from, to) { return blob.slice(from, to).arrayBuffer().then(function (data) { return new Uint8Array(data); }); };
		},

		parse: function (bytes) {
			var view = new DataView(bytes.buffer), boxes = {};
			function walk(at, end) {
				while (at + 8 <= end) {
					var size = view.getUint32(at) || end - at, name = String.fromCharCode.apply(null, bytes.subarray(at + 4, at + 8));
					boxes[name] = at + 8;
					if (/moov|trak|edts|mdia|minf|stbl/.test(name)) walk(at + 8, at + size);
					at += size;
				}
			}
			walk(0, bytes.length);
			function u32(box, at) { return view.getUint32(boxes[box] + at); }
			var clip = { rate: u32('mdhd', 12), samples: u32('elst', 8), channels: view.getUint16(boxes.stsd + 32) };
			var count = u32('stsz', 8), fixed = u32('stsz', 4), frame = 0, run = 0;
			if (u32('elst', 12) !== 1024 || u32('mvhd', 12) !== clip.rate) return null;
			clip.sizes = new Uint16Array(count);
			clip.offsets = new Uint32Array(count);
			for (var i = 0; i < count; i++) clip.sizes[i] = fixed || u32('stsz', 12 + 4 * i);
			for (var chunk = 0; chunk < u32('stco', 4); chunk++) {
				if (run + 1 < u32('stsc', 4) && u32('stsc', 8 + 12 * (run + 1)) === chunk + 1) run++;
				var offset = u32('stco', 8 + 4 * chunk);
				for (var n = u32('stsc', 12 + 12 * run); n > 0 && frame < count; n--) {
					clip.offsets[frame] = offset;
					offset += clip.sizes[frame++];
				}
			}
			var at = boxes.stsd + 8 + 36 + 12;
			function tag(id) { if (bytes[at++] !== id) throw id; while (bytes[at++] & 128); }
			tag(3); at += 3; tag(4); at += 13; tag(5);
			var config = view.getUint16(at), type = config >> 11, rate = config >> 7 & 15, channels = config >> 3 & 15;
			if (type !== 2 || frame !== count) return null;
			clip.header = [255, 0xf1, (type - 1) << 6 | rate << 2 | channels >> 2, (channels & 3) << 6];
			return clip;
		},

		piece: function (clip, index, ready) {
			if (clip.silent) return { pcm: clip.silent, reversed: clip.silent, from: index * clip.step };
			var piece = clip.pieces[index];
			if (!piece) {
				piece = clip.pieces[index] = { clip: clip, index: index, waiting: [] };
				jgLong.decode(clip, piece);
			}
			if (!piece.pcm) { if (ready) piece.waiting.push(ready); return null; }
			jgLong.cached.push(jgLong.cached.splice(jgLong.cached.indexOf(piece), 1)[0]);
			return piece;
		},

		evict: function (piece) {
			piece.clip.pieces[piece.index] = undefined;
			jgLong.cached.splice(jgLong.cached.indexOf(piece), 1);
			piece.gone = true;
			jgLong.free(piece);
		},

		free: function (piece) {
			if (piece.users || !ArrayBuffer.prototype.transfer) return;
			[piece.pcm, piece.reversed].forEach(function (pcm) {
				for (var i = 0; pcm && i < pcm.numberOfChannels; i++) pcm.getChannelData(i).buffer.transfer(0);
			});
		},

		decode: function (clip, piece) {
			var ctx = WEBAudio.audioContext, scale = ctx.sampleRate / clip.rate;
			var a = Math.max(0, piece.index * jgLong.FRAMES - jgLong.WARM), b = Math.min(clip.sizes.length, (piece.index + 1) * jgLong.FRAMES + 4);
			var base = clip.offsets[a], end = clip.offsets[b - 1] + clip.sizes[b - 1];
			clip.load(base, end).then(function (from) {
				var out = new Uint8Array(end - base + 7 * (b - a)), at = 0;
				for (var i = a; i < b; i++) {
					var size = clip.sizes[i] + 7, start = clip.offsets[i] - base;
					out.set(clip.header, at);
					out[at + 3] |= size >> 11; out[at + 4] = size >> 3; out[at + 5] = size << 5 | 31; out[at + 6] = 0xfc;
					out.set(from.subarray(start, start + size - 7), at + 7);
					at += size;
				}
				return ctx.decodeAudioData(out.buffer);
			}).then(function (pcm) {
				if (!clip.load) return;
				var full = (b - a) * 1024 * scale, dropped = full - pcm.length > 512 * scale;
				piece.from = (a - (dropped ? 0 : 1)) * 1024 / clip.rate;
				piece.pcm = pcm;
				jgLong.cached.push(piece);
				var size = 0;
				for (var i = jgLong.cached.length - 1; i >= 0; i--) {
					var p = jgLong.cached[i];
					size += p.pcm.length * p.pcm.numberOfChannels * 4 * (p.reversed ? 2 : 1);
					if (size > jgLong.LIMIT && p !== piece) jgLong.evict(p);
				}
				piece.waiting.forEach(function (ready) { ready(); });
				piece.waiting = null;
			}).catch(function (error) { if (clip.load) console.error('Could not decode a sound', error); });
		}
	},

	JGAudioForget: function () { jgAudio.lastPitched = null; },
	JGAudioForget__deps: ['$jgAudio'],

	JGAudioRoute__deps: ['$jgAudio'],
	JGAudioRoute: function (bypassListener, bypassZone, echo, reverse) {
		var c = jgAudio.lastPitched;
		if (!c) return;
		c.setReverse(reverse);
		if (c.bypassListener == !!bypassListener && c.bypassZone == !!bypassZone && c.echo == !!echo) return;
		c.bypassListener = !!bypassListener; c.bypassZone = !!bypassZone; c.echo = !!echo;
		c.route();
	},

	JGAudioSpectrum__deps: ['$jgAudio'],
	JGAudioSpectrum: function (out, count) {
		if (jgAudio.lastPitched && jgAudio.lastPitched.source) jgAudio.spectrum(jgAudio.lastPitched, out >> 2, count);
		else HEAPF32.fill(0, out >> 2, (out >> 2) + count);
	},

	JGAudioEffects__deps: ['$jgAudio'],
	JGAudioEffects: function (cutoff, reverb, zone, bath) {
		var bus = jgAudio.bus;
		if (!bus) return;
		function set(param, value) { if (param.jgValue !== value) { param.jgValue = value; param.setTargetAtTime(value, WEBAudio.audioContext.currentTime, 0.01); } }
		if (cutoff > 0) { set(bus.lowA.frequency, cutoff); set(bus.lowB.frequency, cutoff); }
		set(bus.plain.gain, cutoff > 0 ? 0 : 1);
		set(bus.filtered.gain, cutoff > 0 ? 1 : 0);
		set(bus.underwater.gain, reverb === 1 ? 1 : 0);
		set(bus.nightmare.gain, reverb === 2 ? 1 : 0);
		set(bus.zone.gain, zone);
		set(bus.bath.gain, bath);
	}
});
