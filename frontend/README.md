# frontend

```
npm install
npm test                       # query module tests, under Node, against test/fixture.ts
npm run typecheck
```

To try the UI against the small test fixture:

```
node test/fixture.ts /tmp/fixture-d
DIGESTION_D=/tmp/fixture-d npm run dev
```

The dev server serves the directory in `DIGESTION_D` at `/d/`, which is where the page
looks for D by default. A page URL like `?d=<url>` reads D from somewhere else instead.

`npm run build` writes a static site to `dist/`; copy (or link) a D into `dist/d/` and
serve `dist/` with any static file server.
