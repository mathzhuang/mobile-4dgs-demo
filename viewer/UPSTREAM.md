# Upstream Viewer Assets

`render_shared/main.js`, `render_shared/viewer.css`, and `tools/tmc3.*` are copied from `xiaobiaodu/mobile-4dgs-project` at commit `3f713ef913d8e884c7cf2784d8d10b09a3cba3d5`.

The pinned upstream checkout contains no root `LICENSE` file. Review the author's redistribution terms before publishing these files or using this viewer as a hosted commercial service. The model files in `../demo/` were trained from the Mobile-4DGS project at the commit recorded in `upstream-lock.json`.

## Local static-job adapter (2026-12-07)

`static-ply.js` is a local strict uncompressed INRIA PLY parser. `render_shared/main.js` adds the previously missing Worker `{ply}` dispatch, a static-only RGBA32F covariance texture, an isotropic eigenvector guard and optional off-center intrinsics/clip planes. Static covariance is computed from full-precision wxyz/activated scales, never recovered from the legacy uint8 quaternion. Dynamic `.comp`/TMC3 decoding and its default projection remain in place.

The InfiniSplat path reads SH degree zero, uses stable depth sorting and selects a float render target when supported. The same-origin job manifest provides the expected point count and payload length. Camera controls read bounds from camera.json.
