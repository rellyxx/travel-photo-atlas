# Browser HEIC decoder

The worker loads the unmodified `libheif-wasm/libheif.js` and `libheif-wasm/libheif.wasm` files from [libheif-js 1.23.7](https://registry.npmjs.org/libheif-js/-/libheif-js-1.23.7.tgz). The package is maintained by Kiril Vatev and distributed under LGPL-3.0. These files retain their upstream licenses.

## Corresponding sources and build tools

- [libheif-js package source and installation scripts](https://github.com/catdad-experiments/libheif-js/tree/58e826020e6d52021d9351427a4c037cbc554212)
- [WebAssembly build and release scripts with submodules](https://github.com/catdad-experiments/libheif-emscripten/tree/6feffc96aca757a4aa2c10a0770ae5b98667cb14)
- [libheif C/C++ decoder and Emscripten binding](https://github.com/strukturag/libheif/tree/12a259a5882dd99d45ec5fc77e296a3b620d1e2e), licensed under the [upstream terms](LICENSE.txt)
- [libde265 v1.0.15 HEVC decoder](https://github.com/strukturag/libde265/tree/v1.0.15), licensed under the [upstream terms](libde265-LICENSE.txt)
- [Emscripten 3.1.61](https://github.com/emscripten-core/emscripten/tree/3.1.61), licensed under the [upstream terms](emscripten-LICENSE.txt)

To rebuild or modify the decoder, check out the linked build repository at the specified commit, initialize its submodules, and follow the commands in its build workflow and the linked libheif build script. Replace the JavaScript and WASM files in this directory with your compatible build and reload the page. The worker loads the two files separately.

| File | Upstream SHA-256 |
| --- | --- |
| libheif.js | ec22b8b60ac056c354d476168e5e27e8f7db92250a0b6f607a96e52ff11db926 |
| libheif.wasm | 9bf5bc3831018db9c8a44772afe4bdd4580d958564284178de141985606e3ede |
