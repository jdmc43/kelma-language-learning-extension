Transformers.js (Hugging Face), unmodified, from the npm package
@huggingface/transformers@3.8.1 (https://www.npmjs.com/package/@huggingface/transformers,
https://github.com/huggingface/transformers.js), Apache License 2.0 (LICENSE). Files:
dist/transformers.min.js and the ONNX Runtime Web files it loads
(dist/ort-wasm-simd-threaded.jsep.mjs, .wasm; ONNX Runtime is MIT-licensed).
Used by stt-worker.js (live subtitles, on the learner's computer). Model
weights (Whisper, onnx-community on Hugging Face) are downloaded on first use and
cached by the browser; no code is downloaded.
