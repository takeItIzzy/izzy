import { describe, expect, it } from 'vitest';
import {
  scanCssDependencies,
  scanHtmlDependencies,
  scanJsDependencies,
} from '../artifacts/htmlDependencyScanner';

describe('htmlDependencyScanner', () => {
  it('extracts relative HTML assets from src, link href, poster, srcset, inline style, and module scripts while ignoring anchors, comments, and external URLs', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <!-- <img src="./commented.png"> -->
          <link rel="stylesheet" href="./styles/main.css?v=2#top">
          <link rel="stylesheet" href="https://cdn.example.com/ext.css">
        </head>
        <body>
          <a href="./not-an-asset.html">Link</a>
          <img src="./images/hero.png" srcset="./images/hero@1x.png 1x, ../shared/hero@2x.png 2x, data:image/png;base64,AAA,BBB 3x">
          <img src="/root-abs.png">
          <img src="data:image/svg+xml,<svg/>">
          <video poster="./poster.jpg" src="./clip.mp4"></video>
          <div style="background-image: url('./bg.webp')"></div>
          <style>
            /* url('./ignored.png') */
            .card { background: url("../shared/card%20bg.png"); }
          </style>
          <script type="module">
            // import './commented.js';
            const fake = "import x from './string-fake.js'";
            import { a } from './app.js';
            export { b } from '../shared/util.mjs';
            import('./lazy.js');
            import('pkg-name');
            import(\`./frames/\${i}.png\`);
          </script>
        </body>
      </html>
    `;

    const refs = scanHtmlDependencies(html).map((r) => r.normalizedRelPath);
    expect(refs).toEqual([
      './styles/main.css',
      './images/hero.png',
      './images/hero@1x.png',
      '../shared/hero@2x.png',
      './poster.jpg',
      './clip.mp4',
      './bg.webp',
      '../shared/card bg.png',
      './app.js',
      '../shared/util.mjs',
      './lazy.js',
    ]);
    expect(refs).not.toContain('./commented.png');
    expect(refs).not.toContain('./not-an-asset.html');
    expect(refs).not.toContain('./ignored.png');
    expect(refs).not.toContain('./commented.js');
    expect(refs).not.toContain('./string-fake.js');
  });

  it('returns empty list when an external <base href> overrides relative resolution', () => {
    const html = `
      <html>
        <head><base href="https://example.com/app/"></head>
        <body><img src="./hero.png"></body>
      </html>
    `;
    expect(scanHtmlDependencies(html)).toEqual([]);
  });

  it('scans CSS @import and url() while skipping comments and external/data URIs', () => {
    const css = `
      /* @import "./ignored.css"; url('./nope.png') */
      @import "./reset.css";
      @import url('../shared/tokens.css?v=1');
      @font-face { src: url("../fonts/inter.woff2") format("woff2"); }
      .ext { background: url(https://cdn.example.com/a.png), url(data:image/png;base64,AAA); }
    `;
    expect(scanCssDependencies(css).map((r) => r.normalizedRelPath)).toEqual([
      '../shared/tokens.css',
      '../fonts/inter.woff2',
      './reset.css',
    ]);
  });

  it('scans JS static imports, re-exports, side-effect imports, and literal dynamic imports only for relative paths', () => {
    const js = `
      // import './commented.js'
      /* export * from './block-comment.js' */
      const msg = "import x from './not-real.js'";
      import foo from './foo.js';
      import './side-effect.js';
      export { bar } from '../shared/bar.mjs';
      import('lodash');
      obj.import('./method-call.js');
      const load = () => import('./chunk.js');
    `;
    expect(scanJsDependencies(js).map((r) => r.normalizedRelPath)).toEqual([
      './foo.js',
      './side-effect.js',
      '../shared/bar.mjs',
      './chunk.js',
    ]);
  });
});
