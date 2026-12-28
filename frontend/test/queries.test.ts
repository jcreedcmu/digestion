// Query module tests, run under Node against the fixture in test/fixture.ts.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { Data } from '../src/data/data.ts';
import { fsStorage } from '../src/data/fs-storage.ts';
import { checkFormat } from '../src/format/check.ts';
import { nameTokens } from '../src/format/names.ts';
import { Queries } from '../src/query/queries.ts';
import { writeFixture } from './fixture.ts';

let dir: string;
let q: Queries;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digestion-fixture-'));
  await writeFixture(dir);
  q = new Queries(await Data.open(fsStorage(dir)));
});

after(() => {
  q.data.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const names = (xs: { name: string }[] | undefined) => xs?.map((x) => x.name);

test('nameTokens splits on dots, underscores and camelCase', () => {
  assert.equal(nameTokens('Demo.Point.add_comm'), 'Demo Point add comm');
  assert.equal(nameTokens('instAddPoint'), 'inst Add Point');
});

test('the fixture conforms to the data format', async () => {
  assert.deepEqual(await checkFormat(dir), []);
});

test('build', () => {
  assert.equal(q.build().projectName, 'demo');
});

test('moduleList', () => {
  assert.deepEqual(q.moduleList().map((m) => [m.name, m.nLines, m.nDecls]),
    [['Demo.Basic', 27, 10], ['Demo.Order', 14, 2]]);
});

describe('module display', () => {
  test('moduleSource', async () => {
    const src = (await q.moduleSource('Demo.Order'))!;
    assert.equal(src.lines.length, 14);
    assert.equal(src.lines[7], 'def norm (p : Point) : Int :=');
    assert.deepEqual(src.refs[0], { line: 8, colStart: 4, colEnd: 8, declId: src.refs[0].declId, isDef: true });
  });

  test('moduleDecls', async () => {
    const m = (await q.moduleDecls('Demo.Basic'))!;
    assert.equal(m.path, 'Demo/Basic.lean');
    assert.match(m.moduleDoc!, /^# Basic definitions/);
    assert.deepEqual(names(m.decls)?.slice(0, 3), ['Demo.Point', 'Demo.Point.mk', 'Demo.Point.x']);
    const point = m.decls.find((d) => d.name === 'Demo.Point')!;
    assert.deepEqual(point.fields.map((f) => [f.name, f.type.text]), [['x', 'Int'], ['y', 'Int']]);
    const color = m.decls.find((d) => d.name === 'Demo.Color')!;
    assert.deepEqual(color.ctors.map((id) => m.names[id].name), ['Demo.Color.red', 'Demo.Color.green', 'Demo.Color.blue']);
    const comm = m.decls.find((d) => d.name === 'Demo.Point.add_comm')!;
    assert.deepEqual(comm.attributes, ['simp']);
    assert.equal(comm.docstring!.slice(comm.docLinks[0].start, comm.docLinks[0].end), 'Point.add');
    assert.equal(m.names[comm.docLinks[0].targetId].name, 'Demo.Point.add');
  });

  test('moduleDecls names cover referenced declarations in other modules', async () => {
    const m = (await q.moduleDecls('Demo.Order'))!;
    const point = Object.values(m.names).find((n) => n.name === 'Demo.Point')!;
    assert.equal(point.module, 'Demo.Basic');
    const src = (await q.moduleSource('Demo.Order'))!;
    for (const r of src.refs) assert.ok(m.names[r.declId], `no name for ref at ${r.line}:${r.colStart}`);
  });

  test('unknown module', async () => {
    assert.equal(await q.moduleDecls('Demo.Nope'), null);
    assert.equal(await q.moduleSource('Demo.Nope'), null);
  });

  test('declByName', async () => {
    const loc = (await q.declByName('Demo.Point.norm'))!;
    assert.equal(loc.module, 'Demo.Order');
    assert.equal(loc.decl.signature.text, 'def Demo.Point.norm (p : Point) : Int');
    assert.equal(await q.declByName('Demo.Nope'), null);
  });

  test('declAt finds the innermost non-generated declaration', async () => {
    assert.equal((await q.declAt('Demo.Basic', 9, 4))?.name, 'Demo.Point');
    assert.equal((await q.declAt('Demo.Basic', 9, 4, { includeGenerated: true }))?.name, 'Demo.Point.x');
    assert.equal((await q.declAt('Demo.Basic', 24, 3))?.name, 'Demo.Color.green');
    assert.equal(await q.declAt('Demo.Basic', 5, 0), null);
  });

  test('refsAt', async () => {
    assert.deepEqual(names(await q.refsAt('Demo.Order', 11, 45)), ['Demo.Point.add']);
    assert.deepEqual(await q.refsAt('Demo.Order', 11, 0), []);
  });
});

describe('references and dependencies', () => {
  test('findReferences', () => {
    assert.deepEqual(q.findReferences('Demo.Point.add')!.items.map((d) => [d.name, d.part]),
      [['Demo.Point.add_comm', 'type'], ['Demo.Point.norm_add_comm', 'type']]);
    assert.deepEqual(names(q.findReferences('Demo.Point.add_comm', { part: 'type' })!.items), []);
    assert.equal(q.findReferences('Demo.Nope'), null);
  });

  test('findReferences limit', () => {
    const p = q.findReferences('Demo.Point', { limit: 2 })!;
    assert.equal(p.items.length, 2);
    assert.equal(p.more, true);
  });

  test('dependencies', () => {
    assert.deepEqual(names(q.dependencies('Demo.Point.norm', { part: 'value' })!.items), ['Demo.Point.x', 'Demo.Point.y']);
    assert.deepEqual(names(q.dependencies('Demo.Point.norm')!.items), ['Demo.Point', 'Demo.Point.x', 'Demo.Point.y']);
  });
});

describe('search', () => {
  test('searchNames: exact match first, then token prefixes', () => {
    assert.deepEqual(names(q.searchNames('Demo.Point.add_comm').items)?.[0], 'Demo.Point.add_comm');
    assert.deepEqual(names(q.searchNames('add').items), ['Demo.Point.add', 'Demo.Point.add_comm', 'Demo.Point.norm_add_comm']);
    assert.deepEqual(names(q.searchNames('red').items), ['Demo.Color.red']);
  });

  test('searchNames: substrings', () => {
    assert.deepEqual(names(q.searchNames('omm').items), ['Demo.Point.add_comm', 'Demo.Point.norm_add_comm']);
  });

  test('searchNames limit', () => {
    const p = q.searchNames('Demo', { limit: 3 });
    assert.equal(p.items.length, 3);
    assert.equal(p.more, true);
  });

  test('searchDocs: stemming, stopwords and prefixes', () => {
    assert.deepEqual(names(q.searchDocs('the colours').items), ['Demo.Color']);
    assert.deepEqual(names(q.searchDocs('commutativity').items), ['Demo.Point.add_comm']);
    assert.deepEqual(names(q.searchDocs('coord').items)?.sort(), ['Demo.Point', 'Demo.Point.add']);
    assert.deepEqual(q.searchDocs('the of').items, []);
  });

  test('searchSource', () => {
    const hits = q.searchSource('Point.add_comm').items;
    assert.deepEqual(hits.map((h) => [h.module, h.line]), [['Demo.Basic', 18], ['Demo.Order', 12]]);
    assert.deepEqual(q.searchSource('ab').items, []);
  });
});

describe('data layer', () => {
  test('module databases are detached least recently used first', async () => {
    const d = await Data.open(fsStorage(dir), { maxModules: 1 });
    const qq = new Queries(d);
    await qq.moduleDecls('Demo.Basic');
    await qq.moduleDecls('Demo.Order');
    assert.deepEqual(d.attachedModules(), ['Demo.Order']);
    assert.equal((await qq.declByName('Demo.Point'))?.module, 'Demo.Basic');
    assert.deepEqual(d.attachedModules(), ['Demo.Basic']);
    d.close();
  });

  test('concurrent queries share the connection safely', async () => {
    const d = await Data.open(fsStorage(dir), { maxModules: 1 });
    const qq = new Queries(d);
    const results = await Promise.all([qq.moduleDecls('Demo.Basic'), qq.moduleDecls('Demo.Order'),
      qq.moduleSource('Demo.Basic'), qq.moduleSource('Demo.Order')]);
    assert.deepEqual(results.map((r) => !!r), [true, true, true, true]);
    d.close();
  });
});
