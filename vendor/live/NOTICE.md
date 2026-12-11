# FFmpeg WebAssembly core

The single-threaded ESM loader and WebAssembly module are from @ffmpeg/core 0.12.10, distributed under GPL-2.0-or-later. The atlas starts the library in a dedicated worker when a Live Photo needs a playback copy.

- [Download the corresponding source archive from this project's release](https://github.com/rellyxx/travel-photo-atlas/releases/download/live-codec-0.12.10/ffmpeg-core-0.12.10-source.tar.gz). It includes FFmpeg n5.1.4, the patched ffmpeg.wasm command-line bindings, the source packages used by the build recipe, license notices within the sources, checksums, and build instructions.
- [Exact npm binary distribution](https://registry.npmjs.org/@ffmpeg/core/-/core-0.12.10.tgz), SHA-512 (base64) `dzNplnn2Nxle2c2i2rrDhqcB19q9cglCkWnoMTDN9Q9l3PvdjZWd1HfSPjCNWc/p8Q3CT+Es9fWOR0UhAeYQZA==`
- [Corresponding source and build scripts, ffmpeg.wasm v12.15, commit 71aa99d](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/71aa99d37c02a7b4c435275ca9ef50e612f6efa1)
- [Build recipe, including versions for FFmpeg, x264, x265 and linked libraries](https://github.com/ffmpegwasm/ffmpeg.wasm/blob/71aa99d37c02a7b4c435275ca9ef50e612f6efa1/Dockerfile)
- [GNU General Public License v2](COPYING.GPLv2)
- [Additional upstream copyright and license notices](THIRD_PARTY.txt)

The upstream single-thread production target is `make prd`. It uses Docker Buildx, Emscripten SDK 3.1.40, `FFMPEG_ST=yes`, and `-O3 -msimd128`. The Dockerfile and scripts under `build/` specify the full configure and link commands. The ESM variant is written to `packages/core/dist/esm/`. The atlas copies the loader verbatim and compresses the unmodified WASM with `gzip -9 -n`.

| File | SHA-256 |
| --- | --- |
| `ffmpeg-core.js` | `67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3` |
| `ffmpeg-core.wasm` (decompressed) | `9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7` |
| `ffmpeg-core.wasm.gz` | `630c35cf2255c5bb8e466c2a425e6a80d7517bc92c8a91ebc0992ae9828c8f27` |
