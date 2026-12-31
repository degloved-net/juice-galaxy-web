## juice galaxy web port

![](screenshot.png)

you need your own linux copy of [juice galaxy](https://store.steampowered.com/app/1708150/) and [unity](https://unity.com/releases/editor/archive) 2021.3.45f2 with webgl build support

`recover.sh` takes your game folder. it puts the project in `work/project` and converts it for the web

`build.sh` makes `build/web` and `build/web-lite`, which is the same game without sound and less than half the size. it also makes each one as a single html file, `build/juice-galaxy.html` and `build/juice-galaxy-lite.html`

```bash
bash scripts/recover.sh "/path/to/Juice Galaxy"
bash scripts/build.sh
```

if unity isn't in `~/Unity/Hub/Editor`, put `UNITY=/path/to/Unity` before the first command. paths are saved in gitignored `work`

when the game updates, run both again. save your changes as a patch first (see below), `recover.sh` starts over

if the build hangs, run `bash scripts/fix-unity-hang.sh` and build again

needs `curl tar xz unzip node jq git dpkg-deb`

## changes

make changes in `work/project`, then run

```bash
bash scripts/add-patch.sh some-name
```

to add the patch
