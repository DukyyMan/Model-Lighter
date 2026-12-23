# Model Lighter

Light glTF models, render high-resolution images and make camera animations, entirely in the browser. Files stay on your device: there is no account, upload or server.

Link Can Be Found Here: [Studio Viewer]((https://dukyyman.github.io/Model-Lighter/))

![The Lighting Studio with the sample scene](docs/screenshot.jpg)

Based on [three-gltf-viewer](https://github.com/donmccurdy/three-gltf-viewer) by Don McCurdy.

## Features

- **Model Viewer.** Drag and drop glTF, GLB, folders or ZIP files. Animations, morph targets, cameras, wireframe, skeleton, grid and the Khronos glTF validator.
- **Lighting Studio.** Up to eight directional and spot lights. Set the direction on a sphere, in the viewport or with numbers. Color, temperature, intensity, distance, ambient light, and shadow strength, softness and quality. Ten presets that you can change afterwards.
- **Render Studio.** PNG and JPG from 720p to 4K and custom sizes, rendered at that size and not enlarged. Original, solid, gradient and transparent backgrounds. Optional ambient occlusion.
- **Animation Studio.** Camera keyframes with position, target, field of view and roll, on a timeline. Five kinds of easing, ready-made camera moves, saved views, and a camera target that can follow a moving part of the model.
- **Video export.** Frame by frame, so that timing does not depend on the speed of your computer.
- **Projects.** Save in the browser, or download one file with the model and all settings.

## Install and run

Needs [Node.js](https://nodejs.org/) 22 or later.

```sh
git clone https://github.com/DukyyMan/Model-Lighter.git
cd Model-Lighter
npm install
npm run dev        # http://localhost:3000/Model-Lighter/
```

Build the static site into `dist/`:

```sh
npm run build
npm run preview    # http://localhost:3000/Model-Lighter/
```

The build is made for GitHub Pages, where the site is in the folder `/Model-Lighter/`. If you rename the repository, change `base` in `vite.config.js`. For any other web host, at a domain root or in a subfolder, use `npm run build -- --base=./`.

Every push to `main` is built and published by [`deploy.yml`](.github/workflows/deploy.yml). This needs **Settings → Pages → Source** set to **GitHub Actions** once.

## Use

Drop a model on the page, or choose **Try the sample scene**. The four workspaces share one scene, so lights, camera and background carry over between them. The `?` button in the header lists the keyboard shortcuts.

### Images

1. Open **Render Studio**. The frame in the viewport shows what will be in the picture.
2. Choose resolution, aspect ratio, background and quality. A named resolution sets the short side, so 1080p at 9:16 is 1080 × 1920.
3. Choose **PNG**, **JPG** or **Transparent PNG**. **Render image** shows the result before you save it.

| Quality | Anti-aliasing passes |
| ------- | -------------------- |
| Draft   | 1                    |
| High    | 8                    |
| Ultra   | 32                   |

Each pass is also multisampled by the graphics card. Large images are rendered in tiles. If the card runs out of memory, the tiles get smaller and the image does not.

A transparent PNG has real alpha, with the floor shadow as part of it. Light markers and the grid are left out, unless you turn on light markers for the export.

### Animations

1. Open **Animation Studio** and frame the first view. Press `K` to add a keyframe.
2. Move the playhead, move the camera, and press `K` again. Or build a shot from **Camera moves**.
3. Drag keyframes to move them. Select one to edit its time, easing, path and camera.
4. Set length and frame rate on the timeline, then choose **Export video**.

A video of 6 seconds at 30 fps has 180 frames, the last one at 5.967 seconds.

## Formats

| Import      | Notes                                                                       |
| ----------- | --------------------------------------------------------------------------- |
| `.glb`      | One file                                                                    |
| `.gltf`     | Together with its buffers and textures, as files or a folder                |
| `.zip`      | With a model inside                                                         |
| `.mlight`   | Model Lighter project                                                       |
| Compression | DRACO, Meshopt and KTX2 (Basis Universal). The decoders are part of the app |

| Export           | Transparency | Notes                                     |
| ---------------- | ------------ | ----------------------------------------- |
| PNG              | Yes          |                                           |
| JPG              | No           |                                           |
| WebM (VP9)       | Yes          | Default                                   |
| WebM (VP8)       | Yes          |                                           |
| WebM (AV1)       | No           | Small files, slow to encode               |
| MP4 (H.264)      | No           | Most widely supported by players          |
| PNG frames (ZIP) | Yes          | For video editors, works in every browser |

Video formats depend on the browser. Formats it cannot encode at the chosen size are not offered.

## Limitations

- WebGL 2 is required. Video export is best in current versions of Chrome and Edge. Browsers without WebCodecs fall back to PNG frames, or to a recorder with less exact timing.
- Images are limited to 16384 px per side and 80 megapixels. Videos are limited to 8192 px per side, and need even dimensions. The graphics card or video encoder can have lower limits.
- A video is kept in memory until it is finished. Keep the tab in front during an export, because browsers slow down tabs in the background.
- Videos have no sound.
- At most three lights cast shadows at the same time.
- Models are drawn with real-time rendering, not path tracing: there is no indirect light between objects, and ambient occlusion is an approximation.
- Glass and other transmissive materials cannot show the page behind a transparent image. They refract only the model.
- Browser storage can be cleared by the browser. Download a project file for a permanent copy.
- The “Footprint Court” environment is loaded from an external server that only accepts some websites. If it does not load, Neutral is used, with a message. Everything else is part of the app.
- Dropping folders does not work in every version of Safari. Use a ZIP instead.

## Embedding

Options go in the hash of the address:

| Option           | Example                  | Effect                                   |
| ---------------- | ------------------------ | ---------------------------------------- |
| `model`          | `#model=chair.glb`       | Opens a model from a URL that allows it  |
| `kiosk`          | `#kiosk=1`               | Shows only the model                     |
| `cameraPosition` | `#cameraPosition=0,1,4`  | First camera position                    |
| `preset`         | `#preset=assetgenerator` | Look of the Khronos glTF Asset Generator |

## Development

```sh
npm test               # Unit tests
npm run test:browser   # The app in a real browser. Uses Chrome, or the browser in CHROME_PATH
```

| Path            | Content                                                                |
| --------------- | ---------------------------------------------------------------------- |
| `src/viewer.js` | Scene, model loading and camera                                        |
| `src/studio/`   | Lighting, rendering, animation, export and projects, without interface |
| `src/ui/`       | Workspaces, panels and timeline                                        |
| `test/`         | Unit and browser tests                                                 |

## Credits

- [three-gltf-viewer](https://github.com/donmccurdy/three-gltf-viewer) by Don McCurdy, the base of this project
- [three.js](https://threejs.org/), including its DRACO and Basis Universal decoders
- [Mediabunny](https://mediabunny.dev/) for video files (MPL-2.0)
- [glTF Validator](https://github.com/KhronosGroup/glTF-Validator) by the Khronos Group
- [Venice Sunset](https://polyhaven.com/a/venice_sunset) by Greg Zaal, Poly Haven (CC0)
- [Footprint Court](http://www.hdrlabs.com/sibl/archive.html) by HDR Labs (CC BY-NC-SA 3.0), loaded on demand

## License

[MIT](LICENSE). Copyright 2023 Don McCurdy.
